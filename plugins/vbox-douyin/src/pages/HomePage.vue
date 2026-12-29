<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Immersive Douyin feed: guest related-video feed, share-link resolution,
// host player/controls, danmaku overlay, comments/search sheets and history.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import { VideoBuffering } from '@vbox/ui-kit'
import AppIcon from '../components/AppIcon.vue'
import AuthorSheet from '../components/AuthorSheet.vue'
import CommentDrawer from '../components/CommentDrawer.vue'
import EpisodeSheet from '../components/EpisodeSheet.vue'
import MediaCover from '../components/MediaCover.vue'
import MixInfoSheet from '../components/MixInfoSheet.vue'
import MusicSheet from '../components/MusicSheet.vue'
import SearchPanel from '../components/SearchPanel.vue'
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
import { DouyinFeedSource } from '../services/feed'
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
  type DouyinPrefs,
} from '../services/prefs'
import { selectStream } from '../services/quality'
import { setAwemeCollect, setAwemeDigg } from '../services/interactions'
import { readHotCache, writeHotCache } from '../services/local-state'
import { formatClock, formatCount, formatDate, formatDuration, formatSpeed } from '../format'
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

const awemes = ref<DouyinAweme[]>([])
const activeIndex = ref(0)
const feedAweme = computed<DouyinAweme | null>(() => awemes.value[activeIndex.value] || null)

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

const activeAweme = computed<DouyinAweme | null>(() => {
  if (mixMode.value) return mixEpisodes.value[mixIndex.value] || null
  if (authorQueueMode.value) return authorQueuePosts.value[authorQueueIndex.value] || null
  return feedAweme.value
})
const activeImageIndex = ref(0)
const descExpanded = ref(false)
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
const downloadStates = ref<Record<string, { taskId: string; status: VBoxDownloadStatus }>>({})
const downloadTaskToAweme = new Map<string, string>()
let stopDownloadWatch: (() => void) | null = null
const historyTab = ref<'watch' | 'favorite'>('watch')
const danmakuItems = ref<Array<{ id: string; offsetMs: number; text: string; diggCount: number }>>([])

const feedLoading = ref(false)
const feedError = ref('')
const loadingMore = ref(false)
let morePromise: Promise<boolean> | null = null

const commentsOpen = ref(false)
const searchOpen = ref(false)
const pasteOpen = ref(false)
const historyOpen = ref(false)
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
const showCenterPlay = computed(
  () => !!activeAweme.value && !activeAweme.value.isImage && (playState.value === 'paused' || playState.value === 'ended'),
)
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
  if (feedLoading.value && !activeAweme.value) return '正在加载抖音推荐…'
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

function onLoginClick(): void {
  if (loggedIn.value) {
    void logout()
    return
  }
  void openLogin()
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
  return true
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
        selectMixEpisode(targetIndex)
        return
      }
    }
    if (!auto) toast('已经是最后一集', 'info')
    return
  }
  selectMixEpisode(targetIndex)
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
        selectAuthorPost(targetIndex)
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
  selectAuthorPost(targetIndex)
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

