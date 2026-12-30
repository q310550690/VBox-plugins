<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Immersive Douyin feed: guest related-video feed, share-link resolution,
// host player/controls, danmaku overlay, comments/search sheets and history.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import { VideoBuffering, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import AppIcon from '../components/AppIcon.vue'
import AuthorSheet from '../components/AuthorSheet.vue'
import CommentDrawer from '../components/CommentDrawer.vue'
import ContinueWatchingRail from '../components/ContinueWatchingRail.vue'
import EpisodeSheet from '../components/EpisodeSheet.vue'
import MediaCover from '../components/MediaCover.vue'
import MixInfoSheet from '../components/MixInfoSheet.vue'
import MusicSheet from '../components/MusicSheet.vue'
import SearchPanel from '../components/SearchPanel.vue'
import MinePage from './MinePage.vue'
import type {
  DouyinAuthor,
  DouyinAuthorPlayback,
  DouyinAweme,
  DouyinComment,
  DouyinHotBoard,
  DouyinMix,
  DouyinMixDetail,
  DouyinMusic,
  DouyinStream,
} from '../api/types'
import { DOUYIN_UA } from '../protocol/device'
import { loadDanmaku } from '../services/danmaku'
import { loadShareDetail, resolveShareInput } from '../services/detail'
import {
  DouyinFeedSource,
  loadFeaturedFeed,
  loadFollowFeed,
  loadFriendFeed,
  loadLiveFeed,
} from '../services/feed'
import { buildHighlightTrack } from '../services/highlights'
import { loadHotBoard } from '../services/hot'
import {
  createHostRequest,
  DouyinError,
  friendlyError,
  type DouyinRequest,
} from '../services/http'
import { loadMixAweme, loadMixDetail } from '../services/mix'
import { loadUserPosts } from '../services/users'
import {
  clearWatchRecords,
  loadWatchRecords,
  removeWatchRecord,
  saveWatchRecord,
  type WatchRecord,
} from '../services/watch'
import {
  defaultDanmakuStyle,
  defaultPrefs,
  loadPrefs as loadStoredPrefs,
  normalizePrefs,
  savePrefs,
  type DouyinDanmakuStyle,
  type DouyinFeedTab,
  type DouyinPrefs,
} from '../services/prefs'
import {
  URI_FALLBACK_STREAM_ID,
  selectFallbackStream,
  selectPlaybackStream,
} from '../services/quality'
import {
  forgetUriFallbackCache,
  resolveUriFallbackStreamsCached,
} from '../services/stream-resolver'
import { setAwemeCollect, setAwemeDigg } from '../services/interactions'
import { readHotCache, writeHotCache } from '../services/local-state'
import {
  formatClock,
  formatCount,
  formatDate,
  formatDuration,
  formatRelativeTime,
  formatSpeed,
} from '../format'
import { getVbox } from '../vbox-client'

const props = withDefaults(defineProps<{ pageActive?: boolean }>(), { pageActive: true })

const vbox = getVbox()

function supports(name: string): boolean {
  if (!vbox) return false
  try {
    return typeof vbox.supports === 'function' ? vbox.supports(name) : true
  } catch {
    return false
  }
}

const caps = {
  net: !!vbox && supports('net') && typeof vbox.net?.request === 'function',
  crypto: !!vbox && supports('crypto') && !!vbox.crypto,
  player: !!vbox && (supports('player.overlay') || supports('player.embed')),
  embed: !!vbox && supports('player.embed'),
  controls: !!vbox && supports('player.controls') && typeof vbox.player?.controls?.mount === 'function',
  danmaku: !!vbox && supports('danmaku') && typeof vbox.danmaku?.mount === 'function',
  auth: !!vbox && supports('auth.login') && typeof vbox.auth?.openLogin === 'function',
  library: !!vbox && supports('history') && typeof vbox.history?.record === 'function',
  favorites:
    !!vbox &&
    typeof vbox.favorites?.list === 'function' &&
    typeof vbox.favorites?.add === 'function' &&
    typeof vbox.favorites?.remove === 'function',
  download:
    !!vbox && supports('download') && typeof vbox.download?.create === 'function',
  filters: !!vbox && supports('filters'),
  systemClock:
    !!vbox &&
    supports('system.clock') &&
    !!vbox.system &&
    typeof vbox.system.clock === 'function',
}

const request: DouyinRequest | null = caps.net && caps.crypto ? createHostRequest() : null
const feed = request ? new DouyinFeedSource(request) : null

let disposed = false
let playToken = 0
let rawHandle: VBoxPlaybackHandle | null = null
let handleOffs: Array<() => void> = []
let autoPausedByHide = false
let autoPausedByMine = false
let pendingActiveStart = false

interface FeedTabState {
  items: DouyinAweme[]
  index: number
  cursor: number
  refreshIndex: number
  hasMore: boolean
  loaded: boolean
  loading: boolean
  loadingMore: boolean
  error: string
}

function createFeedTabState(): FeedTabState {
  return {
    items: [],
    index: 0,
    cursor: 0,
    refreshIndex: 0,
    hasMore: true,
    loaded: false,
    loading: false,
    loadingMore: false,
    error: '',
  }
}

const FEED_TAB_META: Record<DouyinFeedTab, { label: string }> = {
  recommend: { label: '推荐' },
  featured: { label: '精选' },
  follow: { label: '关注' },
  friend: { label: '朋友' },
  live: { label: '直播' },
}

const tabFeeds = reactive<Record<DouyinFeedTab, FeedTabState>>({
  recommend: createFeedTabState(),
  featured: createFeedTabState(),
  follow: createFeedTabState(),
  friend: createFeedTabState(),
  live: createFeedTabState(),
})
const activeTab = ref<DouyinFeedTab>('recommend')
const activeFeedState = computed<FeedTabState>(() => tabFeeds[activeTab.value])
const awemes = computed<DouyinAweme[]>(() => activeFeedState.value.items)
const activeIndex = computed<number>({
  get: () => activeFeedState.value.index,
  set: (value: number) => {
    activeFeedState.value.index = Math.max(0, Math.floor(Number(value) || 0))
  },
})
const feedAweme = computed<DouyinAweme | null>(() => awemes.value[activeIndex.value] || null)
const activeTabLabel = computed(() => FEED_TAB_META[activeTab.value].label)
const feedLoading = computed(() => activeFeedState.value.loading)
const feedError = computed(() => activeFeedState.value.error)
const activeFeedLoaded = computed(
  () => activeFeedState.value.loaded && !activeFeedState.value.loading,
)
const tabNeedsLogin = computed(
  () =>
    (activeTab.value === 'follow' || activeTab.value === 'friend') &&
    !loggedIn.value,
)

/* ---------------- mix (collection) state ---------------- */

const mixMode = ref(false)
const mixOpening = ref(false)
const mixDetail = ref<DouyinMixDetail | null>(null)
const mixEpisodes = ref<DouyinAweme[]>([])
const mixIndex = ref(0)
const mixCursor = ref(0)
const mixHasMore = ref(false)
const mixLoadingMore = ref(false)
const mixInfoView = ref<'mix' | 'episode'>('mix')
const episodeProgressBase = ref<Record<string, { positionSec: number; durationSec: number }>>({})
let mixToken = 0
let mixReturnTime = 0

/* ---------------- author works playback queue ---------------- */

const authorQueueMode = ref(false)
const authorQueueAuthor = ref<DouyinAuthor | null>(null)
const authorQueuePosts = ref<DouyinAweme[]>([])
const authorQueueIndex = ref(0)
const authorQueueCursor = ref(0)
const authorQueueHasMore = ref(false)
const authorQueueLoadingMore = ref(false)
const authorQueueRestricted = ref(false)
let authorQueueToken = 0
let authorQueueReturnTime = 0

const detailModeActive = computed(
  () => (mixMode.value && !!mixDetail.value) || authorQueueMode.value,
)

const feedQueue = computed<DouyinAweme[]>(() => {
  if (mixMode.value) return mixEpisodes.value
  if (authorQueueMode.value) return authorQueuePosts.value
  return awemes.value
})
const activeQueueIndex = computed<number>(() => {
  if (mixMode.value) return mixIndex.value
  if (authorQueueMode.value) return authorQueueIndex.value
  return activeIndex.value
})
const queueModeKey = computed(() =>
  mixMode.value ? 'mix' : authorQueueMode.value ? 'author' : 'feed',
)
const activeAweme = computed<DouyinAweme | null>(
  () => feedQueue.value[activeQueueIndex.value] || null,
)
const activeImageIndex = ref(0)
const descExpanded = ref(false)
function slideCover(item: DouyinAweme): string {
  if (item.isImage) return item.images[0]?.url || item.cover
  return item.cover
}
const posterSrc = computed(() => {
  const aweme = activeAweme.value
  if (!aweme) return ''
  if (aweme.isImage) return aweme.images[activeImageIndex.value]?.url || aweme.images[0]?.url || aweme.cover
  return aweme.cover
})
const activeImage = computed(() => {
  const aweme = activeAweme.value
  if (!aweme?.isImage) return null
  return aweme.images[activeImageIndex.value] || aweme.images[0] || null
})

const feedScrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)
const feedViewport = ref<HTMLElement | null>(null)
// 固定的 libmpv 挖空元素：不随 feed 滚动/切换移动，切换期间由封面过渡遮挡。
const screenEl = ref<HTMLElement | null>(null)
const playState = ref<VBoxPlaybackState>('idle')
const playError = ref('')
const currentTime = ref(0)
const duration = ref(0)
const bufferSpeedBps = ref(0)
const speedText = computed(() => formatSpeed(bufferSpeedBps.value))
const clockText = ref('')
let hudClockTimer: ReturnType<typeof setInterval> | null = null
let hudClockPending = false
const activeStreamId = ref('')
const prefs = reactive<DouyinPrefs>(defaultPrefs())
const danmakuStyle = reactive<DouyinDanmakuStyle>(defaultDanmakuStyle())
const muted = computed({ get: () => prefs.muted, set: (value: boolean) => (prefs.muted = value) })
const volume = computed({ get: () => prefs.volume, set: (value: number) => (prefs.volume = value) })
const miniProgressEnabled = computed({
  get: () => prefs.miniProgress,
  set: (value: boolean) => (prefs.miniProgress = value),
})
const danmakuEnabled = computed({
  get: () => prefs.danmaku,
  set: (value: boolean) => (prefs.danmaku = value),
})
const favoriteIds = ref<string[]>([])
const favoriteItems = ref<VBoxFavoriteItem[]>([])
const likeBusy = ref(false)
const collectBusy = ref(false)
const favoriteLoading = ref(false)
const favoriteError = ref('')
const downloadStates = ref<Record<string, { taskId: string; status: VBoxDownloadStatus }>>({})
const downloadTaskToAweme = new Map<string, string>()
let stopDownloadWatch: (() => void) | null = null
const historyTab = ref<'watch' | 'favorite'>('watch')
const danmakuItems = ref<Array<{ id: string; offsetMs: number; text: string; diggCount: number }>>([])

const commentsOpen = ref(false)
const searchOpen = ref(false)
const pasteOpen = ref(false)
const historyOpen = ref(false)
const mineOpen = ref(false)
const episodesOpen = ref(false)
const mixInfoOpen = ref(false)
const authorOpen = ref(false)
const authorTarget = ref<DouyinAuthor | null>(null)
const musicOpen = ref(false)
const musicTarget = ref<DouyinMusic | null>(null)
const overlayOpen = computed(
  () =>
    commentsOpen.value ||
    searchOpen.value ||
    pasteOpen.value ||
    historyOpen.value ||
    mineOpen.value ||
    episodesOpen.value ||
    mixInfoOpen.value ||
    authorOpen.value ||
    musicOpen.value,
)

const hotBoard = ref<DouyinHotBoard | null>(null)
const hotLoading = ref(false)

const pasteText = ref('')
const pasteError = ref('')
const pasteLoading = ref(false)

const historyRecords = ref<WatchRecord[]>([])
const historyLoading = ref(false)

const loggedIn = ref(false)

const orderedTabs = computed(() => {
  const order =
    Array.isArray(prefs.feedTabOrder) && prefs.feedTabOrder.length
      ? prefs.feedTabOrder
      : (Object.keys(FEED_TAB_META) as DouyinFeedTab[])
  const keys = order.filter((key): key is DouyinFeedTab => key in FEED_TAB_META)
  for (const key of Object.keys(FEED_TAB_META) as DouyinFeedTab[]) {
    if (!keys.includes(key)) keys.push(key)
  }
  return keys.map((key) => ({ key, label: FEED_TAB_META[key].label }))
})

const draggingTab = ref<DouyinFeedTab | null>(null)
const tabDropTarget = ref<DouyinFeedTab | null>(null)
let tabClickSuppressUntil = 0
let tabDragState: {
  source: DouyinFeedTab
  pointerId: number
  startX: number
  startY: number
  dragging: boolean
} | null = null

const CONTINUE_AUTO_HIDE_MS = 5000
const continueOpen = ref(false)
let continueAutoShown = false
let continueHideTimer: ReturnType<typeof setTimeout> | null = null
let continueActivityBound = false
let lastContinueActivityAt = 0

const controlsVisible = ref(true)
let stopControlsVisibility: (() => void) | null = null
let playerControls: VBoxPlayerControlsHandle | null = null
let playerControlsOff: (() => void) | null = null
let controlsMountToken = 0

let danmakuHandle: VBoxDanmakuHandle | null = null
let danmakuMountToken = 0

let prefsTimer: ReturnType<typeof setTimeout> | null = null

const highlightPoints = computed<VBoxPlayerControlHighlightPoint[]>(() => {
  const total = duration.value || activeAweme.value?.durationSec || 0
  if (total <= 0 || !danmakuItems.value.length) return []
  return buildHighlightTrack({ durationSec: total, items: danmakuItems.value })
})

const uiHidden = computed(
  () => playState.value === 'playing' && !controlsVisible.value && !overlayOpen.value,
)
const videoVisible = computed(
  () =>
    !!activeAweme.value &&
    !activeAweme.value.isImage &&
    !playError.value &&
    (playState.value === 'playing' || playState.value === 'paused'),
)
/** Cover transition: hide the live/libmpv frame while the feed is moving or a new source is opening. */
const COVER_MIN_HOLD_MS = 100
const feedCoverHold = ref(false)
let coverReleaseTimer: ReturnType<typeof setTimeout> | null = null
function clearCoverReleaseTimer(): void {
  if (coverReleaseTimer) {
    clearTimeout(coverReleaseTimer)
    coverReleaseTimer = null
  }
}
function beginCoverHold(): void {
  clearCoverReleaseTimer()
  feedCoverHold.value = true
}
function scheduleCoverRelease(delay = COVER_MIN_HOLD_MS, token = playToken): void {
  clearCoverReleaseTimer()
  if (!feedCoverHold.value) return
  coverReleaseTimer = setTimeout(() => {
    coverReleaseTimer = null
    if (disposed || token !== playToken) return
    // 拖拽或滚动还没结束、或新视频仍在打开时不揭幕，交给 settle / playing 事件兜底。
    if (feedDragging || feedScrollTimer) return
    const active = activeAweme.value
    if (active && !active.isImage && !active.isLive && playState.value === 'opening') return
    feedCoverHold.value = false
  }, Math.max(0, delay))
}
const showOpening = computed(
  () => !!activeAweme.value && !activeAweme.value.isImage && playState.value === 'opening' && !playError.value,
)
/** 与红果短剧一致：加载/打开视频超过 2 秒才显示居中玻璃胶囊，避免快速起播时闪烁。 */
const BUFFERING_OVERLAY_DELAY_MS = 2000
const showBufferingOverlay = ref(false)
let bufferingOverlayTimer: ReturnType<typeof setTimeout> | null = null
const bufferingPending = computed(
  () => (feedLoading.value && !activeAweme.value) || mixOpening.value || showOpening.value,
)
const bufferingLabel = computed(() => {
  if (mixOpening.value) return '正在加载合集…'
  if (feedLoading.value && !activeAweme.value) return `正在加载${activeTabLabel.value}…`
  return '正在打开视频…'
})
watch(
  bufferingPending,
  (pending) => {
    if (bufferingOverlayTimer) {
      clearTimeout(bufferingOverlayTimer)
      bufferingOverlayTimer = null
    }
    if (!pending) {
      showBufferingOverlay.value = false
      return
    }
    if (showBufferingOverlay.value) return
    bufferingOverlayTimer = setTimeout(() => {
      bufferingOverlayTimer = null
      if (bufferingPending.value) showBufferingOverlay.value = true
    }, BUFFERING_OVERLAY_DELAY_MS)
  },
  { immediate: true },
)

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    if (vbox?.ui && typeof vbox.ui.toast === 'function') {
      vbox.ui.toast(message, { type, duration: 2400 })
      return
    }
  } catch {
    // ignore host toast failures
  }
  console.log(`[douyin] ${message}`)
}

/* ---------------- detail HUD: host clock + buffer speed ---------------- */

function localClockText(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}

async function refreshHudClock(): Promise<void> {
  if (hudClockPending || disposed) return
  hudClockPending = true
  try {
    if (caps.systemClock && vbox?.system && typeof vbox.system.clock === 'function') {
      const result = await vbox.system.clock()
      if (disposed) return
      if (result && typeof result.time === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(result.time)) {
        clockText.value = result.time
        return
      }
    }
    clockText.value = localClockText()
  } catch {
    if (!disposed) clockText.value = localClockText()
  } finally {
    hudClockPending = false
  }
}

function stopHudClock(): void {
  if (hudClockTimer !== null) {
    clearInterval(hudClockTimer)
    hudClockTimer = null
  }
}

function startHudClock(): void {
  if (hudClockTimer !== null) return
  void refreshHudClock()
  hudClockTimer = setInterval(() => void refreshHudClock(), 1000)
}

