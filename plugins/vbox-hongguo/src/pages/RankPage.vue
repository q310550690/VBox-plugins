<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Hongguo rankings: four public drama boards, the upcoming/reservation board
// and the App actor rankings (剧星榜 / 星光榜).
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import MediaCover from '../components/MediaCover.vue'
import PosterCard from '../components/PosterCard.vue'
import PosterGridSkeleton from '../components/PosterGridSkeleton.vue'
import { scrollPageToTop, usePageNearBottom } from '../composables/usePageScroll'
import { ACTOR_RANK_BOARDS, type ActorRankBoardDefinition } from '../api/actors'
import { RANK_BOARDS, type RankBoardDefinition } from '../api/rank'
import type {
  ActorRankBoardKey,
  ActorRankCursor,
  ActorRankItem,
  RankBoardKey,
  RankItem,
} from '../api/types'
import { friendlyServiceError } from '../services/app-response'
import { loadActorRankPage } from '../services/actors'
import { loadRankPage } from '../services/rank'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

type RankTabKey = RankBoardKey | ActorRankBoardKey
type RankTabDefinition =
  | (RankBoardDefinition & { kind: 'drama' })
  | (ActorRankBoardDefinition & { kind: 'actor' })

const RANK_TABS: RankTabDefinition[] = [
  ...RANK_BOARDS.map((item) => ({ ...item, kind: 'drama' as const })),
  ...ACTOR_RANK_BOARDS.map((item) => ({ ...item, kind: 'actor' as const })),
]

const vbox = getVbox()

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
const ready = computed(() => !!http)

const activeTab = ref<RankTabKey>('all')
const items = ref<RankItem[]>([])
const page = ref(0)
const totalPages = ref(0)
const updatedText = ref('')
const selectedTopic = ref('')
const loading = ref(false)
const loadingMore = ref(false)
const loaded = ref(false)
const error = ref('')
const moreError = ref('')

const actorItems = ref<ActorRankItem[]>([])
const actorCursor = ref<ActorRankCursor | null>(null)
const actorLoading = ref(false)
const actorLoadingMore = ref(false)
const actorLoaded = ref(false)
const actorError = ref('')
const actorMoreError = ref('')

const headerReady = ref(false)
const topicOpen = ref(false)
const topicBtnRef = ref<HTMLButtonElement | null>(null)
const topicPopoverRef = ref<HTMLElement | null>(null)

const isActorView = computed(() =>
  ACTOR_RANK_BOARDS.some((board) => board.key === activeTab.value),
)
const activeLabel = computed(
  () => RANK_TABS.find((tab) => tab.key === activeTab.value)?.label || '',
)
const hasMore = computed(
  () => !isActorView.value && page.value > 0 && page.value < totalPages.value && items.value.length > 0,
)
const isLoading = computed(() => (isActorView.value ? actorLoading.value : loading.value))
const isLoadingMore = computed(() => (isActorView.value ? actorLoadingMore.value : loadingMore.value))
const isLoaded = computed(() => (isActorView.value ? actorLoaded.value : loaded.value))
const currentError = computed(() => (isActorView.value ? actorError.value : error.value))
const currentMoreError = computed(() =>
  isActorView.value ? actorMoreError.value : moreError.value,
)
const currentHasMore = computed(() =>
  isActorView.value ? Boolean(actorCursor.value) : hasMore.value,
)

const headerStatusText = computed(() => {
  if (isLoading.value) return `正在加载${activeLabel.value}…`
  if (currentError.value) return '加载失败'
  if (!isLoaded.value) return isActorView.value ? '红果演员榜' : '红果热播榜单'
  if (isActorView.value) {
    return `已加载 ${actorItems.value.length} 位演员${actorCursor.value ? ' · 继续下滑加载更多' : ' · 已全部加载'}`
  }
  const prefix = selectedTopic.value ? `「${selectedTopic.value}」` : ''
  const pages = !selectedTopic.value && totalPages.value > 0 ? ` / ${totalPages.value} 页` : ''
  return `${prefix}已加载 ${visibleItems.value.length} 部${pages}`
})

