<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// New-drama calendar, upcoming reservation board, local reservations and
// followed-drama ("追更") updates.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../components/AppIcon.vue'
import MediaCover from '../components/MediaCover.vue'
import PosterCard from '../components/PosterCard.vue'
import type {
  DiscoveryCursor,
  DiscoveryItem,
  RankItem,
} from '../api/types'
import { formatCount, formatTime } from '../format'
import { friendlyServiceError } from '../services/app-response'
import { loadDiscoveryPage } from '../services/discover'
import { loadRankPage } from '../services/rank'
import {
  addReservation,
  checkReservations,
  loadReservations,
  removeReservation,
  reservationFromRankItem,
  type ReservationEntry,
} from '../services/reservations'
import {
  followingNewCount,
  loadFollowing,
  markFollowingSeen,
  refreshFollowing,
  unfollowSeries,
  type FollowingEntry,
} from '../services/following'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

type CalendarTab = 'calendar' | 'upcoming' | 'reserved' | 'following'
type CalendarGenre = 'short_play' | 'comic_series' | 'ai_series'

const vbox = getVbox()
const props = withDefaults(defineProps<{ initialTab?: string }>(), { initialTab: '' })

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
const calendarReady = computed(() => !!http && caps.crypto)

function normalizeTab(raw: string): CalendarTab {
  const value = raw.trim().toLowerCase()
  if (value === 'upcoming' || value === 'subscribe' || value === 'reserve') return 'upcoming'
  if (value === 'reserved' || value === 'reservations' || value === 'mine') return 'reserved'
  if (value === 'following' || value === 'follow') return 'following'
  return 'calendar'
}

const activeTab = ref<CalendarTab>(normalizeTab(props.initialTab))
const GENRES: Array<{ key: CalendarGenre; label: string }> = [
  { key: 'short_play', label: '真人剧' },
  { key: 'comic_series', label: '漫剧' },
  { key: 'ai_series', label: 'AI剧' },
]

const calendarGenre = ref<CalendarGenre>('short_play')
const calendarItems = ref<DiscoveryItem[]>([])
const calendarCursor = ref<DiscoveryCursor | null>(null)
const calendarLoading = ref(false)
const calendarMore = ref(false)
const calendarLoaded = ref(false)
const calendarError = ref('')
const calendarMoreError = ref('')
let calendarToken = 0

const upcomingItems = ref<RankItem[]>([])
const upcomingPage = ref(0)
const upcomingTotalPages = ref(0)
const upcomingLoading = ref(false)
const upcomingMore = ref(false)
const upcomingLoaded = ref(false)
const upcomingError = ref('')
const upcomingMoreError = ref('')
let upcomingToken = 0

const reservedIds = ref<Set<string>>(new Set())
const reservations = ref<ReservationEntry[]>([])
const reservedChecking = ref(false)
const reservedNotice = ref('')
let reservationsChecked = false

const following = ref<FollowingEntry[]>([])
const followingLoading = ref(false)
const followingRefreshing = ref(false)
const followingError = ref('')
const followingNotice = ref('')

const calendarScrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)
const upcomingScrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)
let disposed = false

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failures must never break the page.
  }
}

function openPlay(id: string): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/home?play=${encodeURIComponent(id)}`
  }
}

function openSearch(title: string): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/search?q=${encodeURIComponent(title)}`
  }
}

async function loadReservationState(checkOnline = false): Promise<void> {
  try {
    if (checkOnline && http && !reservedChecking.value) {
      reservedChecking.value = true
      reservationsChecked = true
      const result = await checkReservations(http, Date.now())
      if (disposed) return
      reservations.value = result.entries
      reservedIds.value = new Set(result.entries.map((entry) => entry.id))
      if (result.newlyOnline.length) {
        reservedNotice.value = `有 ${result.newlyOnline.length} 部预约短剧已上线`
        toast(reservedNotice.value, 'success')
      }
      return
    }
    const list = await loadReservations()
    if (disposed) return
    reservations.value = list
    reservedIds.value = new Set(list.map((entry) => entry.id))
  } catch {
    // Local storage failure is non-fatal; the page still shows remote lists.
  } finally {
    if (!disposed) reservedChecking.value = false
  }
}