/* ---------------- preferences / auth ---------------- */

async function loadPrefs(): Promise<void> {
  const loaded = normalizePrefs(await loadStoredPrefs())
  Object.assign(prefs, loaded)
  Object.assign(danmakuStyle, loaded.danmakuStyle)
}

function savePrefsSoon(): void {
  if (prefsTimer) clearTimeout(prefsTimer)
  prefsTimer = setTimeout(() => {
    prefsTimer = null
    void savePrefs({
      ...prefs,
      danmakuStyle: { ...danmakuStyle },
    })
  }, 250)
}

function syncDanmakuStyle(): void {
  if (!danmakuHandle) return
  void danmakuHandle
    .update({
      speed: danmakuStyle.speed,
      fontSize: danmakuStyle.fontSize,
      opacity: danmakuStyle.opacity,
      area: danmakuStyle.area,
      fontFamily: danmakuStyle.fontFamily,
      fontWeight: danmakuStyle.fontWeight,
      color: danmakuStyle.color,
    })
    .catch(() => {})
}

async function refreshAuthStatus(): Promise<void> {
  if (!caps.auth || !vbox?.auth?.status) {
    loggedIn.value = false
    return
  }
  try {
    const result = await vbox.auth.status()
    loggedIn.value = Boolean(result?.loggedIn)
  } catch {
    loggedIn.value = false
  }
}

async function openLogin(): Promise<void> {
  if (!caps.auth || !vbox?.auth?.openLogin) {
    toast('当前宿主不支持抖音登录', 'warning')
    return
  }
  try {
    const result = await vbox.auth.openLogin({
      url: 'https://www.douyin.com/',
      readyCookie: 'sessionid',
      timeoutSecs: 180,
      windowWidth: 1280,
      windowHeight: 760,
      autoClickText: '登录',
    })
    if (result?.success) {
      loggedIn.value = true
      toast('登录成功，搜索将使用抖音登录态', 'success')
    } else {
      toast('已取消登录', 'info')
    }
  } catch (error) {
    toast(friendlyError(error, '打开登录窗口失败'), 'error')
  } finally {
    void refreshAuthStatus()
  }
}

async function logout(): Promise<void> {
  if (!vbox?.auth || typeof vbox.auth.logout !== 'function') {
    toast('当前宿主不支持退出登录', 'warning')
    return
  }
  try {
    let confirmed = true
    if (vbox.ui && typeof vbox.ui.confirm === 'function') {
      confirmed = await vbox.ui.confirm({
        title: '退出登录',
        message: '确定退出当前抖音登录状态？退出后搜索等需要登录的功能将不可用。',
        confirmText: '退出登录',
        cancelText: '取消',
        danger: true,
      })
    }
    if (!confirmed) return
    await vbox.auth.logout()
    loggedIn.value = false
    toast('已退出抖音登录', 'success')
  } catch (error) {
    toast(friendlyError(error, '退出登录失败'), 'error')
  } finally {
    void refreshAuthStatus()
  }
}

/* ---------------- mix (collection) helpers ---------------- */

const mixTotalEpisodes = computed(() => {
  const announced = mixDetail.value?.updatedEpisode || mixDetail.value?.mix.episodeCount || 0
  return Math.max(announced, mixEpisodes.value.length)
})

function mixEpisodeNumber(aweme: DouyinAweme, index: number): number {
  return aweme.episodeInMix > 0 ? aweme.episodeInMix : index + 1
}

function mixEpisodeLabel(aweme: DouyinAweme, index: number): string {
  const number = mixEpisodeNumber(aweme, index)
  const base = `第 ${number} 集`
  const raw = (aweme.desc || '').trim().replace(/\s+/g, ' ')
  if (!raw) return base
  const chars = Array.from(raw)
  const snippet = chars.slice(0, 12).join('')
  const suffix = chars.length > 12 ? '…' : ''
  return `${base} · ${snippet}${suffix}`
}

const activeMixOrdinal = computed(() => {
  const aweme = mixEpisodes.value[mixIndex.value]
  return aweme ? mixEpisodeNumber(aweme, mixIndex.value) : 0
})

const commentContext = computed(() => {
  const aweme = activeAweme.value
  if (!aweme) return ''
  if (mixMode.value && mixDetail.value) {
    return `第 ${activeMixOrdinal.value} 集 · ${mixDetail.value.mix.name || '合集'}`
  }
  return aweme.author.nickname ? `@${aweme.author.nickname}` : ''
})

const episodeProgress = computed(() => {
  const map = { ...episodeProgressBase.value }
  if (mixMode.value) {
    const aweme = activeAweme.value
    const total = duration.value || aweme?.durationSec || 0
    if (aweme && currentTime.value > 0 && total > 0) {
      map[aweme.id] = {
        positionSec: Math.round(currentTime.value),
        durationSec: Math.round(total),
      }
    }
  }
  return map
})

async function refreshEpisodeProgress(): Promise<void> {
  try {
    const records = await loadWatchRecords()
    const map: Record<string, { positionSec: number; durationSec: number }> = {}
    for (const record of records) {
      map[record.id] = { positionSec: record.positionSec, durationSec: record.durationSec }
    }
    episodeProgressBase.value = map
  } catch {
    // best effort; episode list still works without progress bars
  }
}

const canPrevControl = computed(() => {
  if (mixMode.value) return mixIndex.value > 0
  if (authorQueueMode.value) return authorQueueIndex.value > 0
  return activeIndex.value > 0
})
const canNextControl = computed(() => {
  if (mixMode.value) return mixIndex.value < mixEpisodes.value.length - 1 || mixHasMore.value
  if (authorQueueMode.value) {
    return (
      authorQueueIndex.value < authorQueuePosts.value.length - 1 ||
      (authorQueueHasMore.value && !authorQueueRestricted.value)
    )
  }
  const state = activeFeedState.value
  return state.index < state.items.length - 1 || state.hasMore
})

const mixStripEl = ref<HTMLElement | null>(null)
const mixStripOffset = ref(0)
const mixStripAnimate = ref(false)
const mixStripViewport = ref(0)
const mixStripWidths = ref<number[]>([])
const mixStripOffsets = ref<number[]>([])
const mixStripTotal = ref(0)
let mixStripObserver: ResizeObserver | null = null

function estimateChipTextWidth(label: string): number {
  let width = 0
  for (const char of label) width += /[\u0000-\u00ff]/.test(char) ? 6.8 : 12
  return width
}

function mixChipWidth(label: string): number {
  return Math.max(44, Math.min(190, Math.ceil(estimateChipTextWidth(label)) + 21))
}

const mixStripMaxOffset = computed(() =>
  Math.max(0, mixStripTotal.value - Math.max(0, mixStripViewport.value)),
)

function rebuildMixStrip(): void {
  const widths: number[] = []
  const offsets: number[] = []
  let cursor = 0
  for (let index = 0; index < mixEpisodes.value.length; index += 1) {
    const label = mixEpisodeLabel(mixEpisodes.value[index], index)
    const width = mixChipWidth(label)
    widths.push(width)
    offsets.push(cursor)
    cursor += width + 8
  }
  mixStripWidths.value = widths
  mixStripOffsets.value = offsets
  mixStripTotal.value = mixEpisodes.value.length ? cursor - 8 : 0
  mixStripOffset.value = Math.max(0, Math.min(mixStripMaxOffset.value, mixStripOffset.value))
}

function alignMixStrip(): void {
  const target = mixStripOffsets.value[mixIndex.value] ?? 0
  mixStripAnimate.value = false
  mixStripOffset.value = Math.max(0, Math.min(mixStripMaxOffset.value, target))
  requestAnimationFrame(() => {
    if (mixMode.value) mixStripAnimate.value = true
  })
}

function observeMixStrip(): void {
  const strip = mixStripEl.value
  if (!strip) {
    mixStripObserver?.disconnect()
    mixStripObserver = null
    return
  }
  mixStripViewport.value = strip.clientWidth
  if (typeof ResizeObserver === 'undefined') return
  mixStripObserver?.disconnect()
  mixStripObserver = new ResizeObserver(() => {
    const current = mixStripEl.value
    if (!current) return
    mixStripViewport.value = current.clientWidth
    rebuildMixStrip()
  })
  mixStripObserver.observe(strip)
}

function onMixStripWheel(event: WheelEvent): void {
  event.preventDefault()
  event.stopPropagation()
  if (mixStripMaxOffset.value <= 1) return
  const useX = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  let delta = useX ? event.deltaX : event.deltaY
  if (!delta) return
  if (event.deltaMode === 1) delta *= 16
  else if (event.deltaMode === 2) delta *= Math.max(1, mixStripViewport.value)
  mixStripAnimate.value = true
  mixStripOffset.value = Math.max(
    0,
    Math.min(mixStripMaxOffset.value, mixStripOffset.value + delta),
  )
}

function resetMixState(): void {
  mixToken += 1
  mixMode.value = false
  mixOpening.value = false
  mixDetail.value = null
  mixEpisodes.value = []
  mixIndex.value = 0
  mixCursor.value = 0
  mixHasMore.value = false
  mixLoadingMore.value = false
  mixInfoView.value = 'mix'
  episodesOpen.value = false
  mixInfoOpen.value = false
  mixStripAnimate.value = false
  mixStripOffset.value = 0
}

async function openMix(mix: DouyinMix, preferredAwemeId = ''): Promise<boolean> {
  if (!request) {
    toast('当前缺少网络能力，无法加载合集', 'warning')
    return false
  }
  if (mixOpening.value) return false
  if (mixMode.value && mixDetail.value?.mix.id === mix.id) return true
  const current = activeAweme.value
  const returnTime = authorQueueMode.value ? authorQueueReturnTime : currentTime.value
  mixOpening.value = true
  const token = ++mixToken
  try {
    const [detail, page] = await Promise.all([
      loadMixDetail(request, mix.id),
      loadMixAweme(request, mix.id, 0),
    ])
    if (disposed || token !== mixToken) return false
    if (!page.items.length) {
      throw new DouyinError('该合集暂无可播放视频', 'NOT_FOUND')
    }
    if (!mixMode.value) mixReturnTime = returnTime
    if (authorQueueMode.value) resetAuthorQueueState()
    mixDetail.value = detail
    mixEpisodes.value = page.items
    mixCursor.value = page.cursor
    mixHasMore.value = page.hasMore
    const preferred = preferredAwemeId || current?.id || ''
    let targetIndex = preferred
      ? page.items.findIndex((item) => item.id === preferred)
      : -1
    if (targetIndex < 0) targetIndex = 0
    mixIndex.value = targetIndex
    mixInfoView.value = 'mix'
    mixMode.value = true
    episodesOpen.value = false
    mixInfoOpen.value = false
    descExpanded.value = false
    const target = page.items[targetIndex]
    if (!current || target.id !== current.id) {
      await startPlayback(target)
    } else {
      syncPlayerControls()
      syncDanmakuVisibility()
    }
    return true
  } catch (error) {
    if (token === mixToken && !disposed) {
      toast(friendlyError(error, '加载合集失败'), 'error')
    }
    return false
  } finally {
    if (token === mixToken) mixOpening.value = false
  }
}

function exitMixMode(): void {
  if (!mixMode.value) return
  const returnTime = mixReturnTime
  resetMixState()
  const target = feedAweme.value
  if (target) void startPlayback(target, { startSec: returnTime })
  syncPlayerControls()
  syncDanmakuVisibility()
}

async function loadMoreMix(): Promise<boolean> {
  const detail = mixDetail.value
  if (!request || !detail || mixLoadingMore.value || !mixHasMore.value) return false
  const token = mixToken
  mixLoadingMore.value = true
  try {
    const page = await loadMixAweme(request, detail.mix.id, mixCursor.value)
    if (disposed || token !== mixToken) return false
    const seen = new Set(mixEpisodes.value.map((item) => item.id))
    const additions = page.items.filter((item) => !seen.has(item.id))
    if (additions.length) {
      mixEpisodes.value = [...mixEpisodes.value, ...additions]
    }
    mixCursor.value = page.cursor
    mixHasMore.value = page.hasMore && additions.length > 0
    syncPlayerControls()
    return additions.length > 0
  } catch (error) {
    if (token === mixToken && !disposed) {
      toast(friendlyError(error, '加载更多剧集失败'), 'error')
    }
    return false
  } finally {
    if (token === mixToken) mixLoadingMore.value = false
  }
}

function selectMixEpisode(index: number): void {
  if (!mixMode.value || index < 0 || index >= mixEpisodes.value.length) return
  episodesOpen.value = false
  if (index === mixIndex.value) {
    syncPlayerControls()
    return
  }
  void persistWatch(true)
  mixIndex.value = index
  descExpanded.value = false
  void startPlayback(mixEpisodes.value[index])
  syncPlayerControls()
}

async function stepMix(delta: number, auto = false): Promise<void> {
  if (!mixEpisodes.value.length) return
  const targetIndex = mixIndex.value + delta
  if (targetIndex < 0) {
    if (!auto) toast('已经是第一集', 'info')
    return
  }
  if (targetIndex >= mixEpisodes.value.length) {
    if (delta > 0 && mixHasMore.value) {
      const added = await loadMoreMix()
      if (added && targetIndex < mixEpisodes.value.length) {
        goToSlide(targetIndex)
        return
      }
    }
    if (!auto) toast('已经是最后一集', 'info')
    return
  }
  goToSlide(targetIndex)
}

function openMixFromCurrent(): void {
  const aweme = activeAweme.value
  const mix = aweme?.mix
  if (!mix) {
    toast('当前视频不在合集中', 'info')
    return
  }
  void openMix(mix, aweme?.id || '')
}

function openEpisodeSheet(): void {
  mixInfoOpen.value = false
  void refreshEpisodeProgress()
  if (mixMode.value) {
    episodesOpen.value = true
    syncPlayerControls()
    return
  }
  const aweme = activeAweme.value
  const mix = aweme?.mix
  if (!mix) {
    toast('当前视频不在合集中', 'info')
    return
  }
  const awemeId = aweme?.id || ''
  void openMix(mix, awemeId).then((opened) => {
    if (!opened || disposed) return
    episodesOpen.value = true
    syncPlayerControls()
  })
}

/* ---------------- author / overlay helpers ---------------- */

/* ---------------- author works playback ---------------- */

function resetAuthorQueueState(): void {
  authorQueueToken += 1
  authorQueueMode.value = false
  authorQueueAuthor.value = null
  authorQueuePosts.value = []
  authorQueueIndex.value = 0
  authorQueueCursor.value = 0
  authorQueueHasMore.value = false
  authorQueueLoadingMore.value = false
  authorQueueRestricted.value = false
}

function onPlayAuthorPost(payload: DouyinAuthorPlayback): void {
  const posts = payload.posts.slice()
  if (!posts.length) return
  const index = Math.max(0, Math.min(posts.length - 1, Math.floor(payload.index)))
  const returnTime = mixMode.value ? mixReturnTime : currentTime.value
  const keepReturnTime = authorQueueMode.value
  authorOpen.value = false
  void persistWatch(true)
  if (mixMode.value) resetMixState()
  if (!keepReturnTime) authorQueueReturnTime = returnTime
  authorQueueToken += 1
  authorQueueAuthor.value = { ...payload.author }
  authorQueuePosts.value = posts
  authorQueueIndex.value = index
  authorQueueCursor.value = payload.cursor
  authorQueueHasMore.value = payload.hasMore && posts.length > 0
  authorQueueLoadingMore.value = false
  authorQueueRestricted.value = false
  authorQueueMode.value = true
  descExpanded.value = false
  episodesOpen.value = false
  mixInfoOpen.value = false
  void startPlayback(posts[index])
  syncPlayerControls()
  syncDanmakuVisibility()
}

function exitAuthorQueue(): void {
  if (!authorQueueMode.value) return
  const returnTime = authorQueueReturnTime
  resetAuthorQueueState()
  const target = feedAweme.value
  if (target) void startPlayback(target, { startSec: returnTime })
  syncPlayerControls()
  syncDanmakuVisibility()
}

async function loadMoreAuthorPosts(): Promise<boolean> {
  if (
    !request ||
    !authorQueueMode.value ||
    authorQueueLoadingMore.value ||
    !authorQueueHasMore.value
  ) {
    return false
  }
  const secUid = (authorQueueAuthor.value?.secUid || '').trim()
  if (!secUid) {
    authorQueueHasMore.value = false
    return false
  }
  const token = authorQueueToken
  authorQueueLoadingMore.value = true
  try {
    const page = await loadUserPosts(request, secUid, authorQueueCursor.value, 20)
    if (disposed || token !== authorQueueToken) return false
    if (page.restricted) {
      authorQueueRestricted.value = true
      authorQueueHasMore.value = false
      return false
    }
    const seen = new Set(authorQueuePosts.value.map((item) => item.id))
    const additions = page.items.filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    if (additions.length) {
      authorQueuePosts.value = [...authorQueuePosts.value, ...additions]
    }
    authorQueueCursor.value = page.cursor
    authorQueueHasMore.value = page.hasMore && additions.length > 0
    return additions.length > 0
  } catch (error) {
    if (token === authorQueueToken && !disposed) {
      toast(friendlyError(error, '加载更多作者作品失败'), 'error')
    }
    return false
  } finally {
    if (token === authorQueueToken) {
      authorQueueLoadingMore.value = false
      syncPlayerControls()
    }
  }
}

function selectAuthorPost(index: number): void {
  if (!authorQueueMode.value || index < 0 || index >= authorQueuePosts.value.length) return
  if (index === authorQueueIndex.value) {
    syncPlayerControls()
    return
  }
  void persistWatch(true)
  authorQueueIndex.value = index
  descExpanded.value = false
  const target = authorQueuePosts.value[index]
  if (target) void startPlayback(target)
  syncPlayerControls()
  if (index >= authorQueuePosts.value.length - 2 && authorQueueHasMore.value) {
    void loadMoreAuthorPosts()
  }
}

