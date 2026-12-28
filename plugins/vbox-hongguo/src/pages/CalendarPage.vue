<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// New-drama date calendar, upcoming reservation board, local + cloud account
// reservations and account-scoped followed-drama ("追更") updates.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import MediaCover from '../components/MediaCover.vue'
import PosterCard from '../components/PosterCard.vue'
import PosterGridSkeleton from '../components/PosterGridSkeleton.vue'
import { scrollPageToTop, usePageNearBottom } from '../composables/usePageScroll'
import type {
  CloudReservation,
  NewReleaseCursor,
  NewReleaseItem,
  RankItem,
} from '../api/types'
import { formatTime } from '../format'
import { resolveViewer } from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import {
  cancelCloudReservation,
  loadCloudReservations,
  setCloudReservation,
} from '../services/cloud-reservations'
import { loadNewReleases } from '../services/releases'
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
  auth: !!vbox && supports('auth.login') && !!vbox?.auth,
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
const loggedIn = ref(false)
const viewerOwner = ref('guest')

/* ---------------- official new-release date calendar ---------------- */

const calendarDate = ref('')
const calendarDates = ref<string[]>([])
const calendarCurrentDate = ref('')
const calendarItems = ref<NewReleaseItem[]>([])
const calendarCursor = ref<NewReleaseCursor | null>(null)
const calendarLoading = ref(false)
const calendarMore = ref(false)
const calendarLoaded = ref(false)
const calendarError = ref('')
const calendarMoreError = ref('')
let calendarToken = 0

/* ---------------- upcoming reservation board ---------------- */

const upcomingItems = ref<RankItem[]>([])
const upcomingPage = ref(0)
const upcomingTotalPages = ref(0)
const upcomingLoading = ref(false)
const upcomingMore = ref(false)
const upcomingLoaded = ref(false)
const upcomingError = ref('')
const upcomingMoreError = ref('')
let upcomingToken = 0

/* ---------------- reservations (local + cloud account) ---------------- */

const reservations = ref<ReservationEntry[]>([])
const cloudReservations = ref<CloudReservation[]>([])
const cloudLoading = ref(false)
const cloudError = ref('')
const cloudNotice = ref('')
const reservedChecking = ref(false)
const reservedNotice = ref('')
let reservationsChecked = false

const reservedIds = computed(() => {
  const ids = new Set<string>()
  for (const entry of reservations.value) ids.add(entry.id)
  for (const entry of cloudReservations.value) {
    if (entry.seriesId) ids.add(entry.seriesId)
  }
  return ids
})

const cloudMatchedKeys = computed(() => {
  const matched = new Set<string>()
  for (const cloud of cloudReservations.value) {
    const localHit = reservations.value.some(
      (entry) => entry.id === cloud.seriesId || entry.id === cloud.itemId,
    )
    if (localHit) matched.add(cloud.key)
  }
  return matched
})

const cloudOnlyReservations = computed(() =>
  cloudReservations.value.filter((entry) => !cloudMatchedKeys.value.has(entry.key)),
)

const reservedCount = computed(
  () => reservations.value.length + cloudOnlyReservations.value.length,
)

/* ---------------- following ---------------- */

const following = ref<FollowingEntry[]>([])
const followingLoading = ref(false)
const followingRefreshing = ref(false)
const followingError = ref('')
const followingNotice = ref('')

const headerReady = ref(false)
const dateOpen = ref(false)
const calendarViewMonth = ref('')
const dateSwitchRef = ref<HTMLElement | null>(null)
const datePopoverRef = ref<HTMLElement | null>(null)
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

function errorText(failure: unknown, fallback: string): string {
  return friendlyServiceError(failure, fallback)
}

/* ---------------- new-release calendar loading ---------------- */

async function loadCalendar(reset = true, date = calendarDate.value): Promise<void> {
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
    const result = await loadNewReleases(
      client,
      reset ? date : calendarCursor.value?.date || date,
      reset ? null : calendarCursor.value,
      Date.now(),
    )
    if (disposed || token !== calendarToken) return
    if (reset) {
      calendarItems.value = result.items
      calendarDates.value = result.dates
      calendarCurrentDate.value = result.currentDate
      calendarDate.value = result.date || date
    } else {
      const seen = new Set(calendarItems.value.map((item) => item.seriesId))
      for (const item of result.items) {
        if (seen.has(item.seriesId)) continue
        seen.add(item.seriesId)
        calendarItems.value.push(item)
      }
    }
    calendarCursor.value = result.next
    calendarLoaded.value = true
  } catch (failure) {
    if (disposed || token !== calendarToken) return
    if (reset) calendarError.value = errorText(failure, '新剧日历加载失败，请稍后重试。')
    else calendarMoreError.value = errorText(failure, '加载更多失败，请稍后重试。')
    calendarLoaded.value = true
  } finally {
    if (!disposed && token === calendarToken) {
      calendarLoading.value = false
      calendarMore.value = false
    }
  }
}

function selectCalendarDate(date: string): void {
  dateOpen.value = false
  if (!date || date === calendarDate.value) return
  calendarDate.value = date
  void loadCalendar(true, date)
}

function shiftCalendarDate(date: string, delta: number): string {
  if (!/^[0-9]{8}$/.test(date)) return ''
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(4, 6))
  const day = Number(date.slice(6, 8))
  const value = new Date(year, month - 1, day)
  value.setDate(value.getDate() + delta)
  const mm = String(value.getMonth() + 1).padStart(2, '0')
  const dd = String(value.getDate()).padStart(2, '0')
  return `${value.getFullYear()}${mm}${dd}`
}