async function loadCalendar(reset = true): Promise<void> {
  const client = http
  if (!client || !caps.crypto) {
    calendarError.value = '当前 VBox 缺少网络或加密能力，无法加载新剧日历。'
    calendarLoaded.value = true
    return
  }
  if (!reset && (calendarLoading.value || calendarMore.value)) return
  if (!reset && !calendarCursor.value) return
  const token = reset ? ++calendarToken : calendarToken
  if (reset) {
    calendarLoading.value = true
    calendarLoaded.value = false
    calendarItems.value = []
    calendarCursor.value = null
    calendarError.value = ''
    calendarMoreError.value = ''
  } else {
    calendarMore.value = true
    calendarMoreError.value = ''
  }
  try {
    const result = await loadDiscoveryPage(
      client,
      {
        genre: calendarGenre.value,
        online_time: 'days_14',
        sort: 'online_time',
      },
      reset ? null : calendarCursor.value,
      Date.now(),
      [],
    )
    if (disposed || token !== calendarToken) return
    if (reset) {
      calendarItems.value = result.page.items
    } else {
      const seen = new Set(calendarItems.value.map((item) => item.id))
      for (const item of result.page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        calendarItems.value.push(item)
      }
    }
    calendarCursor.value = result.next
    calendarLoaded.value = true
  } catch (failure) {
    if (disposed || token !== calendarToken) return
    if (reset) calendarError.value = friendlyServiceError(failure, '新剧日历加载失败，请稍后重试。')
    else calendarMoreError.value = friendlyServiceError(failure, '加载更多失败，请稍后重试。')
    calendarLoaded.value = true
  } finally {
    if (!disposed && token === calendarToken) {
      calendarLoading.value = false
      calendarMore.value = false
    }
  }
}

async function loadUpcoming(reset = true): Promise<void> {
  const client = http
  if (!client) return
  if (!reset && (upcomingLoading.value || upcomingMore.value)) return
  const token = reset ? ++upcomingToken : upcomingToken
  if (reset) {
    upcomingLoading.value = true
    upcomingLoaded.value = false
    upcomingItems.value = []
    upcomingPage.value = 0
    upcomingTotalPages.value = 0
    upcomingError.value = ''
    upcomingMoreError.value = ''
  } else {
    if (upcomingPage.value >= upcomingTotalPages.value) return
    upcomingMore.value = true
    upcomingMoreError.value = ''
  }
  try {
    const result = await loadRankPage(client, 'subscribe', reset ? 1 : upcomingPage.value + 1)
    if (disposed || token !== upcomingToken) return
    if (reset) {
      upcomingItems.value = result.items
    } else {
      const seen = new Set(upcomingItems.value.map((item) => item.id))
      for (const item of result.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        upcomingItems.value.push(item)
      }
    }
    upcomingPage.value = result.page
    upcomingTotalPages.value = result.totalPages
    upcomingLoaded.value = true
  } catch (failure) {
    if (disposed || token !== upcomingToken) return
    if (reset) upcomingError.value = friendlyServiceError(failure, '待播预约榜加载失败，请稍后重试。')
    else upcomingMoreError.value = friendlyServiceError(failure, '加载更多失败，请稍后重试。')
    upcomingLoaded.value = true
  } finally {
    if (!disposed && token === upcomingToken) {
      upcomingLoading.value = false
      upcomingMore.value = false
    }
  }
}

async function loadFollowingLocal(): Promise<void> {
  if (followingLoading.value) return
  followingLoading.value = true
  followingError.value = ''
  try {
    const list = await loadFollowing()
    if (!disposed) following.value = list
  } finally {
    if (!disposed) followingLoading.value = false
  }
}

async function refreshFollowingList(showToast = true): Promise<void> {
  if (!http || followingRefreshing.value) return
  await loadFollowingLocal()
  if (!following.value.length) return
  followingRefreshing.value = true
  followingError.value = ''
  try {
    const result = await refreshFollowing(http, Date.now())
    if (disposed) return
    following.value = result.entries
    if (result.updatedIds.length) {
      followingNotice.value = `有 ${result.updatedIds.length} 部追更短剧更新了`
      if (showToast) toast(followingNotice.value, 'success')
    } else if (showToast) {
      followingNotice.value = ''
    }
  } catch (failure) {
    if (!disposed) {
      followingError.value = friendlyServiceError(failure, '检查追更更新失败，请稍后重试。')
    }
  } finally {
    if (!disposed) followingRefreshing.value = false
  }
}

