<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Detail extras sheet: related works / seasons, series reviews composer,
// likes, replies, deletion and creator follow actions.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import { formatReviewAuthor, formatReviewTime } from '../api/reviews'
import type {
  RelatedWorkItem,
  SeriesReviewItem,
  SeriesReviewPage,
  SeriesReviewReply,
} from '../api/types'
import { isAuthExpiredError, loadProfile } from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { setCloudReservation } from '../services/cloud-reservations'
import { loadFollowedUserIds, setUserFollowed } from '../services/follow'
import { loadRelatedWorks } from '../services/related'
import {
  addReservation,
  loadReservations,
  removeReservation,
} from '../services/reservations'
import {
  deleteSeriesReview,
  loadSeriesReviewReplies,
  loadSeriesReviews,
  publishSeriesReview,
  replyToSeriesReview,
  setSeriesReviewLike,
} from '../services/reviews'
import type { HttpFn } from '../protocol/types'

const props = withDefaults(
  defineProps<{
    open: boolean
    tab?: 'related' | 'reviews'
    http: HttpFn | null
    loggedIn?: boolean
    seriesId: string
    seriesTitle?: string
  }>(),
  { tab: 'related', seriesTitle: '', loggedIn: false },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-related', item: RelatedWorkItem): void
  (e: 'need-login'): void
}>()

const activeTab = ref<'related' | 'reviews'>('related')

const relatedItems = ref<RelatedWorkItem[]>([])
const relatedLoading = ref(false)
const relatedLoaded = ref(false)
const relatedError = ref('')
const relatedSeriesId = ref('')
const reservedIds = ref<Set<string>>(new Set())
let relatedToken = 0

const seasonItems = computed(() =>
  relatedItems.value
    .filter((item) => item.seasonNumber > 0)
    .slice()
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.title.localeCompare(b.title, 'zh-Hans-CN')),
)

const relatedGroups = computed(() => {
  const seasons: RelatedWorkItem[] = []
  const sameIp: RelatedWorkItem[] = []
  const upcoming: RelatedWorkItem[] = []
  const other: RelatedWorkItem[] = []
  for (const item of relatedItems.value) {
    if (item.seasonNumber > 0 || /第\s*[0-9一二三四五六七八九十两]+\s*[季部]/.test(item.season)) {
      seasons.push(item)
    } else if (/同\s*IP/i.test(item.season) || item.tags.some((tag) => /同\s*IP/i.test(tag))) {
      sameIp.push(item)
    } else if (item.upcoming) {
      upcoming.push(item)
    } else {
      other.push(item)
    }
  }
  seasons.sort((a, b) => a.seasonNumber - b.seasonNumber || a.title.localeCompare(b.title, 'zh-Hans-CN'))
  return [
    { key: 'seasons', label: '其他季', items: seasons },
    { key: 'same-ip', label: '同IP作品', items: sameIp },
    { key: 'upcoming', label: '待上线', items: upcoming },
    { key: 'other', label: '相关推荐', items: other },
  ].filter((group) => group.items.length > 0)
})

const reviewItems = ref<SeriesReviewItem[]>([])
const reviewSummary = ref<SeriesReviewPage | null>(null)
const reviewLoading = ref(false)
const reviewLoadingMore = ref(false)
const reviewLoaded = ref(false)
const reviewError = ref('')
const reviewSeriesId = ref('')
let reviewToken = 0

const reviewText = ref('')
const reviewScore = ref(0)
const reviewPublishing = ref(false)
const reviewComposerError = ref('')
const reviewLikeBusyId = ref('')
const reviewDeleteBusyId = ref('')
const followBusyUserId = ref('')
const viewerId = ref('')
const followedUserIds = ref<Set<string>>(new Set())

const replyOpenId = ref('')
const replyText = ref('')
const replyBusy = ref(false)
const replyError = ref('')
const repliesLoadingId = ref('')
const repliesByReview = ref<Record<string, SeriesReviewReply[]>>({})
const replyCursorByReview = ref<Record<string, string>>({})
const replyHasMoreByReview = ref<Record<string, boolean>>({})

let disposed = false

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failure must never break the sheet.
  }
}

function requireLogin(): boolean {
  if (props.loggedIn) return true
  emit('need-login')
  return false
}

