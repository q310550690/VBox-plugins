<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Hongguo rankings: four public drama boards, the upcoming/reservation board
// and the App actor rankings (剧星榜 / 星光榜).
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../components/AppIcon.vue'
import MediaCover from '../components/MediaCover.vue'
import PosterCard from '../components/PosterCard.vue'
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

const scrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)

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
    actorItems.value = result.items
    actorCursor.value = result.next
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
  if (isActorView.value) void loadActorFirst()
  else void loadDramaFirst()
}

function loadMore(retry = false): void {
  if (isActorView.value) void loadActorMore(retry)
  else void loadDramaMore(retry)
}

function onScroll(): void {
  if (isLoading.value || isLoadingMore.value || !isLoaded.value || currentError.value || currentMoreError.value) return
  if (!currentHasMore.value) return
  const wrap = scrollRef.value?.wrapRef
  if (!wrap) return
  if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 260) {
    loadMore()
  }
}

function selectBoard(key: RankTabKey): void {
  if (key === activeTab.value) return
  activeTab.value = key
  loadFirst()
}

onMounted(() => {
  loadFirst()
})

onBeforeUnmount(() => {
  disposed = true
  requestToken += 1
  actorToken += 1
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
      <div class="hg-rank-boards" role="tablist" aria-label="榜单类型">
        <button
          v-for="option in RANK_TABS"
          :key="option.key"
          type="button"
          role="tab"
          class="hg-rank-board"
          :class="{ 'is-active': activeTab === option.key, 'is-actor': option.kind === 'actor' }"
          :aria-selected="activeTab === option.key"
          @click="selectBoard(option.key)"
        >
          {{ option.label }}
        </button>
      </div>

      <div class="hg-rank-meta">
        <span class="hg-rank-updated">{{ updatedText || (isActorView ? `${activeLabel} · 演员榜` : `${activeLabel}榜单`) }}</span>
        <button
          type="button"
          class="hg-rank-refresh vbox-icon-btn vbox-icon-btn--soft"
          :disabled="isLoading"
          aria-label="刷新榜单"
          title="刷新榜单"
          @click="loadFirst"
        >
          <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': isLoading }" />
        </button>
      </div>

      <div v-if="!isActorView && topics.length" class="hg-rank-topics" role="group" aria-label="按题材筛选">
        <button
          type="button"
          class="hg-rank-topic"
          :class="{ 'is-active': !selectedTopic }"
          @click="selectedTopic = ''"
        >
          全部
        </button>
        <button
          v-for="topic in topics"
          :key="topic.label"
          type="button"
          class="hg-rank-topic"
          :class="{ 'is-active': selectedTopic === topic.label }"
          @click="selectedTopic = selectedTopic === topic.label ? '' : topic.label"
        >
          {{ topic.label }}
          <span class="hg-rank-topic-count">{{ topic.count }}</span>
        </button>
      </div>

      <div class="hg-rank-status" role="status" aria-live="polite">
        <span v-if="isLoading">正在加载{{ activeLabel }}…</span>
        <span v-else-if="currentError">加载失败</span>
        <span v-else-if="isLoaded">
          <template v-if="isActorView">
            已加载 {{ actorItems.length }} 位演员{{ actorCursor ? ' · 继续下滑加载更多' : ' · 已全部加载' }}
          </template>
          <template v-else>
            {{ selectedTopic ? `「${selectedTopic}」` : '' }}已加载 {{ visibleItems.length }} 部
            <template v-if="selectedTopic">（本榜已加载作品内筛选）</template>
            <template v-else-if="totalPages > 0"> / {{ totalPages }} 页</template>
          </template>
        </span>
        <span v-else>{{ isActorView ? '红果演员榜' : '红果热播榜单' }}</span>
      </div>

      <ElScrollbar ref="scrollRef" class="hg-rank-scroll" @scroll="onScroll">
        <div class="hg-rank-body">
          <div v-if="isLoading" class="vbox-poster-grid" aria-busy="true" aria-label="正在加载榜单">
            <div v-for="n in 9" :key="n" class="vbox-poster-skeleton">
              <div class="vbox-poster-skeleton__cover"></div>
              <div class="vbox-poster-skeleton__line"></div>
              <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
            </div>
          </div>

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
      </ElScrollbar>
    </template>
  </section>
</template>

<style scoped>
.hg-rank-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
  height: 100%;
  width: 100%;
}

.hg-rank-gate {
  flex: 1;
  justify-content: center;
}

.hg-rank-boards {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 6px;
}

.hg-rank-board {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-pill, 999px);
  background: var(--surface-2, rgba(255, 255, 255, 0.04));
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.hg-rank-board:hover {
  color: var(--text);
}

.hg-rank-board.is-active {
  border-color: transparent;
  background: var(--accent, #fff);
  color: var(--text-on-accent, #0b0f17);
}

.hg-rank-board.is-actor {
  border-style: dashed;
}

.hg-rank-meta {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 28px;
}

.hg-rank-updated {
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-rank-refresh {
  flex: none;
}

.hg-rank-topics {
  display: flex;
  flex: none;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}

.hg-rank-topics::-webkit-scrollbar {
  display: none;
}

.hg-rank-topic {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-pill, 999px);
  background: var(--surface-2, rgba(255, 255, 255, 0.05));
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}

.hg-rank-topic:hover {
  color: var(--text);
}

.hg-rank-topic.is-active {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: color-mix(in srgb, var(--accent) 78%, #fff);
}

.hg-rank-topic-count {
  color: var(--text-faint, var(--text-muted));
  font-size: 11px;
  opacity: 0.8;
}

.hg-rank-status {
  flex: none;
  color: var(--text-muted);
  font-size: var(--fs-meta, 12px);
  line-height: 1.4;
}

.hg-rank-scroll {
  flex: 1 1 auto;
  min-height: 0;
}

.hg-rank-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 100%;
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
  font-size: var(--fs-meta, 12px);
}

.hg-rank-more-error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  justify-content: center;
  color: var(--danger, #ff6b6b);
  font-size: var(--fs-meta, 12px);
}

.hg-actor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: var(--space-2);
}

.hg-actor-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 12px 8px 10px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg, 12px);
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
  top: 6px;
  left: 8px;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  font-size: 10px;
  font-weight: 700;
}

.hg-actor-avatar {
  display: block;
  width: 56px;
  height: 56px;
  overflow: hidden;
  border-radius: 50%;
  border: 1px solid var(--border-light);
  background: var(--surface-inset);
}

.hg-actor-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-actor-heat {
  color: var(--accent);
  font-size: 11px;
}

.hg-actor-desc {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

@media (max-width: 560px) {
  .hg-rank-board {
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
  }

  .hg-actor-grid {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  }
}
</style>