function switchTab(tab: CalendarTab): void {
  activeTab.value = tab
  if (tab === 'calendar' && !calendarLoaded.value && !calendarLoading.value) void loadCalendar(true)
  if (tab === 'upcoming' && !upcomingLoaded.value && !upcomingLoading.value) void loadUpcoming(true)
  if (tab === 'reserved' && !reservationsChecked) void loadReservationState(true)
  if (tab === 'following') void refreshFollowingList(true)
}

function chooseCalendarGenre(genre: CalendarGenre): void {
  if (calendarGenre.value === genre) return
  calendarGenre.value = genre
  void loadCalendar(true)
}

function openCalendarItem(item: DiscoveryItem): void {
  openPlay(item.id)
}

function openUpcoming(item: RankItem): void {
  if (item.reservationOnly) openSearch(item.title)
  else openPlay(item.id)
}

async function toggleUpcomingReservation(item: RankItem): Promise<void> {
  if (reservedIds.value.has(item.id)) {
    const list = await removeReservation(item.id)
    if (disposed) return
    reservations.value = list
    reservedIds.value = new Set(list.map((entry) => entry.id))
    toast('已取消预约', 'info')
    return
  }
  const entry = reservationFromRankItem(item, Date.now())
  if (!entry) {
    toast('该作品暂不可预约', 'warning')
    return
  }
  const list = await addReservation(entry, Date.now())
  if (disposed) return
  reservations.value = list
  reservedIds.value = new Set(list.map((entry) => entry.id))
  toast('已加入我的预约', 'success')
}

async function openReservation(entry: ReservationEntry): Promise<void> {
  if (entry.online || entry.episodeCount > 0) {
    openPlay(entry.id)
  } else {
    // A locally reserved upcoming entry may need detail refresh first.
    try {
      const result = await checkReservations(http, Date.now())
      if (disposed) return
      reservations.value = result.entries
      reservedIds.value = new Set(result.entries.map((row) => row.id))
      const latest = result.entries.find((row) => row.id === entry.id)
      if (latest?.online) {
        openPlay(latest.id)
        return
      }
    } catch {
      // Fall through to searching the title.
    }
    openSearch(entry.title)
  }
}

async function cancelReservation(entry: ReservationEntry): Promise<void> {
  const host = vbox
  if (host?.ui?.confirm) {
    try {
      const confirmed = await host.ui.confirm({
        title: '取消预约',
        message: `确定要取消预约《${entry.title}》吗？`,
        confirmText: '取消预约',
        cancelText: '保留',
        danger: true,
      })
      if (!confirmed) return
    } catch {
      // Open confirm failure: keep the reservation.
      return
    }
  }
  const list = await removeReservation(entry.id)
  if (disposed) return
  reservations.value = list
  reservedIds.value = new Set(list.map((row) => row.id))
  toast('已取消预约', 'success')
}

function openFollowing(entry: FollowingEntry): void {
  openPlay(entry.seriesId)
}

async function markSeen(entry: FollowingEntry): Promise<void> {
  const list = await markFollowingSeen(entry.seriesId, entry.latestCount)
  if (disposed) return
  following.value = list
  followingNotice.value = ''
  toast('已标记为看过最新一集', 'success')
}

async function removeFollowing(entry: FollowingEntry): Promise<void> {
  const list = await unfollowSeries(entry.seriesId)
  if (disposed) return
  following.value = list
  toast('已取消追更', 'info')
}

function upcomingSubtitle(item: RankItem): string {
  return [item.expectedPublishText, item.subscribeText].filter(Boolean).join(' · ') || '待上线'
}

function calendarSubtitle(item: DiscoveryItem): string {
  const bits: string[] = []
  if (item.episodeCount > 0) bits.push(`全 ${item.episodeCount} 集`)
  if (item.playCount > 0) bits.push(`播放 ${formatCount(item.playCount)}`)
  return bits.join(' · ') || '红果短剧'
}

function onCalendarScroll(): void {
  if (calendarLoading.value || calendarMore.value || !calendarCursor.value || calendarError.value || calendarMoreError.value) return
  const wrap = calendarScrollRef.value?.wrapRef
  if (!wrap) return
  if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 240) void loadCalendar(false)
}

function onUpcomingScroll(): void {
  if (
    upcomingLoading.value ||
    upcomingMore.value ||
    !upcomingLoaded.value ||
    upcomingError.value ||
    upcomingMoreError.value ||
    upcomingPage.value >= upcomingTotalPages.value
  ) {
    return
  }
  const wrap = upcomingScrollRef.value?.wrapRef
  if (!wrap) return
  if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 240) void loadUpcoming(false)
}