const calendarDayOptions = computed(() => {
  const centerDate = calendarDate.value
  if (!/^[0-9]{8}$/.test(centerDate)) return []
  return [-1, 0, 1]
    .map((offset) => {
      const date = shiftCalendarDate(centerDate, offset)
      return {
        date,
        center: offset === 0,
        dateLabel: calendarDateLabel(date),
        available: calendarDates.value.includes(date) || date === centerDate,
      }
    })
    .filter((item) => item.date)
})

function calendarMonthOf(date: string): string {
  return /^[0-9]{8}$/.test(date) ? date.slice(0, 6) : ''
}

const calendarViewDate = computed(
  () => calendarViewMonth.value || calendarMonthOf(calendarDate.value) || calendarMonthOf(calendarCurrentDate.value),
)

const calendarMonthTitle = computed(() => {
  const month = calendarViewDate.value
  if (!/^[0-9]{6}$/.test(month)) return ''
  return `${Number(month.slice(0, 4))}年${Number(month.slice(4, 6))}月`
})

const availableDateSet = computed(() => new Set(calendarDates.value))

const canPrevCalendarMonth = computed(() => {
  const month = calendarViewDate.value
  return Boolean(month && calendarDates.value.some((date) => date.slice(0, 6) < month))
})

const canNextCalendarMonth = computed(() => {
  const month = calendarViewDate.value
  return Boolean(month && calendarDates.value.some((date) => date.slice(0, 6) > month))
})

const calendarDays = computed(() => {
  const month = calendarViewDate.value
  if (!/^[0-9]{6}$/.test(month)) return []
  const year = Number(month.slice(0, 4))
  const monthIndex = Number(month.slice(4, 6)) - 1
  const first = new Date(year, monthIndex, 1)
  const offset = (first.getDay() + 6) % 7
  const start = new Date(year, monthIndex, 1 - offset)
  const cells: Array<{
    date: string
    day: number
    inMonth: boolean
    available: boolean
    selected: boolean
    today: boolean
  }> = []
  for (let index = 0; index < 42; index += 1) {
    const value = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    const date = `${y}${m}${d}`
    const inMonth = value.getMonth() === monthIndex && value.getFullYear() === year
    cells.push({
      date,
      day: value.getDate(),
      inMonth,
      available: availableDateSet.value.has(date),
      selected: date === calendarDate.value,
      today: date === calendarCurrentDate.value,
    })
  }
  return cells
})

function shiftCalendarMonth(delta: number): void {
  const month = calendarViewDate.value
  if (!/^[0-9]{6}$/.test(month)) return
  if (delta < 0 && !canPrevCalendarMonth.value) return
  if (delta > 0 && !canNextCalendarMonth.value) return
  const value = new Date(Number(month.slice(0, 4)), Number(month.slice(4, 6)) - 1 + delta, 1)
  calendarViewMonth.value = `${value.getFullYear()}${String(value.getMonth() + 1).padStart(2, '0')}`
}

function closeDatePanel(): void {
  dateOpen.value = false
}

function toggleDatePanel(): void {
  if (!calendarDates.value.length) return
  if (dateOpen.value) {
    dateOpen.value = false
    return
  }
  calendarViewMonth.value = calendarMonthOf(calendarDate.value) || calendarMonthOf(calendarCurrentDate.value)
  dateOpen.value = true
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!dateOpen.value) return
  const target = event.target
  if (!(target instanceof Node)) return
  if (datePopoverRef.value?.contains(target)) return
  if (dateSwitchRef.value?.contains(target)) return
  if (target instanceof Element && target.closest('.hg-filter-scrim')) return
  closeDatePanel()
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && dateOpen.value) closeDatePanel()
}

function calendarDateLabel(date: string): string {
  if (!/^[0-9]{8}$/.test(date)) return date
  const month = Number(date.slice(4, 6))
  const day = Number(date.slice(6, 8))
  return `${month}月${day}日`
}

function newReleaseBadge(item: NewReleaseItem): { text: string } | null {
  if (item.online) return item.episodeCount > 0 ? { text: `全 ${item.episodeCount} 集` } : { text: '已上线' }
  return { text: '待上线' }
}

function newReleaseSubtitle(item: NewReleaseItem): string {
  const bits: string[] = []
  if (item.heat) bits.push(item.heat)
  if (item.categories.length) bits.push(item.categories.slice(0, 2).join(' · '))
  if (item.online && item.episodeCount > 0) bits.push(`全 ${item.episodeCount} 集`)
  return bits.join(' · ') || (item.online ? '已上线' : item.note || '待上线')
}

function newReleaseDescription(item: NewReleaseItem): string {
  return item.description || item.note || item.categories.join(' · ') || (item.online ? '点击播放' : '点击预约')
}

function openCalendarItem(item: NewReleaseItem): void {
  if (item.online) openPlay(item.seriesId)
  else void toggleNewReleaseReserve(item)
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
    if (reset) upcomingError.value = errorText(failure, '待播预约榜加载失败，请稍后重试。')
    else upcomingMoreError.value = errorText(failure, '加载更多失败，请稍后重试。')
    upcomingLoaded.value = true
  } finally {
    if (!disposed && token === upcomingToken) {
      upcomingLoading.value = false
      upcomingMore.value = false
    }
  }
}

