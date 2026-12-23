<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Detail extras sheet: related works / seasons and series reviews.
import { onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import {
  formatReviewAuthor,
  formatReviewTime,
} from '../api/reviews'
import type { RelatedWorkItem, SeriesReviewItem, SeriesReviewPage } from '../api/types'
import { friendlyServiceError } from '../services/app-response'
import { loadRelatedWorks } from '../services/related'
import { loadSeriesReviews } from '../services/reviews'
import {
  addReservation,
  loadReservations,
  removeReservation,
} from '../services/reservations'
import type { HttpFn } from '../protocol/types'

const props = withDefaults(
  defineProps<{
    open: boolean
    tab?: 'related' | 'reviews'
    http: HttpFn | null
    seriesId: string
    seriesTitle?: string
  }>(),
  { tab: 'related', seriesTitle: '' },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-related', item: RelatedWorkItem): void
}>()

const activeTab = ref<'related' | 'reviews'>('related')

const relatedItems = ref<RelatedWorkItem[]>([])
const relatedLoading = ref(false)
const relatedLoaded = ref(false)
const relatedError = ref('')
const relatedSeriesId = ref('')
const reservedIds = ref<Set<string>>(new Set())
let relatedToken = 0

const reviewItems = ref<SeriesReviewItem[]>([])
const reviewSummary = ref<SeriesReviewPage | null>(null)
const reviewLoading = ref(false)
const reviewLoadingMore = ref(false)
const reviewLoaded = ref(false)
const reviewError = ref('')
const reviewSeriesId = ref('')
let reviewToken = 0

let disposed = false

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failure must never break the sheet.
  }
}

async function loadReservedIds(): Promise<void> {
  try {
    const list = await loadReservations()
    if (disposed) return
    reservedIds.value = new Set(list.map((item) => item.id))
  } catch {
    reservedIds.value = new Set()
  }
}

async function loadRelated(force = false): Promise<void> {
  const client = props.http
  const id = props.seriesId
  if (!client || !id) {
    relatedError.value = '当前 VBox 缺少网络能力，无法读取相关作品。'
    relatedLoaded.value = true
    return
  }
  if (!force && relatedLoaded.value && relatedSeriesId.value === id) return
  const token = ++relatedToken
  relatedLoading.value = true
  relatedError.value = ''
  relatedItems.value = []
  relatedLoaded.value = false
  relatedSeriesId.value = id
  try {
    const items = await loadRelatedWorks(client, id, Date.now())
    if (disposed || token !== relatedToken) return
    relatedItems.value = items
    relatedLoaded.value = true
  } catch (failure) {
    if (disposed || token !== relatedToken) return
    relatedError.value = friendlyServiceError(failure, '相关作品加载失败，请稍后重试。')
    relatedLoaded.value = true
  } finally {
    if (!disposed && token === relatedToken) relatedLoading.value = false
  }
}

async function loadReviews(reset: boolean): Promise<void> {
  const client = props.http
  const id = props.seriesId
  if (!client || !id) {
    reviewError.value = '当前 VBox 缺少网络能力，无法读取剧评。'
    reviewLoaded.value = true
    return
  }
  if (!reset && (reviewLoading.value || reviewLoadingMore.value)) return
  if (!reset && !reviewSummary.value?.hasMore) return
  const nextOffset = reset ? 0 : reviewSummary.value?.nextOffset || 0
  const token = reset ? ++reviewToken : reviewToken
  if (reset) {
    reviewLoading.value = true
    reviewItems.value = []
    reviewSummary.value = null
    reviewLoaded.value = false
    reviewError.value = ''
    reviewSeriesId.value = id
  } else {
    reviewLoadingMore.value = true
    reviewError.value = ''
  }
  try {
    const page = await loadSeriesReviews(client, id, nextOffset, Date.now())
    if (disposed || token !== reviewToken || id !== props.seriesId) return
    if (reset) reviewItems.value = page.items
    else {
      const seen = new Set(reviewItems.value.map((item) => item.id))
      for (const item of page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        reviewItems.value.push(item)
      }
    }
    reviewSummary.value = page
    reviewLoaded.value = true
  } catch (failure) {
    if (disposed || token !== reviewToken) return
    reviewError.value = friendlyServiceError(failure, '剧评加载失败，请稍后重试。')
    reviewLoaded.value = true
  } finally {
    if (!disposed && token === reviewToken) {
      reviewLoading.value = false
      reviewLoadingMore.value = false
    }
  }
}