watch(
  () => props.initialTab,
  (next) => {
    const tab = normalizeTab(next)
    if (tab !== activeTab.value) switchTab(tab)
  },
)

onMounted(() => {
  void loadReservationState(true)
  if (activeTab.value === 'calendar') void loadCalendar(true)
  else if (activeTab.value === 'upcoming') void loadUpcoming(true)
  else if (activeTab.value === 'following') void refreshFollowingList(true)
  else void loadFollowingLocal()
})

onBeforeUnmount(() => {
  disposed = true
  calendarToken += 1
  upcomingToken += 1
})
</script>

<template>
  <section class="hg-calendar-page" aria-label="新剧日历与预约">
    <div v-if="!ready" class="hg-calendar-gate vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="alert" :size="24" />
      </span>
      <h2 class="vbox-empty__title">缺少网络能力</h2>
      <p class="vbox-empty__desc">新剧日历与待播预约榜依赖宿主 net 请求红果接口。</p>
    </div>

    <template v-else>
      <div class="hg-calendar-tabs" role="tablist" aria-label="新剧日历分类">
        <button
          type="button"
          role="tab"
          class="hg-calendar-tab"
          :class="{ 'is-active': activeTab === 'calendar' }"
          :aria-selected="activeTab === 'calendar'"
          @click="switchTab('calendar')"
        >
          新剧日历
        </button>
        <button
          type="button"
          role="tab"
          class="hg-calendar-tab"
          :class="{ 'is-active': activeTab === 'upcoming' }"
          :aria-selected="activeTab === 'upcoming'"
          @click="switchTab('upcoming')"
        >
          预约榜
        </button>
        <button
          type="button"
          role="tab"
          class="hg-calendar-tab"
          :class="{ 'is-active': activeTab === 'reserved' }"
          :aria-selected="activeTab === 'reserved'"
          @click="switchTab('reserved')"
        >
          我的预约
          <span v-if="reservations.length" class="hg-calendar-count">{{ reservations.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="hg-calendar-tab"
          :class="{ 'is-active': activeTab === 'following' }"
          :aria-selected="activeTab === 'following'"
          @click="switchTab('following')"
        >
          我的追更
          <span v-if="following.length" class="hg-calendar-count">{{ following.length }}</span>
        </button>
      </div>

      <template v-if="activeTab === 'calendar'">
        <div class="hg-calendar-toolbar">
          <div class="hg-calendar-genres" role="tablist" aria-label="新剧体裁">
            <button
              v-for="genre in GENRES"
              :key="genre.key"
              type="button"
              role="tab"
              class="hg-calendar-genre"
              :class="{ 'is-active': calendarGenre === genre.key }"
              :aria-selected="calendarGenre === genre.key"
              @click="chooseCalendarGenre(genre.key)"
            >
              {{ genre.label }}
            </button>
          </div>
          <button
            type="button"
            class="vbox-icon-btn vbox-icon-btn--soft"
            :disabled="calendarLoading"
            aria-label="刷新新剧日历"
            title="刷新"
            @click="loadCalendar(true)"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': calendarLoading }" />
          </button>
        </div>
        <p class="hg-calendar-hint">近 14 天上新短剧，按最新上架排序；继续下滑加载更多。</p>
        <ElScrollbar ref="calendarScrollRef" class="hg-calendar-scroll" @scroll="onCalendarScroll">
          <div class="hg-calendar-body">
            <div v-if="!calendarReady" class="hg-calendar-state vbox-empty vbox-empty--plain" role="alert">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="alert" :size="24" />
              </span>
              <h2 class="vbox-empty__title">缺少加密能力</h2>
              <p class="vbox-empty__desc">新剧日历请求需要 vbox.crypto 签名。</p>
            </div>
            <div v-else-if="calendarLoading" class="vbox-poster-grid" aria-busy="true">
              <div v-for="n in 9" :key="n" class="vbox-poster-skeleton">
                <div class="vbox-poster-skeleton__cover"></div>
                <div class="vbox-poster-skeleton__line"></div>
                <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
              </div>
            </div>
            <div v-else-if="calendarError" class="hg-calendar-state vbox-empty vbox-empty--plain" role="alert">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="alert" :size="24" />
              </span>
              <h2 class="vbox-empty__title">新剧日历加载失败</h2>
              <p class="vbox-empty__desc">{{ calendarError }}</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="loadCalendar(true)">重试</button>
              </div>
            </div>
            <div v-else-if="calendarLoaded && !calendarItems.length" class="hg-calendar-state vbox-empty vbox-empty--plain">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="calendar" :size="24" />
              </span>
              <h2 class="vbox-empty__title">近 14 天暂无新剧数据</h2>
              <p class="vbox-empty__desc">可以切换体裁或稍后刷新。</p>
            </div>
            <template v-else-if="calendarItems.length">
              <div class="vbox-poster-grid">
                <PosterCard
                  v-for="item in calendarItems"
                  :key="item.id"
                  :title="item.title"
                  :cover="item.cover"
                  :badge="item.badge ? { text: item.badge } : null"
                  :subtitle="calendarSubtitle(item)"
                  :description="item.description || item.tags.join(' · ') || '点击播放'"
                  :aria-label="`播放 ${item.title}`"
                  @open="openCalendarItem(item)"
                >
                  <template #actions>
                    <button
                      type="button"
                      class="vbox-poster-card__action"
                      :aria-label="`播放 ${item.title}`"
                      @click.stop="openCalendarItem(item)"
                    >
                      <AppIcon name="play" :size="15" filled />
                    </button>
                  </template>
                </PosterCard>
              </div>
              <div class="hg-calendar-footer">
                <p v-if="calendarMoreError" class="hg-calendar-error">{{ calendarMoreError }}</p>
                <p v-else-if="calendarMore" class="hg-calendar-hint">正在加载下一页…</p>
                <button
                  v-else-if="calendarCursor"
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  @click="loadCalendar(false)"
                >
                  加载更多
                </button>
                <p v-else class="hg-calendar-hint">已经到底了</p>
              </div>
            </template>
          </div>
        </ElScrollbar>
      </template>

      <template v-else-if="activeTab === 'upcoming'">
        <div class="hg-calendar-toolbar">
          <p class="hg-calendar-hint">
            红果官方预约榜；<button type="button" class="hg-text-btn" @click="openSearch('预约榜')">搜索预约剧</button>
          </p>
          <button
            type="button"
            class="vbox-icon-btn vbox-icon-btn--soft"
            :disabled="upcomingLoading"
            aria-label="刷新预约榜"
            title="刷新"
            @click="loadUpcoming(true)"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': upcomingLoading }" />
          </button>
        </div>
        <ElScrollbar ref="upcomingScrollRef" class="hg-calendar-scroll" @scroll="onUpcomingScroll">
          <div class="hg-calendar-body">
            <div v-if="upcomingLoading" class="vbox-poster-grid" aria-busy="true">
              <div v-for="n in 9" :key="n" class="vbox-poster-skeleton">
                <div class="vbox-poster-skeleton__cover"></div>
                <div class="vbox-poster-skeleton__line"></div>
                <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
              </div>
            </div>
            <div v-else-if="upcomingError" class="hg-calendar-state vbox-empty vbox-empty--plain" role="alert">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="alert" :size="24" />
              </span>
              <h2 class="vbox-empty__title">预约榜加载失败</h2>
              <p class="vbox-empty__desc">{{ upcomingError }}</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="loadUpcoming(true)">重试</button>
              </div>
            </div>
            <div v-else-if="upcomingLoaded && !upcomingItems.length" class="hg-calendar-state vbox-empty vbox-empty--plain">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="star" :size="24" />
              </span>
              <h2 class="vbox-empty__title">暂无待播预约剧</h2>
              <p class="vbox-empty__desc">稍后刷新预约榜查看新剧。</p>
            </div>
            <template v-else-if="upcomingItems.length">
              <div class="vbox-poster-grid">
                <PosterCard
                  v-for="item in upcomingItems"
                  :key="item.id"
                  :title="item.title"
                  :cover="item.cover"
                  :badge="{ text: reservedIds.has(item.id) ? '已预约' : '待播' }"
                  :subtitle="upcomingSubtitle(item)"
                  :description="item.tags.join(' · ') || item.description || '待上线'"
                  :aria-label="`搜索 ${item.title}`"
                  @open="openUpcoming(item)"
                >
                  <template #actions>
                    <button
                      type="button"
                      class="vbox-poster-card__action"
                      :class="{ 'is-active': reservedIds.has(item.id) }"
                      :aria-label="reservedIds.has(item.id) ? `取消预约 ${item.title}` : `预约 ${item.title}`"
                      :title="reservedIds.has(item.id) ? '已预约，点击取消' : '预约'"
                      @click.stop="toggleUpcomingReservation(item)"
                    >
                      <AppIcon :name="reservedIds.has(item.id) ? 'check' : 'star'" :size="15" />
                    </button>
                  </template>
                </PosterCard>
              </div>
              <div class="hg-calendar-footer">
                <p v-if="upcomingMoreError" class="hg-calendar-error">{{ upcomingMoreError }}</p>
                <p v-else-if="upcomingMore" class="hg-calendar-hint">正在加载下一页…</p>
                <button
                  v-else-if="upcomingPage < upcomingTotalPages"
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  @click="loadUpcoming(false)"
                >
                  加载更多
                </button>
                <p v-else class="hg-calendar-hint">已经到底了</p>
              </div>
            </template>
          </div>
        </ElScrollbar>
      </template>

      <template v-else-if="activeTab === 'reserved'">
        <div class="hg-calendar-toolbar">
          <p class="hg-calendar-hint">
            {{ reservedNotice || '本机预约保存在 VBox 中，打开本页时会检查是否上线。' }}
          </p>
          <button
            type="button"
            class="vbox-icon-btn vbox-icon-btn--soft"
            :disabled="reservedChecking"
            aria-label="检查预约上线"
            title="检查上线"
            @click="loadReservationState(true)"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': reservedChecking }" />
          </button>
        </div>
        <ElScrollbar class="hg-calendar-scroll">
          <div class="hg-calendar-body">
            <div v-if="reservedChecking" class="hg-calendar-state">
              <AppIcon name="loader" :size="20" class="hg-spin" />
              <span>正在检查预约短剧是否上线…</span>
            </div>
            <div v-else-if="!reservations.length" class="hg-calendar-state vbox-empty vbox-empty--plain">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="star" :size="24" />
              </span>
              <h2 class="vbox-empty__title">还没有预约短剧</h2>
              <p class="vbox-empty__desc">去预约榜或相关作品里预约想看的待播剧。</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="switchTab('upcoming')">
                  去预约榜
                </button>
              </div>
            </div>
            <div v-else class="hg-calendar-list">
              <div v-for="entry in reservations" :key="entry.id" class="hg-calendar-row">
                <span class="hg-calendar-cover">
                  <MediaCover :src="entry.cover" :alt="`${entry.title} 封面`" fill icon="clapperboard" />
                </span>
                <span class="hg-calendar-info">
                  <span class="hg-calendar-row-title">{{ entry.title }}</span>
                  <span class="hg-calendar-row-sub">
                    {{ entry.online ? '已上线' : entry.releaseText || '待上线' }}
                    <template v-if="entry.online && entry.episodeCount > 0"> · 全 {{ entry.episodeCount }} 集</template>
                  </span>
                </span>
                <span class="hg-calendar-row-actions">
                  <button type="button" class="vbox-btn vbox-btn--sm" @click="openReservation(entry)">
                    {{ entry.online || entry.episodeCount > 0 ? '播放' : '查看' }}
                  </button>
                  <button type="button" class="vbox-btn vbox-btn--sm" @click="cancelReservation(entry)">
                    取消
                  </button>
                </span>
              </div>
            </div>
          </div>
        </ElScrollbar>
      </template>

      <template v-else>
        <div class="hg-calendar-toolbar">
          <p class="hg-calendar-hint">
            {{ followingNotice || '追更列表保存在本机，打开本页会检查是否有新集。' }}
          </p>
          <button
            type="button"
            class="vbox-icon-btn vbox-icon-btn--soft"
            :disabled="followingRefreshing"
            aria-label="检查追更更新"
            title="检查更新"
            @click="refreshFollowingList(true)"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': followingRefreshing }" />
          </button>
        </div>
        <ElScrollbar class="hg-calendar-scroll">
          <div class="hg-calendar-body">
            <div v-if="followingLoading || followingRefreshing" class="hg-calendar-state">
              <AppIcon name="loader" :size="20" class="hg-spin" />
              <span>正在检查追更更新…</span>
            </div>
            <div v-else-if="followingError" class="hg-calendar-state is-error" role="alert">
              <span>{{ followingError }}</span>
              <button type="button" class="hg-text-btn" @click="refreshFollowingList(true)">重试</button>
            </div>
            <div v-else-if="!following.length" class="hg-calendar-state vbox-empty vbox-empty--plain">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="repeat" :size="24" />
              </span>
              <h2 class="vbox-empty__title">还没有追更短剧</h2>
              <p class="vbox-empty__desc">在播放页进入「剧集详情」点击「追更」，有新集时会在这里提示。</p>
            </div>
            <div v-else class="hg-calendar-list">
              <div v-for="entry in following" :key="entry.seriesId" class="hg-calendar-row">
                <span class="hg-calendar-cover">
                  <MediaCover :src="entry.cover" :alt="`${entry.title} 封面`" fill icon="clapperboard" />
                </span>
                <span class="hg-calendar-info">
                  <span class="hg-calendar-row-title">
                    {{ entry.title }}
                    <span v-if="followingNewCount(entry) > 0" class="hg-calendar-new">
                      新 {{ followingNewCount(entry) }} 集
                    </span>
                  </span>
                  <span class="hg-calendar-row-sub">
                    最新 {{ entry.latestCount }} 集 · 已看至 {{ entry.baseline }} 集
                    <template v-if="entry.updatedAt"> · {{ formatTime(entry.updatedAt) }}</template>
                  </span>
                </span>
                <span class="hg-calendar-row-actions">
                  <button type="button" class="vbox-btn vbox-btn--sm" @click="openFollowing(entry)">
                    继续观看
                  </button>
                  <button
                    v-if="followingNewCount(entry) > 0"
                    type="button"
                    class="vbox-btn vbox-btn--sm"
                    @click="markSeen(entry)"
                  >
                    已看最新
                  </button>
                  <button type="button" class="vbox-btn vbox-btn--sm" @click="removeFollowing(entry)">
                    取消
                  </button>
                </span>
              </div>
            </div>
          </div>
        </ElScrollbar>
      </template>
    </template>
  </section>
</template>

<style scoped>
.hg-calendar-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
  height: 100%;
  width: 100%;
}

.hg-calendar-gate {
  flex: 1;
  justify-content: center;
}

.hg-calendar-tabs {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 6px;
}

.hg-calendar-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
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
}