/* ---------------- reservation state / cloud sync ---------------- */

async function loadCloudList(showNotice = false): Promise<void> {
  const client = http
  if (!loggedIn.value || !client || !caps.crypto) {
    cloudReservations.value = []
    cloudError.value = ''
    return
  }
  if (cloudLoading.value) return
  cloudLoading.value = true
  cloudError.value = ''
  try {
    const list = await loadCloudReservations(client, Date.now())
    if (disposed) return
    cloudReservations.value = list
    if (showNotice) cloudNotice.value = `账号云端共 ${list.length} 条预约`
  } catch (failure) {
    if (!disposed) cloudError.value = errorText(failure, '账号预约同步失败，请稍后重试。')
  } finally {
    if (!disposed) cloudLoading.value = false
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
      if (result.newlyOnline.length) {
        reservedNotice.value = `有 ${result.newlyOnline.length} 部预约短剧已上线`
        toast(reservedNotice.value, 'success')
      }
      if (loggedIn.value) void loadCloudList()
      return
    }
    const list = await loadReservations()
    if (disposed) return
    reservations.value = list
    reservationsChecked = true
    if (loggedIn.value) void loadCloudList()
  } catch {
    // Local storage failure is non-fatal; the page still shows remote lists.
  } finally {
    if (!disposed) reservedChecking.value = false
  }
}

async function refreshReserved(showToast = false): Promise<void> {
  await loadReservationState(true)
  if (loggedIn.value) {
    await loadCloudList(showToast)
    if (showToast && cloudNotice.value) toast(cloudNotice.value, 'success')
  }
}

async function syncCloudAdd(seriesId: string): Promise<boolean> {
  const client = http
  if (!loggedIn.value || !client) return true
  try {
    await setCloudReservation(client, seriesId, true, Date.now())
    await loadCloudList()
    return true
  } catch (failure) {
    if (!disposed) {
      toast(`云端预约未同步：${errorText(failure, '请稍后重试')}`, 'warning')
    }
    return false
  }
}

async function syncCloudCancel(seriesId: string, fallbackItemId = ''): Promise<boolean> {
  const client = http
  if (!loggedIn.value || !client) return true
  const match = cloudReservations.value.find(
    (entry) =>
      (entry.seriesId && entry.seriesId === seriesId) ||
      (fallbackItemId && entry.itemId === fallbackItemId) ||
      entry.key === seriesId,
  )
  try {
    if (match) await cancelCloudReservation(client, match.itemId, match.online, Date.now())
    else await setCloudReservation(client, seriesId || fallbackItemId, false, Date.now())
    await loadCloudList()
    return true
  } catch (failure) {
    if (!disposed) {
      toast(`云端取消预约未同步：${errorText(failure, '请稍后重试')}`, 'warning')
    }
    return false
  }
}

async function toggleUpcomingReservation(item: RankItem): Promise<void> {
  if (reservedIds.value.has(item.id)) {
    const cloudOk = await syncCloudCancel(item.id)
    const list = await removeReservation(item.id)
    if (disposed) return
    reservations.value = list
    toast(cloudOk ? '已取消预约' : '已取消本机预约', 'info')
    return
  }
  const entry = reservationFromRankItem(item, Date.now())
  if (!entry) {
    toast('该作品暂不可预约', 'warning')
    return
  }
  const cloudOk = await syncCloudAdd(item.id)
  const list = await addReservation(entry, Date.now())
  if (disposed) return
  reservations.value = list
  toast(
    cloudOk
      ? loggedIn.value
        ? '已加入预约并同步账号'
        : '已加入我的预约'
      : '已加入本机预约（云端未同步）',
    cloudOk ? 'success' : 'warning',
  )
}

async function toggleNewReleaseReserve(item: NewReleaseItem): Promise<void> {
  if (!item.seriesId) return
  if (reservedIds.value.has(item.seriesId)) {
    const cloudOk = await syncCloudCancel(item.seriesId)
    const list = await removeReservation(item.seriesId)
    if (disposed) return
    reservations.value = list
    toast(cloudOk ? '已取消预约' : '已取消本机预约', 'info')
    return
  }
  const saved = await addReservation(
    {
      id: item.seriesId,
      title: item.title,
      cover: item.coverUrl,
      description: item.description,
      episodeCount: item.episodeCount,
      releaseText: item.note || (item.heat ? `${item.heat} · 待上线` : '待上线'),
    },
    Date.now(),
  )
  if (disposed) return
  reservations.value = saved
  const cloudOk = await syncCloudAdd(item.seriesId)
  if (disposed) return
  toast(
    cloudOk
      ? loggedIn.value
        ? '已预约并同步账号'
        : '已加入我的预约'
      : '已加入本机预约（云端未同步）',
    cloudOk ? 'success' : 'warning',
  )
}