function resetForSeries(): void {
  relatedToken += 1
  relatedItems.value = []
  relatedLoading.value = false
  relatedLoaded.value = false
  relatedError.value = ''
  relatedSeriesId.value = ''
  reviewToken += 1
  reviewItems.value = []
  reviewSummary.value = null
  reviewLoading.value = false
  reviewLoadingMore.value = false
  reviewLoaded.value = false
  reviewError.value = ''
  reviewSeriesId.value = ''
}

function activate(): void {
  if (!props.open) return
  const id = props.seriesId
  if (!id) return
  void loadReservedIds()
  if (activeTab.value === 'related') {
    if (relatedSeriesId.value !== id) resetForSeries()
    void loadRelated()
  } else {
    if (reviewSeriesId.value !== id) resetForSeries()
    if (!reviewLoaded.value) void loadReviews(true)
  }
}

function switchTab(tab: 'related' | 'reviews'): void {
  if (activeTab.value === tab) return
  activeTab.value = tab
  if (tab === 'related') {
    if (relatedSeriesId.value !== props.seriesId) resetForSeries()
    void loadRelated()
  } else {
    if (reviewSeriesId.value !== props.seriesId) resetForSeries()
    if (!reviewLoaded.value) void loadReviews(true)
  }
}

async function toggleReserve(item: RelatedWorkItem): Promise<void> {
  const next = new Set(reservedIds.value)
  if (next.has(item.id)) {
    await removeReservation(item.id)
    next.delete(item.id)
    toast('已取消预约', 'info')
  } else {
    await addReservation({
      id: item.id,
      title: item.title,
      cover: item.cover,
      description: item.description,
      episodeCount: 0,
      releaseText: item.badge || '待上线',
    })
    next.add(item.id)
    toast('已加入我的预约', 'success')
  }
  if (!disposed) reservedIds.value = next
}