async function stepAuthorQueue(delta: number, auto = false): Promise<void> {
  if (!authorQueuePosts.value.length) return
  const targetIndex = authorQueueIndex.value + delta
  if (targetIndex < 0) {
    if (!auto) toast('已经是第一个作品', 'info')
    return
  }
  if (targetIndex >= authorQueuePosts.value.length) {
    if (delta > 0 && authorQueueHasMore.value) {
      const added = await loadMoreAuthorPosts()
      if (added && targetIndex < authorQueuePosts.value.length) {
        goToSlide(targetIndex)
        return
      }
    }
    if (!auto) {
      toast(
        authorQueueRestricted.value
          ? '更多作品需登录抖音或在抖音 App 查看'
          : '已经是最后一个作品',
        'info',
      )
    }
    return
  }
  goToSlide(targetIndex)
}

function openAuthor(author: DouyinAuthor | null | undefined): void {
  if (!author || (!author.secUid && !author.nickname)) return
  authorTarget.value = { ...author }
  authorOpen.value = true
}

function openActiveAuthor(): void {
  openAuthor(activeAweme.value?.author)
}

function onOpenCommentAuthor(comment: DouyinComment): void {
  openAuthor({
    secUid: comment.authorSecUid,
    uid: comment.authorUid,
    nickname: comment.authorName,
    uniqueId: comment.authorUniqueId,
    signature: '',
    avatar: comment.avatar,
    followerCount: 0,
    awemeCount: 0,
    followingCount: 0,
    totalFavorited: 0,
    verify: '',
  })
}

const authorMix = computed<DouyinMix | null>(() => {
  const author = authorTarget.value
  const aweme = activeAweme.value
  if (!author || !aweme?.mix) return null
  return author.secUid && aweme.author.secUid === author.secUid ? aweme.mix : null
})

function onOpenMixFromAuthor(mix: DouyinMix): void {
  authorOpen.value = false
  void openMix(mix, activeAweme.value?.id || '')
}

/* ---------------- player controls ---------------- */

function activeDownloadState(): 'idle' | 'downloading' | 'paused' {
  const aweme = activeAweme.value
  if (!aweme) return 'idle'
  const state = downloadStates.value[aweme.id]
  if (!state) return 'idle'
  if (state.status === 'downloading' || state.status === 'queued') return 'downloading'
  if (state.status === 'paused') return 'paused'
  return 'idle'
}

function controlsButtons(live = false): VBoxPlayerControlButton[] {
  if (live) return ['play', 'replay', 'volume', 'fullscreen']
  const buttons: VBoxPlayerControlButton[] = [
    'prev',
    'play',
    'next',
    'replay',
    'episodes',
    'danmaku',
    'mini-progress',
    'quality',
    'rate',
    'volume',
    'fullscreen',
  ]
  if (caps.filters) buttons.splice(buttons.length - 2, 0, 'enhance')
  if (caps.download) buttons.splice(buttons.length - 2, 0, 'download')
  return buttons
}

function buildControlsPatch(): VBoxPlayerControlsOptions {
  const aweme = activeAweme.value
  const isLive = Boolean(aweme?.isLive)
  const qualities: VBoxPlayerControlQuality[] = aweme && !aweme.isImage && !isLive
    ? aweme.streams.map((stream) => ({
        id: stream.id,
        label: stream.label,
        detail: stream.detail || undefined,
      }))
    : []
  const chapters: VBoxPlayerControlChapter[] =
    aweme?.chapters?.length && !isLive
      ? aweme.chapters.map((chapter) => ({
          startSec: chapter.startSec,
          endSec: chapter.endSec,
          title: chapter.title,
          ...(chapter.image ? { image: chapter.image } : {}),
        }))
      : []
  const preview: VBoxPlayerControlPreview | null =
    aweme?.preview && !isLive && !aweme.isImage
      ? {
          intervalSec: aweme.preview.intervalSec,
          sheets: aweme.preview.sheets.map((sheet) => ({
            url: sheet.url,
            cols: sheet.cols,
            rows: sheet.rows,
            cellWidth: sheet.cellWidth,
            cellHeight: sheet.cellHeight,
            ...(sheet.startSec !== undefined ? { startSec: sheet.startSec } : {}),
            ...(sheet.frameCount !== undefined ? { frameCount: sheet.frameCount } : {}),
          })),
        }
      : null
  const episodes: VBoxPlayerControlEpisode[] = mixMode.value
    ? mixEpisodes.value.map((item, index) => ({
        title: `第${mixEpisodeNumber(item, index)}集`,
      }))
    : []
  return {
    buttons: controlsButtons(isLive),
    episodes,
    episodesExternal: true,
    activeEpisode: mixMode.value ? mixIndex.value : -1,
    prevDisabled: !canPrevControl.value,
    nextDisabled: !canNextControl.value,
    qualities,
    activeQuality: isLive ? '' : activeStreamId.value,
    danmaku: isLive ? false : danmakuEnabled.value,
    danmakuInput: !isLive,
    danmakuInputPlaceholder: '发一条友善的弹幕吧',
    danmakuOpacity: danmakuStyle.opacity,
    danmakuSpeed: danmakuStyle.speed,
    danmakuFontSize: danmakuStyle.fontSize,
    danmakuArea: danmakuStyle.area,
    danmakuFontFamily: danmakuStyle.fontFamily,
    danmakuFontWeight: danmakuStyle.fontWeight,
    danmakuColor: danmakuStyle.color,
    miniProgress: isLive ? false : miniProgressEnabled.value,
    chapters,
    highlightPoints: isLive ? [] : highlightPoints.value,
    preview,
    downloadState: activeDownloadState(),
    hidden: !props.pageActive || overlayOpen.value || !aweme || aweme.isImage,
    loading: playState.value === 'opening' || feedLoading.value || mixOpening.value,
  }
}

function syncPlayerControls(): void {
  if (!playerControls) return
  void playerControls.update(buildControlsPatch()).catch(() => {})
}

function mountPlayerControls(): void {
  if (!caps.controls || !vbox?.player?.controls) return
  const token = ++controlsMountToken
  void vbox.player.controls
    .mount(buildControlsPatch())
    .then((handle) => {
      if (disposed || token !== controlsMountToken) {
        void handle.destroy().catch(() => {})
        return
      }
      playerControls = handle
      playerControlsOff = handle.on('action', onPlayerControlAction)
      syncPlayerControls()
    })
    .catch(() => {
      // Host without controls: playback and gestures still work.
    })
}

function unmountPlayerControls(): void {
  controlsMountToken += 1
  if (playerControlsOff) {
    try {
      playerControlsOff()
    } catch {
      // already detached
    }
    playerControlsOff = null
  }
  const handle = playerControls
  playerControls = null
  if (handle) void handle.destroy().catch(() => {})
}

function sendDanmakuFromBar(raw: string): void {
  const text = raw.trim()
  if (!text) {
    toast('请输入弹幕内容', 'warning')
    return
  }
  if (Array.from(text).length > 50) {
    toast('弹幕最多 50 个字', 'warning')
    return
  }
  const aweme = activeAweme.value
  if (!aweme || aweme.isImage) {
    toast('当前作品不支持发送弹幕', 'info')
    return
  }
  if (!loggedIn.value) {
    toast('发送弹幕需要先登录抖音账号', 'warning')
    return
  }
  toast('当前版本仅支持弹幕浏览；发送弹幕需要抖音客户端签名，请前往抖音发送', 'info')
}

function updateDanmakuStyle(patch: Partial<DouyinDanmakuStyle>): void {
  Object.assign(danmakuStyle, patch)
  syncDanmakuStyle()
  syncPlayerControls()
  savePrefsSoon()
}

/* ---------------- local favorites + downloads ---------------- */

function favoriteIdOf(aweme: DouyinAweme): string {
  return `douyin:${aweme.id}`
}

function isFavoriteAweme(aweme: DouyinAweme | null | undefined): boolean {
  if (!aweme) return false
  if (favoriteIds.value.includes(favoriteIdOf(aweme))) return true
  return loggedIn.value && Boolean(aweme.userCollected)
}

function cleanFavoriteText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max)
}

async function loadFavorites(): Promise<void> {
  if (!caps.favorites || !vbox?.favorites?.list) {
    favoriteItems.value = []
    favoriteIds.value = []
    favoriteError.value = '当前宿主不支持收藏'
    return
  }
  favoriteLoading.value = true
  favoriteError.value = ''
  try {
    const list = await vbox.favorites.list()
    favoriteItems.value = Array.isArray(list) ? list : []
    favoriteIds.value = favoriteItems.value.map((item) => item.id)
  } catch (error) {
    favoriteError.value = friendlyError(error, '读取收藏失败')
  } finally {
    favoriteLoading.value = false
  }
}

async function toggleFavorite(aweme: DouyinAweme | null | undefined): Promise<void> {
  if (!aweme || collectBusy.value) return
  const id = favoriteIdOf(aweme)
  const localExists = favoriteIds.value.includes(id)
  const remoteExists = loggedIn.value && Boolean(aweme.userCollected)
  const want = !(localExists || remoteExists)
  collectBusy.value = true
  let remoteError = ''
  let remoteAccepted = !loggedIn.value
  if (loggedIn.value) {
    if (!request) {
      collectBusy.value = false
      toast('当前缺少网络能力，无法同步抖音收藏', 'warning')
      return
    }
    try {
      await setAwemeCollect(request, aweme.id, want)
      remoteAccepted = true
      aweme.userCollected = want
      if (want) aweme.stats.collectCount += 1
      else aweme.stats.collectCount = Math.max(0, aweme.stats.collectCount - 1)
    } catch (error) {
      remoteError = friendlyError(error, want ? '收藏失败' : '取消收藏失败')
    }
  }
  let localError = ''
  let localChanged = false
  if (caps.favorites && vbox?.favorites) {
    try {
      if (want && !localExists) {
        const item = await vbox.favorites.add({
          id,
          name: cleanFavoriteText(aweme.desc || aweme.author.nickname || '抖音视频', 200) || '抖音视频',
          cover: aweme.cover,
          area: cleanFavoriteText(aweme.author.nickname, 32),
          remark: cleanFavoriteText(`抖音 · @${aweme.author.nickname || '抖音用户'}`, 200),
        })
        favoriteIds.value = [...favoriteIds.value.filter((row) => row !== id), id]
        favoriteItems.value = [item, ...favoriteItems.value.filter((row) => row.id !== id)]
        favoriteError.value = ''
        localChanged = true
      } else if (!want && localExists) {
        await vbox.favorites.remove(id)
        favoriteIds.value = favoriteIds.value.filter((row) => row !== id)
        favoriteItems.value = favoriteItems.value.filter((row) => row.id !== id)
        localChanged = true
      }
    } catch (error) {
      localError = friendlyError(error, want ? '保存到 VBox 收藏失败' : '从 VBox 收藏移除失败')
    }
  } else if (!loggedIn.value) {
    localError = '当前宿主不支持收藏'
  }
  collectBusy.value = false
  if (want) {
    if (localChanged && remoteError) {
      toast(`抖音收藏同步失败（${remoteError}），已保存到 VBox 收藏`, 'warning')
    } else if (remoteAccepted && !localError) {
      toast(loggedIn.value ? '已收藏' : '已收藏到 VBox 收藏', 'success')
    } else if (localChanged || localExists) {
      toast(loggedIn.value ? '已收藏' : '已收藏到 VBox 收藏', 'success')
    } else {
      toast(remoteError || localError || '收藏失败', 'error')
    }
  } else if (remoteError && localChanged) {
    toast(`抖音取消收藏同步失败（${remoteError}），已从 VBox 收藏移除`, 'warning')
  } else if (remoteError) {
    toast(remoteError, 'error')
  } else if (localError) {
    toast(localError, 'error')
  } else {
    toast('已取消收藏', 'info')
  }
}

async function removeFavoriteItem(item: VBoxFavoriteItem): Promise<void> {
  if (!caps.favorites || !vbox?.favorites) return
  let remoteError = ''
  const rawId = item.id.replace(/^douyin:/, '')
  if (loggedIn.value && request && /^\d{10,30}$/.test(rawId)) {
    try {
      await setAwemeCollect(request, rawId, false)
    } catch (error) {
      remoteError = friendlyError(error, '取消抖音收藏失败')
    }
  }
  try {
    await vbox.favorites.remove(item.id)
    favoriteIds.value = favoriteIds.value.filter((id) => id !== item.id)
    favoriteItems.value = favoriteItems.value.filter((row) => row.id !== item.id)
    const current = activeAweme.value
    if (current && current.id === rawId) current.userCollected = false
    if (remoteError) toast(`已从 VBox 收藏移除，但抖音取消收藏同步失败（${remoteError}）`, 'warning')
    else toast('已取消收藏', 'info')
  } catch (error) {
    toast(friendlyError(error, '取消收藏失败'), 'error')
  }
}

async function openFavoriteItem(item: VBoxFavoriteItem): Promise<void> {
  if (!request) return
  historyOpen.value = false
  const id = item.id.replace(/^douyin:/, '')
  toast('正在打开收藏的视频…', 'info')
  try {
    const aweme = await loadShareDetail(request, id)
    insertAndPlay(aweme)
  } catch (error) {
    toast(friendlyError(error, '打开收藏视频失败'), 'error')
  }
}

function initDownloadWatch(): void {
  if (!caps.download || !vbox?.download?.onChange || stopDownloadWatch) return
  stopDownloadWatch = vbox.download.onChange((task) => {
    if (!task?.id) return
    const awemeId = downloadTaskToAweme.get(task.id)
    if (!awemeId) return
    const previous = downloadStates.value[awemeId]
    downloadStates.value = {
      ...downloadStates.value,
      [awemeId]: { taskId: task.id, status: task.status },
    }
    if (previous?.status !== task.status) {
      if (task.status === 'completed') toast('视频下载完成', 'success')
      else if (task.status === 'failed') toast(`下载失败：${task.error || '请稍后重试'}`, 'error')
    }
    syncPlayerControls()
  })
  void vbox.download
    .list()
    .then((tasks) => {
      for (const task of tasks || []) {
        if (!task?.id) continue
        const awemeId = downloadTaskToAweme.get(task.id)
        if (!awemeId) continue
        downloadStates.value = {
          ...downloadStates.value,
          [awemeId]: { taskId: task.id, status: task.status },
        }
      }
      syncPlayerControls()
    })
    .catch(() => {})
}

async function enqueueDownload(aweme: DouyinAweme | null | undefined, silent = false): Promise<boolean> {
  if (!aweme) return false
  if (!caps.download || !vbox?.download?.create) {
    toast('当前宿主不支持下载', 'warning')
    return false
  }
  if (aweme.isImage) {
    if (!silent) toast('图文作品暂不支持下载', 'info')
    return false
  }
  if (downloadStates.value[aweme.id]?.status === 'downloading') {
    if (!silent) toast('该视频已在下载队列中', 'info')
    return true
  }
  let stream = selectPlaybackStream(aweme, {
    preferredId: activeAweme.value?.id === aweme.id ? activeStreamId.value : prefs.qualityId,
  })
  if (stream && stream.id === URI_FALLBACK_STREAM_ID && request) {
    const candidates = await resolveUriFallbackStreamsCached(request, aweme)
    if (candidates.length) stream = candidates[0]
  }
  if (!stream) {
    if (!silent) toast('该作品暂无可下载地址', 'warning')
    return false
  }
  try {
    const task = await vbox.download.create({
      url: stream.url,
      title: aweme.desc ? aweme.desc.slice(0, 80) : '抖音视频',
      seriesTitle: mixMode.value && mixDetail.value?.mix.name ? mixDetail.value.mix.name : undefined,
      episodeTitle: aweme.desc ? aweme.desc.slice(0, 80) : '抖音视频',
      cover: aweme.cover,
      referer: 'https://www.douyin.com/',
      userAgent: DOUYIN_UA,
      danmaku:
        aweme.id === activeAweme.value?.id && danmakuItems.value.length
          ? danmakuItems.value.map((item) => ({
              id: item.id,
              timeMs: item.offsetMs,
              text: item.text,
              mode: 'rtl' as const,
            }))
          : undefined,
    })
    downloadTaskToAweme.set(task.id, aweme.id)
    downloadStates.value = {
      ...downloadStates.value,
      [aweme.id]: { taskId: task.id, status: task.status },
    }
    syncPlayerControls()
    if (!silent) toast('已加入下载队列', 'success')
    return true
  } catch (error) {
    if (!silent) toast(friendlyError(error, '创建下载任务失败'), 'error')
    return false
  }
}

async function downloadAllEpisodes(): Promise<void> {
  if (mixMode.value && mixEpisodes.value.length) {
    let count = 0
    for (const episode of mixEpisodes.value) {
      if (await enqueueDownload(episode, true)) count += 1
    }
    toast(count ? `已加入 ${count} 个下载任务` : '没有可下载的视频', count ? 'success' : 'info')
    return
  }
  await enqueueDownload(activeAweme.value)
}

async function toggleActiveDownloadPause(resume: boolean): Promise<void> {
  const aweme = activeAweme.value
  const state = aweme ? downloadStates.value[aweme.id] : undefined
  if (!state || !vbox?.download) {
    toast('当前没有下载任务', 'info')
    return
  }
  try {
    if (resume) await vbox.download.resume(state.taskId)
    else await vbox.download.pause(state.taskId)
    toast(resume ? '已继续下载' : '已暂停下载', 'info')
  } catch (error) {
    toast(friendlyError(error, resume ? '继续下载失败' : '暂停下载失败'), 'error')
  }
}