async function openReservation(entry: ReservationEntry): Promise<void> {
  if (entry.online || entry.episodeCount > 0) {
    openPlay(entry.id)
  } else {
    try {
      const result = await checkReservations(http, Date.now())
      if (disposed) return
      reservations.value = result.entries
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

async function confirmCancel(message: string): Promise<boolean> {
  const host = vbox
  if (!host?.ui?.confirm) return true
  try {
    return await host.ui.confirm({
      title: '取消预约',
      message,
      confirmText: '取消预约',
      cancelText: '保留',
      danger: true,
    })
  } catch {
    return false
  }
}

async function cancelReservation(entry: ReservationEntry): Promise<void> {
  if (!(await confirmCancel(`确定要取消预约《${entry.title}》吗？`))) return
  const cloudOk = await syncCloudCancel(entry.id)
  const list = await removeReservation(entry.id)
  if (disposed) return
  reservations.value = list
  toast(cloudOk ? '已取消预约' : '已取消本机预约', 'success')
}

async function cancelCloudEntry(entry: CloudReservation): Promise<void> {
  const client = http
  if (!client || !loggedIn.value) {
    toast('请先登录后再管理账号云端预约', 'warning')
    return
  }
  if (!(await confirmCancel(`确定要取消账号云端预约《${entry.title}》吗？`))) return
  cloudLoading.value = true
  cloudError.value = ''
  try {
    await cancelCloudReservation(client, entry.itemId, entry.online, Date.now())
    if (disposed) return
    cloudReservations.value = cloudReservations.value.filter((item) => item.key !== entry.key)
    cloudLoading.value = false
    toast('已取消云端预约', 'success')
    await loadCloudList()
  } catch (failure) {
    if (!disposed) {
      cloudError.value = errorText(failure, '取消云端预约失败，请稍后重试。')
      toast(cloudError.value, 'error')
    }
  } finally {
    if (!disposed) cloudLoading.value = false
  }
}

function openCloudEntry(entry: CloudReservation): void {
  if (entry.online && entry.seriesId) openPlay(entry.seriesId)
  else openSearch(entry.title)
}

function openUpcoming(item: RankItem): void {
  if (item.reservationOnly) openSearch(item.title)
  else openPlay(item.id)
}

/* ---------------- following ---------------- */

async function loadFollowingLocal(): Promise<void> {
  if (followingLoading.value) return
  followingLoading.value = true
  followingError.value = ''
  try {
    const list = await loadFollowing(viewerOwner.value)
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
    const result = await refreshFollowing(http, Date.now(), {
      owner: viewerOwner.value,
      loggedIn: loggedIn.value,
    })
    if (disposed) return
    following.value = result.entries
    if (result.updatedIds.length) {
      followingNotice.value = `有 ${result.updatedIds.length} 部追更短剧更新了，已按观看记录自动标记已看进度`
      if (showToast) toast(followingNotice.value, 'success')
    } else {
      followingNotice.value = loggedIn.value
        ? '追更列表按账号保存在本机，已结合本机与云端观看记录自动更新已看进度'
        : '追更列表按本机账号保存，已结合观看记录自动更新已看进度'
    }
  } catch (failure) {
    if (!disposed) {
      followingError.value = errorText(failure, '检查追更更新失败，请稍后重试。')
    }
  } finally {
    if (!disposed) followingRefreshing.value = false
  }
}

function openFollowing(entry: FollowingEntry): void {
  openPlay(entry.seriesId)
}

async function markSeen(entry: FollowingEntry): Promise<void> {
  const list = await markFollowingSeen(entry.seriesId, entry.latestCount, viewerOwner.value)
  if (disposed) return
  following.value = list
  followingNotice.value = ''
  toast('已标记为看过最新一集', 'success')
}

async function removeFollowing(entry: FollowingEntry): Promise<void> {
  const list = await unfollowSeries(entry.seriesId, viewerOwner.value)
  if (disposed) return
  following.value = list
  toast('已取消追更', 'info')
}

/* ---------------- tab switching ---------------- */

function switchTab(tab: CalendarTab): void {
  if (tab !== activeTab.value) {
    dateOpen.value = false
    scrollPageToTop()
  }
  activeTab.value = tab
  if (tab === 'calendar' && !calendarLoaded.value && !calendarLoading.value) void loadCalendar(true)
  if (tab === 'upcoming' && !upcomingLoaded.value && !upcomingLoading.value) void loadUpcoming(true)
  if (tab === 'reserved') {
    void loadReservationState(!reservationsChecked)
    if (loggedIn.value) void loadCloudList()
  }
  if (tab === 'following') void refreshFollowingList(true)
}

const headerRefreshing = computed(() => {
  if (activeTab.value === 'calendar') return calendarLoading.value
  if (activeTab.value === 'upcoming') return upcomingLoading.value
  if (activeTab.value === 'reserved') return reservedChecking.value || cloudLoading.value
  return followingLoading.value || followingRefreshing.value
})
const headerRefreshLabel = computed(() => {
  if (activeTab.value === 'upcoming') return '刷新预约榜'
  if (activeTab.value === 'reserved') return '刷新预约与账号云端同步'
  if (activeTab.value === 'following') return '检查追更更新'
  return '刷新新剧日历'
})

const headerErrorText = computed(() => {
  if (activeTab.value === 'calendar') return calendarError.value
  if (activeTab.value === 'upcoming') return upcomingError.value
  if (activeTab.value === 'reserved') return cloudError.value
  return followingError.value
})

const headerStatusText = computed(() => {
  if (activeTab.value === 'calendar') {
    if (calendarLoading.value) return '正在加载新剧…'
    if (calendarError.value) return '加载失败'
    if (!calendarLoaded.value) return '新剧日历'
    const more = calendarCursor.value ? ' · 继续下滑加载更多' : ''
    return `已加载 ${calendarItems.value.length} 部${more}`
  }
  if (activeTab.value === 'upcoming') {
    if (upcomingLoading.value) return '正在加载预约榜…'
    if (upcomingError.value) return '加载失败'
    if (!upcomingLoaded.value) return '红果官方预约榜'
    const more = upcomingPage.value < upcomingTotalPages.value ? ' · 继续下滑加载更多' : ' · 已全部加载'
    return `已加载 ${upcomingItems.value.length} 部${more}`
  }
  if (activeTab.value === 'reserved') {
    if (reservedChecking.value || cloudLoading.value) return '正在同步预约…'
    if (cloudError.value) return '同步失败'
    return `已预约 ${reservedCount.value} 部`
  }
  if (followingLoading.value || followingRefreshing.value) return '正在检查追更更新…'
  if (followingError.value) return '加载失败'
  return `已追更 ${following.value.length} 部`
})

const headerStatusTitle = computed(() => {
  if (activeTab.value === 'calendar') {
    return calendarError.value || '红果官方上新日历，按日期查看已上线与待上线短剧；继续下滑加载更多。'
  }
  if (activeTab.value === 'upcoming') {
    return upcomingError.value || '红果官方预约榜；继续下滑加载更多。'
  }
  if (activeTab.value === 'reserved') {
    return (
      cloudError.value ||
      cloudNotice.value ||
      reservedNotice.value ||
      (loggedIn.value
        ? '已登录：本机预约与红果账号云端预约同步显示。'
        : '本机预约保存在 VBox 中；登录后可同步红果账号云端预约。')
    )
  }
  return (
    followingError.value ||
    followingNotice.value ||
    (loggedIn.value
      ? '追更列表按账号保存在本机，并会自动结合本机与云端观看记录更新已看集数。'
      : '追更列表按本机账号保存，会自动结合观看记录更新已看集数。')
  )
})

function refreshActiveTab(): void {
  dateOpen.value = false
  if (activeTab.value === 'calendar') void loadCalendar(true)
  else if (activeTab.value === 'upcoming') void loadUpcoming(true)
  else if (activeTab.value === 'reserved') void refreshReserved(true)
  else void refreshFollowingList(true)
}

function upcomingSubtitle(item: RankItem): string {
  return [item.expectedPublishText, item.subscribeText].filter(Boolean).join(' · ') || '待上线'
}

usePageNearBottom(
  () => {
    if (activeTab.value === 'calendar') {
      if (
        calendarLoading.value ||
        calendarMore.value ||
        !calendarCursor.value ||
        calendarError.value ||
        calendarMoreError.value
      ) {
        return
      }
      void loadCalendar(false)
      return
    }
    if (activeTab.value !== 'upcoming') return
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
    void loadUpcoming(false)
  },
  { threshold: 240 },
)

async function initAccount(): Promise<void> {
  if (vbox && caps.auth) {
    try {
      const viewer = await resolveViewer(http, vbox.auth)
      if (disposed) return
      loggedIn.value = viewer.loggedIn
      viewerOwner.value = viewer.owner
    } catch {
      if (disposed) return
      loggedIn.value = false
      viewerOwner.value = 'guest'
    }
  }
  void loadReservationState(true)
  if (activeTab.value === 'calendar') void loadCalendar(true)
  else if (activeTab.value === 'upcoming') void loadUpcoming(true)
  else if (activeTab.value === 'following') void refreshFollowingList(true)
}

watch(
  () => props.initialTab,
  (next) => {
    const tab = normalizeTab(next)
    if (tab !== activeTab.value) switchTab(tab)
  },
)

onMounted(() => {
  headerReady.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  document.addEventListener('keydown', onDocumentKeydown)
  void initAccount()
})

onBeforeUnmount(() => {
  disposed = true
  calendarToken += 1
  upcomingToken += 1
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('keydown', onDocumentKeydown)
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
      <Teleport v-if="headerReady" to="#hg-subpage-tabs">
        <div
          class="hg-calendar-tabs vbox-segmented vbox-segmented--wrap"
          role="tablist"
          aria-label="新剧日历分类"
        >
          <button
            type="button"
            role="tab"
            class="vbox-segmented__item"
            :class="{ 'is-active': activeTab === 'calendar' }"
            :aria-selected="activeTab === 'calendar'"
            @click="switchTab('calendar')"
          >
            新剧日历
          </button>
          <button
            type="button"
            role="tab"
            class="vbox-segmented__item"
            :class="{ 'is-active': activeTab === 'upcoming' }"
            :aria-selected="activeTab === 'upcoming'"
            @click="switchTab('upcoming')"
          >
            预约榜
          </button>
          <button
            type="button"
            role="tab"
            class="vbox-segmented__item"
            :class="{ 'is-active': activeTab === 'reserved' }"
            :aria-selected="activeTab === 'reserved'"
            @click="switchTab('reserved')"
          >
            我的预约
            <span v-if="reservedCount" class="vbox-segmented__count">{{ reservedCount }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="vbox-segmented__item"
            :class="{ 'is-active': activeTab === 'following' }"
            :aria-selected="activeTab === 'following'"
            @click="switchTab('following')"
          >
            我的追更
            <span v-if="following.length" class="vbox-segmented__count">{{ following.length }}</span>
          </button>
        </div>
      </Teleport>

      <Teleport v-if="headerReady" to="#hg-subpage-actions">
        <div class="vbox-toolbar hg-calendar-head-tools" role="status" aria-live="polite">
          <span class="hg-calendar-status-meta" :title="headerStatusTitle">
            <AppIcon v-if="headerRefreshing" name="loader" :size="12" class="hg-spin" />
            <AppIcon v-else-if="headerErrorText" name="alert" :size="12" />
            <AppIcon v-else name="check" :size="12" />
            <span class="hg-calendar-status-text">{{ headerStatusText }}</span>
          </span>
          <span class="vbox-toolbar__sep" aria-hidden="true"></span>
          <div
            v-if="activeTab === 'calendar'"
            ref="dateSwitchRef"
            class="hg-calendar-day-switch"
            role="group"
            aria-label="切换上新日期"
          >
            <button
              v-for="day in calendarDayOptions"
              :key="day.date"
              type="button"
              class="hg-calendar-day-btn"
              :class="{ 'is-active': day.center, 'is-center': day.center }"
              :disabled="day.center ? !calendarDates.length : calendarLoading || !day.available"
              :aria-pressed="day.center"
              :aria-haspopup="day.center ? 'dialog' : undefined"
              :aria-expanded="day.center ? dateOpen : undefined"
              :aria-label="
                day.center
                  ? `选择日期（当前 ${day.dateLabel}）`
                  : day.dateLabel
              "
              :title="
                day.center
                  ? `点击选择其他日期（当前 ${day.dateLabel}）`
                  : day.dateLabel
              "
              @click="day.center ? toggleDatePanel() : selectCalendarDate(day.date)"
            >
              <span class="hg-calendar-day-num">{{ day.dateLabel }}</span>
            </button>
          </div>
          <button
            type="button"
            class="hg-calendar-head-refresh vbox-icon-btn"
            :disabled="headerRefreshing"
            :aria-label="headerRefreshLabel"
            :title="headerRefreshLabel"
            @click="refreshActiveTab"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': headerRefreshing }" />
          </button>
        </div>
      </Teleport>

      <template v-if="activeTab === 'calendar'">
        <div class="hg-calendar-scroll">
          <div class="hg-calendar-body">
            <div v-if="!calendarReady" class="hg-calendar-state vbox-empty vbox-empty--plain" role="alert">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="alert" :size="24" />
              </span>
              <h2 class="vbox-empty__title">缺少加密能力</h2>
              <p class="vbox-empty__desc">新剧日历请求需要 vbox.crypto 签名。</p>
            </div>
            <PosterGridSkeleton v-else-if="calendarLoading" label="正在加载新剧日历" />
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
              <h2 class="vbox-empty__title">该日期暂无上新短剧</h2>
              <p class="vbox-empty__desc">可以切换其他日期或稍后刷新。</p>
            </div>
            <template v-else-if="calendarItems.length">
              <div class="vbox-poster-grid">
                <PosterCard
                  v-for="item in calendarItems"
                  :key="item.seriesId"
                  :title="item.title"
                  :cover="item.coverUrl"
                  :badge="newReleaseBadge(item)"
                  :subtitle="newReleaseSubtitle(item)"
                  :description="newReleaseDescription(item)"
                  :aria-label="item.online ? `播放 ${item.title}` : `预约 ${item.title}`"
                  @open="openCalendarItem(item)"
                >
                  <template #actions>
                    <button
                      v-if="item.online"
                      type="button"
                      class="vbox-poster-card__action"
                      :aria-label="`播放 ${item.title}`"
                      @click.stop="openCalendarItem(item)"
                    >
                      <AppIcon name="play" :size="15" filled />
                    </button>
                    <button
                      v-else
                      type="button"
                      class="vbox-poster-card__action"
                      :class="{ 'is-active': reservedIds.has(item.seriesId) }"
                      :aria-label="reservedIds.has(item.seriesId) ? `取消预约 ${item.title}` : `预约 ${item.title}`"
                      :title="reservedIds.has(item.seriesId) ? '已预约，点击取消' : '预约'"
                      @click.stop="toggleNewReleaseReserve(item)"
                    >
                      <AppIcon
                        :name="reservedIds.has(item.seriesId) ? 'check' : 'star'"
                        :size="15"
                        :weight="reservedIds.has(item.seriesId) ? 'line-duotone' : 'linear'"
                      />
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
        </div>
      </template>

      <template v-else-if="activeTab === 'upcoming'">
        <div class="hg-calendar-scroll">
          <div class="hg-calendar-body">
            <PosterGridSkeleton v-if="upcomingLoading" label="正在加载预约榜" />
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
                      <AppIcon
                        :name="reservedIds.has(item.id) ? 'check' : 'star'"
                        :size="15"
                        :weight="reservedIds.has(item.id) ? 'line-duotone' : 'linear'"
                      />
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
        </div>
      </template>

      <template v-else-if="activeTab === 'reserved'">
        <div class="hg-calendar-scroll">
          <div class="hg-calendar-body">
            <div v-if="reservedChecking" class="hg-calendar-state">
              <AppIcon name="loader" :size="20" class="hg-spin" />
              <span>正在检查预约短剧是否上线…</span>
            </div>
            <template v-else>
              <div v-if="!reservations.length && !cloudOnlyReservations.length" class="hg-calendar-state vbox-empty vbox-empty--plain">
                <span class="vbox-empty__icon" aria-hidden="true">
                  <AppIcon name="star" :size="24" />
                </span>
                <h2 class="vbox-empty__title">还没有预约短剧</h2>
                <p class="vbox-empty__desc">去新剧日历或预约榜里预约想看的待播剧，登录后会自动同步账号云端预约。</p>
                <div class="vbox-empty__actions">
                  <button type="button" class="vbox-btn vbox-btn--primary" @click="switchTab('calendar')">
                    看新剧日历
                  </button>
                  <button type="button" class="vbox-btn" @click="switchTab('upcoming')">
                    去预约榜
                  </button>
                </div>
              </div>
              <template v-else>
                <div v-if="reservations.length" class="hg-calendar-list">
                  <div v-for="entry in reservations" :key="`local-${entry.id}`" class="hg-calendar-row">
                    <span class="hg-calendar-cover">
                      <MediaCover :src="entry.cover" :alt="`${entry.title} 封面`" fill icon="clapperboard" />
                    </span>
                    <span class="hg-calendar-info">
                      <span class="hg-calendar-row-title">
                        {{ entry.title }}
                        <span
                          v-if="cloudReservations.some((c) => c.seriesId === entry.id || c.itemId === entry.id)"
                          class="hg-calendar-new"
                        >
                          已同步账号
                        </span>
                      </span>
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

                <section v-if="cloudOnlyReservations.length" class="hg-calendar-cloud" aria-label="账号云端预约">
                  <h3 class="hg-calendar-cloud-title">
                    账号云端预约
                    <small v-if="cloudLoading">同步中…</small>
                  </h3>
                  <div class="hg-calendar-list">
                    <div
                      v-for="entry in cloudOnlyReservations"
                      :key="`cloud-${entry.key}`"
                      class="hg-calendar-row"
                    >
                      <span class="hg-calendar-cover">
                        <MediaCover :src="entry.cover" :alt="`${entry.title} 封面`" fill icon="clapperboard" />
                      </span>
                      <span class="hg-calendar-info">
                        <span class="hg-calendar-row-title">
                          {{ entry.title }}
                          <span class="hg-calendar-cloud-tag">云端</span>
                        </span>
                        <span class="hg-calendar-row-sub">
                          {{ entry.online ? '已上线' : entry.publishText || '待上线' }}
                          <template v-if="entry.online && entry.episodeCount > 0"> · 全 {{ entry.episodeCount }} 集</template>
                        </span>
                      </span>
                      <span class="hg-calendar-row-actions">
                        <button type="button" class="vbox-btn vbox-btn--sm" @click="openCloudEntry(entry)">
                          {{ entry.online && entry.seriesId ? '播放' : '查看' }}
                        </button>
                        <button type="button" class="vbox-btn vbox-btn--sm" @click="cancelCloudEntry(entry)">
                          取消
                        </button>
                      </span>
                    </div>
                  </div>
                </section>

                <div v-if="cloudLoading" class="hg-calendar-state">
                  <AppIcon name="loader" :size="16" class="hg-spin" />
                  <span>正在同步账号云端预约…</span>
                </div>
                <p v-if="cloudError" class="hg-calendar-error" role="alert">{{ cloudError }}</p>
              </template>
            </template>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="hg-calendar-scroll">
          <div class="hg-calendar-body">
            <div v-if="followingLoading || followingRefreshing" class="hg-calendar-state">
              <AppIcon name="loader" :size="20" class="hg-spin" />
              <span>正在检查追更更新并同步已看进度…</span>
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
              <p class="vbox-empty__desc">在播放页进入「剧集详情」点击「追更」，有新集时会在这里提示，并按观看进度自动标记已看。</p>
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
        </div>
      </template>

      <button
        v-if="dateOpen"
        type="button"
        class="hg-filter-scrim"
        tabindex="-1"
        aria-label="关闭日期选择"
        @click="closeDatePanel"
      ></button>

      <Transition name="hg-filter-pop">
        <div
          v-if="dateOpen"
          id="hg-calendar-date-popover"
          ref="datePopoverRef"
          class="hg-filter-panel hg-calendar-panel"
          role="dialog"
          aria-label="选择上新日期"
        >
          <div class="hg-calendar-head">
            <button
              type="button"
              class="hg-calendar-nav"
              :disabled="!canPrevCalendarMonth"
              aria-label="上个月"
              title="上个月"
              @click="shiftCalendarMonth(-1)"
            >
              <AppIcon name="arrowLeft" :size="15" />
            </button>
            <h3 class="hg-calendar-month">{{ calendarMonthTitle }}</h3>
            <button
              type="button"
              class="hg-calendar-nav"
              :disabled="!canNextCalendarMonth"
              aria-label="下个月"
              title="下个月"
              @click="shiftCalendarMonth(1)"
            >
              <AppIcon name="arrowRight" :size="15" />
            </button>
          </div>
          <div class="hg-calendar-weekdays" aria-hidden="true">
            <span v-for="label in ['一', '二', '三', '四', '五', '六', '日']" :key="label">
              {{ label }}
            </span>
          </div>
          <div class="hg-calendar-grid" role="grid" :aria-label="calendarMonthTitle">
            <button
              v-for="cell in calendarDays"
              :key="cell.date"
              type="button"
              class="hg-calendar-cell"
              :class="{
                'is-outside': !cell.inMonth,
                'is-active': cell.selected,
                'is-today': cell.today,
              }"
              :disabled="!cell.inMonth || !cell.available"
              :aria-label="calendarDateLabel(cell.date)"
              :aria-pressed="cell.selected"
              :title="calendarDateLabel(cell.date)"
              @click="selectCalendarDate(cell.date)"
            >
              <span>{{ cell.day }}</span>
              <i v-if="cell.today" class="hg-calendar-today-dot" aria-hidden="true" />
            </button>
          </div>
        </div>
      </Transition>
    </template>
  </section>
</template>

<style scoped>
.hg-calendar-page {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
  width: 100%;
}

.hg-calendar-gate {
  flex: 1;
  justify-content: center;
}

.hg-calendar-tabs {
  max-width: 100%;
  flex-wrap: wrap;
}

.hg-calendar-head-tools {
  padding-left: var(--space-2);
}

.hg-calendar-status-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.hg-calendar-status-meta > :first-child {
  flex: none;
  color: var(--text-faint);
}

.hg-calendar-status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-calendar-day-switch {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: calc(var(--space-1) / 2);
  border-radius: var(--radius-pill);
  background: var(--surface-2);
}

.hg-calendar-day-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: calc(var(--space-6) * 2);
  height: 28px;
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.2s var(--ease, ease),
    color 0.2s var(--ease, ease),
    opacity 0.2s var(--ease, ease),
    box-shadow 0.2s var(--ease, ease),
    transform 0.2s var(--ease, ease);
}

.hg-calendar-day-btn:hover:not(:disabled) {
  background: var(--surface-3);
  color: var(--text);
}

.hg-calendar-day-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.hg-calendar-day-btn.is-active {
  background: var(--accent);
  color: var(--text-on-accent);
  font-weight: 600;
}

.hg-calendar-day-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.hg-calendar-day-num {
  display: inline-block;
  line-height: 1;
}

.hg-calendar-panel {
  width: min(336px, 100%);
  gap: var(--space-3);
  padding: var(--space-3);
}

.hg-calendar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.hg-calendar-month {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-body);
  font-weight: 650;
  line-height: 1.2;
}

.hg-calendar-nav {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-regular);
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    opacity 0.14s ease,
    transform 0.14s ease;
}

.hg-calendar-nav:hover:not(:disabled) {
  background: var(--surface-3);
  color: var(--text);
}

.hg-calendar-nav:active:not(:disabled) {
  transform: scale(0.92);
}

.hg-calendar-nav:disabled {
  opacity: 0.4;
  cursor: default;
}

.hg-calendar-weekdays {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: var(--space-1);
  color: var(--text-faint);
  font-size: calc(var(--fs-meta) * 0.9);
  text-align: center;
}

.hg-calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: var(--space-1);
}

.hg-calendar-cell {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(var(--space-1) / 4);
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-regular);
  font-size: var(--fs-meta);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    opacity 0.14s ease,
    transform 0.14s ease;
}