function errorText(failure: unknown, fallback: string): string {
  if (isAuthExpiredError(failure)) return '登录状态已失效，请重新登录'
  return friendlyServiceError(failure, fallback)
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

async function loadFollowState(): Promise<void> {
  try {
    const ids = await loadFollowedUserIds()
    if (!disposed) followedUserIds.value = ids
  } catch {
    // Local follow cache failure only affects button labels.
  }
}

async function loadViewerId(): Promise<void> {
  if (viewerId.value || !props.loggedIn || !props.http) return
  try {
    const profile = await loadProfile(props.http)
    if (!disposed) viewerId.value = String(profile.id || '').trim()
  } catch {
    // Delete menu falls back to hidden when the viewer id is unknown.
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

function resetReviewInteraction(): void {
  reviewText.value = ''
  reviewScore.value = 0
  reviewPublishing.value = false
  reviewComposerError.value = ''
  reviewLikeBusyId.value = ''
  reviewDeleteBusyId.value = ''
  followBusyUserId.value = ''
  replyOpenId.value = ''
  replyText.value = ''
  replyBusy.value = false
  replyError.value = ''
  repliesLoadingId.value = ''
  repliesByReview.value = {}
  replyCursorByReview.value = {}
  replyHasMoreByReview.value = {}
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
    resetReviewInteraction()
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
  resetReviewInteraction()
}

function activate(): void {
  if (!props.open) return
  const id = props.seriesId
  if (!id) return
  void loadReservedIds()
  void loadFollowState()
  void loadViewerId()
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

async function syncCloudReserve(seriesId: string, reserve: boolean): Promise<boolean> {
  if (!props.loggedIn || !props.http) return true
  try {
    await setCloudReservation(props.http, seriesId, reserve, Date.now())
    return true
  } catch (failure) {
    if (!disposed) {
      toast(`云端预约未同步：${errorText(failure, '请稍后重试')}`, 'warning')
    }
    return false
  }
}

async function toggleReserve(item: RelatedWorkItem): Promise<void> {
  const adding = !reservedIds.value.has(item.id)
  const cloudOk = await syncCloudReserve(item.id, adding)
  if (disposed) return
  const next = new Set(reservedIds.value)
  if (adding) {
    await addReservation({
      id: item.id,
      title: item.title,
      cover: item.cover,
      description: item.description,
      episodeCount: 0,
      releaseText: item.badge || '待上线',
    })
    next.add(item.id)
    toast(
      cloudOk
        ? props.loggedIn
          ? '已加入预约并同步账号'
          : '已加入我的预约'
        : '已加入本机预约（云端未同步）',
      cloudOk ? 'success' : 'warning',
    )
  } else {
    await removeReservation(item.id)
    next.delete(item.id)
    toast(cloudOk ? '已取消预约' : '已取消本机预约', 'info')
  }
  if (!disposed) reservedIds.value = next
}

function chooseSeason(item: RelatedWorkItem): void {
  if (item.upcoming) void toggleReserve(item)
  else openRelated(item)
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

function isOwnReview(review: SeriesReviewItem): boolean {
  return !!viewerId.value && !!review.authorId && review.authorId === viewerId.value
}

async function submitReview(): Promise<void> {
  if (!requireLogin()) return
  const client = props.http
  const id = props.seriesId
  if (!client || !id || reviewPublishing.value) return
  const body = reviewText.value.trim()
  if (!body) {
    reviewComposerError.value = '请输入剧评内容'
    return
  }
  if (Array.from(body).length > 2000) {
    reviewComposerError.value = '剧评内容最多 2000 字'
    return
  }
  reviewPublishing.value = true
  reviewComposerError.value = ''
  try {
    await publishSeriesReview(client, id, body, reviewScore.value > 0 ? reviewScore.value : undefined, Date.now())
    if (disposed || props.seriesId !== id) return
    reviewText.value = ''
    reviewScore.value = 0
    toast('剧评已发布', 'success')
    await loadReviews(true)
  } catch (failure) {
    if (!disposed) reviewComposerError.value = errorText(failure, '发布剧评失败，请稍后重试')
  } finally {
    if (!disposed) reviewPublishing.value = false
  }
}

async function toggleReviewLike(review: SeriesReviewItem): Promise<void> {
  if (!requireLogin()) return
  const client = props.http
  const id = props.seriesId
  if (!client || !id || reviewLikeBusyId.value) return
  const nextLiked = !review.liked
  reviewLikeBusyId.value = review.id
  try {
    await setSeriesReviewLike(client, id, review.id, nextLiked, Date.now())
    if (disposed || props.seriesId !== id) return
    reviewItems.value = reviewItems.value.map((item) =>
      item.id === review.id
        ? {
            ...item,
            liked: nextLiked,
            likes: Math.max(0, item.likes + (nextLiked ? 1 : -1)),
          }
        : item,
    )
  } catch (failure) {
    if (!disposed) toast(`剧评点赞失败：${errorText(failure, '请稍后重试')}`, 'error')
  } finally {
    if (!disposed) reviewLikeBusyId.value = ''
  }
}

async function deleteReview(review: SeriesReviewItem): Promise<void> {
  if (!requireLogin()) return
  const client = props.http
  const id = props.seriesId
  if (!client || !id || reviewDeleteBusyId.value) return
  const host = window.vbox
  if (host?.ui?.confirm) {
    try {
      const ok = await host.ui.confirm({
        title: '删除剧评',
        message: '确定要删除这条剧评吗？',
        confirmText: '删除',
        cancelText: '保留',
        danger: true,
      })
      if (!ok) return
    } catch {
      return
    }
  }
  reviewDeleteBusyId.value = review.id
  try {
    await deleteSeriesReview(client, review.id, Date.now())
    if (disposed || props.seriesId !== id) return
    reviewItems.value = reviewItems.value.filter((item) => item.id !== review.id)
    if (reviewSummary.value) {
      reviewSummary.value = {
        ...reviewSummary.value,
        total:
          reviewSummary.value.total !== null
            ? Math.max(0, reviewSummary.value.total - 1)
            : null,
      }
    }
    if (replyOpenId.value === review.id) replyOpenId.value = ''
    toast('剧评已删除', 'success')
  } catch (failure) {
    if (!disposed) toast(`删除剧评失败：${errorText(failure, '请稍后重试')}`, 'error')
  } finally {
    if (!disposed) reviewDeleteBusyId.value = ''
  }
}

async function loadReplies(commentId: string, reset: boolean): Promise<void> {
  const client = props.http
  const id = props.seriesId
  if (!client || !id) return
  if (!reset && (repliesLoadingId.value || !replyHasMoreByReview.value[commentId])) return
  if (reset) {
    repliesLoadingId.value = commentId
    repliesByReview.value = { ...repliesByReview.value, [commentId]: [] }
    replyCursorByReview.value = { ...replyCursorByReview.value, [commentId]: '' }
    replyHasMoreByReview.value = { ...replyHasMoreByReview.value, [commentId]: false }
    replyError.value = ''
  } else {
    if (repliesLoadingId.value) return
    repliesLoadingId.value = commentId
    replyError.value = ''
  }
  const cursor = reset ? '' : replyCursorByReview.value[commentId] || ''
  try {
    const page = await loadSeriesReviewReplies(client, id, commentId, cursor, Date.now())
    if (disposed || props.seriesId !== id) return
    const previous = reset ? [] : repliesByReview.value[commentId] || []
    const seen = new Set(previous.map((item) => item.id))
    const merged = previous.slice()
    for (const item of page.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      merged.push(item)
    }
    repliesByReview.value = { ...repliesByReview.value, [commentId]: merged }
    replyCursorByReview.value = { ...replyCursorByReview.value, [commentId]: page.nextCursor }
    replyHasMoreByReview.value = { ...replyHasMoreByReview.value, [commentId]: page.hasMore }
  } catch (failure) {
    if (!disposed && replyOpenId.value === commentId) {
      replyError.value = errorText(failure, '回复加载失败，请稍后重试')
    }
  } finally {
    if (!disposed && repliesLoadingId.value === commentId) repliesLoadingId.value = ''
  }
}

async function toggleReplies(review: SeriesReviewItem): Promise<void> {
  if (replyOpenId.value === review.id) {
    replyOpenId.value = ''
    return
  }
  replyOpenId.value = review.id
  replyText.value = ''
  replyError.value = ''
  if (!repliesByReview.value[review.id]) await loadReplies(review.id, true)
}

async function submitReply(review: SeriesReviewItem): Promise<void> {
  if (!requireLogin()) return
  const client = props.http
  const id = props.seriesId
  if (!client || !id || replyBusy.value) return
  const body = replyText.value.trim()
  if (!body) {
    replyError.value = '请输入回复内容'
    return
  }
  if (Array.from(body).length > 2000) {
    replyError.value = '回复内容最多 2000 字'
    return
  }
  replyBusy.value = true
  replyError.value = ''
  try {
    await replyToSeriesReview(client, id, review.id, body, Date.now())
    if (disposed || props.seriesId !== id) return
    replyText.value = ''
    reviewItems.value = reviewItems.value.map((item) =>
      item.id === review.id ? { ...item, replyCount: item.replyCount + 1 } : item,
    )
    toast('回复已发布', 'success')
    await loadReplies(review.id, true)
  } catch (failure) {
    if (!disposed) replyError.value = errorText(failure, '回复剧评失败，请稍后重试')
  } finally {
    if (!disposed) replyBusy.value = false
  }
}

async function toggleFollowAuthor(review: SeriesReviewItem): Promise<void> {
  const authorId = review.authorId
  if (!authorId) return
  if (!requireLogin()) return
  const client = props.http
  if (!client || followBusyUserId.value) return
  const next = !followedUserIds.value.has(authorId)
  followBusyUserId.value = authorId
  try {
    await setUserFollowed(client, authorId, next, Date.now())
    if (disposed) return
    const ids = new Set(followedUserIds.value)
    if (next) ids.add(authorId)
    else ids.delete(authorId)
    followedUserIds.value = ids
    toast(next ? '已关注创作者' : '已取消关注', 'success')
  } catch (failure) {
    if (!disposed) toast(`关注操作失败：${errorText(failure, '请稍后重试')}`, 'error')
  } finally {
    if (!disposed) followBusyUserId.value = ''
  }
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
              <div v-if="seasonItems.length" class="hg-extra-seasons" role="group" aria-label="选择季数">
                <span class="hg-extra-seasons-label">切换季</span>
                <button
                  v-for="item in seasonItems"
                  :key="`season-${item.id}`"
                  type="button"
                  class="hg-extra-season-pill"
                  :class="{ 'is-upcoming': item.upcoming }"
                  :title="item.title"
                  @click="chooseSeason(item)"
                >
                  {{ item.season || `第${item.seasonNumber}季` }}
                  <small v-if="item.upcoming">待上线</small>
                </button>
              </div>
              <section
                v-for="group in relatedGroups"
                :key="group.key"
                class="hg-extra-group"
                :aria-label="group.label"
              >
                <h3 class="hg-extra-group-title">
                  {{ group.label }}
                  <small>{{ group.items.length }}</small>
                </h3>
                <div
                  v-for="item in group.items"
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
                    <AppIcon
                      :name="reservedIds.has(item.id) ? 'check' : 'star'"
                      :size="13"
                      :weight="reservedIds.has(item.id) ? 'line-duotone' : 'linear'"
                    />
                    {{ reservedIds.has(item.id) ? '已预约' : '预约' }}
                  </button>
                </div>
              </section>
            </template>
          </div>

          <div v-else class="hg-extra-list">
            <div v-if="reviewLoading && !reviewLoaded" class="hg-extra-state">
              <AppIcon name="loader" :size="18" class="hg-spin" />
              <span>正在读取剧评…</span>
            </div>
            <div
              v-else-if="reviewError && !reviewItems.length"
              class="hg-extra-state is-error"
              role="alert"
            >
              <span>{{ reviewError }}</span>
              <button type="button" class="hg-text-btn" @click="loadReviews(true)">重试</button>
            </div>
            <template v-else>
              <form class="hg-review-composer" @submit.prevent="submitReview">
                <div class="hg-review-composer-head">
                  <span class="hg-review-composer-title">写剧评</span>
                  <select
                    v-model.number="reviewScore"
                    class="hg-review-score-select"
                    aria-label="剧评评分"
                    :disabled="reviewPublishing"
                  >
                    <option :value="0">不评分</option>
                    <option v-for="n in 10" :key="n" :value="n">{{ n }} 分</option>
                  </select>
                </div>
                <textarea
                  v-model="reviewText"
                  rows="3"
                  maxlength="2000"
                  class="hg-review-textarea"
                  :placeholder="loggedIn ? '说说你对这部剧的看法…' : '登录后发表剧评'"
                  :disabled="!loggedIn || reviewPublishing"
                  aria-label="剧评内容"
                ></textarea>
                <div class="hg-review-composer-foot">
                  <span class="hg-review-composer-count">{{ Array.from(reviewText).length }}/2000</span>
                  <span v-if="reviewComposerError" class="hg-review-composer-error" role="alert">
                    {{ reviewComposerError }}
                  </span>
                  <button type="submit" class="vbox-video-primary-btn hg-review-submit" :disabled="reviewPublishing">
                    <AppIcon name="send" :size="14" />
                    <span>{{ reviewPublishing ? '发布中…' : loggedIn ? '发布剧评' : '登录后发布' }}</span>
                  </button>
                </div>
              </form>

              <div v-if="reviewSummary" class="hg-review-summary">
                <span class="hg-review-score">
                  {{ reviewScoreText(reviewSummary.averageScore) || '暂无评分' }}
                </span>
                <span class="hg-review-summary-text">
                  {{ reviewSummary.total !== null ? `${reviewSummary.total} 条剧评` : '剧评' }}
                  <template v-if="reviewSummary.averageScore > 0">
                    · 平均 {{ reviewScoreText(reviewSummary.averageScore) }} 分
                  </template>
                </span>
              </div>

              <div v-if="reviewLoaded && !reviewItems.length" class="hg-panel-empty">
                暂无剧评，快来写下第一条吧
              </div>

              <article v-for="review in reviewItems" :key="review.id" class="hg-review-row">
                <header class="hg-review-head">
                  <span class="hg-review-avatar" aria-hidden="true">
                    <MediaCover
                      v-if="review.avatarUrl"
                      :src="review.avatarUrl"
                      :alt="`${review.author} 头像`"
                      ratio="1 / 1"
                      icon="user"
                      fill
                    />
                    <template v-else>{{ Array.from(formatReviewAuthor(review.author))[0] || '红' }}</template>
                  </span>
                  <span class="hg-review-author">{{ formatReviewAuthor(review.author) }}</span>
                  <span v-if="review.score > 0" class="hg-review-score-pill">
                    {{ reviewScoreText(review.score) }} 分
                  </span>
                  <span class="hg-review-time">{{ formatReviewTime(review.createdAt) }}</span>
                  <button
                    v-if="review.authorId && !isOwnReview(review)"
                    type="button"
                    class="hg-review-follow"
                    :class="{ 'is-active': followedUserIds.has(review.authorId) }"
                    :disabled="followBusyUserId === review.authorId"
                    @click="toggleFollowAuthor(review)"
                  >
                    {{ followedUserIds.has(review.authorId) ? '已关注' : '+ 关注' }}
                  </button>
                </header>
                <p class="hg-review-text">{{ review.text }}</p>
                <footer class="hg-review-foot">
                  <button
                    type="button"
                    class="hg-review-action"
                    :class="{ 'is-active': review.liked }"
                    :disabled="reviewLikeBusyId === review.id"
                    :aria-label="review.liked ? '取消点赞剧评' : '点赞剧评'"
                    @click="toggleReviewLike(review)"
                  >
                    <AppIcon
                      name="heart"
                      :size="13"
                      :weight="review.liked ? 'line-duotone' : 'linear'"
                    />
                    <span>{{ review.likes > 0 ? review.likes : '赞' }}</span>
                  </button>
                  <button
                    type="button"
                    class="hg-review-action"
                    :class="{ 'is-active': replyOpenId === review.id }"
                    @click="toggleReplies(review)"
                  >
                    <AppIcon
                      name="message"
                      :size="13"
                      :weight="replyOpenId === review.id ? 'line-duotone' : 'linear'"
                    />
                    <span>{{ review.replyCount > 0 ? `${review.replyCount} 回复` : '回复' }}</span>
                  </button>
                  <button
                    v-if="isOwnReview(review)"
                    type="button"
                    class="hg-review-action is-danger"
                    :disabled="reviewDeleteBusyId === review.id"
                    @click="deleteReview(review)"
                  >
                    <AppIcon name="close" :size="13" />
                    <span>删除</span>
                  </button>
                </footer>

                <div v-if="replyOpenId === review.id" class="hg-review-replies">
                  <div v-if="repliesLoadingId === review.id" class="hg-extra-state">
                    <AppIcon name="loader" :size="14" class="hg-spin" />
                    <span>正在读取回复…</span>
                  </div>
                  <div v-else-if="replyError" class="hg-extra-state is-error" role="alert">
                    <span>{{ replyError }}</span>
                  </div>
                  <template v-else>
                    <p
                      v-if="!(repliesByReview[review.id] || []).length"
                      class="hg-review-reply-empty"
                    >
                      还没有回复，来抢沙发吧
                    </p>
                    <div
                      v-for="reply in repliesByReview[review.id] || []"
                      :key="reply.id"
                      class="hg-review-reply-row"
                    >
                      <span class="hg-review-reply-author">
                        {{ formatReviewAuthor(reply.author) }}
                        <template v-if="reply.replyTo"> 回复 {{ formatReviewAuthor(reply.replyTo) }}</template>
                      </span>
                      <span class="hg-review-reply-time">{{ formatReviewTime(reply.createdAt) }}</span>
                      <p class="hg-review-reply-text">{{ reply.text }}</p>
                    </div>
                    <button
                      v-if="replyHasMoreByReview[review.id]"
                      type="button"
                      class="vbox-btn vbox-btn--sm"
                      :disabled="repliesLoadingId === review.id"
                      @click="loadReplies(review.id, false)"
                    >
                      加载更多回复
                    </button>
                  </template>
                  <form class="hg-review-reply-form" @submit.prevent="submitReply(review)">
                    <input
                      v-model="replyText"
                      type="text"
                      maxlength="2000"
                      :placeholder="loggedIn ? '回复这条剧评…' : '登录后回复'"
                      :disabled="!loggedIn || replyBusy"
                      aria-label="回复内容"
                    />
                    <button type="submit" class="vbox-btn vbox-btn--sm" :disabled="replyBusy || !loggedIn">
                      <AppIcon name="send" :size="14" />
                      <span>{{ replyBusy ? '发送中…' : '回复' }}</span>
                    </button>
                  </form>
                </div>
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
                <span v-else-if="reviewItems.length" class="hg-extra-end">已经到底了</span>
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
  height: min(72vh, 720px);
  max-height: 72vh;
}

.hg-extra-tabs {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-top: var(--space-2);
  padding: var(--space-1);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.06);
}

.hg-extra-tab {
  height: 26px;
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  font-size: var(--fs-meta);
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
  gap: var(--space-2);
  padding: calc(var(--space-1) / 2) 0 var(--space-2);
}

.hg-extra-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-3);
  color: rgba(255, 255, 255, 0.64);
  font-size: var(--fs-meta);
}

.hg-extra-state.is-error {
  color: var(--danger, #ff6b6b);
  flex-wrap: wrap;
}

.hg-extra-seasons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.035);
}

.hg-extra-seasons-label {
  color: rgba(255, 255, 255, 0.52);
  font-size: calc(var(--fs-meta) * 0.95);
  font-weight: 600;
}

.hg-extra-season-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  height: 24px;
  padding: 0 var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.82);
  font-size: calc(var(--fs-meta) * 0.95);
  cursor: pointer;
}

