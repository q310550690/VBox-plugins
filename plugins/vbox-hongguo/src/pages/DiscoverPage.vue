<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// "Find drama" page: signed App discovery landpage with dynamic filter chips.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../components/AppIcon.vue'
import PosterCard from '../components/PosterCard.vue'
import { DISCOVERY_DEFAULT_GENRE, DISCOVERY_FALLBACK_GENRES } from '../api/discovery'
import type { DiscoveryCursor, DiscoveryGroup, DiscoveryItem } from '../api/types'
import { formatCount } from '../format'
import { friendlyServiceError } from '../services/app-response'
import { loadDiscoveryPage } from '../services/discover'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

const vbox = getVbox()

const props = withDefaults(defineProps<{ initialGenre?: string }>(), { initialGenre: '' })

function validGenre(value: string): boolean {
  return value === 'short_play' || value === 'comic_series' || value === 'ai_series'
}

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const caps = {
  net: !!vbox && supports('net'),
  crypto: !!vbox && !!vbox.crypto && supports('crypto'),
}
const http: HttpFn | null = vbox && caps.net ? createVboxHttp(vbox) : null
const ready = computed(() => !!http && caps.crypto)

const activeGenre = ref(validGenre(props.initialGenre) ? props.initialGenre : DISCOVERY_DEFAULT_GENRE)
const groups = ref<DiscoveryGroup[]>([])
const selection = reactive<Record<string, string>>({})
const draft = reactive<Record<string, string>>({})
const items = ref<DiscoveryItem[]>([])
const nextCursor = ref<DiscoveryCursor | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const loaded = ref(false)
const error = ref('')
const moreError = ref('')
const filterOpen = ref(false)
const scrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)

const genreOptions = computed(() => {
  const genreGroup = groups.value.find((group) => group.type === 'genre')
  return genreGroup && genreGroup.options.length ? genreGroup.options : DISCOVERY_FALLBACK_GENRES.options
})

const filterGroups = computed(() =>
  groups.value.filter(
    (group) => group.type !== 'genre' && group.type !== 'content_type' && group.options.length > 0,
  ),
)

const filterCount = computed(
  () => Object.values(selection).filter((value) => Boolean(value && value.trim())).length,
)

let disposed = false
let requestToken = 0

function selectionSnapshot(): Record<string, string> {
  const out: Record<string, string> = { genre: activeGenre.value }
  for (const [key, value] of Object.entries(selection)) {
    if (value && value.trim()) out[key] = value
  }
  return out
}

function syncDraft(): void {
  for (const key of Object.keys(draft)) delete draft[key]
  for (const group of filterGroups.value) {
    const value = selection[group.type]
    if (value) draft[group.type] = value
  }
}

function itemSubtitle(item: DiscoveryItem): string {
  const bits: string[] = []
  if (item.episodeCount > 0) bits.push(`全 ${item.episodeCount} 集`)
  if (item.score) bits.push(`评分 ${item.score}`)
  if (item.playCount > 0) bits.push(`播放 ${formatCount(item.playCount)}`)
  return bits.join(' · ') || '红果短剧'
}