.hg-calendar-cell:hover:not(:disabled):not(.is-active) {
  background: var(--surface-2);
  color: var(--text);
}

.hg-calendar-cell:active:not(:disabled) {
  transform: scale(0.9);
}

.hg-calendar-cell.is-outside {
  opacity: 0.28;
}

.hg-calendar-cell:disabled {
  color: var(--text-faint);
  opacity: 0.42;
  cursor: default;
}

.hg-calendar-cell.is-active {
  background: var(--accent);
  color: var(--text-on-accent);
  font-weight: 700;
}

.hg-calendar-today-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.8;
}

.hg-calendar-hint {
  margin: 0;
  flex: 1;
  min-width: 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  line-height: 1.4;
}

.hg-calendar-scroll {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.hg-calendar-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  padding-bottom: var(--space-4);
}

.hg-calendar-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-3);
  color: var(--text-muted);
  font-size: var(--fs-meta);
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
  font-size: var(--fs-meta);
}

.hg-calendar-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.hg-calendar-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg);
  background: var(--surface-card, var(--surface-2));
}

.hg-calendar-cover {
  display: block;
  flex: none;
  width: 44px;
  height: 60px;
  overflow: hidden;
  border-radius: var(--radius-md);
  background: var(--surface-inset);
}

.hg-calendar-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.hg-calendar-row-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow: hidden;
  color: var(--text);
  font-size: var(--fs-body);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-calendar-row-sub {
  overflow: hidden;
  color: var(--text-muted);
  font-size: calc(var(--fs-meta) * 0.95);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-calendar-new,
.hg-calendar-cloud-tag {
  flex: none;
  padding: calc(var(--space-1) / 4) var(--space-2);
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  font-size: calc(var(--fs-meta) * 0.85);
  font-weight: 700;
}

.hg-calendar-cloud {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.hg-calendar-cloud-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  font-weight: 600;
}

.hg-calendar-cloud-title small {
  font-weight: 500;
  opacity: 0.8;
}

.hg-calendar-row-actions {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  justify-content: flex-end;
}

@media (max-width: 760px) {
  .hg-calendar-head-tools {
    padding-left: var(--space-2);
  }

  .hg-calendar-status-meta {
    font-size: calc(var(--fs-meta) * 0.95);
  }

  .hg-calendar-status-text {
    max-width: 150px;
  }
}



@media (max-width: 560px) {
  .hg-calendar-row {
    flex-wrap: wrap;
  }

  .hg-calendar-row-actions {
    width: 100%;
    justify-content: flex-start;
    padding-left: calc(var(--space-6) * 2 - var(--space-2));
  }
}
</style>