.hg-extra-season-pill small {
  color: rgba(255, 255, 255, 0.46);
  font-size: calc(var(--fs-meta) * 0.75);
}

.hg-extra-season-pill.is-upcoming {
  border-style: dashed;
  color: rgba(255, 255, 255, 0.66);
}

.hg-extra-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.hg-extra-group-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
  color: rgba(255, 255, 255, 0.66);
  font-size: var(--fs-meta);
  font-weight: 600;
}

.hg-extra-group-title small {
  color: rgba(255, 255, 255, 0.36);
  font-size: calc(var(--fs-meta) * 0.85);
  font-weight: 500;
}

.hg-extra-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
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
  gap: var(--space-3);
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
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.06);
}

.hg-extra-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: calc(var(--space-1) / 2);
  min-width: 0;
}

.hg-extra-title {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.9);
  font-size: var(--fs-body);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-extra-sub {
  color: rgba(255, 255, 255, 0.6);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-extra-desc {
  display: -webkit-box;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.46);
  font-size: calc(var(--fs-meta) * 0.95);
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.hg-extra-reserve {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  height: 28px;
  padding: 0 var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.78);
  font-size: calc(var(--fs-meta) * 0.95);
  cursor: pointer;
}

.hg-extra-reserve.is-active {
  border-color: color-mix(in srgb, var(--accent, #8ab4ff) 55%, transparent);
  background: color-mix(in srgb, var(--accent, #8ab4ff) 20%, transparent);
  color: color-mix(in srgb, var(--accent, #8ab4ff) 55%, #fff);
}

.hg-review-composer {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.045);
}

.hg-review-composer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.hg-review-composer-title {
  color: rgba(255, 255, 255, 0.84);
  font-size: var(--fs-meta);
  font-weight: 600;
}

.hg-review-score-select {
  height: 26px;
  padding: 0 var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-md);
  background: rgba(16, 20, 28, 0.85);
  color: rgba(255, 255, 255, 0.86);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-review-textarea {
  width: 100%;
  min-height: 64px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-lg);
  background: rgba(8, 12, 18, 0.5);
  color: rgba(255, 255, 255, 0.88);
  font-size: var(--fs-body);
  line-height: 1.5;
  resize: vertical;
  box-sizing: border-box;
}

.hg-review-textarea:disabled {
  opacity: 0.65;
}

.hg-review-composer-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  justify-content: flex-end;
}

.hg-review-composer-count {
  margin-right: auto;
  color: rgba(255, 255, 255, 0.38);
  font-size: calc(var(--fs-meta) * 0.85);
}

.hg-review-composer-error {
  color: var(--danger, #ff6b6b);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-review-submit {
  height: 36px;
  padding: 0 var(--space-3);
}

.hg-review-summary {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  padding: var(--space-3);
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.06);
}

.hg-review-score {
  color: #ffd166;
  font-size: var(--fs-display);
  font-weight: 700;
  line-height: 1;
}

.hg-review-summary-text {
  color: rgba(255, 255, 255, 0.58);
  font-size: var(--fs-meta);
}

.hg-review-row {
  padding: var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.045);
}

.hg-review-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.hg-review-avatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  overflow: hidden;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.82);
  font-size: calc(var(--fs-meta) * 0.95);
  font-weight: 600;
}