function openRelated(item: RelatedWorkItem): void {
  if (item.upcoming) return
  emit('open-related', item)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

function reviewScoreText(value: number): string {
  return value > 0 && Number.isFinite(value) ? value.toFixed(1).replace(/\.0$/, '') : ''
}

watch(
  () => [props.open, props.tab, props.seriesId] as const,
  ([open, tab, id], previous) => {
    if (!open) return
    if (!previous || !previous[0] || previous[2] !== id) {
      activeTab.value = tab
      if (previous && previous[2] !== id) resetForSeries()
    } else if (previous[1] !== tab) {
      activeTab.value = tab
    }
    activate()
  },
)

watch(
  () => props.open,
  (open) => {
    if (typeof window === 'undefined') return
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  disposed = true
  relatedToken += 1
  reviewToken += 1
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Transition name="hg-episode-layer">
    <div v-if="open" class="hg-episode-layer">
      <div class="hg-episode-backdrop" @click="emit('close')"></div>
      <section
        class="hg-episode-sheet hg-extras-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="相关作品与剧评"
        @click.stop
        @wheel.stop
      >
        <header class="hg-episode-head">
          <div class="hg-episode-head-main">
            <div class="hg-sheet-title">
              <AppIcon name="sparkles" :size="16" />
              <span>作品与剧评</span>
              <small v-if="seriesTitle">{{ seriesTitle }}</small>
            </div>
            <div class="hg-extra-tabs" role="tablist" aria-label="详情扩展">
              <button
                type="button"
                role="tab"
                class="hg-extra-tab"
                :class="{ 'is-active': activeTab === 'related' }"
                :aria-selected="activeTab === 'related'"
                @click="switchTab('related')"
              >
                相关作品
              </button>
              <button
                type="button"
                role="tab"
                class="hg-extra-tab"
                :class="{ 'is-active': activeTab === 'reviews' }"
                :aria-selected="activeTab === 'reviews'"
                @click="switchTab('reviews')"
              >
                剧评
              </button>
            </div>
          </div>
          <button type="button" class="hg-icon-btn" aria-label="关闭" @click="emit('close')">
            <AppIcon name="close" :size="16" />
          </button>
        </header>

        <ElScrollbar class="hg-episode-scroll">
          <div v-if="activeTab === 'related'" class="hg-extra-list">
            <div v-if="relatedLoading" class="hg-extra-state">
              <AppIcon name="loader" :size="18" class="hg-spin" />
              <span>正在读取相关作品…</span>
            </div>
            <div v-else-if="relatedError" class="hg-extra-state is-error" role="alert">
              <span>{{ relatedError }}</span>
              <button type="button" class="hg-text-btn" @click="loadRelated(true)">重试</button>
            </div>
            <div v-else-if="relatedLoaded && !relatedItems.length" class="hg-panel-empty">
              当前剧集暂无相关作品
            </div>
            <template v-else>
              <div
                v-for="item in relatedItems"
                :key="item.id"
                class="hg-extra-row"
                :class="{ 'is-upcoming': item.upcoming }"
              >
                <button
                  type="button"
                  class="hg-extra-row-main"
                  :disabled="item.upcoming"
                  :aria-label="item.upcoming ? `${item.title} 待上线` : `播放 ${item.title}`"
                  @click="openRelated(item)"
                >
                  <span class="hg-extra-cover">
                    <MediaCover :src="item.cover" :alt="`${item.title} 封面`" fill icon="clapperboard" />
                  </span>
                  <span class="hg-extra-body">
                    <span class="hg-extra-title">{{ item.title }}</span>
                    <span class="hg-extra-sub">
                      {{ item.season || (item.upcoming ? '待上线' : `全 ${item.episodeCount} 集`) }}
                      <template v-if="item.episodeCount > 0"> · 全 {{ item.episodeCount }} 集</template>
                    </span>
                    <span class="hg-extra-desc">{{ item.description || '暂无简介' }}</span>
                  </span>
                </button>
                <button
                  v-if="item.upcoming"
                  type="button"
                  class="hg-extra-reserve"
                  :class="{ 'is-active': reservedIds.has(item.id) }"
                  @click="toggleReserve(item)"
                >
                  <AppIcon :name="reservedIds.has(item.id) ? 'check' : 'star'" :size="13" />
                  {{ reservedIds.has(item.id) ? '已预约' : '预约' }}
                </button>
              </div>
            </template>
          </div>

          <div v-else class="hg-extra-list">
            <div v-if="reviewLoading" class="hg-extra-state">
              <AppIcon name="loader" :size="18" class="hg-spin" />
              <span>正在读取剧评…</span>
            </div>
            <div v-else-if="reviewError && !reviewItems.length" class="hg-extra-state is-error" role="alert">
              <span>{{ reviewError }}</span>
              <button type="button" class="hg-text-btn" @click="loadReviews(true)">重试</button>
            </div>
            <div v-else-if="reviewLoaded && !reviewItems.length" class="hg-panel-empty">
              暂无剧评，快来写下第一条吧
            </div>
            <template v-else>
              <div v-if="reviewSummary" class="hg-review-summary">
                <span class="hg-review-score">
                  {{ reviewScoreText(reviewSummary.averageScore) || '暂无评分' }}
                </span>
                <span class="hg-review-summary-text">
                  {{ reviewSummary.total !== null ? `${reviewSummary.total} 条剧评` : '剧评' }}
                  <template v-if="reviewSummary.averageScore > 0"> · 平均 {{ reviewScoreText(reviewSummary.averageScore) }} 分</template>
                </span>
              </div>
              <article v-for="review in reviewItems" :key="review.id" class="hg-review-row">
                <header class="hg-review-head">
                  <span class="hg-review-avatar" aria-hidden="true">
                    {{ Array.from(formatReviewAuthor(review.author))[0] || '红' }}
                  </span>
                  <span class="hg-review-author">{{ formatReviewAuthor(review.author) }}</span>
                  <span v-if="review.score > 0" class="hg-review-score-pill">
                    {{ reviewScoreText(review.score) }} 分
                  </span>
                  <span class="hg-review-time">{{ formatReviewTime(review.createdAt) }}</span>
                </header>
                <p class="hg-review-text">{{ review.text }}</p>
                <footer class="hg-review-foot">
                  <span>{{ review.likes > 0 ? `${review.likes} 赞` : '暂无点赞' }}</span>
                </footer>
              </article>
              <div class="hg-review-more">
                <p v-if="reviewError" class="hg-extra-state is-error">{{ reviewError }}</p>
                <button
                  v-if="reviewSummary?.hasMore"
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  :disabled="reviewLoadingMore"
                  @click="loadReviews(false)"
                >
                  {{ reviewLoadingMore ? '正在加载…' : '加载更多剧评' }}
                </button>
                <span v-else class="hg-extra-end">已经到底了</span>
              </div>
            </template>
          </div>
        </ElScrollbar>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.hg-extras-sheet {
  width: min(720px, 100vw);
  height: min(62vh, 620px);
  max-height: 62vh;
}

.hg-extra-tabs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
  padding: 3px;
  border-radius: var(--radius-pill, 999px);
  background: rgba(255, 255, 255, 0.06);
}

.hg-extra-tab {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-pill, 999px);
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.hg-extra-tab.is-active {
  background: rgba(255, 255, 255, 0.92);
  color: #10131a;
}

.hg-extra-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 2px 4px 6px 0;
}

.hg-extra-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 12px;
  color: rgba(255, 255, 255, 0.64);
  font-size: 12px;
}