function onPlayerControlAction(action: VBoxPlayerControlsAction): void {
  switch (action.type) {
    case 'prev':
      prevVideo()
      break
    case 'next':
      void nextVideo()
      break
    case 'episodes':
      openEpisodeSheet()
      break
    case 'send-danmaku':
      if (typeof action.text === 'string') sendDanmakuFromBar(action.text)
      break
    case 'download-current':
      void enqueueDownload(activeAweme.value)
      break
    case 'download-all':
      void downloadAllEpisodes()
      break
    case 'download-pause':
      void toggleActiveDownloadPause(false)
      break
    case 'download-resume':
      void toggleActiveDownloadPause(true)
      break
    case 'select-quality': {
      const aweme = activeAweme.value
      if (aweme && action.qualityId && action.qualityId !== activeStreamId.value) {
        prefs.qualityId = action.qualityId
        savePrefsSoon()
        void startPlayback(aweme, { streamId: action.qualityId, startSec: currentTime.value })
      }
      break
    }
    case 'toggle-danmaku':
      danmakuEnabled.value = !danmakuEnabled.value
      savePrefsSoon()
      break
    case 'set-danmaku-opacity':
      if (typeof action.value === 'number') updateDanmakuStyle({ opacity: action.value })
      break
    case 'set-danmaku-speed':
      if (typeof action.value === 'number') updateDanmakuStyle({ speed: action.value })
      break
    case 'set-danmaku-font-size':
      if (typeof action.value === 'number') updateDanmakuStyle({ fontSize: action.value })
      break
    case 'set-danmaku-area':
      if (action.area) updateDanmakuStyle({ area: action.area })
      break
    case 'set-danmaku-font-family':
      if (action.fontFamily) updateDanmakuStyle({ fontFamily: action.fontFamily })
      break
    case 'set-danmaku-font-weight':
      if (typeof action.fontWeight === 'number') updateDanmakuStyle({ fontWeight: action.fontWeight })
      break
    case 'set-danmaku-color':
      if (typeof action.color === 'string') updateDanmakuStyle({ color: action.color })
      break
    case 'toggle-mini-progress':
      miniProgressEnabled.value = !miniProgressEnabled.value
      savePrefsSoon()
      break
    case 'replay': {
      const aweme = activeAweme.value
      if (aweme) void startPlayback(aweme, { startSec: 0, streamId: activeStreamId.value || undefined })
      break
    }
    case 'volume':
      if (typeof action.value === 'number') {
        volume.value = Math.max(0, Math.min(100, Math.round(action.value)))
      }
      if (typeof action.muted === 'boolean') muted.value = action.muted
      savePrefsSoon()
      break
    case 'mute':
      if (typeof action.muted === 'boolean') muted.value = action.muted
      savePrefsSoon()
      break
    case 'rate':
      if (typeof action.value === 'number' && Number.isFinite(action.value)) {
        prefs.rate = Math.min(4, Math.max(0.25, Math.round(action.value * 100) / 100))
        savePrefsSoon()
      }
      break
    default:
      break
  }
}

function setupControlsVisibility(): void {
  const controlsApi = vbox?.player?.controls
  if (controlsApi && typeof controlsApi.onVisibility === 'function') {
    try {
      stopControlsVisibility = controlsApi.onVisibility((visible) => {
        controlsVisible.value = Boolean(visible)
      })
      return
    } catch {
      stopControlsVisibility = null
    }
  }
  window.addEventListener('vbox:controls-visible', onLegacyControlsVisible)
}

function onLegacyControlsVisible(event: Event): void {
  const detail = (event as CustomEvent<{ visible?: boolean }>).detail
  controlsVisible.value = Boolean(detail?.visible)
}

/* ---------------- danmaku overlay ---------------- */

function toSdkDanmakuItem(item: {
  id: string
  offsetMs: number
  text: string
}): VBoxDanmakuItem {
  return {
    id: item.id,
    timeMs: Math.max(0, Math.floor(item.offsetMs)),
    text: item.text,
    mode: 'rtl',
  }
}

function danmakuVisible(): boolean {
  return (
    props.pageActive &&
    danmakuEnabled.value &&
    !overlayOpen.value &&
    !activeAweme.value?.isImage &&
    (playState.value === 'playing' || playState.value === 'paused')
  )
}

function syncDanmakuItems(): void {
  if (!danmakuHandle) return
  void danmakuHandle.setItems(danmakuItems.value.map(toSdkDanmakuItem)).catch(() => {})
}

function syncDanmakuVisibility(): void {
  if (!danmakuHandle) return
  void danmakuHandle.update({ enabled: danmakuVisible() }).catch(() => {})
}

function mountDanmakuOverlay(): void {
  if (!caps.danmaku || !vbox?.danmaku) return
  const token = ++danmakuMountToken
  void vbox.danmaku
    .mount({
      items: danmakuItems.value.map(toSdkDanmakuItem),
      enabled: danmakuVisible(),
      speed: danmakuStyle.speed,
      fontSize: danmakuStyle.fontSize,
      opacity: danmakuStyle.opacity,
      area: danmakuStyle.area,
      fontFamily: danmakuStyle.fontFamily,
      fontWeight: danmakuStyle.fontWeight,
      color: danmakuStyle.color,
    })
    .then((handle) => {
      if (disposed || token !== danmakuMountToken) {
        void handle.destroy().catch(() => {})
        return
      }
      danmakuHandle = handle
      syncDanmakuItems()
      syncDanmakuVisibility()
    })
    .catch(() => {
      // No danmaku overlay on unsupported hosts.
    })
}

function unmountDanmakuOverlay(): void {
  danmakuMountToken += 1
  const handle = danmakuHandle
  danmakuHandle = null
  if (handle) void handle.destroy().catch(() => {})
}

async function loadDanmakuFor(aweme: DouyinAweme, token: number): Promise<void> {
  if (!request || aweme.isImage || aweme.isLive) {
    danmakuItems.value = []
    syncDanmakuItems()
    return
  }
  danmakuItems.value = []
  syncDanmakuItems()
  const page = await loadDanmaku(request, aweme.id, aweme.durationSec)
  if (disposed || token !== playToken) return
  danmakuItems.value = page.items.map((item) => ({
    id: item.id,
    offsetMs: item.offsetMs,
    text: item.text,
    diggCount: item.diggCount,
  }))
  syncDanmakuItems()
}

/* ---------------- feed / playback ---------------- */

/* ---------------- tab feeds / playback ---------------- */

let morePromise: Promise<boolean> | null = null

function uniqueAdditions(existing: DouyinAweme[], incoming: DouyinAweme[]): DouyinAweme[] {
  const seen = new Set(existing.map((item) => item.id))
  const additions: DouyinAweme[] = []
  for (const item of incoming) {
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    additions.push(item)
  }
  return additions
}

async function fetchTabPage(
  tab: DouyinFeedTab,
  reset: boolean,
): Promise<{ items: DouyinAweme[]; hasMore: boolean }> {
  const state = tabFeeds[tab]
  if (!request) {
    throw new DouyinError(
      !caps.crypto
        ? '当前 VBox 不支持 SDK 加密原语，无法生成抖音请求签名'
        : '当前 VBox 缺少网络能力，无法加载抖音',
      'UNSUPPORTED',
    )
  }
  if (tab === 'recommend') {
    if (!feed) throw new DouyinError('当前 VBox 缺少网络能力，无法加载抖音', 'UNSUPPORTED')
    if (reset) {
      feed.reset()
      state.refreshIndex = 0
    }
    const items = await feed.next()
    return { items, hasMore: true }
  }
  if (tab === 'featured') {
    const nextIndex = reset ? 1 : state.refreshIndex + 1
    const page = await loadFeaturedFeed(request, nextIndex)
    state.refreshIndex = nextIndex
    state.cursor = nextIndex
    return { items: page.items, hasMore: page.hasMore && page.items.length > 0 }
  }
  if (tab === 'follow') {
    const page = await loadFollowFeed(request, reset ? 0 : state.cursor)
    state.cursor = page.cursor
    return { items: page.items, hasMore: page.hasMore }
  }
  if (tab === 'friend') {
    const page = await loadFriendFeed(request, reset ? 0 : state.cursor)
    state.cursor = page.cursor
    return { items: page.items, hasMore: page.hasMore }
  }
  const page = await loadLiveFeed(request)
  return { items: page.items, hasMore: false }
}

async function loadTabFeed(
  tab: DouyinFeedTab,
  options: { force?: boolean } = {},
): Promise<boolean> {
  const state = tabFeeds[tab]
  const force = Boolean(options.force)
  if (state.loading) return false
  if (!force && state.loaded) return true
  if ((tab === 'follow' || tab === 'friend') && !loggedIn.value) {
    state.items = []
    state.index = 0
    state.cursor = 0
    state.hasMore = false
    state.loaded = true
    state.error = ''
    return true
  }
  state.loading = true
  state.error = ''
  if (force) {
    state.items = []
    state.index = 0
    state.cursor = 0
    state.hasMore = true
    state.loaded = false
  }
  try {
    const page = await fetchTabPage(tab, true)
    if (disposed) return false
    state.items = page.items
    state.index = 0
    state.hasMore = page.hasMore
    state.loaded = true
    return page.items.length > 0
  } catch (error) {
    state.error = friendlyError(error, `加载${FEED_TAB_META[tab].label}失败`)
    state.loaded = true
    return false
  } finally {
    state.loading = false
  }
}

async function doEnsureMore(): Promise<boolean> {
  const tab = activeTab.value
  const state = tabFeeds[tab]
  if (!request || state.loadingMore || !state.hasMore) return false
  if ((tab === 'follow' || tab === 'friend') && !loggedIn.value) return false
  state.loadingMore = true
  try {
    const page = await fetchTabPage(tab, false)
    if (disposed) return false
    const additions = uniqueAdditions(state.items, page.items)
    if (additions.length) state.items.push(...additions)
    state.hasMore = page.hasMore && additions.length > 0
    return additions.length > 0
  } catch (error) {
    if (!state.items.length) state.error = friendlyError(error, `加载${FEED_TAB_META[tab].label}失败`)
    else toast(friendlyError(error, '加载更多失败'), 'error')
    return false
  } finally {
    state.loadingMore = false
  }
}

function ensureMore(): Promise<boolean> {
  if (morePromise) return morePromise
  morePromise = doEnsureMore().finally(() => {
    morePromise = null
  })
  return morePromise
}

async function activateTab(tab: DouyinFeedTab, options: { force?: boolean } = {}): Promise<void> {
  if (overlayOpen.value) return
  const force = Boolean(options.force)
  const switching = tab !== activeTab.value
  const state = tabFeeds[tab]
  if (!switching && !force && state.loaded) return
  if (switching || force) {
    void persistWatch(true)
    playToken += 1
    await stopHandleOnly()
    playState.value = 'idle'
    currentTime.value = 0
    duration.value = 0
    descExpanded.value = false
    if (switching) activeTab.value = tab
    if (switching) hideContinueBar()
  }
  if (switching || force || !state.loaded) {
    const ok = await loadTabFeed(tab, { force })
    if (disposed || activeTab.value !== tab) return
    if (!ok && state.error) {
      syncPlayerControls()
      syncDanmakuVisibility()
      return
    }
  }
  await nextTick()
  if (disposed || activeTab.value !== tab) return
  const target = state.items[state.index] || state.items[0]
  if (target) {
    state.index = Math.max(0, state.items.indexOf(target))
    if (!props.pageActive) {
      pendingActiveStart = true
      syncPlayerControls()
      syncDanmakuVisibility()
      return
    }
    pendingActiveStart = false
    await startPlayback(target)
    if (state.items.length > 0 && state.index >= state.items.length - 3) void ensureMore()
  } else {
    pendingActiveStart = false
    syncPlayerControls()
    syncDanmakuVisibility()
  }
}

function retryInitial(): void {
  if (mixMode.value) {
    resetMixState()
  }
  if (authorQueueMode.value) {
    resetAuthorQueueState()
  }
  void activateTab(activeTab.value, { force: true })
}

function onFeedTabClick(tab: DouyinFeedTab): void {
  if (Date.now() < tabClickSuppressUntil) return
  if (mixMode.value || authorQueueMode.value) {
    resetMixState()
    resetAuthorQueueState()
  }
  if (tab === activeTab.value) {
    void activateTab(tab, { force: true })
    return
  }
  void activateTab(tab)
}

function reorderFeedTab(source: DouyinFeedTab, target: DouyinFeedTab): void {
  if (source === target) return
  const order = orderedTabs.value.map((item) => item.key)
  const from = order.indexOf(source)
  const to = order.indexOf(target)
  if (from < 0 || to < 0) return
  order.splice(from, 1)
  order.splice(to, 0, source)
  prefs.feedTabOrder = order
  savePrefsSoon()
}

function onTabPointerDown(event: PointerEvent, tab: DouyinFeedTab): void {
  if (event.button !== 0 || orderedTabs.value.length < 2) return
  tabDragState = {
    source: tab,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    dragging: false,
  }
  tabDropTarget.value = null
  try {
    ;(event.currentTarget as HTMLElement | null)?.setPointerCapture(event.pointerId)
  } catch {
    // Pointer capture is best-effort.
  }
}

function onTabPointerMove(event: PointerEvent): void {
  const drag = tabDragState
  if (!drag || event.pointerId !== drag.pointerId) return
  const dx = event.clientX - drag.startX
  const dy = event.clientY - drag.startY
  if (!drag.dragging) {
    if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return
    drag.dragging = true
    draggingTab.value = drag.source
  }
  const targetEl = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null
  const target = targetEl?.closest<HTMLElement>('[data-dy-tab]')?.dataset.dyTab as
    | DouyinFeedTab
    | undefined
  tabDropTarget.value = target && target !== drag.source ? target : null
  event.preventDefault()
}

function onTabPointerUp(event: PointerEvent): void {
  const drag = tabDragState
  if (!drag || event.pointerId !== drag.pointerId) return
  tabDragState = null
  draggingTab.value = null
  const target = tabDropTarget.value
  tabDropTarget.value = null
  if (!drag.dragging) return
  tabClickSuppressUntil = Date.now() + 350
  if (target && target !== drag.source) reorderFeedTab(drag.source, target)
}

function onTabPointerCancel(): void {
  tabDragState = null
  draggingTab.value = null
  tabDropTarget.value = null
}

function detachHandleEvents(): void {
  for (const off of handleOffs) {
    try {
      off()
    } catch {
      // already detached
    }
  }
  handleOffs = []
}

async function stopHandleOnly(): Promise<void> {
  const handle = rawHandle
  rawHandle = null
  detachHandleEvents()
  if (handle) {
    try {
      await handle.stop()
    } catch {
      // already stopped
    }
  }
}

function fallbackStreamFor(
  aweme: DouyinAweme,
  failedStreamId: string,
  attempted: string[],
): DouyinStream | null {
  return selectFallbackStream(aweme, failedStreamId, attempted)
}

function tryFallbackPlayback(
  aweme: DouyinAweme,
  failedStreamId: string,
  attempted: string[],
  uriQueue: string[] = [],
): boolean {
  const next = fallbackStreamFor(aweme, failedStreamId, attempted)
  if (!next) {
    if (failedStreamId === URI_FALLBACK_STREAM_ID && uriQueue.length) {
      const [nextUrl, ...rest] = uriQueue
      void startPlayback(aweme, {
        startSec: currentTime.value,
        attempted,
        uriFallback: true,
        uriUrl: nextUrl,
        uriQueue: rest,
      })
      return true
    }
    return false
  }
  const nextAttempted = [...attempted, failedStreamId]
  const useUriFallback = next.id === URI_FALLBACK_STREAM_ID
  void startPlayback(aweme, {
    startSec: currentTime.value,
    attempted: nextAttempted,
    streamId: undefined,
    uriFallback: useUriFallback,
  })
  return true
}

function attachHandleEvents(handle: VBoxPlaybackHandle, token: number): void {
  const offs: Array<() => void> = []
  offs.push(
    handle.on('state', (state) => {
      if (token !== playToken || rawHandle !== handle) return
      playState.value = state
      if (state !== 'playing' && state !== 'opening') bufferSpeedBps.value = 0
      if (state === 'playing' && playError.value) playError.value = ''
      if (state === 'paused' || state === 'ended') void persistWatch(true)
      if (state === 'playing') {
        scheduleNeighborPrefetch(150)
        scheduleCoverRelease(COVER_MIN_HOLD_MS, token)
      } else if (state === 'ended' || state === 'error' || state === 'idle') {
        cancelNeighborPrefetch()
      }
      syncPlayerControls()
    }),
  )
  offs.push(
    handle.on('progress', (progress) => {
      if (token !== playToken || rawHandle !== handle) return
      currentTime.value = Math.max(0, Number(progress.time) || 0)
      if (typeof progress.bufferSpeedBps === 'number' && Number.isFinite(progress.bufferSpeedBps)) {
        bufferSpeedBps.value = Math.max(0, progress.bufferSpeedBps)
      }
      if (progress.duration && progress.duration > 0) duration.value = progress.duration
      void persistWatch(false)
    }),
  )
  offs.push(
    handle.on('ended', () => {
      if (token !== playToken || rawHandle !== handle) return
      playState.value = 'ended'
      void persistWatch(true)
      void nextVideo(true)
    }),
  )
  offs.push(
    handle.on('error', (failure) => {
      if (token !== playToken || rawHandle !== handle) return
      const attempt = activePlaybackAttempt
      if (
        attempt &&
        attempt.aweme.id === activeAweme.value?.id &&
        tryFallbackPlayback(
          attempt.aweme,
          attempt.streamId,
          attempt.attempted,
          attempt.uriQueue,
        )
      ) {
        return
      }
      if (attempt) forgetUriFallbackCache(attempt.aweme.id)
      playState.value = 'error'
      playError.value = (failure as { message?: string })?.message || '播放失败，请稍后重试'
      toast(playError.value, 'error')
    }),
  )
  handleOffs = offs
}