.hg-review-author {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.76);
  font-size: var(--fs-meta);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-review-score-pill {
  flex: none;
  padding: calc(var(--space-1) / 4) var(--space-2);
  border-radius: var(--radius-pill);
  background: rgba(255, 209, 102, 0.14);
  color: #ffd166;
  font-size: calc(var(--fs-meta) * 0.85);
}

.hg-review-time {
  margin-left: auto;
  flex: none;
  color: rgba(255, 255, 255, 0.38);
  font-size: calc(var(--fs-meta) * 0.85);
}

.hg-review-follow {
  flex: none;
  height: 22px;
  padding: 0 var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.78);
  font-size: calc(var(--fs-meta) * 0.85);
  cursor: pointer;
}

.hg-review-follow.is-active {
  border-color: rgba(255, 255, 255, 0.1);
  background: transparent;
  color: rgba(255, 255, 255, 0.48);
}

.hg-review-text {
  margin: var(--space-2) 0 0;
  color: rgba(255, 255, 255, 0.82);
  font-size: var(--fs-body);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hg-review-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.hg-review-action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  height: 24px;
  padding: 0 var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.055);
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta) * 0.95);
  cursor: pointer;
}

.hg-review-action.is-active {
  color: #ff7a85;
}

.hg-review-action.is-danger {
  color: rgba(255, 122, 133, 0.82);
}