function openItem(item: DiscoveryItem): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/home?play=${encodeURIComponent(item.id)}`
  }
}

function mergeItems(current: DiscoveryItem[], incoming: DiscoveryItem[]): DiscoveryItem[] {
  const seen = new Set(current.map((item) => item.id))
  const out = current.slice()
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

async function loadFirst(): Promise<void> {
  const client = http
  if (!client || !caps.crypto) return
  const token = ++requestToken
  loading.value = true
  loadingMore.value = false
  loaded.value = false
  error.value = ''
  moreError.value = ''
  items.value = []
  nextCursor.value = null
  try {
    const result = await loadDiscoveryPage(
      client,
      selectionSnapshot(),
      null,
      Date.now(),
      groups.value.map((group) => group.type),
    )
    if (disposed || token !== requestToken) return
    if (result.page.groups.length) {
      groups.value = result.page.groups
      syncDraft()
    }
    items.value = result.page.items
    nextCursor.value = result.next
    loaded.value = true
  } catch (failure) {
    if (disposed || token !== requestToken) return
    error.value = friendlyServiceError(failure, '加载找剧数据失败，请稍后重试。')
    loaded.value = true
  } finally {
    if (!disposed && token === requestToken) loading.value = false
  }
}

async function loadMore(retry = false): Promise<void> {
  const client = http
  const cursor = nextCursor.value
  if (!client || !caps.crypto || !cursor || loading.value || loadingMore.value) return
  if (moreError.value && !retry) return
  const token = requestToken
  loadingMore.value = true
  moreError.value = ''
  try {
    const result = await loadDiscoveryPage(
      client,
      selectionSnapshot(),
      cursor,
      Date.now(),
      groups.value.map((group) => group.type),
    )
    if (disposed || token !== requestToken) return
    items.value = mergeItems(items.value, result.page.items)
    nextCursor.value = result.next
  } catch (failure) {
    if (!disposed && token === requestToken) {
      moreError.value = friendlyServiceError(failure, '加载更多失败，请稍后重试。')
    }
  } finally {
    if (!disposed && token === requestToken) loadingMore.value = false
  }
}

function onScroll(): void {
  if (loading.value || loadingMore.value || !loaded.value || error.value || moreError.value) return
  if (!nextCursor.value) return
  const wrap = scrollRef.value?.wrapRef
  if (!wrap) return
  if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 240) {
    void loadMore()
  }
}

function chooseGenre(id: string): void {
  if (id === activeGenre.value) return
  activeGenre.value = id
  for (const key of Object.keys(selection)) delete selection[key]
  for (const key of Object.keys(draft)) delete draft[key]
  filterOpen.value = false
  void loadFirst()
}

function toggleFilterPanel(): void {
  if (filterOpen.value) {
    filterOpen.value = false
    syncDraft()
    return
  }
  syncDraft()
  filterOpen.value = true
}

function toggleDraft(groupType: string, optionId: string): void {
  draft[groupType] = draft[groupType] === optionId ? '' : optionId
}

function applyFilters(): void {
  for (const key of Object.keys(selection)) delete selection[key]
  for (const group of filterGroups.value) {
    const value = (draft[group.type] || '').trim()
    if (value) selection[group.type] = value
  }
  filterOpen.value = false
  void loadFirst()
}

function resetFilters(): void {
  for (const key of Object.keys(selection)) delete selection[key]
  for (const key of Object.keys(draft)) delete draft[key]
  filterOpen.value = false
  void loadFirst()
}

function retry(): void {
  void loadFirst()
}

function goCalendar(): void {
  if (typeof location !== 'undefined') location.hash = '#/calendar'
}

watch(
  () => props.initialGenre,
  (next) => {
    if (!validGenre(next) || next === activeGenre.value) return
    activeGenre.value = next
    for (const key of Object.keys(selection)) delete selection[key]
    for (const key of Object.keys(draft)) delete draft[key]
    filterOpen.value = false
    void loadFirst()
  },
)

onMounted(() => {
  void loadFirst()
})

onBeforeUnmount(() => {
  disposed = true
  requestToken += 1
})
</script>

<template>
  <section class="hg-discover-page" aria-label="找剧">
    <div v-if="!ready" class="hg-discover-gate vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="alert" :size="24" />
      </span>
      <h2 class="vbox-empty__title">缺少网络或加密能力</h2>
      <p class="vbox-empty__desc">找剧筛选依赖宿主 net 与 vbox.crypto 签名请求能力。</p>
    </div>

    <template v-else>
      <div class="hg-discover-toolbar">
        <div class="hg-discover-genres" role="tablist" aria-label="体裁">
          <button
            v-for="genre in genreOptions"
            :key="genre.id"
            type="button"
            role="tab"
            class="hg-discover-genre"
            :class="{ 'is-active': activeGenre === genre.id }"
            :aria-selected="activeGenre === genre.id"
            @click="chooseGenre(genre.id)"
          >
            {{ genre.label }}
          </button>
        </div>
        <div class="hg-discover-tools">
          <button
            type="button"
            class="hg-discover-filter-btn vbox-btn vbox-btn--sm"
            :class="{ 'is-open': filterOpen, 'is-active': filterCount > 0 }"
            :aria-expanded="filterOpen"
            @click="toggleFilterPanel"
          >
            <AppIcon name="filter" :size="14" />
            <span>筛选</span>
            <span v-if="filterCount" class="hg-discover-filter-count">{{ filterCount }}</span>
          </button>
          <button type="button" class="vbox-btn vbox-btn--sm" @click="goCalendar">
            新剧日历
          </button>
        </div>
      </div>

      <div v-if="filterOpen" class="hg-filter-panel vbox-panel">
        <div class="hg-filter-scroll">
          <div v-if="!filterGroups.length" class="hg-filter-empty">
            当前分类暂无可选筛选条件，可直接浏览下方剧集。
          </div>
          <section
            v-for="group in filterGroups"
            :key="group.type"
            class="hg-filter-group"
          >
            <h3 class="hg-filter-group__title">{{ group.label }}</h3>
            <div class="hg-filter-options" role="group" :aria-label="group.label">
              <button
                type="button"
                class="hg-filter-chip"
                :class="{ 'is-active': !draft[group.type] }"
                @click="draft[group.type] = ''"
              >
                全部
              </button>
              <button
                v-for="option in group.options"
                :key="option.id"
                type="button"
                class="hg-filter-chip"
                :class="{ 'is-active': draft[group.type] === option.id }"
                @click="toggleDraft(group.type, option.id)"
              >
                {{ option.label }}
              </button>
            </div>
          </section>
        </div>
        <div class="hg-filter-actions">
          <button type="button" class="vbox-btn vbox-btn--sm" @click="resetFilters">重置</button>
          <button type="button" class="vbox-btn vbox-btn--primary vbox-btn--sm" @click="applyFilters">
            查看结果
          </button>
        </div>
      </div>

      <div class="hg-discover-status" role="status" aria-live="polite">
        <span v-if="loading">正在加载找剧列表…</span>
        <span v-else-if="error">加载失败</span>
        <span v-else-if="loaded">
          已加载 {{ items.length }} 部{{ nextCursor ? ' · 继续下滑加载更多' : ' · 已全部加载' }}
        </span>
        <span v-else>发现好剧</span>
      </div>

      <ElScrollbar ref="scrollRef" class="hg-discover-scroll" @scroll="onScroll">
        <div class="hg-discover-body">
          <div v-if="loading" class="vbox-poster-grid" aria-busy="true" aria-label="正在加载找剧列表">
            <div v-for="n in 9" :key="n" class="vbox-poster-skeleton">
              <div class="vbox-poster-skeleton__cover"></div>
              <div class="vbox-poster-skeleton__line"></div>
              <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
            </div>
          </div>

          <div v-else-if="error" class="hg-discover-state vbox-empty vbox-empty--plain" role="alert">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="alert" :size="24" />
            </span>
            <h2 class="vbox-empty__title">找剧列表加载失败</h2>
            <p class="vbox-empty__desc">{{ error }}</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn vbox-btn--primary" @click="retry">重试</button>
            </div>
          </div>

          <div
            v-else-if="loaded && !items.length"
            class="hg-discover-state vbox-empty vbox-empty--plain"
          >
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="filter" :size="24" />
            </span>
            <h2 class="vbox-empty__title">没有符合条件的短剧</h2>
            <p class="vbox-empty__desc">试试减少筛选条件，或切换到其他体裁。</p>
            <div class="vbox-empty__actions">
              <button
                v-if="filterCount"
                type="button"
                class="vbox-btn vbox-btn--primary"
                @click="resetFilters"
              >
                清空筛选
              </button>
            </div>
          </div>

          <template v-else-if="items.length">
            <div class="vbox-poster-grid">
              <PosterCard
                v-for="item in items"
                :key="item.id"
                :title="item.title"
                :cover="item.cover"
                :badge="item.badge ? { text: item.badge } : null"
                :subtitle="itemSubtitle(item)"
                :description="item.description || item.tags.join(' · ') || '点击播放'"
                :aria-label="`播放 ${item.title}`"
                @open="openItem(item)"
              >
                <template #actions>
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`播放 ${item.title}`"
                    @click.stop="openItem(item)"
                  >
                    <AppIcon name="play" :size="15" filled />
                  </button>
                </template>
              </PosterCard>
            </div>

            <div class="hg-discover-footer">
              <div v-if="moreError" class="hg-discover-more-error" role="alert">
                <span>{{ moreError }}</span>
                <button type="button" class="vbox-btn vbox-btn--sm" @click="loadMore(true)">
                  重试加载
                </button>
              </div>
              <p v-else-if="loadingMore" class="hg-discover-hint">正在加载下一页…</p>
              <button
                v-else-if="nextCursor"
                type="button"
                class="vbox-btn vbox-btn--sm"
                @click="loadMore()"
              >
                加载更多
              </button>
              <p v-else class="hg-discover-hint">已经到底了</p>
            </div>
          </template>
        </div>
      </ElScrollbar>
    </template>
  </section>
</template>

<style scoped>
.hg-discover-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
  height: 100%;
  width: 100%;
}

.hg-discover-gate {
  flex: 1;
  justify-content: center;
}

.hg-discover-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.hg-discover-genres {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 3px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-pill, 999px);
  background: var(--surface-2, rgba(255, 255, 255, 0.04));
}

.hg-discover-genre {
  height: 30px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-pill, 999px);
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.hg-discover-genre:hover {
  color: var(--text);
}

.hg-discover-genre.is-active {
  background: var(--accent, #fff);
  color: var(--text-on-accent, #0b0f17);
}

.hg-discover-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.hg-discover-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.hg-discover-filter-btn.is-open,
.hg-discover-filter-btn.is-active {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--accent);
}

.hg-discover-filter-count {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--text-on-accent, #0b0f17);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
}

.hg-filter-panel {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-2);
  max-height: min(48vh, 360px);
  padding: var(--space-3);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg, 12px);
  background: var(--surface-card, var(--surface-2));
}

.hg-filter-scroll {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.hg-filter-empty {
  color: var(--text-muted);
  font-size: 12px;
}

.hg-filter-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hg-filter-group__title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.hg-filter-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.hg-filter-chip {
  max-width: 100%;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-pill, 999px);
  background: var(--surface-2, rgba(255, 255, 255, 0.05));
  color: var(--text-regular, var(--text));
  font-size: 12px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}

.hg-filter-chip:hover {
  border-color: var(--border-light);
}

.hg-filter-chip.is-active {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: color-mix(in srgb, var(--accent) 78%, #fff);
}

.hg-filter-actions {
  display: flex;
  flex: none;
  justify-content: flex-end;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border-light);
}

.hg-discover-status {
  flex: none;
  color: var(--text-muted);
  font-size: var(--fs-meta, 12px);
  line-height: 1.4;
}

.hg-discover-scroll {
  flex: 1 1 auto;
  min-height: 0;
}

.hg-discover-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 100%;
  padding-bottom: var(--space-4);
}

.hg-discover-state {
  flex: 1;
  justify-content: center;
}

.hg-discover-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

.hg-discover-hint {
  color: var(--text-faint, var(--text-muted));
  font-size: var(--fs-meta, 12px);
}

.hg-discover-more-error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  justify-content: center;
  color: var(--danger, #ff6b6b);
  font-size: var(--fs-meta, 12px);
}

@media (max-width: 560px) {
  .hg-filter-panel {
    max-height: 42vh;
  }

  .hg-discover-genre {
    height: 28px;
    padding: 0 12px;
    font-size: 12px;
  }
}
</style>