.hg-extra-state.is-error {
  color: var(--danger, #ff6b6b);
  flex-wrap: wrap;
}

.hg-extra-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
}

.hg-extra-row.is-upcoming {
  border-color: rgba(255, 255, 255, 0.05);
  background: rgba(255, 255, 255, 0.035);
}

.hg-extra-row-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.hg-extra-row-main:disabled {
  cursor: default;
}

.hg-extra-cover {
  flex: none;
  width: 44px;
  height: 60px;
  overflow: hidden;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
}

.hg-extra-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.hg-extra-title {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.9);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-extra-sub {
  color: rgba(255, 255, 255, 0.6);
  font-size: 11px;
}

.hg-extra-desc {
  display: -webkit-box;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.46);
  font-size: 11px;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.hg-extra-reserve {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.78);
  font-size: 11px;
  cursor: pointer;
}

.hg-extra-reserve.is-active {
  border-color: color-mix(in srgb, var(--accent, #8ab4ff) 55%, transparent);
  background: color-mix(in srgb, var(--accent, #8ab4ff) 20%, transparent);
  color: color-mix(in srgb, var(--accent, #8ab4ff) 55%, #fff);
}

.hg-review-summary {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
}

.hg-review-score {
  color: #ffd166;
  font-size: 24px;
  font-weight: 700;
  line-height: 1;
}

.hg-review-summary-text {
  color: rgba(255, 255, 255, 0.58);
  font-size: 12px;
}

.hg-review-row {
  padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.045);
}

.hg-review-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.hg-review-avatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.82);
  font-size: 11px;
  font-weight: 600;
}

.hg-review-author {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.76);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-review-score-pill {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 209, 102, 0.14);
  color: #ffd166;
  font-size: 10px;
}

.hg-review-time {
  margin-left: auto;
  flex: none;
  color: rgba(255, 255, 255, 0.38);
  font-size: 10px;
}

.hg-review-text {
  margin: 8px 0 0;
  color: rgba(255, 255, 255, 0.82);
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hg-review-foot {
  margin-top: 6px;
  color: rgba(255, 255, 255, 0.4);
  font-size: 11px;
}

.hg-review-more {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px 0 2px;
}

.hg-extra-end {
  color: rgba(255, 255, 255, 0.4);
  font-size: 11px;
}
</style>