let activePlaybackAttempt: {
  aweme: DouyinAweme
  streamId: string
  attempted: string[]
  uriQueue: string[]
} | null = null

/* ---------------- neighbor prefetch (next 3 videos, like hongguo) ---------------- */

const NEIGHBOR_PREFETCH_COUNT = 3
const NEIGHBOR_PREFETCH_DELAY_MS = 350
const MEDIA_PREFETCH_RETRY_MS = 30_000
let neighborPrefetchTimer: ReturnType<typeof setTimeout> | null = null
let neighborPrefetchRound = 0
const prefetchedMedia = new Set<string>()
const prefetchFailedAt = new Map<string, number>()

function cancelNeighborPrefetch(): void {
  if (neighborPrefetchTimer) {
    clearTimeout(neighborPrefetchTimer)
    neighborPrefetchTimer = null
  }
}

function queueNeighborAwemes(count = NEIGHBOR_PREFETCH_COUNT): DouyinAweme[] {
  const queue = feedQueue.value
  const index = activeQueueIndex.value
  if (!queue.length || index < 0) return []
  return queue.slice(index + 1, index + 1 + count).filter(Boolean)
}

function prefetchNeighborCovers(items: DouyinAweme[]): void {
  if (!vbox?.media || typeof vbox.media.prefetch !== 'function') return
  const urls = items.map((item) => slideCover(item)).filter((url) => !!url)
  if (!urls.length) return
  void vbox.media
    .prefetch(
      urls.map((url) => ({ url })),
      { concurrency: 3 },
    )
    .catch(() => {})
}

function prefetchNeighborMedia(url: string, item: DouyinAweme): void {
  const host = vbox?.player
  if (!host || typeof host.prefetch !== 'function' || !url) return
  if (prefetchedMedia.has(url)) return
  const failedAt = prefetchFailedAt.get(url) || 0
  if (Date.now() - failedAt < MEDIA_PREFETCH_RETRY_MS) return
  if (prefetchedMedia.size > 384) prefetchedMedia.clear()
  prefetchedMedia.add(url)
  const source: VBoxPlaySource = {
    url,
    title: item.desc ? item.desc.slice(0, 40) : '抖音视频',
    referer: 'https://www.douyin.com/',
    userAgent: DOUYIN_UA,
  }
  void host
    .prefetch(source)
    .then((started) => {
      if (started) prefetchFailedAt.delete(url)
      else {
        prefetchedMedia.delete(url)
        prefetchFailedAt.set(url, Date.now())
      }
    })
    .catch(() => {
      prefetchedMedia.delete(url)
      prefetchFailedAt.set(url, Date.now())
    })
}

async function warmNeighborAweme(item: DouyinAweme): Promise<void> {
  if (!request || item.isImage || item.isLive) return
  const stream = selectPlaybackStream(item, { preferredId: prefs.qualityId })
  if (!stream) return
  if (stream.id !== URI_FALLBACK_STREAM_ID) {
    prefetchNeighborMedia(stream.url, item)
    return
  }
  // Pre-resolve 1080p/720p/540p redirect targets so switching does not wait
  // on redirect round-trips; result is cached by stream-resolver.
  const candidates = await resolveUriFallbackStreamsCached(request, item)
  if (disposed) return
  if (candidates.length) prefetchNeighborMedia(candidates[0].url, item)
}

function scheduleNeighborPrefetch(delay = NEIGHBOR_PREFETCH_DELAY_MS): void {
  cancelNeighborPrefetch()
  if (disposed || !request) return
  const neighbors = queueNeighborAwemes()
  if (!neighbors.length) return
  prefetchNeighborCovers(neighbors)
  const token = playToken
  const round = ++neighborPrefetchRound
  neighborPrefetchTimer = setTimeout(() => {
    neighborPrefetchTimer = null
    if (disposed || token !== playToken || round !== neighborPrefetchRound) return
    const active = activeAweme.value
    if (active && !active.isImage && !active.isLive && playState.value !== 'playing') return
    for (const item of queueNeighborAwemes()) void warmNeighborAweme(item)
  }, Math.max(0, delay))
}

async function startPlayback(
  aweme: DouyinAweme,
  options: {
    startSec?: number
    streamId?: string
    attempted?: string[]
    uriFallback?: boolean
    uriUrl?: string
    uriQueue?: string[]
  } = {},
): Promise<void> {
  if (!vbox || !caps.player) {
    playError.value = '当前 VBox 不支持播放器能力'
    return
  }
  const token = ++playToken
  beginCoverHold()
  activeImageIndex.value = 0
  descExpanded.value = false
  await stopHandleOnly()
  if (token !== playToken || disposed) return
  playError.value = ''
  bufferSpeedBps.value = 0
  if (aweme.isImage) {
    clearCoverReleaseTimer()
    feedCoverHold.value = false
    activeStreamId.value = ''
    activePlaybackAttempt = null
    playState.value = 'idle'
    currentTime.value = 0
    duration.value = aweme.durationSec
    danmakuItems.value = []
    syncDanmakuItems()
    syncPlayerControls()
    scheduleNeighborPrefetch(150)
    return
  }
  const attempted = options.attempted ? [...options.attempted] : []
  let uriQueue: string[] = options.uriQueue ? [...options.uriQueue] : []
  let stream: DouyinStream | null = options.uriUrl
    ? {
        id: URI_FALLBACK_STREAM_ID,
        label: '自动线路',
        detail: '兼容播放线路',
        url: options.uriUrl,
        width: aweme.width,
        height: aweme.height,
        bitrate: 0,
        codec: '',
      }
    : selectPlaybackStream(aweme, {
        preferredId: options.streamId || prefs.qualityId,
        exclude: attempted,
        uriFallback: options.uriFallback,
      })
  if (!stream) {
    activeStreamId.value = ''
    activePlaybackAttempt = null
    playState.value = 'error'
    playError.value = '该作品暂无可播放地址'
    syncPlayerControls()
    return
  }
  const startSec = Math.max(0, Number(options.startSec) || 0)
  playState.value = 'opening'
  currentTime.value = startSec
  duration.value = aweme.durationSec || 0
  syncPlayerControls()
  if (!options.uriUrl && stream.id === URI_FALLBACK_STREAM_ID && request) {
    const candidates = await resolveUriFallbackStreamsCached(request, aweme)
    if (token !== playToken || disposed) return
    if (candidates.length) {
      stream = candidates[0]
      uriQueue = candidates.slice(1).map((item) => item.url)
    }
  }
  activeStreamId.value = stream.id
  activePlaybackAttempt = { aweme, streamId: stream.id, attempted, uriQueue }
  syncPlayerControls()
  const source: VBoxPlaySource = {
    url: stream.url,
    title: aweme.desc ? aweme.desc.slice(0, 40) : aweme.isLive ? '抖音直播' : '抖音视频',
    referer: aweme.isLive ? 'https://live.douyin.com/' : 'https://www.douyin.com/',
    userAgent: DOUYIN_UA,
  }
  if (startSec > 0) source.startSec = startSec
  const playOptions: VBoxPlayOptions = {
    muted: muted.value,
    volume: volume.value,
    rate: prefs.rate,
    fit: 'contain',
  }
  await nextTick()
  if (token !== playToken || disposed) return
  const screen = screenEl.value
  if (caps.embed && caps.controls && screen) playOptions.element = screen
  let handle: VBoxPlaybackHandle
  try {
    handle = await vbox.player.play(source, playOptions)
  } catch (error) {
    if (token === playToken) {
      if (tryFallbackPlayback(aweme, stream.id, attempted, uriQueue)) return
      forgetUriFallbackCache(aweme.id)
      playState.value = 'error'
      playError.value = friendlyError(error, '启动播放失败，请稍后重试')
      syncPlayerControls()
    }
    return
  }
  if (token !== playToken || disposed) {
    void handle.stop().catch(() => {})
    return
  }
  rawHandle = handle
  playState.value = handle.state || 'opening'
  attachHandleEvents(handle, token)
  if (playState.value === 'playing') scheduleCoverRelease(COVER_MIN_HOLD_MS, token)
  syncPlayerControls()
  if (!props.pageActive) void handle.pause().catch(() => {})
  void loadDanmakuFor(aweme, token).then(() => {
    if (token === playToken) syncPlayerControls()
  })
  scheduleNeighborPrefetch()
}

async function togglePlay(): Promise<void> {
  const handle = rawHandle
  if (!handle || !activeAweme.value || activeAweme.value.isImage) return
  if (playState.value === 'ended') {
    await startPlayback(activeAweme.value, { startSec: 0, streamId: activeStreamId.value || undefined })
    return
  }
  try {
    await handle.toggle()
  } catch {
    // ignore
  }
}

function switchTo(index: number): void {
  const state = activeFeedState.value
  const target = state.items[index]
  if (!target) return
  void persistWatch(true)
  state.index = index
  void startPlayback(target)
  if (index >= state.items.length - 3) void ensureMore()
}

async function nextVideo(auto = false): Promise<void> {
  if (overlayOpen.value && !auto) return
  if (mixMode.value) {
    await stepMix(1, auto)
    return
  }
  if (authorQueueMode.value) {
    await stepAuthorQueue(1, auto)
    return
  }
  const state = activeFeedState.value
  if (state.index + 1 < state.items.length) {
    goToSlide(state.index + 1)
    return
  }
  const added = await ensureMore()
  if (added && state.index + 1 < state.items.length) {
    goToSlide(state.index + 1)
    return
  }
  if (!auto && state.items.length) toast('没有更多视频了', 'info')
}

function prevVideo(): void {
  if (overlayOpen.value) return
  if (mixMode.value) {
    void stepMix(-1)
    return
  }
  if (authorQueueMode.value) {
    void stepAuthorQueue(-1)
    return
  }
  if (activeIndex.value > 0) {
    goToSlide(activeIndex.value - 1)
    return
  }
  toast('已经是第一个视频', 'info')
}

async function loadInitialFeed(): Promise<void> {
  await activateTab('recommend')
}

async function openDeepLinkVideo(): Promise<void> {
  if (!request) return
  const readParam = (): string => {
    try {
      const search = new URLSearchParams(window.location.search)
      const hash = window.location.hash || ''
      const queryIndex = hash.indexOf('?')
      const hashParams = new URLSearchParams(queryIndex >= 0 ? hash.slice(queryIndex + 1) : '')
      return (
        search.get('video') ||
        search.get('aweme') ||
        hashParams.get('video') ||
        hashParams.get('aweme') ||
        ''
      ).trim()
    } catch {
      return ''
    }
  }
  const id = readParam()
  if (!/^\d{15,25}$/.test(id)) return
  try {
    const aweme = await loadShareDetail(request, id)
    insertAndPlay(aweme)
  } catch (error) {
    toast(friendlyError(error, '打开指定抖音视频失败'), 'error')
  }
}

function insertAndPlay(aweme: DouyinAweme, startSec = 0): void {
  void persistWatch(true)
  if (mixMode.value) resetMixState()
  if (authorQueueMode.value) resetAuthorQueueState()
  const tab: DouyinFeedTab = activeTab.value === 'live' ? 'recommend' : activeTab.value
  if (tab !== activeTab.value) activeTab.value = tab
  const state = tabFeeds[tab]
  const existingIndex = state.items.findIndex((item) => item.id === aweme.id)
  if (existingIndex >= 0) {
    state.index = existingIndex
    void startPlayback(state.items[existingIndex], { startSec })
    return
  }
  const insertAt = state.items.length
    ? Math.min(state.index + 1, state.items.length)
    : 0
  state.items.splice(insertAt, 0, aweme)
  if (tab === 'recommend') feed?.markSeen(aweme.id)
  state.index = insertAt
  void nextTick().then(() => startPlayback(aweme, { startSec }))
}

/* ---------------- watch history ---------------- */

let lastWatchSave = 0
let watchSaveInFlight = false

async function persistWatch(force = false): Promise<void> {
  const aweme = activeAweme.value
  if (!aweme || !rawHandle || aweme.isLive) return
  const now = Date.now()
  if (!force && now - lastWatchSave < 5000) return
  if (watchSaveInFlight) return
  const time = currentTime.value
  const total = duration.value || aweme.durationSec || 0
  if (time <= 1 || !total) return
  lastWatchSave = now
  watchSaveInFlight = true
  const record: WatchRecord = {
    id: aweme.id,
    desc: aweme.desc,
    authorName: aweme.author.nickname,
    authorAvatar: aweme.author.avatar,
    cover: aweme.cover,
    positionSec: Math.round(time),
    durationSec: Math.round(total),
    updatedAt: now,
  }
  try {
    await saveWatchRecord(record)
    historyRecords.value = [
      record,
      ...historyRecords.value.filter((item) => item.id !== record.id),
    ].slice(0, 24)
    if (caps.library && vbox?.history?.record) {
      await vbox.history
        .record({
          id: `douyin:${aweme.id}`,
          name: aweme.desc || aweme.author.nickname || '抖音视频',
          cover: aweme.cover,
          epIndex: 0,
          epTitle: '',
          positionSec: Math.round(time),
          durationSec: Math.round(total),
        })
        .catch(() => {})
    }
  } catch {
    // best effort
  } finally {
    watchSaveInFlight = false
  }
}

async function refreshHistory(): Promise<void> {
  historyLoading.value = true
  try {
    historyRecords.value = await loadWatchRecords()
  } finally {
    historyLoading.value = false
  }
}

async function openHistory(): Promise<void> {
  hideContinueBar()
  historyOpen.value = true
  historyTab.value = 'watch'
  await Promise.all([refreshHistory(), loadFavorites()])
}

function openHistoryTab(tab: 'watch' | 'favorite'): void {
  historyTab.value = tab
  if (tab === 'favorite') void loadFavorites()
}

async function removeHistoryItem(record: WatchRecord): Promise<void> {
  await removeWatchRecord(record.id)
  if (caps.library && vbox?.history?.remove) {
    await vbox.history.remove(`douyin:${record.id}`).catch(() => {})
  }
  historyRecords.value = historyRecords.value.filter((item) => item.id !== record.id)
  toast('已删除这条观看记录', 'info')
}

const continueRecords = computed(() => {
  const currentId = activeAweme.value?.id || ''
  return historyRecords.value
    .filter((record) => {
      if (record.id === currentId || record.positionSec <= 5) return false
      if (record.durationSec > 0 && record.positionSec >= record.durationSec - 3) return false
      return true
    })
    .slice(0, 6)
})

const displayContinueRecords = computed(() =>
  detailModeActive.value ? [] : continueRecords.value,
)
const hasContinueRecords = computed(() => displayContinueRecords.value.length > 0)
const showContinueBar = computed(() => continueOpen.value && hasContinueRecords.value)

function clearContinueHideTimer(): void {
  if (continueHideTimer !== null) {
    clearTimeout(continueHideTimer)
    continueHideTimer = null
  }
}

function scheduleContinueHide(delay = CONTINUE_AUTO_HIDE_MS): void {
  clearContinueHideTimer()
  continueHideTimer = setTimeout(() => {
    continueHideTimer = null
    continueOpen.value = false
  }, delay)
}

function onContinueActivity(): void {
  if (!continueOpen.value) return
  const now = Date.now()
  if (now - lastContinueActivityAt < 120) return
  lastContinueActivityAt = now
  scheduleContinueHide()
}

function bindContinueActivity(active: boolean): void {
  if (typeof window === 'undefined' || active === continueActivityBound) return
  continueActivityBound = active
  if (active) {
    window.addEventListener('pointermove', onContinueActivity, { passive: true })
    window.addEventListener('pointerdown', onContinueActivity, { passive: true })
    window.addEventListener('wheel', onContinueActivity, { passive: true })
    window.addEventListener('keydown', onContinueActivity)
    window.addEventListener('touchstart', onContinueActivity, { passive: true })
  } else {
    window.removeEventListener('pointermove', onContinueActivity)
    window.removeEventListener('pointerdown', onContinueActivity)
    window.removeEventListener('wheel', onContinueActivity)
    window.removeEventListener('keydown', onContinueActivity)
    window.removeEventListener('touchstart', onContinueActivity)
  }
}

function hideContinueBar(): void {
  clearContinueHideTimer()
  continueOpen.value = false
}

function openContinueBar(): void {
  if (!hasContinueRecords.value || detailModeActive.value) return
  continueOpen.value = true
  lastContinueActivityAt = 0
  scheduleContinueHide()
}

function maybeAutoShowContinue(): void {
  if (continueAutoShown || !props.pageActive || detailModeActive.value) return
  if (!hasContinueRecords.value) return
  continueAutoShown = true
  openContinueBar()
}

function onContinueResume(record: WatchRecord): void {
  hideContinueBar()
  void selectHistory(record)
}

async function selectHistory(record: WatchRecord): Promise<void> {
  if (!request) return
  historyOpen.value = false
  hideContinueBar()
  toast('正在打开最近观看的视频…', 'info')
  try {
    const aweme = await loadShareDetail(request, record.id)
    const resume =
      record.positionSec > 5 &&
      record.positionSec < Math.max(10, (record.durationSec || aweme.durationSec) - 3)
        ? record.positionSec
        : 0
    insertAndPlay(aweme, resume)
  } catch (error) {
    toast(friendlyError(error, '打开历史视频失败'), 'error')
  }
}

async function clearHistory(): Promise<void> {
  await clearWatchRecords()
  historyRecords.value = []
  hideContinueBar()
  toast('最近观看已清空', 'info')
}