const topics = computed(() => {
  const counts = new Map<string, number>()
  for (const item of items.value) {
    for (const topic of item.topics) {
      counts.set(topic, (counts.get(topic) || 0) + 1)
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
    .slice(0, 18)
    .map(([label, count]) => ({ label, count }))
})

const visibleItems = computed(() =>
  selectedTopic.value
    ? items.value.filter((item) => item.topics.includes(selectedTopic.value))
    : items.value,
)

let disposed = false
let requestToken = 0
let actorToken = 0
const ACTOR_FIRST_PAGE_SIZE = 40

function badgeText(item: RankItem): string {
  if (item.reservationOnly) return '待播'
  return item.rank > 0 ? `TOP ${item.rank}` : ''
}

function itemSubtitle(item: RankItem): string {
  if (item.reservationOnly) {
    return [item.expectedPublishText, item.subscribeText].filter(Boolean).join(' · ') || '即将上线'
  }
  const bits: string[] = []
  if (item.heat) bits.push(item.heat)
  if (item.episodeCount > 0) bits.push(`全 ${item.episodeCount} 集`)
  if (item.score) bits.push(item.score)
  return bits.join(' · ') || '红果短剧'
}

function itemDescription(item: RankItem): string {
  if (item.reservationOnly) return item.tags.join(' · ') || item.description || '预约榜单'
  const stats = [item.favorite, item.like].filter(Boolean)
  if (stats.length) return stats.join(' · ')
  return item.tags.join(' · ') || item.description || '点击播放'
}

function openItem(item: RankItem): void {
  if (typeof location === 'undefined') return
  if (item.reservationOnly) {
    location.hash = `#/search?q=${encodeURIComponent(item.title)}`
    return
  }
  location.hash = `#/home?play=${encodeURIComponent(item.id)}`
}

function openActor(actor: ActorRankItem): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/actor?userId=${encodeURIComponent(actor.id)}`
  }
}

function mergeItems(current: RankItem[], incoming: RankItem[]): RankItem[] {
  const seen = new Set(current.map((item) => item.id))
  const out = current.slice()
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

function mergeActors(current: ActorRankItem[], incoming: ActorRankItem[]): ActorRankItem[] {
  const seen = new Set(current.map((item) => item.id))
  const out = current.slice()
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

async function loadDramaFirst(): Promise<void> {
  const client = http
  if (!client) return
  const token = ++requestToken
  loading.value = true
  loadingMore.value = false
  loaded.value = false
  error.value = ''
  moreError.value = ''
  selectedTopic.value = ''
  items.value = []
  page.value = 0
  totalPages.value = 0
  updatedText.value = ''
  try {
    const result = await loadRankPage(client, activeTab.value, 1)
    if (disposed || token !== requestToken || isActorView.value) return
    items.value = result.items
    page.value = result.page
    totalPages.value = result.totalPages
    updatedText.value = result.updatedText
    loaded.value = true
  } catch (failure) {
    if (disposed || token !== requestToken) return
    error.value = friendlyServiceError(failure, '加载榜单失败，请稍后重试。')
    loaded.value = true
  } finally {
    if (!disposed && token === requestToken) loading.value = false
  }
}

async function loadDramaMore(retry = false): Promise<void> {
  const client = http
  if (!client || loading.value || loadingMore.value || !hasMore.value || isActorView.value) return
  if (moreError.value && !retry) return
  const token = requestToken
  loadingMore.value = true
  moreError.value = ''
  try {
    const result = await loadRankPage(client, activeTab.value, page.value + 1)
    if (disposed || token !== requestToken) return
    items.value = mergeItems(items.value, result.items)
    page.value = result.page
    totalPages.value = result.totalPages
    if (result.updatedText) updatedText.value = result.updatedText
  } catch (failure) {
    if (!disposed && token === requestToken) {
      moreError.value = friendlyServiceError(failure, '加载更多榜单失败，请稍后重试。')
    }
  } finally {
    if (!disposed && token === requestToken) loadingMore.value = false
  }
}

async function loadActorFirst(): Promise<void> {
  const client = http
  if (!client) return
  const token = ++actorToken
  actorLoading.value = true
  actorLoadingMore.value = false
  actorLoaded.value = false
  actorError.value = ''
  actorMoreError.value = ''
  actorItems.value = []
  actorCursor.value = null
  try {
    const result = await loadActorRankPage(client, activeTab.value, null, Date.now())
    if (disposed || token !== actorToken || !isActorView.value) return
    let collected = mergeActors([], result.items)
    let cursor = result.next
    while (cursor && collected.length < ACTOR_FIRST_PAGE_SIZE) {
      try {
        const next = await loadActorRankPage(client, activeTab.value, cursor, Date.now())
        if (disposed || token !== actorToken || !isActorView.value) return
        const merged = mergeActors(collected, next.items)
        const grew = merged.length > collected.length
        collected = merged
        cursor = next.next
        if (!grew || !next.items.length) break
      } catch (failure) {
        if (collected.length) break
        throw failure
      }
    }
    actorItems.value = collected
    actorCursor.value = cursor
    actorLoaded.value = true
  } catch (failure) {
    if (disposed || token !== actorToken) return
    actorError.value = friendlyServiceError(failure, '加载演员榜失败，请稍后重试。')
    actorLoaded.value = true
  } finally {
    if (!disposed && token === actorToken) actorLoading.value = false
  }
}

async function loadActorMore(retry = false): Promise<void> {
  const client = http
  const cursor = actorCursor.value
  if (!client || !cursor || actorLoading.value || actorLoadingMore.value || !isActorView.value) return
  if (actorMoreError.value && !retry) return
  const token = actorToken
  actorLoadingMore.value = true
  actorMoreError.value = ''
  try {
    const result = await loadActorRankPage(client, activeTab.value, cursor, Date.now())
    if (disposed || token !== actorToken) return
    actorItems.value = mergeActors(actorItems.value, result.items)
    actorCursor.value = result.next
  } catch (failure) {
    if (!disposed && token === actorToken) {
      actorMoreError.value = friendlyServiceError(failure, '加载更多演员榜失败，请稍后重试。')
    }
  } finally {
    if (!disposed && token === actorToken) actorLoadingMore.value = false
  }
}

function loadFirst(): void {
  selectedTopic.value = ''
  scrollPageToTop()
  if (isActorView.value) void loadActorFirst()
  else void loadDramaFirst()
}

function loadMore(retry = false): void {
  if (isActorView.value) void loadActorMore(retry)
  else void loadDramaMore(retry)
}

usePageNearBottom(
  () => {
    if (isLoading.value || isLoadingMore.value || !isLoaded.value || currentError.value || currentMoreError.value) return
    if (!currentHasMore.value) return
    loadMore()
  },
  { threshold: 260 },
)

function selectBoard(key: RankTabKey): void {
  if (key === activeTab.value) return
  activeTab.value = key
  topicOpen.value = false
  loadFirst()
}

function closeTopicPanel(): void {
  topicOpen.value = false
}

function toggleTopicPanel(): void {
  topicOpen.value = !topicOpen.value
}

function chooseTopic(label: string): void {
  selectedTopic.value = label
}

function resetTopics(): void {
  selectedTopic.value = ''
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!topicOpen.value) return
  const target = event.target
  if (!(target instanceof Node)) return
  if (topicPopoverRef.value?.contains(target)) return
  if (topicBtnRef.value?.contains(target)) return
  if (target instanceof Element && target.closest('.hg-filter-scrim')) return
  closeTopicPanel()
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && topicOpen.value) closeTopicPanel()
}

onMounted(() => {
  headerReady.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  document.addEventListener('keydown', onDocumentKeydown)
  loadFirst()
})

onBeforeUnmount(() => {
  disposed = true
  requestToken += 1
  actorToken += 1
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('keydown', onDocumentKeydown)
})
</script>

<template>
  <section class="hg-rank-page" aria-label="排行榜">
    <div v-if="!ready" class="hg-rank-gate vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="alert" :size="24" />
      </span>
      <h2 class="vbox-empty__title">缺少网络能力</h2>
      <p class="vbox-empty__desc">排行榜依赖宿主 net 请求红果榜单数据。</p>
    </div>

    <template v-else>
      <Teleport v-if="headerReady" to="#hg-subpage-tabs">
        <div
          class="hg-rank-boards vbox-segmented vbox-segmented--wrap"
          role="tablist"
          aria-label="榜单类型"
        >
          <button
            v-for="option in RANK_TABS"
            :key="option.key"
            type="button"
            role="tab"
            class="hg-rank-board vbox-segmented__item"
            :class="{ 'is-active': activeTab === option.key, 'is-actor': option.kind === 'actor' }"
            :aria-selected="activeTab === option.key"
            @click="selectBoard(option.key)"
          >
            {{ option.label }}
          </button>
        </div>
      </Teleport>

      <Teleport v-if="headerReady" to="#hg-subpage-actions">
        <div class="vbox-toolbar hg-rank-head-tools" role="status" aria-live="polite">
          <span class="hg-rank-status-meta" :title="updatedText || headerStatusText">
            <AppIcon v-if="isLoading" name="loader" :size="12" class="hg-spin" />
            <AppIcon v-else-if="currentError" name="alert" :size="12" />
            <AppIcon v-else-if="isLoaded" name="check" :size="12" />
            <AppIcon v-else name="info" :size="12" />
            <span class="hg-rank-status-text">{{ headerStatusText }}</span>
          </span>
          <span class="vbox-toolbar__sep" aria-hidden="true"></span>
          <button
            v-if="!isActorView && topics.length"
            ref="topicBtnRef"
            type="button"
            class="vbox-icon-btn hg-rank-filter-btn"
            :class="{ 'is-active': topicOpen || selectedTopic }"
            :aria-expanded="topicOpen"
            aria-haspopup="dialog"
            aria-controls="hg-rank-filter-popover"
            :aria-label="selectedTopic ? `按题材筛选（已选 ${selectedTopic}）` : '按题材筛选'"
            :title="selectedTopic ? `按题材筛选（已选 ${selectedTopic}）` : '按题材筛选'"
            @click="toggleTopicPanel"
          >
            <AppIcon name="filter" :size="15" />
            <span v-if="selectedTopic" class="hg-rank-filter-count">1</span>
          </button>
          <button
            type="button"
            class="vbox-icon-btn hg-rank-refresh"
            :disabled="isLoading"
            aria-label="刷新榜单"
            title="刷新榜单"
            @click="loadFirst"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': isLoading }" />
          </button>
        </div>
      </Teleport>

      <div class="hg-rank-scroll">
        <div class="hg-rank-body">
          <PosterGridSkeleton v-if="isLoading" label="正在加载榜单" />

          <div v-else-if="currentError" class="hg-rank-state vbox-empty vbox-empty--plain" role="alert">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="alert" :size="24" />
            </span>
            <h2 class="vbox-empty__title">榜单加载失败</h2>
            <p class="vbox-empty__desc">{{ currentError }}</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn vbox-btn--primary" @click="loadFirst">
                重试
              </button>
            </div>
          </div>

          <template v-else-if="isActorView">
            <div
              v-if="isLoaded && !actorItems.length"
              class="hg-rank-state vbox-empty vbox-empty--plain"
            >
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="ranking" :size="24" />
              </span>
              <h2 class="vbox-empty__title">暂无演员榜数据</h2>
              <p class="vbox-empty__desc">请稍后刷新重试。</p>
            </div>

            <template v-else-if="actorItems.length">
              <div class="hg-actor-grid">
                <button
                  v-for="actor in actorItems"
                  :key="actor.id"
                  type="button"
                  class="hg-actor-card"
                  :aria-label="`查看演员 ${actor.name} 主页`"
                  :title="actor.description || actor.name"
                  @click="openActor(actor)"
                >
                  <span class="hg-actor-rank">#{{ actor.rank }}</span>
                  <span class="hg-actor-avatar">
                    <MediaCover :src="actor.avatar" :alt="`${actor.name} 头像`" ratio="1 / 1" icon="user" fill />
                  </span>
                  <span class="hg-actor-name">{{ actor.name }}</span>
                  <span v-if="actor.heat" class="hg-actor-heat">{{ actor.heat }}</span>
                  <span v-if="actor.description" class="hg-actor-desc">{{ actor.description }}</span>
                </button>
              </div>

              <div class="hg-rank-footer">
                <div v-if="actorMoreError" class="hg-rank-more-error" role="alert">
                  <span>{{ actorMoreError }}</span>
                  <button type="button" class="vbox-btn vbox-btn--sm" @click="loadActorMore(true)">
                    重试加载
                  </button>
                </div>
                <p v-else-if="actorLoadingMore" class="hg-rank-hint">正在加载下一页…</p>
                <button
                  v-else-if="actorCursor"
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  @click="loadActorMore()"
                >
                  加载更多
                </button>
                <p v-else class="hg-rank-hint">已经到底了</p>
              </div>
            </template>
          </template>

          <template v-else>
            <div
              v-if="isLoaded && !visibleItems.length"
              class="hg-rank-state vbox-empty vbox-empty--plain"
            >
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="ranking" :size="24" />
              </span>
              <h2 class="vbox-empty__title">暂无榜单数据</h2>
              <p class="vbox-empty__desc">
                {{ selectedTopic ? '当前题材下没有已加载的作品，可切换其他题材。' : '榜单暂时为空，可稍后刷新重试。' }}
              </p>
              <div v-if="selectedTopic" class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="selectedTopic = ''">
                  查看全部
                </button>
              </div>
            </div>

            <template v-else-if="visibleItems.length">
              <div class="vbox-poster-grid">
                <PosterCard
                  v-for="item in visibleItems"
                  :key="item.id"
                  :title="item.title"
                  :cover="item.cover"
                  :badge="badgeText(item) ? { text: badgeText(item) } : null"
                  :subtitle="itemSubtitle(item)"
                  :description="itemDescription(item)"
                  :aria-label="item.reservationOnly ? `搜索 ${item.title}` : `播放 ${item.title}`"
                  @open="openItem(item)"
                >
                  <template #actions>
                    <button
                      type="button"
                      class="vbox-poster-card__action"
                      :aria-label="item.reservationOnly ? `搜索 ${item.title}` : `播放 ${item.title}`"
                      @click.stop="openItem(item)"
                    >
                      <AppIcon :name="item.reservationOnly ? 'search' : 'play'" :size="15" :filled="!item.reservationOnly" />
                    </button>
                  </template>
                </PosterCard>
              </div>

              <div class="hg-rank-footer">
                <div v-if="moreError" class="hg-rank-more-error" role="alert">
                  <span>{{ moreError }}</span>
                  <button type="button" class="vbox-btn vbox-btn--sm" @click="loadDramaMore(true)">
                    重试加载
                  </button>
                </div>
                <p v-else-if="loadingMore" class="hg-rank-hint">正在加载下一页…</p>
                <button
                  v-else-if="hasMore"
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  @click="loadDramaMore()"
                >
                  加载更多
                </button>
                <p v-else class="hg-rank-hint">已经到底了</p>
              </div>
            </template>
          </template>
        </div>
      </div>

      <button
        v-if="topicOpen"
        type="button"
        class="hg-filter-scrim"
        tabindex="-1"
        aria-label="关闭题材筛选"
        @click="closeTopicPanel"
      ></button>

      <Transition name="hg-filter-pop">
        <div
          v-if="topicOpen"
          id="hg-rank-filter-popover"
          ref="topicPopoverRef"
          class="hg-filter-panel hg-rank-filter-panel"
          role="dialog"
          aria-label="按题材筛选"
        >
          <div class="hg-filter-scroll">
            <section class="hg-filter-group">
              <h3 class="hg-filter-group__title">按题材筛选</h3>
              <div class="hg-filter-options" role="group" aria-label="题材">
                <button
                  type="button"
                  class="hg-filter-chip"
                  :class="{ 'is-active': !selectedTopic }"
                  @click="resetTopics"
                >
                  全部
                </button>
                <button
                  v-for="topic in topics"
                  :key="topic.label"
                  type="button"
                  class="hg-filter-chip"
                  :class="{ 'is-active': selectedTopic === topic.label }"
                  @click="chooseTopic(topic.label)"
                >
                  {{ topic.label }}
                  <span class="hg-rank-topic-count">{{ topic.count }}</span>
                </button>
              </div>
            </section>
          </div>
          <div class="hg-filter-actions">
            <button type="button" class="vbox-btn vbox-btn--sm" @click="resetTopics">重置</button>
            <button
              type="button"
              class="vbox-btn vbox-btn--primary vbox-btn--sm"
              @click="closeTopicPanel"
            >
              完成
            </button>
          </div>
        </div>
      </Transition>
    </template>
  </section>
</template>

<style scoped>
.hg-rank-page {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
  width: 100%;
}

.hg-rank-gate {
  flex: 1;
  justify-content: center;
}

.hg-rank-boards {
  flex-wrap: wrap;
  max-width: 100%;
}

.hg-rank-board {
  flex: 0 0 auto;
}

.hg-rank-head-tools {
  padding-left: var(--space-2);
}

.hg-rank-filter-panel {
  width: min(640px, 100%);
}

.hg-rank-status-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.hg-rank-status-meta > :first-child {
  flex: none;
  color: var(--text-faint);
}

.hg-rank-status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-rank-filter-btn {
  position: relative;
}

.hg-rank-filter-count {
  position: absolute;
  top: calc(var(--space-1) * -1);
  right: calc(var(--space-1) * -1);
  display: inline-grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--text-on-accent, #0b0f17);
  font-size: calc(var(--fs-meta) * 0.85);
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 0 0 2px var(--surface-card);
  pointer-events: none;
}

.hg-rank-refresh {
  flex: none;
}

.hg-rank-topic-count {
  color: var(--text-faint, var(--text-muted));
  font-size: calc(var(--fs-meta) * 0.95);
  opacity: 0.8;
}

.hg-rank-scroll {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.hg-rank-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  padding-bottom: var(--space-4);
}

.hg-rank-state {
  flex: 1;
  justify-content: center;
}

.hg-rank-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

.hg-rank-hint {
  color: var(--text-faint, var(--text-muted));
  font-size: var(--fs-meta);
}

.hg-rank-more-error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  justify-content: center;
  color: var(--danger, #ff6b6b);
  font-size: var(--fs-meta);
}

.hg-actor-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--space-3);
}

.hg-actor-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: calc(var(--space-6) * 6);
  padding: var(--space-4) var(--space-3);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg);
  background: var(--surface-card, var(--surface-2));
  color: var(--text);
  text-align: center;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease, transform 0.16s ease;
}

.hg-actor-card:hover {
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  transform: translateY(-1px);
}

.hg-actor-rank {
  position: absolute;
  top: var(--space-2);
  left: var(--space-2);
  padding: calc(var(--space-1) / 4) var(--space-2);
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  font-size: calc(var(--fs-meta) * 0.85);
  font-weight: 700;
}

.hg-actor-avatar {
  display: block;
  width: calc(var(--space-6) * 2);
  height: calc(var(--space-6) * 2);
  overflow: hidden;
  border-radius: 50%;
  border: 1px solid var(--border-light);
  background: var(--surface-inset);
}

.hg-actor-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--text);
  font-size: var(--fs-body);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-actor-heat {
  color: var(--accent);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-actor-desc {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-muted);
  font-size: calc(var(--fs-meta) * 0.95);
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

@media (max-width: 980px) {
  .hg-actor-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .hg-rank-head-tools {
    padding-left: var(--space-2);
  }

  .hg-rank-status-meta {
    font-size: calc(var(--fs-meta) * 0.95);
  }

  .hg-rank-status-text {
    max-width: 150px;
  }
}

@media (max-width: 640px) {
  .hg-actor-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 440px) {
  .hg-actor-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