.hg-review-replies {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-top: var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-lg);
  background: rgba(0, 0, 0, 0.18);
}

.hg-review-reply-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.hg-review-reply-author {
  color: rgba(255, 255, 255, 0.68);
  font-size: calc(var(--fs-meta) * 0.95);
  font-weight: 600;
}

.hg-review-reply-time {
  color: rgba(255, 255, 255, 0.32);
  font-size: calc(var(--fs-meta) * 0.85);
}

.hg-review-reply-text {
  flex-basis: 100%;
  margin: 0;
  color: rgba(255, 255, 255, 0.76);
  font-size: calc(var(--fs-meta) * 0.95);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hg-review-reply-empty {
  margin: 0;
  color: rgba(255, 255, 255, 0.4);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-review-reply-form {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: calc(var(--space-1) / 2);
}

.hg-review-reply-form input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-md);
  background: rgba(8, 12, 18, 0.5);
  color: rgba(255, 255, 255, 0.86);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-review-more {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-1) 0 calc(var(--space-1) / 2);
}

.hg-review-more .hg-extra-state {
  padding: var(--space-1) var(--space-2);
}

.hg-extra-end {
  color: rgba(255, 255, 255, 0.4);
  font-size: calc(var(--fs-meta) * 0.95);
}
</style>