const watchPosters = computed<VideoPosterItem[]>(() =>
  historyRecords.value.map((record) => {
    const pct =
      record.durationSec > 0
        ? Math.max(0, Math.min(100, Math.round((record.positionSec / record.durationSec) * 100)))
        : 0
    const progressText =
      record.durationSec > 0
        ? `${formatClock(record.positionSec)} / ${formatClock(record.durationSec)}`
        : formatClock(record.positionSec)
    return {
      id: record.id,
      title: record.desc || '无标题作品',
      cover: record.cover,
      subtitle: `@${record.authorName || '抖音用户'} · 已看 ${progressText}`,
      description: record.updatedAt ? `观看于 ${formatRelativeTime(record.updatedAt)}` : undefined,
      progress: pct,
      badge: pct > 0 ? `${pct}%` : null,
      hint: `继续观看 ${record.desc || '作品'}`,
    }
  }),
)

const favoritePosters = computed<VideoPosterItem[]>(() =>
  favoriteItems.value.map((item) => ({
    id: item.id,
    title: item.name || '抖音收藏',
    cover: item.cover || '',
    subtitle: item.remark || item.area || '抖音收藏',
    description: item.createdAt ? `收藏于 ${formatRelativeTime(item.createdAt)}` : undefined,
    hint: `播放 ${item.name || '收藏视频'}`,
  })),
)

function openWatchPoster(item: VideoPosterItem): void {
  const record = historyRecords.value.find((row) => row.id === item.id)
  if (record) void selectHistory(record)
}

function deleteWatchPoster(item: VideoPosterItem): void {
  const record = historyRecords.value.find((row) => row.id === item.id)
  if (record) void removeHistoryItem(record)
}

function openFavoritePoster(item: VideoPosterItem): void {
  const favorite = favoriteItems.value.find((row) => row.id === item.id)
  if (favorite) void openFavoriteItem(favorite)
}

function deleteFavoritePoster(item: VideoPosterItem): void {
  const favorite = favoriteItems.value.find((row) => row.id === item.id)
  if (favorite) void removeFavoriteItem(favorite)
}

/* ---------------- mine (own Douyin profile) ---------------- */

function openMine(): void {
  hideContinueBar()
  mineOpen.value = true
  void refreshAuthStatus()
  void loadFavorites()
}

function closeMine(): void {
  if (!mineOpen.value) return
  mineOpen.value = false
  if (
    !activeFeedState.value.loaded &&
    activeTab.value !== 'recommend' &&
    !mixMode.value &&
    !authorQueueMode.value
  ) {
    void activateTab(activeTab.value, { force: true })
  }
}

function onPlayOwnPost(payload: DouyinAuthorPlayback): void {
  autoPausedByMine = false
  mineOpen.value = false
  onPlayAuthorPost(payload)
}

function onOpenFavoriteFromMine(item: VBoxFavoriteItem): void {
  autoPausedByMine = false
  mineOpen.value = false
  void openFavoriteItem(item)
}

function onRemoveFavoriteFromMine(item: VBoxFavoriteItem): void {
  void removeFavoriteItem(item)
}

/* ---------------- overlays ---------------- */

function openComments(): void {
  if (!activeAweme.value) return
  commentsOpen.value = true
}

function openSearch(): void {
  searchOpen.value = true
  if (!hotBoard.value && !hotLoading.value) void refreshHot()
}

async function refreshHot(force = false): Promise<void> {
  if (!request) return
  if (!force) {
    if (hotBoard.value?.items?.length) return
    const cached = await readHotCache()
    if (cached?.items?.length) {
      hotBoard.value = cached
      return
    }
  }
  hotLoading.value = true
  try {
    const board = await loadHotBoard(request)
    hotBoard.value = board
    if (board.items.length) void writeHotCache(board)
  } catch {
    if (!hotBoard.value) hotBoard.value = { items: [], updatedAt: Date.now() }
  } finally {
    hotLoading.value = false
  }
}

function openPaste(): void {
  pasteError.value = ''
  pasteOpen.value = true
}

function closePaste(): void {
  if (pasteLoading.value) return
  pasteOpen.value = false
}

async function submitPaste(): Promise<void> {
  if (!request || pasteLoading.value) return
  const input = pasteText.value.trim()
  if (!input) {
    pasteError.value = '请粘贴抖音分享链接、分享文案或作品 ID'
    return
  }
  pasteLoading.value = true
  pasteError.value = ''
  try {
    const aweme = await resolveShareInput(request, input)
    pasteOpen.value = false
    pasteText.value = ''
    toast(`已解析：${aweme.author.nickname || '抖音视频'}`, 'success')
    insertAndPlay(aweme)
  } catch (error) {
    pasteError.value = friendlyError(error, '解析失败，请检查链接或稍后重试')
  } finally {
    pasteLoading.value = false
  }
}

function onSelectSearchAweme(aweme: DouyinAweme): void {
  searchOpen.value = false
  insertAndPlay(aweme)
}

function closeOverlays(): void {
  if (mineOpen.value) {
    closeMine()
    return
  }
  if (authorOpen.value) {
    authorOpen.value = false
    return
  }
  if (musicOpen.value) {
    musicOpen.value = false
    return
  }
  if (mixInfoOpen.value) {
    mixInfoOpen.value = false
    return
  }
  if (episodesOpen.value) {
    episodesOpen.value = false
    syncPlayerControls()
    return
  }
  if (commentsOpen.value) {
    commentsOpen.value = false
    return
  }
  if (searchOpen.value) {
    searchOpen.value = false
    return
  }
  if (historyOpen.value) {
    historyOpen.value = false
    return
  }
  if (pasteOpen.value && !pasteLoading.value) pasteOpen.value = false
}

function cycleImage(delta: number): void {
  const aweme = activeAweme.value
  if (!aweme?.isImage || aweme.images.length <= 1) return
  const count = aweme.images.length
  activeImageIndex.value = (activeImageIndex.value + delta + count) % count
}

const activeMusicLabel = computed(() => {
  const music = activeAweme.value?.music
  if (!music) return ''
  const title = music.title || '原声'
  return music.author ? `${title} - ${music.author}` : title
})

function openMusicSheet(): void {
  const music = activeAweme.value?.music
  if (!music) return
  if (!music.id) {
    toast('当前作品没有可用的配乐标识，无法查看同配乐视频', 'info')
    return
  }
  musicTarget.value = { ...music }
  musicOpen.value = true
}

function onSelectMusicAweme(aweme: DouyinAweme): void {
  musicOpen.value = false
  insertAndPlay(aweme)
}

async function copyActiveLink(): Promise<void> {
  const aweme = activeAweme.value
  if (!aweme) return
  const url = aweme.shareUrl || `https://www.douyin.com/video/${aweme.id}`
  try {
    if (vbox?.ui?.copyText) {
      await vbox.ui.copyText(url)
      toast('作品链接已复制', 'success')
      return
    }
  } catch {
    // fallback below
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      toast('作品链接已复制', 'success')
      return
    }
  } catch {
    // clipboard unavailable in sandbox
  }
  toast(`作品链接：${url}`, 'info')
}

async function onLikeClick(): Promise<void> {
  const aweme = activeAweme.value
  if (!aweme || likeBusy.value) return
  if (!loggedIn.value) {
    toast('点赞需要先登录抖音账号', 'warning')
    void openLogin()
    return
  }
  if (!request) {
    toast('当前缺少网络能力，无法点赞', 'warning')
    return
  }
  const target = !aweme.userDigged
  likeBusy.value = true
  try {
    await setAwemeDigg(request, aweme.id, target)
    aweme.userDigged = target
    aweme.stats.diggCount = Math.max(0, aweme.stats.diggCount + (target ? 1 : -1))
    toast(target ? '已点赞' : '已取消点赞', 'success')
  } catch (error) {
    toast(friendlyError(error, target ? '点赞失败' : '取消点赞失败'), 'error')
  } finally {
    likeBusy.value = false
  }
}

/* ---------------- vertical swipe feed (mirrors hongguo) ---------------- */

const FEED_DRAG_AXIS_PX = 8
const FEED_DRAG_THRESHOLD_PX = 6
let wheelLockUntil = 0
let feedScrollTimer: ReturnType<typeof setTimeout> | null = null
let feedSnapTimer: ReturnType<typeof setTimeout> | null = null
let feedSmoothScrollTarget = -1
let feedSmoothScrollUntil = 0
let feedDragging = false
let feedDragMoved = false
let feedDragAxis: 'none' | 'x' | 'y' = 'none'
let feedDragStartX = 0
let feedDragStartY = 0
let feedDragStartScroll = 0
let feedDragPointerId = -1
let suppressStageClickUntil = 0

function feedWrap(): HTMLElement | null {
  return feedScrollRef.value?.wrapRef ?? null
}

function clearFeedScrollTimer(): void {
  if (feedScrollTimer) {
    clearTimeout(feedScrollTimer)
    feedScrollTimer = null
  }
}

function clearFeedSnapTimer(): void {
  if (feedSnapTimer) {
    clearTimeout(feedSnapTimer)
    feedSnapTimer = null
  }
}

function markFeedSnapping(wrap: HTMLElement): void {
  clearFeedSnapTimer()
  wrap.classList.add('is-snapping')
  feedSnapTimer = setTimeout(() => {
    feedSnapTimer = null
    wrap.classList.remove('is-snapping')
  }, 520)
}

function scrollToSlide(index: number, smooth = false): void {
  const wrap = feedWrap()
  if (!wrap) return
  const queue = feedQueue.value
  if (!queue.length) return
  const height = wrap.clientHeight
  if (height <= 0) return
  const clamped = Math.max(0, Math.min(queue.length - 1, index))
  const top = clamped * height
  if (smooth) {
    feedSmoothScrollTarget = clamped
    feedSmoothScrollUntil = Date.now() + 700
    markFeedSnapping(wrap)
  } else if (feedSmoothScrollTarget === clamped || Date.now() >= feedSmoothScrollUntil) {
    feedSmoothScrollTarget = -1
  }
  if (Math.abs(wrap.scrollTop - top) <= 1) return
  wrap.scrollTo({
    top,
    behavior: smooth ? 'smooth' : 'auto',
  })
}

function maybeLoadMoreAt(index: number): void {
  const queue = feedQueue.value
  if (!queue.length) return
  if (mixMode.value) {
    if (index >= queue.length - 2 && mixHasMore.value && !mixLoadingMore.value) {
      void loadMoreMix()
    }
    return
  }
  if (authorQueueMode.value) {
    if (
      index >= queue.length - 2 &&
      authorQueueHasMore.value &&
      !authorQueueRestricted.value &&
      !authorQueueLoadingMore.value
    ) {
      void loadMoreAuthorPosts()
    }
    return
  }
  if (index >= queue.length - 3) void ensureMore()
}

function activateQueueIndex(index: number): void {
  if (mixMode.value) {
    selectMixEpisode(index)
    return
  }
  if (authorQueueMode.value) {
    selectAuthorPost(index)
    return
  }
  switchTo(index)
}

function syncSlideFromScroll(forcedIndex?: number): void {
  if (disposed || feedDragging) return
  const wrap = feedWrap()
  const queue = feedQueue.value
  if (!wrap || !queue.length) return
  const height = Math.max(1, wrap.clientHeight)
  const raw = forcedIndex === undefined ? Math.round(wrap.scrollTop / height) : forcedIndex
  const index = Math.max(0, Math.min(queue.length - 1, raw))
  maybeLoadMoreAt(index)
  if (index !== activeQueueIndex.value) {
    activateQueueIndex(index)
  } else if (feedCoverHold.value && playState.value !== 'opening') {
    // 回到原页：当前句柄一直在播放，封面保持约 100ms 后直接揭幕，不重新打开视频。
    scheduleCoverRelease(COVER_MIN_HOLD_MS)
  }
}

function onFeedScroll(): void {
  beginCoverHold()
  clearFeedScrollTimer()
  feedScrollTimer = setTimeout(() => {
    feedScrollTimer = null
    syncSlideFromScroll()
  }, 140)
}

function goToSlide(index: number): void {
  const queue = feedQueue.value
  if (!queue.length) return
  const target = Math.max(0, Math.min(queue.length - 1, index))
  wheelLockUntil = Date.now() + 460
  maybeLoadMoreAt(target)
  if (target === activeQueueIndex.value) return
  beginCoverHold()
  scrollToSlide(target, true)
}

function isInteractiveFeedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest(
    'button, a, input, textarea, select, label, [role="button"], [role="slider"], [data-dy-no-swipe]',
  )
}

function onFeedPointerDown(event: PointerEvent): void {
  if (overlayOpen.value) return
  if (event.pointerType !== 'mouse' || event.button !== 0) return
  if (isInteractiveFeedTarget(event.target)) return
  const wrap = feedWrap()
  const content = feedViewport.value
  if (!wrap || !content) return
  clearFeedScrollTimer()
  clearFeedSnapTimer()
  wrap.classList.remove('is-snapping')
  feedDragging = true
  feedDragMoved = false
  feedDragAxis = 'none'
  feedDragStartX = event.clientX
  feedDragStartY = event.clientY
  feedDragStartScroll = wrap.scrollTop
  feedDragPointerId = event.pointerId
  wrap.classList.add('is-dragging')
  content.classList.add('is-dragging')
  try {
    content.setPointerCapture(event.pointerId)
  } catch {
    // Pointer capture unavailable.
  }
}

function onFeedPointerMove(event: PointerEvent): void {
  if (!feedDragging || event.pointerId !== feedDragPointerId) return
  const dx = event.clientX - feedDragStartX
  const dy = event.clientY - feedDragStartY
  if (feedDragAxis === 'none') {
    if (Math.abs(dx) < FEED_DRAG_AXIS_PX && Math.abs(dy) < FEED_DRAG_AXIS_PX) return
    feedDragAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
  }
  if (feedDragAxis === 'x') {
    if (Math.abs(dx) > FEED_DRAG_THRESHOLD_PX) feedDragMoved = true
    return
  }
  const wrap = feedWrap()
  if (!wrap) return
  beginCoverHold()
  if (Math.abs(dy) > FEED_DRAG_THRESHOLD_PX) feedDragMoved = true
  wrap.scrollTop = feedDragStartScroll - dy
}

function snapFeedAfterDrag(index: number, wrap: HTMLElement, fromScrollTop: number): void {
  const queue = feedQueue.value
  if (!queue.length) return
  const clamped = Math.max(0, Math.min(queue.length - 1, index))
  const height = Math.max(1, wrap.clientHeight)
  const top = clamped * height
  const alreadyThere = Math.abs(fromScrollTop - top) <= 1
  const sameItem = clamped === activeQueueIndex.value
  wheelLockUntil = Date.now() + 360
  scrollToSlide(clamped, true)
  if (alreadyThere || !sameItem) {
    clearFeedScrollTimer()
    syncSlideFromScroll(clamped)
    return
  }
  // 回弹到原视频：先播完返回动画，再安排封面淡出，避免动画途中提前露出固定视频层。
  let settled = false
  let fallbackTimer = 0
  const settle = (): void => {
    if (settled) return
    settled = true
    window.clearTimeout(fallbackTimer)
    wrap.removeEventListener('scrollend', settle)
    if (feedDragging) return
    clearFeedScrollTimer()
    syncSlideFromScroll(clamped)
  }
  fallbackTimer = window.setTimeout(settle, 480)
  try {
    wrap.addEventListener('scrollend', settle, { once: true })
  } catch {
    // Older Chromium without scrollend falls back to the timeout above.
  }
}

function onFeedPointerUp(event: PointerEvent): void {
  if (!feedDragging || event.pointerId !== feedDragPointerId) return
  const wrap = feedWrap()
  const content = feedViewport.value
  const dx = event.clientX - feedDragStartX
  const axis = feedDragAxis
  const moved = feedDragMoved
  // 必须在移除 is-dragging 之前记录滚动位置：否则 scroll-snap 会先瞬间吸回。
  const fromScrollTop = wrap ? wrap.scrollTop : 0
  const queue = feedQueue.value
  const willSnap = axis === 'y' && moved && !!wrap && queue.length > 0
  if (willSnap) markFeedSnapping(wrap)
  feedDragging = false
  feedDragMoved = false
  feedDragAxis = 'none'
  feedDragPointerId = -1
  wrap?.classList.remove('is-dragging')
  content?.classList.remove('is-dragging')
  try {
    content?.releasePointerCapture(event.pointerId)
  } catch {
    // No capture to release.
  }
  if (axis === 'x') {
    if (moved) suppressStageClickUntil = Date.now() + 320
    if (activeAweme.value?.isImage && Math.abs(dx) > 60) {
      cycleImage(dx < 0 ? 1 : -1)
    }
    return
  }
  if (axis !== 'y' || !wrap) return
  if (moved) suppressStageClickUntil = Date.now() + 320
  if (!moved || !willSnap) return
  const height = Math.max(1, wrap.clientHeight)
  const index = Math.max(
    0,
    Math.min(queue.length - 1, Math.round(fromScrollTop / height)),
  )
  snapFeedAfterDrag(index, wrap, fromScrollTop)
}

function onFeedPointerCancel(event: PointerEvent): void {
  if (!feedDragging || event.pointerId !== feedDragPointerId) return
  const wrap = feedWrap()
  const content = feedViewport.value
  const fromScrollTop = wrap ? wrap.scrollTop : 0
  const queue = feedQueue.value
  const willSnap = !!wrap && queue.length > 0
  if (willSnap) markFeedSnapping(wrap)
  feedDragging = false
  feedDragMoved = false
  feedDragAxis = 'none'
  feedDragPointerId = -1
  wrap?.classList.remove('is-dragging')
  content?.classList.remove('is-dragging')
  try {
    content?.releasePointerCapture(event.pointerId)
  } catch {
    // No capture to release.
  }
  if (!willSnap) return
  const height = Math.max(1, wrap.clientHeight)
  const index = Math.max(
    0,
    Math.min(queue.length - 1, Math.round(fromScrollTop / height)),
  )
  snapFeedAfterDrag(index, wrap, fromScrollTop)
}