function controlsButtons(): VBoxPlayerControlButton[] {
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
  const qualities: VBoxPlayerControlQuality[] = aweme && !aweme.isImage
    ? aweme.streams.map((stream) => ({
        id: stream.id,
        label: stream.label,
        detail: stream.detail || undefined,
      }))
    : []
  const chapters: VBoxPlayerControlChapter[] = aweme?.chapters?.length
    ? aweme.chapters.map((chapter) => ({
        startSec: chapter.startSec,
        endSec: chapter.endSec,
        title: chapter.title,
      }))
    : []
  const episodes: VBoxPlayerControlEpisode[] = mixMode.value
    ? mixEpisodes.value.map((item, index) => ({
        title: `第${mixEpisodeNumber(item, index)}集`,
      }))
    : []
  return {
    buttons: controlsButtons(),
    episodes,
    episodesExternal: true,
    activeEpisode: mixMode.value ? mixIndex.value : -1,
    prevDisabled: !canPrevControl.value,
    nextDisabled: !canNextControl.value,
    qualities,
    activeQuality: activeStreamId.value,
    danmaku: danmakuEnabled.value,
    danmakuInput: true,
    danmakuInputPlaceholder: '发一条友善的弹幕吧',
    danmakuOpacity: danmakuStyle.opacity,
    danmakuSpeed: danmakuStyle.speed,
    danmakuFontSize: danmakuStyle.fontSize,
    danmakuArea: danmakuStyle.area,
    danmakuFontFamily: danmakuStyle.fontFamily,
    danmakuFontWeight: danmakuStyle.fontWeight,
    danmakuColor: danmakuStyle.color,
    miniProgress: miniProgressEnabled.value,
    chapters,
    highlightPoints: highlightPoints.value,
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
  if (loggedIn.value) return Boolean(aweme.userCollected)
  return favoriteIds.value.includes(favoriteIdOf(aweme))
}

async function loadFavorites(): Promise<void> {
  if (!caps.favorites || !vbox?.favorites?.list) return
  favoriteLoading.value = true
  try {
    const list = await vbox.favorites.list()
    favoriteItems.value = Array.isArray(list) ? list : []
    favoriteIds.value = favoriteItems.value.map((item) => item.id)
  } catch {
    // favorites are optional
  } finally {
    favoriteLoading.value = false
  }
}

async function toggleFavorite(aweme: DouyinAweme | null | undefined): Promise<void> {
  if (!aweme || collectBusy.value) return
  const want = !isFavoriteAweme(aweme)
  if (loggedIn.value) {
    if (!request) {
      toast('当前缺少网络能力，无法同步抖音收藏', 'warning')
      return
    }
    collectBusy.value = true
    try {
      await setAwemeCollect(request, aweme.id, want)
      aweme.userCollected = want
      if (want) aweme.stats.collectCount += 1
      else aweme.stats.collectCount = Math.max(0, aweme.stats.collectCount - 1)
    } catch (error) {
      toast(friendlyError(error, want ? '收藏失败' : '取消收藏失败'), 'error')
      return
    } finally {
      collectBusy.value = false
    }
  } else if (!caps.favorites || !vbox?.favorites) {
    toast('当前宿主不支持收藏', 'warning')
    return
  }
  if (caps.favorites && vbox?.favorites) {
    const id = favoriteIdOf(aweme)
    const localExists = favoriteIds.value.includes(id)
    try {
      if (want && !localExists) {
        const item = await vbox.favorites.add({
          id,
          name: aweme.desc || aweme.author.nickname || '抖音视频',
          cover: aweme.cover,
          area: aweme.author.nickname || '',
          remark: `抖音 · @${aweme.author.nickname || '抖音用户'}`,
        })
        favoriteIds.value = [...favoriteIds.value, id]
        favoriteItems.value = [item, ...favoriteItems.value.filter((row) => row.id !== id)]
      } else if (!want && localExists) {
        await vbox.favorites.remove(id)
        favoriteIds.value = favoriteIds.value.filter((item) => item !== id)
        favoriteItems.value = favoriteItems.value.filter((row) => row.id !== id)
      }
    } catch {
      // Local library mirror failure must not undo an accepted server action.
    }
  }
  toast(want ? (loggedIn.value ? '已收藏' : '已收藏到 VBox 收藏') : '已取消收藏', want ? 'success' : 'info')
}

async function removeFavoriteItem(item: VBoxFavoriteItem): Promise<void> {
  if (!caps.favorites || !vbox?.favorites) return
  try {
    const rawId = item.id.replace(/^douyin:/, '')
    if (loggedIn.value && request && /^\d{10,30}$/.test(rawId)) {
      await setAwemeCollect(request, rawId, false).catch(() => {})
    }
    await vbox.favorites.remove(item.id)
    favoriteIds.value = favoriteIds.value.filter((id) => id !== item.id)
    favoriteItems.value = favoriteItems.value.filter((row) => row.id !== item.id)
    toast('已取消收藏', 'info')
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
  const stream = selectStream(aweme.streams, {
    preferredId: activeAweme.value?.id === aweme.id ? activeStreamId.value : prefs.qualityId,
  })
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
      toast(danmakuEnabled.value ? '弹幕已开启' : '弹幕已关闭', 'info')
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
  if (!request || aweme.isImage) {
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

async function doEnsureMore(): Promise<boolean> {
  if (!feed) return false
  loadingMore.value = true
  try {
    const items = await feed.next()
    if (disposed) return false
    if (!items.length) return false
    awemes.value.push(...items)
    return true
  } catch (error) {
    if (!awemes.value.length) feedError.value = friendlyError(error, '加载推荐失败')
    else toast(friendlyError(error, '加载更多失败'), 'error')
    return false
  } finally {
    loadingMore.value = false
  }
}

function ensureMore(): Promise<boolean> {
  if (morePromise) return morePromise
  morePromise = doEnsureMore().finally(() => {
    morePromise = null
  })
  return morePromise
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

function fallbackStreamFor(aweme: DouyinAweme, failedStreamId: string, attempted: string[]): DouyinStream | null {
  const excluded = [...attempted, failedStreamId]
  if (excluded.length >= aweme.streams.length) return null
  return selectStream(aweme.streams, { exclude: excluded })
}

function tryFallbackPlayback(
  aweme: DouyinAweme,
  failedStreamId: string,
  attempted: string[],
): boolean {
  const next = fallbackStreamFor(aweme, failedStreamId, attempted)
  if (!next) return false
  const nextAttempted = [...attempted, failedStreamId]
  toast(`当前清晰度播放失败，正在切换其它清晰度（${next.label}）重试…`, 'info')
  void startPlayback(aweme, {
    startSec: currentTime.value,
    attempted: nextAttempted,
    streamId: undefined,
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
        tryFallbackPlayback(attempt.aweme, attempt.streamId, attempt.attempted)
      ) {
        return
      }
      playState.value = 'error'
      playError.value = (failure as { message?: string })?.message || '播放失败，请稍后重试'
      toast(playError.value, 'error')
    }),
  )
  handleOffs = offs
}

let activePlaybackAttempt: { aweme: DouyinAweme; streamId: string; attempted: string[] } | null = null

function nextCandidateAweme(): DouyinAweme | null {
  if (mixMode.value) return mixEpisodes.value[mixIndex.value + 1] || null
  if (authorQueueMode.value) return authorQueuePosts.value[authorQueueIndex.value + 1] || null
  return awemes.value[activeIndex.value + 1] || null
}

function prefetchNext(): void {
  if (!vbox?.player || typeof vbox.player.prefetch !== 'function') return
  const next = nextCandidateAweme()
  if (!next || next.isImage) return
  const stream = selectStream(next.streams, { preferredId: prefs.qualityId })
  if (!stream) return
  const source: VBoxPlaySource = {
    url: stream.url,
    title: next.desc ? next.desc.slice(0, 40) : '抖音视频',
    referer: 'https://www.douyin.com/',
    userAgent: DOUYIN_UA,
  }
  void vbox.player.prefetch(source).catch(() => {})
}

async function startPlayback(
  aweme: DouyinAweme,
  options: { startSec?: number; streamId?: string; attempted?: string[] } = {},
): Promise<void> {
  if (!vbox || !caps.player) {
    playError.value = '当前 VBox 不支持播放器能力'
    return
  }
  const token = ++playToken
  activeImageIndex.value = 0
  descExpanded.value = false
  await stopHandleOnly()
  if (token !== playToken || disposed) return
  playError.value = ''
  bufferSpeedBps.value = 0
  if (aweme.isImage) {
    activeStreamId.value = ''
    activePlaybackAttempt = null
    playState.value = 'idle'
    currentTime.value = 0
    duration.value = aweme.durationSec
    danmakuItems.value = []
    syncDanmakuItems()
    syncPlayerControls()
    return
  }
  const attempted = options.attempted ? [...options.attempted] : []
  const stream = selectStream(aweme.streams, {
    preferredId: options.streamId || prefs.qualityId,
    exclude: attempted,
  })
  if (!stream) {
    activeStreamId.value = ''
    activePlaybackAttempt = null
    playState.value = 'error'
    playError.value = '该作品暂无可播放地址'
    syncPlayerControls()
    return
  }
  activeStreamId.value = stream.id
  activePlaybackAttempt = { aweme, streamId: stream.id, attempted }
  const startSec = Math.max(0, Number(options.startSec) || 0)
  playState.value = 'opening'
  currentTime.value = startSec
  duration.value = aweme.durationSec || 0
  syncPlayerControls()
  const source: VBoxPlaySource = {
    url: stream.url,
    title: aweme.desc ? aweme.desc.slice(0, 40) : '抖音视频',
    referer: 'https://www.douyin.com/',
    userAgent: DOUYIN_UA,
  }
  if (startSec > 0) source.startSec = startSec
  const playOptions: VBoxPlayOptions = {
    muted: muted.value,
    volume: volume.value,
    rate: prefs.rate,
    fit: 'contain',
  }
  if (caps.embed && caps.controls && screenEl.value) playOptions.element = screenEl.value
  let handle: VBoxPlaybackHandle
  try {
    handle = await vbox.player.play(source, playOptions)
  } catch (error) {
    if (token === playToken) {
      if (tryFallbackPlayback(aweme, stream.id, attempted)) return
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
  syncPlayerControls()
  if (!props.pageActive) void handle.pause().catch(() => {})
  void loadDanmakuFor(aweme, token).then(() => {
    if (token === playToken) syncPlayerControls()
  })
  prefetchNext()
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
  const target = awemes.value[index]
  if (!target) return
  void persistWatch(true)
  activeIndex.value = index
  void startPlayback(target)
  if (index >= awemes.value.length - 3) void ensureMore()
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
  if (activeIndex.value + 1 < awemes.value.length) {
    switchTo(activeIndex.value + 1)
    return
  }
  const added = await ensureMore()
  if (added && activeIndex.value + 1 < awemes.value.length) {
    switchTo(activeIndex.value + 1)
    return
  }
  if (!auto && awemes.value.length) toast('没有更多视频了', 'info')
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
    switchTo(activeIndex.value - 1)
    return
  }
  toast('已经是第一个视频', 'info')
}

async function loadInitialFeed(): Promise<void> {
  if (!feed) {
    feedError.value = !caps.crypto
      ? '当前 VBox 不支持 SDK 加密原语，无法生成抖音请求签名'
      : '当前 VBox 缺少网络能力，无法加载抖音'
    feedLoading.value = false
    return
  }
  feedLoading.value = true
  feedError.value = ''
  try {
    const items = await feed.next()
    if (disposed) return
    if (!items.length) {
      feedError.value = '暂无推荐视频，请稍后重试'
      return
    }
    awemes.value = items
    activeIndex.value = 0
    feedLoading.value = false
    await nextTick()
    void startPlayback(items[0])
  } catch (error) {
    feedError.value = friendlyError(error, '加载推荐视频失败')
  } finally {
    feedLoading.value = false
  }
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

function retryInitial(): void {
  if (!feed) return
  void stopHandleOnly()
  resetMixState()
  resetAuthorQueueState()
  feed.reset()
  awemes.value = []
  activeIndex.value = 0
  void loadInitialFeed()
}

function insertAndPlay(aweme: DouyinAweme, startSec = 0): void {
  void persistWatch(true)
  if (mixMode.value) resetMixState()
  if (authorQueueMode.value) resetAuthorQueueState()
  const existingIndex = awemes.value.findIndex((item) => item.id === aweme.id)
  if (existingIndex >= 0) {
    activeIndex.value = existingIndex
    void startPlayback(awemes.value[existingIndex], { startSec })
    return
  }
  const insertAt = awemes.value.length ? Math.min(activeIndex.value + 1, awemes.value.length) : 0
  awemes.value.splice(insertAt, 0, aweme)
  feed?.markSeen(aweme.id)
  activeIndex.value = insertAt
  void nextTick().then(() => startPlayback(aweme, { startSec }))
}

/* ---------------- watch history ---------------- */

let lastWatchSave = 0
let watchSaveInFlight = false

async function persistWatch(force = false): Promise<void> {
  const aweme = activeAweme.value
  if (!aweme || !rawHandle) return
  const now = Date.now()
  if (!force && now - lastWatchSave < 5000) return
  if (watchSaveInFlight) return
  const time = currentTime.value
  const total = duration.value || aweme.durationSec || 0
  if (time <= 1 || !total) return
  lastWatchSave = now
  watchSaveInFlight = true
  try {
    await saveWatchRecord({
      id: aweme.id,
      desc: aweme.desc,
      authorName: aweme.author.nickname,
      authorAvatar: aweme.author.avatar,
      cover: aweme.cover,
      positionSec: Math.round(time),
      durationSec: Math.round(total),
    })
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
  historyOpen.value = true
  historyTab.value = 'watch'
  await Promise.all([refreshHistory(), loadFavorites()])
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

async function selectHistory(record: WatchRecord): Promise<void> {
  if (!request) return
  historyOpen.value = false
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
  toast('最近观看已清空', 'info')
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

/* ---------------- gestures / keyboard ---------------- */

let wheelLockedAt = 0
function onWheel(event: WheelEvent): void {
  if (overlayOpen.value) return
  if (Math.abs(event.deltaY) < 16) return
  const now = Date.now()
  if (now - wheelLockedAt < 550) {
    event.preventDefault()
    return
  }
  wheelLockedAt = now
  event.preventDefault()
  if (event.deltaY > 0) void nextVideo()
  else prevVideo()
}

let pointerStartY = 0
let pointerStartX = 0
let pointerActive = false
let pointerId: number | null = null
let suppressStageClickUntil = 0

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest('button, a, input, textarea, select, [data-dy-no-swipe]')
}

function onPointerDown(event: PointerEvent): void {
  if (overlayOpen.value || event.button !== 0 || isInteractiveTarget(event.target)) return
  pointerId = event.pointerId
  pointerStartY = event.clientY
  pointerStartX = event.clientX
  pointerActive = true
}

function onPointerUp(event: PointerEvent): void {
  if (!pointerActive || event.pointerId !== pointerId) return
  pointerActive = false
  pointerId = null
  const dy = event.clientY - pointerStartY
  const dx = event.clientX - pointerStartX
  if (activeAweme.value?.isImage && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    suppressStageClickUntil = Date.now() + 350
    cycleImage(dx < 0 ? 1 : -1)
    return
  }
  if (Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx) * 1.2) {
    suppressStageClickUntil = Date.now() + 350
    if (dy < 0) void nextVideo()
    else prevVideo()
  }
}

function onPointerCancel(): void {
  pointerActive = false
  pointerId = null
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
      if (playState.value === 'playing' && rawHandle) {
        autoPausedByHide = true
        void rawHandle.pause().catch(() => {})
      }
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

watch(
  () => props.pageActive && detailModeActive.value,
  (active) => {
    if (active) startHudClock()
    else stopHudClock()
  },
  { immediate: true },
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
  void refreshHistory()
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
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
  >
    <div
      ref="screenEl"
      class="dy-video-surface"
      aria-hidden="true"
      @click="onStageClick"
    ></div>

    <div
      v-if="!activeAweme || activeAweme.isImage"
      class="dy-poster"
      @click="onStageClick"
    >
      <MediaCover v-if="posterSrc" :src="posterSrc" :alt="activeAweme?.desc || '抖音作品'" fill />
    </div>

    <div class="dy-stage-shade vbox-video-scrim" aria-hidden="true"></div>

    <div v-if="feedError && !activeAweme" class="dy-center-state is-error">
      <AppIcon name="alert" :size="28" />
      <strong>推荐加载失败</strong>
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
    <button
      v-else-if="showCenterPlay"
      class="dy-center-play"
      type="button"
      aria-label="播放"
      @click="togglePlay"
    >
      <AppIcon name="play" :size="34" />
    </button>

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
      :class="{ 'is-detail-mode': detailModeActive, 'is-hidden': uiHidden }"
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
        <div class="dy-brand">
          <span class="dy-brand-name">抖音</span>
        </div>
        <nav class="dy-top-actions vbox-toolbar" role="group" aria-label="快捷操作">
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="刷新推荐" title="刷新推荐" @click="retryInitial">
            <AppIcon name="refresh" :size="20" />
          </button>
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="热榜与搜索" title="热榜 · 搜索" @click="openSearch">
            <AppIcon name="search" :size="20" />
          </button>
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="解析抖音链接" title="解析链接" @click="openPaste">
            <AppIcon name="copy" :size="20" />
          </button>
          <button class="dy-top-icon-btn vbox-icon-btn" type="button" aria-label="最近观看" title="最近观看" @click="openHistory">
            <AppIcon name="history" :size="20" />
          </button>
          <button
            class="dy-top-icon-btn vbox-icon-btn"
            :class="{ 'is-login': !loggedIn }"
            type="button"
            :aria-label="loggedIn ? '已登录抖音' : '登录抖音'"
            :title="loggedIn ? '已登录' : '登录'"
            @click="onLoginClick"
          >
            <AppIcon :name="loggedIn ? 'userCheck' : 'user'" :size="20" />
          </button>
        </nav>
      </template>
    </header>

    <div
      v-if="!detailModeActive && !overlayOpen && continueRecords.length"
      class="dy-continue-rail"
      :class="{ 'is-hidden': uiHidden }"
      data-vbox-controls-hover
      aria-label="继续观看"
    >
      <span class="dy-continue-title">继续观看</span>
      <button
        v-for="record in continueRecords"
        :key="record.id"
        type="button"
        class="dy-continue-chip"
        :title="record.desc || '继续观看'"
        @click="selectHistory(record)"
      >
        <span class="dy-continue-cover">
          <MediaCover :src="record.cover" :alt="record.desc || '视频'" ratio="1 / 1" />
        </span>
        <span class="dy-continue-text">
          <span class="dy-continue-name">{{ record.desc || '无标题作品' }}</span>
          <span class="dy-continue-progress">
            已看 {{ formatClock(record.positionSec) }}
            <template v-if="record.durationSec > 0"> / {{ formatDuration(record.durationSec) }}</template>
          </span>
        </span>
      </button>
    </div>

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
        <div v-if="activeAweme.music" class="dy-music-line">
          <AppIcon name="volume" :size="14" />
          <span class="dy-music-marquee">
            {{ activeAweme.music.title || '原声' }}<template v-if="activeAweme.music.author"> - {{ activeAweme.music.author }}</template>
          </span>
        </div>
        <div class="dy-stats-line">
          <span v-if="activeAweme.durationSec > 0">{{ formatDuration(activeAweme.durationSec) }}</span>
          <span v-if="activeAweme.createTime">{{ formatDate(activeAweme.createTime) }}</span>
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
      <button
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
      <button class="dy-rail-item" type="button" aria-label="评论" @click="openComments">
        <span class="dy-rail-icon"><AppIcon name="message" :size="19" /></span>
        <span class="dy-rail-count">{{ formatCount(activeAweme.stats.commentCount) }}</span>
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

    <div v-if="pasteOpen" class="dy-modal-backdrop" @click.self="closePaste">
      <form class="dy-paste-dialog" role="dialog" aria-label="解析抖音链接" @submit.prevent="submitPaste">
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
          <button class="dy-primary-btn vbox-btn vbox-btn--primary" type="submit" :disabled="pasteLoading">
            {{ pasteLoading ? '解析中…' : '解析并播放' }}
          </button>
        </footer>
      </form>
    </div>

    <div v-if="historyOpen" class="dy-modal-backdrop" @click.self="historyOpen = false">
      <section class="dy-history-sheet" role="dialog" aria-label="最近观看与收藏">
        <header class="dy-dialog-header">
          <strong>{{ historyTab === 'watch' ? '最近观看' : '我的收藏' }}</strong>
          <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="关闭" @click="historyOpen = false">
            <AppIcon name="close" :size="18" />
          </button>
        </header>
        <div class="dy-sheet-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="dy-sheet-tab"
            :class="{ 'is-active': historyTab === 'watch' }"
            :aria-selected="historyTab === 'watch'"
            @click="historyTab = 'watch'"
          >
            <AppIcon name="history" :size="14" />
            <span>最近观看</span>
          </button>
          <button
            type="button"
            role="tab"
            class="dy-sheet-tab"
            :class="{ 'is-active': historyTab === 'favorite' }"
            :aria-selected="historyTab === 'favorite'"
            @click="historyTab = 'favorite'; void loadFavorites()"
          >
            <AppIcon name="star" :size="14" />
            <span>我的收藏</span>
          </button>
        </div>
        <template v-if="historyTab === 'watch'">
          <div v-if="historyLoading" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="loader" :size="16" class="dy-spin" />
            <span>正在读取最近观看…</span>
          </div>
          <div v-else-if="!historyRecords.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="history" :size="24" />
            <strong>还没有观看记录</strong>
            <span>观看视频超过几秒后会自动记录，方便下次继续播放。</span>
          </div>
          <ElScrollbar v-else class="dy-history-scroll" max-height="52vh">
            <ul class="dy-history-list">
              <li v-for="record in historyRecords" :key="record.id" class="dy-history-row">
                <button class="dy-history-item" type="button" @click="selectHistory(record)">
                  <div class="dy-history-cover">
                    <MediaCover :src="record.cover" :alt="record.desc || '视频'" ratio="3 / 4" fill />
                  </div>
                  <div class="dy-history-info">
                    <p class="dy-history-desc">{{ record.desc || '无标题作品' }}</p>
                    <span class="dy-history-author">@{{ record.authorName || '抖音用户' }}</span>
                    <div class="dy-history-progress">
                      <div
                        class="dy-history-progress-fill"
                        :style="{ width: `${record.durationSec > 0 ? Math.min(100, Math.round((record.positionSec / record.durationSec) * 100)) : 0}%` }"
                      ></div>
                    </div>
                    <span class="dy-history-time">
                      {{ formatClock(record.positionSec) }} / {{ formatDuration(record.durationSec) }}
                    </span>
                  </div>
                </button>
                <button
                  class="dy-history-delete"
                  type="button"
                  :aria-label="`删除观看记录：${record.desc || '无标题作品'}`"
                  title="删除记录"
                  @click="removeHistoryItem(record)"
                >
                  <AppIcon name="trash" :size="14" />
                </button>
              </li>
            </ul>
          </ElScrollbar>
        </template>
        <template v-else>
          <div v-if="favoriteLoading && !favoriteItems.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="loader" :size="16" class="dy-spin" />
            <span>正在读取收藏…</span>
          </div>
          <div v-else-if="!favoriteItems.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="star" :size="24" />
            <strong>还没有收藏</strong>
            <span>在视频右侧点击「收藏」，喜欢的视频会保存在这里。</span>
          </div>
          <ElScrollbar v-else class="dy-history-scroll" max-height="52vh">
            <ul class="dy-history-list">
              <li v-for="item in favoriteItems" :key="item.id" class="dy-history-row">
                <button class="dy-history-item" type="button" @click="openFavoriteItem(item)">
                  <div class="dy-history-cover">
                    <MediaCover :src="item.cover" :alt="item.name || '视频'" ratio="3 / 4" fill />
                  </div>
                  <div class="dy-history-info">
                    <p class="dy-history-desc">{{ item.name || '无标题作品' }}</p>
                    <span class="dy-history-author">{{ item.remark || item.area || '抖音收藏' }}</span>
                  </div>
                </button>
                <button
                  class="dy-history-delete"
                  type="button"
                  :aria-label="`取消收藏：${item.name || '视频'}`"
                  title="取消收藏"
                  @click="removeFavoriteItem(item)"
                >
                  <AppIcon name="trash" :size="14" />
                </button>
              </li>
            </ul>
          </ElScrollbar>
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
  </div>
</template>