.hg-calendar-tab.is-active {
  border-color: transparent;
  background: var(--accent, #fff);
  color: var(--text-on-accent, #0b0f17);
}

.hg-calendar-count {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 18%, transparent);
  font-size: 11px;
  line-height: 1;
}

.hg-calendar-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 30px;
}

.hg-calendar-genres {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-pill, 999px);
  background: var(--surface-2, rgba(255, 255, 255, 0.04));
}

.hg-calendar-genre {
  height: 26px;
  padding: 0 11px;
  border: 0;
  border-radius: var(--radius-pill, 999px);
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.hg-calendar-genre.is-active {
  background: var(--accent, #fff);
  color: var(--text-on-accent, #0b0f17);
}

.hg-calendar-hint {
  margin: 0;
  flex: 1;
  min-width: 0;
  color: var(--text-muted);
  font-size: var(--fs-meta, 12px);
  line-height: 1.4;
}

.hg-calendar-scroll {
  flex: 1 1 auto;
  min-height: 0;
}

.hg-calendar-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 100%;
  padding-bottom: var(--space-4);
}

.hg-calendar-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 12px;
  color: var(--text-muted);
  font-size: 12px;
}

.hg-calendar-state.is-error {
  color: var(--danger, #ff6b6b);
  flex-direction: row;
  flex-wrap: wrap;
}

.hg-calendar-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

.hg-calendar-error {
  margin: 0;
  color: var(--danger, #ff6b6b);
  font-size: var(--fs-meta, 12px);
}

.hg-calendar-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.hg-calendar-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg, 12px);
  background: var(--surface-card, var(--surface-2));
}

.hg-calendar-cover {
  display: block;
  flex: none;
  width: 44px;
  height: 60px;
  overflow: hidden;
  border-radius: 6px;
  background: var(--surface-inset);
}

.hg-calendar-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.hg-calendar-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-calendar-row-sub {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-calendar-new {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  font-size: 10px;
  font-weight: 700;
}

.hg-calendar-row-actions {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

@media (max-width: 560px) {
  .hg-calendar-row {
    flex-wrap: wrap;
  }

  .hg-calendar-row-actions {
    width: 100%;
    justify-content: flex-start;
    padding-left: 54px;
  }
}
</style>