function onWheel(event: WheelEvent): void {
  if (overlayOpen.value) return
  if (
    event.target instanceof Element &&
    event.target.closest('.dy-continue-rail, .dy-mix-strip, [data-dy-no-swipe]')
  ) {
    return
  }
  if (!event.deltaY || Math.abs(event.deltaY) < 4) return
  event.preventDefault()
  if (Date.now() < wheelLockUntil) return
  wheelLockUntil = Date.now() + 460
  if (event.deltaY > 0) void nextVideo()
  else prevVideo()
}

function onStageClick(): void {
  if (Date.now() < suppressStageClickUntil || overlayOpen.value) return
  void togglePlay()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (overlayOpen.value) {
      event.preventDefault()
      closeOverlays()
    }
    return
  }
  if (overlayOpen.value) return
  const target = event.target as HTMLElement | null
  if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName)) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (activeAweme.value?.isImage) {
      event.preventDefault()
      cycleImage(event.key === 'ArrowRight' ? 1 : -1)
    }
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault()
    void nextVideo()
  } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault()
    prevVideo()
  } else if (event.key === ' ' || event.code === 'Space') {
    event.preventDefault()
    void togglePlay()
  }
}

function onPageHide(): void {
  void persistWatch(true)
}

/* ---------------- lifecycle ---------------- */

watch(
  danmakuItems,
  () => {
    syncDanmakuItems()
    syncPlayerControls()
  },
  { deep: false },
)

watch(
  [
    activeAweme,
    activeStreamId,
    playState,
    feedLoading,
    danmakuEnabled,
    miniProgressEnabled,
    overlayOpen,
    () => props.pageActive,
    highlightPoints,
    mixMode,
    mixOpening,
    mixIndex,
    mixEpisodes,
    mixHasMore,
    mixDetail,
    authorQueueMode,
    authorQueueIndex,
    authorQueuePosts,
    authorQueueHasMore,
    authorQueueLoadingMore,
  ] as const,
  () => syncPlayerControls(),
)

watch(
  [danmakuEnabled, overlayOpen, () => props.pageActive, activeAweme, playState] as const,
  () => syncDanmakuVisibility(),
)

watch(
  () => [mixMode.value, mixIndex.value, mixEpisodes.value] as const,
  ([open]) => {
    if (!open) {
      mixStripObserver?.disconnect()
      mixStripObserver = null
      mixStripAnimate.value = false
      mixStripOffset.value = 0
      return
    }
    rebuildMixStrip()
    void nextTick(() => {
      observeMixStrip()
      rebuildMixStrip()
      alignMixStrip()
    })
  },
)

watch(
  [danmakuEnabled, miniProgressEnabled, muted, volume] as const,
  () => savePrefsSoon(),
)

watch(
  () => props.pageActive,
  (active) => {
    if (!active) {
      hideContinueBar()
      if (playState.value === 'playing' && rawHandle) {
        autoPausedByHide = true
        void rawHandle.pause().catch(() => {})
      }
    } else if (pendingActiveStart) {
      pendingActiveStart = false
      const target = activeAweme.value
      if (target && !rawHandle) void startPlayback(target)
    } else if (autoPausedByHide) {
      autoPausedByHide = false
      if (rawHandle && playState.value === 'paused') {
        void rawHandle.play().catch(() => {})
      }
    }
    syncPlayerControls()
    syncDanmakuVisibility()
  },
)

watch(mineOpen, (open) => {
  if (open) {
    if (playState.value === 'playing' && rawHandle) {
      autoPausedByMine = true
      void rawHandle.pause().catch(() => {})
    }
  } else if (autoPausedByMine) {
    autoPausedByMine = false
    if (rawHandle) void rawHandle.play().catch(() => {})
  }
  syncPlayerControls()
  syncDanmakuVisibility()
})

watch(continueOpen, (open) => {
  bindContinueActivity(open)
  if (open) scheduleContinueHide()
  else clearContinueHideTimer()
})

watch(hasContinueRecords, (has) => {
  if (!has) hideContinueBar()
})

watch(detailModeActive, (detail) => {
  if (detail) hideContinueBar()
})

watch(loggedIn, () => {
  if (activeTab.value !== 'follow' && activeTab.value !== 'friend') return
  if (mineOpen.value) {
    tabFeeds[activeTab.value].loaded = false
    return
  }
  void activateTab(activeTab.value, { force: true })
})

watch(
  () => props.pageActive && detailModeActive.value,
  (active) => {
    if (active) startHudClock()
    else stopHudClock()
  },
  { immediate: true },
)

// Keep the slide scroller aligned with programmatic index/queue changes
// (tab switch, history/search insert, entering/exiting mix or author queue).
watch(
  () => [
    activeTab.value,
    queueModeKey.value,
    activeQueueIndex.value,
    activeAweme.value?.id || '',
    feedQueue.value.length,
  ] as const,
  () => {
    void nextTick(() => {
      if (disposed) return
      const wrap = feedWrap()
      if (!wrap) return
      const height = wrap.clientHeight
      if (height <= 0) return
      const target = activeQueueIndex.value
      if (target === feedSmoothScrollTarget && Date.now() < feedSmoothScrollUntil) return
      const desired = target * height
      if (Math.abs(wrap.scrollTop - desired) > 3) scrollToSlide(target, false)
    })
  },
)

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pagehide', onPageHide)
  await loadPrefs()
  void refreshAuthStatus()
  setupControlsVisibility()
  mountPlayerControls()
  mountDanmakuOverlay()
  initDownloadWatch()
  void loadFavorites()
  void refreshHistory().then(() => maybeAutoShowContinue())
  void refreshHot(false)
  void loadInitialFeed()
  void openDeepLinkVideo()
})

onBeforeUnmount(() => {
  disposed = true
  if (bufferingOverlayTimer) {
    clearTimeout(bufferingOverlayTimer)
    bufferingOverlayTimer = null
  }
  playToken += 1
  mixToken += 1
  authorQueueToken += 1
  mixStripObserver?.disconnect()
  mixStripObserver = null
  void persistWatch(true)
  if (prefsTimer) {
    clearTimeout(prefsTimer)
    prefsTimer = null
  }
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pagehide', onPageHide)
  window.removeEventListener('vbox:controls-visible', onLegacyControlsVisible)
  if (stopControlsVisibility) {
    try {
      stopControlsVisibility()
    } catch {
      // already detached
    }
    stopControlsVisibility = null
  }
  if (stopDownloadWatch) {
    try {
      stopDownloadWatch()
    } catch {
      // already detached
    }
    stopDownloadWatch = null
  }
  void savePrefs({ ...prefs, danmakuStyle: { ...danmakuStyle } })
  cancelNeighborPrefetch()
  clearCoverReleaseTimer()
  clearFeedScrollTimer()
  clearFeedSnapTimer()
  clearContinueHideTimer()
  bindContinueActivity(false)
  unmountPlayerControls()
  unmountDanmakuOverlay()
  stopHudClock()
  void stopHandleOnly()
})
</script>

<template>
  <div
    class="dy-home vbox-video-stage"
    :class="{ 'is-ui-hidden': uiHidden }"
    @wheel="onWheel"
  >
    <div ref="screenEl" class="dy-feed-screen" aria-hidden="true"></div>
    <ElScrollbar ref="feedScrollRef" class="dy-feed-scroll" @scroll="onFeedScroll">
      <div
        ref="feedViewport"
        class="dy-feed-viewport"
        tabindex="0"
        aria-label="上下滑动切换视频，点击画面暂停或继续播放"
        @click="onStageClick"
        @pointerdown="onFeedPointerDown"
        @pointermove="onFeedPointerMove"
        @pointerup="onFeedPointerUp"
        @pointercancel="onFeedPointerCancel"
      >
        <section
          v-for="(item, index) in feedQueue"
          :key="item.id"
          class="dy-feed-slide"
          :class="{
            'is-active': index === activeQueueIndex,
            'is-playing': index === activeQueueIndex && playState === 'playing',
            'is-paused': index === activeQueueIndex && playState === 'paused',
          }"
        >
          <div
            v-if="index === activeQueueIndex || Math.abs(index - activeQueueIndex) <= 4"
            class="dy-feed-poster"
            :class="{
              'is-image': item.isImage,
              'is-hidden':
                index === activeQueueIndex &&
                !item.isImage &&
                !feedCoverHold &&
                videoVisible,
            }"
          >
            <div
              v-if="index === activeQueueIndex && !videoVisible && !item.isImage"
              class="vbox-video-blackout"
              aria-hidden="true"
            />
            <MediaCover
              :src="
                index === activeQueueIndex && item.isImage ? posterSrc : slideCover(item)
              "
              :alt="item.desc || item.author.nickname || '抖音作品'"
              fill
            />
          </div>
          <div class="dy-feed-scrim vbox-video-scrim" aria-hidden="true"></div>
        </section>
      </div>
    </ElScrollbar>

    <div v-if="feedError && !activeAweme" class="dy-center-state is-error">
      <AppIcon name="alert" :size="28" />
      <strong>{{ activeTabLabel }}加载失败</strong>
      <span>{{ feedError }}</span>
      <button class="dy-primary-btn vbox-btn vbox-btn--primary" type="button" @click="retryInitial">重试</button>
    </div>
    <div v-else-if="playError && activeAweme && !activeAweme.isImage" class="dy-center-state is-error">
      <AppIcon name="alert" :size="28" />
      <strong>播放失败</strong>
      <span>{{ playError }}</span>
      <button
        class="dy-primary-btn vbox-btn vbox-btn--primary"
        type="button"
        @click="startPlayback(activeAweme, { startSec: currentTime, streamId: activeStreamId || undefined })"
      >
        重试播放
      </button>
    </div>
    <div v-else-if="!activeAweme && activeFeedLoaded" class="dy-center-state is-empty">
      <AppIcon :name="tabNeedsLogin ? 'user' : 'clapperboard'" :size="28" />
      <strong>{{ tabNeedsLogin ? `登录后查看${activeTabLabel}` : `暂无${activeTabLabel}内容` }}</strong>
      <span>
        {{
          tabNeedsLogin
            ? `登录抖音账号后可在这里浏览${activeTabLabel}动态。`
            : `暂时没有可加载的${activeTabLabel}内容，点击刷新重试。`
        }}
      </span>
      <button
        v-if="tabNeedsLogin"
        class="dy-primary-btn vbox-btn vbox-btn--primary"
        type="button"
        @click="openLogin"
      >
        去登录
      </button>
      <button
        v-else
        class="dy-primary-btn vbox-btn vbox-btn--primary"
        type="button"
        @click="retryInitial"
      >
        刷新
      </button>
    </div>
    <VideoBuffering :show="showBufferingOverlay" :label="bufferingLabel" />

    <div
      v-if="activeAweme && bufferSpeedBps > 0 && !detailModeActive"
      class="dy-player-hud vbox-video-hud is-floating"
      aria-hidden="true"
    >
      <span class="dy-player-hud-speed">↓ {{ speedText }}</span>
    </div>

    <header
      class="dy-topbar vbox-video-topbar"
      :class="{ 'is-detail-mode': detailModeActive }"
      data-vbox-controls-hover
    >
      <template v-if="mixMode && mixDetail">
        <div class="dy-detail-topbar">
          <button
            type="button"
            class="dy-detail-back"
            aria-label="退出详情"
            title="退出详情"
            @click="exitMixMode"
          >
            <AppIcon name="arrowLeft" :size="15" />
            <span>退出详情</span>
          </button>
          <span
            class="dy-detail-crumb"
            :title="`剧集详情 ·《${mixDetail.mix.name || '合集'}》`"
          >
            剧集详情 ·《{{ mixDetail.mix.name || '合集' }}》
          </span>
          <div class="dy-player-hud vbox-video-hud" aria-hidden="true">
            <span class="dy-player-hud-time">{{ clockText || '--:--:--' }}</span>
            <span class="dy-player-hud-speed">↓ {{ speedText }}</span>
          </div>
        </div>
      </template>
      <template v-else-if="authorQueueMode">
        <div class="dy-detail-topbar">
          <button
            type="button"
            class="dy-detail-back"
            aria-label="退出作者作品"
            title="退出作者作品"
            @click="exitAuthorQueue"
          >
            <AppIcon name="arrowLeft" :size="15" />
            <span>退出作者作品</span>
          </button>
          <span
            class="dy-detail-crumb"
            :title="`作者作品 · @${authorQueueAuthor?.nickname || '抖音用户'}`"
          >
            作者作品 · @{{ authorQueueAuthor?.nickname || '抖音用户' }}
          </span>
          <div class="dy-player-hud vbox-video-hud" aria-hidden="true">
            <span class="dy-player-hud-time">{{ clockText || '--:--:--' }}</span>
            <span class="dy-player-hud-speed">↓ {{ speedText }}</span>
          </div>
        </div>
      </template>
      <template v-else>
        <nav class="dy-feed-tabs vbox-segmented" role="tablist" aria-label="抖音频道">
          <button
            v-for="tab in orderedTabs"
            :key="tab.key"
            type="button"
            role="tab"
            class="dy-feed-tab vbox-segmented__item"
            :class="{
              'is-active': activeTab === tab.key,
              'is-dragging': draggingTab === tab.key,
              'is-drop-target': tabDropTarget === tab.key,
            }"
            :aria-selected="activeTab === tab.key"
            :data-dy-tab="tab.key"
            draggable="false"
            :title="`${tab.label}：点击切换，再次点击刷新；拖动可调整顺序`"
            @click="onFeedTabClick(tab.key)"
            @pointerdown="onTabPointerDown($event, tab.key)"
            @pointermove="onTabPointerMove"
            @pointerup="onTabPointerUp"
            @pointercancel="onTabPointerCancel"
          >
            {{ tab.label }}
          </button>
        </nav>
        <nav class="dy-top-actions vbox-toolbar" role="group" aria-label="快捷操作">
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="热榜与搜索" title="热榜 · 搜索" @click="openSearch">
            <AppIcon name="search" :size="20" />
          </button>
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="解析抖音链接" title="解析链接" @click="openPaste">
            <AppIcon name="copy" :size="20" />
          </button>
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="最近观看" title="最近观看与收藏" @click="openHistory">
            <AppIcon name="history" :size="20" />
          </button>
          <button
            class="dy-top-icon-btn vbox-icon-btn"
            :class="{ 'is-login': loggedIn }"
            type="button"
            aria-label="我的主页"
            title="我的主页"
            @click="openMine"
          >
            <AppIcon name="user" :size="20" />
          </button>
        </nav>
      </template>
    </header>

    <Transition name="dy-continue-fade">
      <ContinueWatchingRail
        v-if="!detailModeActive && !overlayOpen && showContinueBar"
        :records="displayContinueRecords"
        @resume="onContinueResume"
      />
    </Transition>

    <div
      v-if="activeAweme && !activeAweme.isImage"
      class="dy-meta vbox-video-meta"
      :class="{ 'is-mix-detail': mixMode }"
      data-vbox-controls-hover
    >
      <template v-if="mixMode && mixDetail">
        <div class="dy-mix-info-block">
          <template v-if="mixInfoView === 'mix'">
            <div class="dy-mix-info-head">
              <div class="dy-mix-title-row">
                <button
                  type="button"
                  class="dy-mix-title dy-mix-title-btn"
                  title="查看合集信息"
                  aria-label="查看合集信息"
                  @click="mixInfoOpen = true"
                >
                  {{ mixDetail.mix.name || '合集' }}
                </button>
              </div>
            </div>
            <p v-if="mixDetail.mix.desc" class="dy-mix-desc">{{ mixDetail.mix.desc }}</p>
            <p class="dy-mix-facts">
              {{ formatCount(mixDetail.playCount) }} 播放 · {{ formatCount(mixDetail.collectCount) }} 收藏<template v-if="mixDetail.mix.episodeCount > 0">
                · 已更新 {{ mixDetail.mix.episodeCount }} 集</template>
            </p>
          </template>
          <template v-else>
            <div class="dy-mix-info-head">
              <div class="dy-author-line">
                <button
                  class="dy-author dy-author-btn"
                  type="button"
                  title="查看作者主页"
                  @click="openActiveAuthor"
                >
                  @{{ activeAweme.author.nickname || '抖音用户' }}
                </button>
                <span v-if="activeAweme.author.uniqueId" class="dy-unique-id">
                  {{ activeAweme.author.uniqueId }}
                </span>
              </div>
            </div>
            <p
              v-if="activeAweme.desc"
              class="dy-desc"
              :class="{ 'is-expanded': descExpanded }"
              @click="descExpanded = !descExpanded"
            >
              {{ activeAweme.desc }}
            </p>
            <div v-if="activeAweme.hashtags.length" class="dy-tags">
              <span v-for="tag in activeAweme.hashtags.slice(0, 6)" :key="tag" class="dy-tag vbox-tag">
                #{{ tag }}
              </span>
            </div>
            <div class="dy-stats-line">
              <span v-if="activeAweme.durationSec > 0">{{ formatDuration(activeAweme.durationSec) }}</span>
              <span v-if="activeAweme.createTime">{{ formatDate(activeAweme.createTime) }}</span>
            </div>
          </template>
          <div v-if="mixEpisodes.length" class="dy-mix-episode-row">
            <button
              type="button"
              class="dy-info-switch vbox-tag-button"
              :aria-label="mixInfoView === 'mix' ? '查看本集信息' : '返回合集信息'"
              @click="mixInfoView = mixInfoView === 'mix' ? 'episode' : 'mix'"
            >
              <AppIcon :name="mixInfoView === 'mix' ? 'film' : 'playlist'" :size="12" />
              <span>{{ mixInfoView === 'mix' ? '本集信息' : '合集信息' }}</span>
            </button>
            <button
              type="button"
              class="dy-mix-episode-count"
              :disabled="!mixEpisodes.length"
              aria-label="打开选集"
              title="打开选集"
              @click="openEpisodeSheet"
            >
              <span>
                第 {{ activeMixOrdinal }} 集<template v-if="mixTotalEpisodes > 0">
                  / 共 {{ mixTotalEpisodes }} 集</template>
              </span>
              <AppIcon name="list" :size="12" />
            </button>
            <div
              ref="mixStripEl"
              class="dy-mix-strip"
              @wheel="onMixStripWheel"
            >
              <div
                class="dy-mix-strip-track"
                :class="{ 'is-animating': mixStripAnimate }"
                :style="{ transform: `translate3d(${-mixStripOffset}px, 0, 0)` }"
              >
                <button
                  v-for="(episode, index) in mixEpisodes"
                  :key="episode.id"
                  type="button"
                  class="dy-mix-chip-btn"
                  :class="{ 'is-active': index === mixIndex }"
                  :style="{ width: `${mixStripWidths[index] || 80}px` }"
                  :aria-current="index === mixIndex ? 'true' : undefined"
                  :title="mixEpisodeLabel(episode, index)"
                  @click="selectMixEpisode(index)"
                >
                  <span class="dy-mix-chip-btn-text">{{ mixEpisodeLabel(episode, index) }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="dy-author-line">
          <button
            class="dy-author dy-author-btn"
            type="button"
            title="查看作者主页"
            @click="openActiveAuthor"
          >
            @{{ activeAweme.author.nickname || '抖音用户' }}
          </button>
          <span v-if="activeAweme.author.uniqueId" class="dy-unique-id">
            {{ activeAweme.author.uniqueId }}
          </span>
          <span v-if="activeAweme.isLive" class="dy-live-tag vbox-tag">
            <span class="dy-live-dot" aria-hidden="true"></span>直播中
          </span>
          <button
            v-if="activeAweme.mix"
            class="dy-mix-chip is-clickable vbox-tag-button"
            type="button"
            :aria-label="`进入合集 ${activeAweme.mix.name || ''}`"
            @click="openMixFromCurrent"
          >
            <AppIcon name="playlist" :size="12" />
            <span>{{ activeAweme.mix.name || '合集' }}</span>
            <AppIcon name="arrowRight" :size="11" />
          </button>
        </div>
        <p
          v-if="activeAweme.desc"
          class="dy-desc"
          :class="{ 'is-expanded': descExpanded }"
          @click="descExpanded = !descExpanded"
        >
          {{ activeAweme.desc }}
        </p>
        <div v-if="activeAweme.hashtags.length" class="dy-tags">
          <span v-for="tag in activeAweme.hashtags.slice(0, 6)" :key="tag" class="dy-tag vbox-tag">#{{ tag }}</span>
        </div>
        <div
          v-if="activeAweme.music || activeAweme.durationSec > 0 || (!activeAweme.isLive && activeAweme.createTime)"
          class="dy-foot-line"
        >
          <div v-if="activeAweme.music" class="dy-music-line">
            <AppIcon name="volume" :size="14" />
            <span class="dy-music-marquee">
              {{ activeAweme.music.title || '原声' }}<template v-if="activeAweme.music.author"> - {{ activeAweme.music.author }}</template>
            </span>
          </div>
          <div class="dy-stats-line">
            <span v-if="activeAweme.durationSec > 0">{{ formatDuration(activeAweme.durationSec) }}</span>
            <span v-if="!activeAweme.isLive && activeAweme.createTime">{{ formatDate(activeAweme.createTime) }}</span>
          </div>
        </div>
      </template>
    </div>

    <aside v-if="activeAweme && !activeAweme.isImage" class="dy-rail vbox-video-rail" data-vbox-controls-hover>
      <button class="dy-rail-item dy-rail-avatar" type="button" aria-label="作者主页" title="作者主页" @click="openActiveAuthor">
        <MediaCover
          :src="activeAweme.author.avatar"
          :alt="activeAweme.author.nickname || '作者'"
          ratio="1 / 1"
          :fallback-text="(activeAweme.author.nickname || '抖').slice(0, 1)"
        />
      </button>
      <button
        v-if="!activeAweme.isLive"
        class="dy-rail-item"
        :class="{ 'is-active': activeAweme.userDigged }"
        type="button"
        :aria-label="activeAweme.userDigged ? '取消点赞' : '点赞'"
        :aria-pressed="activeAweme.userDigged"
        :disabled="likeBusy"
        @click="onLikeClick"
      >
        <span class="dy-rail-icon">
          <AppIcon
            name="heart"
            :size="20"
            :weight="activeAweme.userDigged ? 'line-duotone' : 'linear'"
          />
        </span>
        <span class="dy-rail-count">{{ formatCount(activeAweme.stats.diggCount) }}</span>
      </button>
      <button
        v-if="!activeAweme.isLive"
        class="dy-rail-item"
        type="button"
        aria-label="评论"
        @click="openComments"
      >
        <span class="dy-rail-icon"><AppIcon name="message" :size="19" /></span>
        <span class="dy-rail-count">{{ formatCount(activeAweme.stats.commentCount) }}</span>
      </button>
      <button
        v-if="!activeAweme.isLive"
        class="dy-rail-item"
        :class="{ 'is-active': isFavoriteAweme(activeAweme) }"
        type="button"
        :aria-label="isFavoriteAweme(activeAweme) ? '取消收藏' : '收藏'"
        :aria-pressed="isFavoriteAweme(activeAweme)"
        :title="isFavoriteAweme(activeAweme) ? '取消收藏' : '收藏'"
        @click="toggleFavorite(activeAweme)"
      >
        <span class="dy-rail-icon">
          <AppIcon
            name="star"
            :size="20"
            :weight="isFavoriteAweme(activeAweme) ? 'line-duotone' : 'linear'"
          />
        </span>
        <span class="dy-rail-count">{{ isFavoriteAweme(activeAweme) ? '已收藏' : '收藏' }}</span>
      </button>
      <button class="dy-rail-item" type="button" aria-label="分享" title="复制作品链接并分享" @click="copyActiveLink">
        <span class="dy-rail-icon"><AppIcon name="forward" :size="19" /></span>
        <span class="dy-rail-count">分享</span>
      </button>
      <button
        v-if="activeAweme.music"
        class="dy-rail-item dy-music-disc"
        type="button"
        :aria-label="`配乐：${activeMusicLabel}`"
        @click="openMusicSheet"
      >
        <MediaCover
          :src="activeAweme.music.cover"
          :alt="activeMusicLabel || '背景音乐'"
          ratio="1 / 1"
          :fallback-text="(activeAweme.music.title || '乐').slice(0, 1)"
        />
        <span class="dy-music-tip" aria-hidden="true">
          <strong>{{ activeAweme.music.title || '原声' }}</strong>
          <span v-if="activeAweme.music.author">{{ activeAweme.music.author }}</span>
        </span>
      </button>
    </aside>

    <div v-if="activeAweme?.isImage" class="dy-image-controls">
      <div class="dy-image-counter">{{ activeImageIndex + 1 }} / {{ activeAweme.images.length }}</div>
      <div class="dy-image-meta">
        <span class="dy-author">@{{ activeAweme.author.nickname || '抖音用户' }}</span>
        <p v-if="activeAweme.desc" class="dy-image-desc">{{ activeAweme.desc }}</p>
      </div>
      <div class="dy-image-actions">
        <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="评论" @click="openComments">
          <AppIcon name="message" :size="20" /> {{ formatCount(activeAweme.stats.commentCount) }}
        </button>
        <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="分享" @click="copyActiveLink">
          <AppIcon name="forward" :size="20" /> 分享
        </button>
      </div>
      <template v-if="activeAweme.images.length > 1">
        <button class="dy-image-nav is-prev" type="button" aria-label="上一张" @click="cycleImage(-1)">
          <AppIcon name="arrowLeft" :size="22" />
        </button>
        <button class="dy-image-nav is-next" type="button" aria-label="下一张" @click="cycleImage(1)">
          <AppIcon name="arrowRight" :size="22" />
        </button>
      </template>
      <div class="dy-image-bottom-rail">
        <button class="dy-pill vbox-btn vbox-btn--sm" type="button" @click="openComments">
          <AppIcon name="message" :size="15" /> 评论
        </button>
        <button class="dy-pill vbox-btn vbox-btn--sm" type="button" @click="openSearch">
          <AppIcon name="search" :size="15" /> 搜索
        </button>
        <button class="dy-pill vbox-btn vbox-btn--sm" type="button" @click="openHistory">
          <AppIcon name="history" :size="15" /> 最近
        </button>
      </div>
    </div>

    <div v-if="activeImage" class="dy-sr-only vbox-sr-only" aria-live="polite">图文作品</div>

    <CommentDrawer
      :open="commentsOpen"
      :aweme-id="activeAweme?.id || ''"
      :comment-count="activeAweme?.stats.commentCount || 0"
      :logged-in="loggedIn"
      :request="request"
      :context="commentContext"
      :duration-sec="activeAweme?.durationSec || 0"
      @close="commentsOpen = false"
      @login="openLogin"
      @open-author="onOpenCommentAuthor"
    />

    <AuthorSheet
      :open="authorOpen"
      :author="authorTarget"
      :request="request"
      :logged-in="loggedIn"
      :mix="authorMix"
      @close="authorOpen = false"
      @login="openLogin"
      @open-mix="onOpenMixFromAuthor"
      @play-post="onPlayAuthorPost"
    />

    <MusicSheet
      :open="musicOpen"
      :music="musicTarget"
      :request="request"
      @close="musicOpen = false"
      @select-aweme="onSelectMusicAweme"
    />

    <EpisodeSheet
      :open="episodesOpen"
      :episodes="mixEpisodes"
      :active-index="mixIndex"
      :mix-title="mixDetail?.mix.name || ''"
      :mix-cover="mixDetail?.mix.cover || ''"
      :mix-desc="mixDetail?.mix.desc || ''"
      :episode-count="mixTotalEpisodes"
      :progress="episodeProgress"
      :has-more="mixHasMore"
      :loading-more="mixLoadingMore"
      @close="episodesOpen = false"
      @select="selectMixEpisode"
      @load-more="loadMoreMix"
    />

    <MixInfoSheet
      :open="mixInfoOpen"
      :detail="mixDetail"
      @close="mixInfoOpen = false"
      @open-author="openAuthor"
      @open-episodes="openEpisodeSheet"
    />

    <SearchPanel
      :open="searchOpen"
      :request="request"
      :logged-in="loggedIn"
      :hot-board="hotBoard"
      :hot-loading="hotLoading"
      @close="searchOpen = false"
      @select-aweme="onSelectSearchAweme"
      @login="openLogin"
      @refresh-hot="refreshHot(true)"
    />

    <Transition name="dy-modal">
      <div v-if="pasteOpen" class="dy-modal-backdrop" @click.self="closePaste">
        <form class="dy-paste-dialog" role="dialog" aria-modal="true" aria-label="解析抖音链接" @submit.prevent="submitPaste">
          <header class="dy-dialog-header">
            <strong>解析抖音链接</strong>
            <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="关闭" @click="closePaste">
              <AppIcon name="close" :size="18" />
            </button>
          </header>
          <p class="dy-dialog-hint">粘贴抖音分享文案、短链接、视频链接或作品 ID，直接解析并播放。</p>
          <textarea
            v-model="pasteText"
            class="dy-paste-input"
            rows="4"
            placeholder="例如：https://v.douyin.com/xxxx/ 或 https://www.douyin.com/video/7xxxx"
            :disabled="pasteLoading"
          ></textarea>
          <div v-if="pasteError" class="dy-form-error" role="alert">{{ pasteError }}</div>
          <footer class="dy-dialog-footer">
            <button class="dy-secondary-btn vbox-btn" type="button" :disabled="pasteLoading" @click="closePaste">取消</button>
            <button
              class="dy-primary-btn vbox-btn vbox-btn--primary"
              type="button"
              :disabled="pasteLoading"
              @click="submitPaste"
            >
              {{ pasteLoading ? '解析中…' : '解析并播放' }}
            </button>
          </footer>
        </form>
      </div>
    </Transition>

    <Transition name="dy-modal">
      <div v-if="historyOpen" class="dy-modal-backdrop" @click.self="historyOpen = false">
        <section class="dy-history-sheet" role="dialog" aria-modal="true" aria-label="最近观看与收藏">
          <header class="dy-dialog-header">
            <div class="dy-history-title">
              <strong>最近观看与收藏</strong>
              <span class="dy-history-sub">观看进度保存在本机，收藏保存在 VBox 收藏库</span>
            </div>
            <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="关闭" @click="historyOpen = false">
              <AppIcon name="close" :size="18" />
            </button>
          </header>
          <div class="dy-history-tabs vbox-segmented" role="tablist" aria-label="最近观看与收藏">
            <button
              type="button"
              role="tab"
              class="vbox-segmented__item"
              :class="{ 'is-active': historyTab === 'watch' }"
              :aria-selected="historyTab === 'watch'"
              @click="openHistoryTab('watch')"
            >
              <AppIcon name="history" :size="14" />
              <span>最近观看</span>
              <span class="vbox-segmented__count">{{ historyRecords.length }}</span>
            </button>
            <button
              type="button"
              role="tab"
              class="vbox-segmented__item"
              :class="{ 'is-active': historyTab === 'favorite' }"
              :aria-selected="historyTab === 'favorite'"
              @click="openHistoryTab('favorite')"
            >
              <AppIcon name="star" :size="14" />
              <span>我的收藏</span>
              <span class="vbox-segmented__count">{{ favoriteItems.length }}</span>
            </button>
          </div>
          <template v-if="historyTab === 'watch'">
            <div v-if="historyLoading" class="dy-drawer-state vbox-empty vbox-empty--plain">
              <AppIcon name="loader" :size="16" class="dy-spin" />
              <span>正在读取最近观看…</span>
            </div>
            <div v-else-if="!historyRecords.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="history" :size="24" />
              </span>
              <strong class="vbox-empty__title">还没有观看记录</strong>
              <span class="vbox-empty__desc">观看视频超过几秒后会自动记录，方便下次继续播放。</span>
            </div>
            <ElScrollbar v-else class="dy-history-scroll" max-height="56vh">
              <VideoPosterGrid :items="watchPosters" :auto-load-more="false" @open="openWatchPoster">
                <template #actions="{ item }">
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`继续观看 ${item.title}`"
                    title="继续观看"
                    @click.stop="openWatchPoster(item)"
                  >
                    <AppIcon name="play" :size="15" filled />
                  </button>
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`删除观看记录 ${item.title}`"
                    title="删除记录"
                    @click.stop="deleteWatchPoster(item)"
                  >
                    <AppIcon name="close" :size="15" />
                  </button>
                </template>
              </VideoPosterGrid>
            </ElScrollbar>
          </template>
          <template v-else>
            <div v-if="favoriteLoading && !favoriteItems.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
              <AppIcon name="loader" :size="16" class="dy-spin" />
              <span>正在读取收藏…</span>
            </div>
            <div
              v-else-if="favoriteError && !favoriteItems.length"
              class="dy-drawer-state vbox-empty vbox-empty--plain"
              role="alert"
            >
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="alert" :size="24" />
              </span>
              <strong class="vbox-empty__title">读取收藏失败</strong>
              <span class="vbox-empty__desc">{{ favoriteError }}</span>
              <button
                class="dy-primary-btn vbox-btn vbox-btn--primary"
                type="button"
                @click="loadFavorites()"
              >
                重试
              </button>
            </div>
            <div v-else-if="!favoriteItems.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="star" :size="24" />
              </span>
              <strong class="vbox-empty__title">还没有收藏</strong>
              <span class="vbox-empty__desc">在视频右侧点击「收藏」，喜欢的视频会保存在这里。</span>
            </div>
            <ElScrollbar v-else class="dy-history-scroll" max-height="56vh">
              <VideoPosterGrid :items="favoritePosters" :auto-load-more="false" @open="openFavoritePoster">
                <template #actions="{ item }">
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`播放 ${item.title}`"
                    title="播放"
                    @click.stop="openFavoritePoster(item)"
                  >
                    <AppIcon name="play" :size="15" filled />
                  </button>
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`取消收藏 ${item.title}`"
                    title="取消收藏"
                    @click.stop="deleteFavoritePoster(item)"
                  >
                    <AppIcon name="star" :size="15" weight="line-duotone" />
                  </button>
                </template>
              </VideoPosterGrid>
            </ElScrollbar>
            <div v-if="favoriteError && favoriteItems.length" class="dy-form-error" role="alert">
              {{ favoriteError }}
            </div>
          </template>
          <footer class="dy-dialog-footer">
            <button
              v-if="historyTab === 'watch'"
              class="dy-secondary-btn vbox-btn"
              type="button"
              :disabled="!historyRecords.length"
              @click="clearHistory"
            >
              清空记录
            </button>
            <span v-else class="dy-sheet-foot-note">收藏数据同步在 VBox 收藏库</span>
            <button class="dy-primary-btn vbox-btn vbox-btn--primary" type="button" @click="historyOpen = false">关闭</button>
          </footer>
        </section>
      </div>
    </Transition>

    <Transition name="dy-mine-fade">
      <div v-if="mineOpen" class="dy-mine-overlay">
        <MinePage
          :request="request"
          :logged-in="loggedIn"
          :favorites="favoriteItems"
          :favorites-loading="favoriteLoading"
          :favorites-error="favoriteError"
          @close="closeMine"
          @login="openLogin"
          @logout="logout"
          @play-post="onPlayOwnPost"
          @open-favorite="onOpenFavoriteFromMine"
          @remove-favorite="onRemoveFavoriteFromMine"
          @refresh-favorites="loadFavorites"
        />
      </div>
    </Transition>
  </div>
</template>
