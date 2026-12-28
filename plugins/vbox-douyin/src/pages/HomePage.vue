<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Immersive Douyin feed: guest related-video feed, share-link resolution,
// host player/controls, danmaku overlay, comments/search sheets and history.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import CommentDrawer from '../components/CommentDrawer.vue'
import MediaCover from '../components/MediaCover.vue'
import SearchPanel from '../components/SearchPanel.vue'
import type { DouyinAweme, DouyinHotBoard, DouyinStream } from '../api/types'
import { DOUYIN_UA } from '../protocol/device'
import { loadDanmaku } from '../services/danmaku'
import { loadShareDetail, resolveShareInput } from '../services/detail'
import { DouyinFeedSource } from '../services/feed'
import { buildHighlightTrack } from '../services/highlights'
import { loadHotBoard } from '../services/hot'
import { createHostRequest, friendlyError, type DouyinRequest } from '../services/http'
import {
  clearWatchRecords,
  loadWatchRecords,
  saveWatchRecord,
  type WatchRecord,
} from '../services/watch'
import { formatClock, formatCount, formatDate, formatDuration } from '../format'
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
}

const request: DouyinRequest | null = caps.net && caps.crypto ? createHostRequest() : null
const feed = request ? new DouyinFeedSource(request) : null

let disposed = false
let playToken = 0
let rawHandle: VBoxPlaybackHandle | null = null
let handleOffs: Array<() => void> = []

const awemes = ref<DouyinAweme[]>([])
const activeIndex = ref(0)
const activeAweme = computed<DouyinAweme | null>(() => awemes.value[activeIndex.value] || null)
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
const activeStreamId = ref('')
const muted = ref(false)
const volume = ref(100)
const miniProgressEnabled = ref(true)
const danmakuEnabled = ref(true)
const danmakuItems = ref<Array<{ id: string; offsetMs: number; text: string; diggCount: number }>>([])

const feedLoading = ref(false)
const feedError = ref('')
const loadingMore = ref(false)
let morePromise: Promise<boolean> | null = null

const commentsOpen = ref(false)
const searchOpen = ref(false)
const pasteOpen = ref(false)
const historyOpen = ref(false)
const overlayOpen = computed(
  () => commentsOpen.value || searchOpen.value || pasteOpen.value || historyOpen.value,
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

const PREFS_KEY = 'douyin.prefs.v1'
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

/* ---------------- preferences / auth ---------------- */

async function loadPrefs(): Promise<void> {
  if (!vbox?.storage) return
  try {
    const raw = await vbox.storage.get<Record<string, unknown>>(PREFS_KEY)
    if (!raw || typeof raw !== 'object') return
    if (typeof raw.danmaku === 'boolean') danmakuEnabled.value = raw.danmaku
    if (typeof raw.miniProgress === 'boolean') miniProgressEnabled.value = raw.miniProgress
    if (typeof raw.muted === 'boolean') muted.value = raw.muted
    if (typeof raw.volume === 'number' && Number.isFinite(raw.volume)) {
      volume.value = Math.max(0, Math.min(100, raw.volume))
    }
  } catch {
    // prefs are optional
  }
}

function savePrefsSoon(): void {
  if (!vbox?.storage) return
  if (prefsTimer) clearTimeout(prefsTimer)
  prefsTimer = setTimeout(() => {
    prefsTimer = null
    void vbox.storage
      .set(PREFS_KEY, {
        danmaku: danmakuEnabled.value,
        miniProgress: miniProgressEnabled.value,
        muted: muted.value,
        volume: volume.value,
      })
      .catch(() => {})
  }, 250)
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
      timeoutSecs: 300,
      autoClickText: '登录',
    })
    if (result?.success) {
      loggedIn.value = true
      toast('登录成功，搜索和评论已启用', 'success')
    } else {
      toast('已取消登录', 'info')
    }
  } catch (error) {
    toast(friendlyError(error, '打开登录窗口失败'), 'error')
  } finally {
    void refreshAuthStatus()
  }
}

function onLoginClick(): void {
  if (loggedIn.value) {
    toast('已登录抖音，搜索和评论将使用宿主登录态', 'info')
    return
  }
  void openLogin()
}

/* ---------------- player controls ---------------- */

function pickDefaultStream(aweme: DouyinAweme): DouyinStream | null {
  if (!aweme.streams.length) return null
  const h264 = aweme.streams.filter((stream) => stream.codec !== 'H.265')
  const pool = h264.length ? h264 : aweme.streams
  return pool.reduce((best, stream) => (stream.height > best.height ? stream : best), pool[0])
}

function controlsButtons(): VBoxPlayerControlButton[] {
  return ['play', 'quality', 'mini-progress', 'danmaku', 'volume', 'fullscreen']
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
  return {
    buttons: controlsButtons(),
    qualities,
    activeQuality: activeStreamId.value,
    danmaku: danmakuEnabled.value,
    miniProgress: miniProgressEnabled.value,
    chapters,
    highlightPoints: highlightPoints.value,
    hidden: !props.pageActive || overlayOpen.value || !aweme || aweme.isImage,
    loading: playState.value === 'opening' || feedLoading.value,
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

function onPlayerControlAction(action: VBoxPlayerControlsAction): void {
  switch (action.type) {
    case 'select-quality': {
      const aweme = activeAweme.value
      if (aweme && action.qualityId && action.qualityId !== activeStreamId.value) {
        void startPlayback(aweme, { streamId: action.qualityId, startSec: currentTime.value })
      }
      break
    }
    case 'toggle-danmaku':
      danmakuEnabled.value = !danmakuEnabled.value
      savePrefsSoon()
      toast(danmakuEnabled.value ? '弹幕已开启' : '弹幕已关闭', 'info')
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
  return props.pageActive && danmakuEnabled.value && !overlayOpen.value && !activeAweme.value?.isImage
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
      speed: 150,
      fontSize: 18,
      opacity: 0.9,
      area: 'quarter',
      fontFamily: 'default',
      fontWeight: 600,
      color: '#ffffff',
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
      playState.value = 'error'
      playError.value = (failure as { message?: string })?.message || '播放失败，请稍后重试'
      toast(playError.value, 'error')
    }),
  )
  handleOffs = offs
}

async function startPlayback(
  aweme: DouyinAweme,
  options: { startSec?: number; streamId?: string } = {},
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
    playState.value = 'idle'
    currentTime.value = 0
    duration.value = aweme.durationSec
    danmakuItems.value = []
    syncDanmakuItems()
    syncPlayerControls()
    return
  }
  const stream =
    aweme.streams.find((item) => item.id === options.streamId) ||
    pickDefaultStream(aweme)
  if (!stream) {
    activeStreamId.value = ''
    playState.value = 'error'
    playError.value = '该作品暂无可播放地址'
    syncPlayerControls()
    return
  }
  activeStreamId.value = stream.id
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
    fit: 'contain',
  }
  if (caps.embed && caps.controls && screenEl.value) playOptions.element = screenEl.value
  let handle: VBoxPlaybackHandle
  try {
    handle = await vbox.player.play(source, playOptions)
  } catch (error) {
    if (token === playToken) {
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
  if (overlayOpen.value) return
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

function retryInitial(): void {
  if (!feed) return
  void stopHandleOnly()
  feed.reset()
  awemes.value = []
  activeIndex.value = 0
  void loadInitialFeed()
}

function insertAndPlay(aweme: DouyinAweme, startSec = 0): void {
  void persistWatch(true)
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
  await refreshHistory()
}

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

async function refreshHot(): Promise<void> {
  if (!request) return
  hotLoading.value = true
  try {
    hotBoard.value = await loadHotBoard(request)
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
  if (commentsOpen.value) commentsOpen.value = false
  if (searchOpen.value) searchOpen.value = false
  if (historyOpen.value) historyOpen.value = false
  if (pasteOpen.value && !pasteLoading.value) pasteOpen.value = false
}

function cycleImage(delta: number): void {
  const aweme = activeAweme.value
  if (!aweme?.isImage || aweme.images.length <= 1) return
  const count = aweme.images.length
  activeImageIndex.value = (activeImageIndex.value + delta + count) % count
}

function showAuthorInfo(): void {
  const author = activeAweme.value?.author
  if (!author) return
  const parts = [`@${author.nickname || '抖音用户'}`]
  if (author.awemeCount > 0) parts.push(`${formatCount(author.awemeCount)} 个作品`)
  if (author.signature) parts.push(author.signature.slice(0, 60))
  toast(parts.join(' · '), 'info')
}

async function copyActiveLink(): Promise<void> {
  const aweme = activeAweme.value
  if (!aweme) return
  const url = `https://www.douyin.com/video/${aweme.id}`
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

function onLikeClick(): void {
  toast('当前版本暂不支持点赞，请在抖音客户端互动', 'info')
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
  ] as const,
  () => syncPlayerControls(),
)

watch(
  [danmakuEnabled, overlayOpen, () => props.pageActive, activeAweme] as const,
  () => syncDanmakuVisibility(),
)

watch(
  [danmakuEnabled, miniProgressEnabled, muted, volume] as const,
  () => savePrefsSoon(),
)

watch(
  () => props.pageActive,
  (active) => {
    if (!active) {
      void rawHandle?.pause().catch(() => {})
    }
    syncPlayerControls()
    syncDanmakuVisibility()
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
  void refreshHot()
  void loadInitialFeed()
})

onBeforeUnmount(() => {
  disposed = true
  playToken += 1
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
  unmountPlayerControls()
  unmountDanmakuOverlay()
  void stopHandleOnly()
})
</script>

<template>
  <div
    class="dy-home"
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

    <div class="dy-stage-shade" aria-hidden="true"></div>

    <div v-if="feedLoading && !activeAweme" class="dy-center-state">
      <AppIcon name="loader" :size="30" />
      <span>正在加载抖音推荐…</span>
    </div>
    <div v-else-if="feedError && !activeAweme" class="dy-center-state is-error">
      <AppIcon name="alert" :size="28" />
      <strong>推荐加载失败</strong>
      <span>{{ feedError }}</span>
      <button class="dy-primary-btn" type="button" @click="retryInitial">重试</button>
    </div>
    <div v-else-if="showOpening" class="dy-center-state">
      <AppIcon name="loader" :size="30" />
      <span>正在打开视频…</span>
    </div>
    <div v-else-if="playError && activeAweme && !activeAweme.isImage" class="dy-center-state is-error">
      <AppIcon name="alert" :size="28" />
      <strong>播放失败</strong>
      <span>{{ playError }}</span>
      <button
        class="dy-primary-btn"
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

    <div v-if="activeAweme" class="dy-top-meta">
      <span v-if="activeAweme.author.nickname">@{{ activeAweme.author.nickname }}</span>
      <span v-if="activeAweme.stats.diggCount > 0">{{ formatCount(activeAweme.stats.diggCount) }} 赞</span>
      <span v-if="activeAweme.durationSec > 0">{{ formatDuration(activeAweme.durationSec) }}</span>
      <span v-if="bufferSpeedBps > 0" class="dy-speed">{{ (bufferSpeedBps / 1024).toFixed(0) }} KB/s</span>
    </div>

    <header class="dy-topbar" data-vbox-controls-hover>
      <div class="dy-brand">
        <span class="dy-brand-dot" aria-hidden="true"></span>
        <span class="dy-brand-name">抖音</span>
        <span class="dy-brand-sub">VBox</span>
      </div>
      <nav class="dy-top-actions">
        <button class="dy-pill" type="button" @click="openSearch">
          <AppIcon name="flame" :size="15" />
          <span>热榜 · 搜索</span>
        </button>
        <button class="dy-pill" type="button" @click="openPaste">
          <AppIcon name="copy" :size="15" />
          <span>解析链接</span>
        </button>
        <button class="dy-pill" type="button" @click="openHistory">
          <AppIcon name="history" :size="15" />
          <span>最近</span>
        </button>
        <button class="dy-pill" :class="{ 'is-login': !loggedIn }" type="button" @click="onLoginClick">
          <AppIcon name="user" :size="15" />
          <span>{{ loggedIn ? '已登录' : '登录' }}</span>
        </button>
      </nav>
    </header>

    <div v-if="activeAweme && !activeAweme.isImage" class="dy-meta" data-vbox-controls-hover>
      <div class="dy-author-line">
        <span class="dy-author">@{{ activeAweme.author.nickname || '抖音用户' }}</span>
        <span v-if="activeAweme.author.uniqueId" class="dy-unique-id">{{ activeAweme.author.uniqueId }}</span>
        <span v-if="activeAweme.mix" class="dy-mix-chip">
          <AppIcon name="playlist" :size="12" />
          {{ activeAweme.mix.name || '合集' }}
        </span>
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
        <span v-for="tag in activeAweme.hashtags.slice(0, 6)" :key="tag" class="dy-tag">#{{ tag }}</span>
      </div>
      <div v-if="activeAweme.music" class="dy-music-line">
        <AppIcon name="volume" :size="14" />
        <span class="dy-music-marquee">
          {{ activeAweme.music.title || '原声' }}<template v-if="activeAweme.music.author"> - {{ activeAweme.music.author }}</template>
        </span>
      </div>
      <div class="dy-stats-line">
        <span>{{ formatCount(activeAweme.stats.diggCount) }} 点赞</span>
        <span>{{ formatCount(activeAweme.stats.commentCount) }} 评论</span>
        <span>{{ formatCount(activeAweme.stats.shareCount) }} 分享</span>
        <span v-if="activeAweme.createTime">{{ formatDate(activeAweme.createTime) }}</span>
      </div>
    </div>

    <aside v-if="activeAweme && !activeAweme.isImage" class="dy-rail" data-vbox-controls-hover>
      <button class="dy-rail-item dy-rail-avatar" type="button" aria-label="作者信息" @click="showAuthorInfo">
        <MediaCover
          :src="activeAweme.author.avatar"
          :alt="activeAweme.author.nickname || '作者'"
          ratio="1 / 1"
          :fallback-text="(activeAweme.author.nickname || '抖').slice(0, 1)"
        />
      </button>
      <button class="dy-rail-item" type="button" aria-label="点赞" @click="onLikeClick">
        <span class="dy-rail-icon"><AppIcon name="heart" :size="27" /></span>
        <span class="dy-rail-count">{{ formatCount(activeAweme.stats.diggCount) }}</span>
      </button>
      <button class="dy-rail-item" type="button" aria-label="评论" @click="openComments">
        <span class="dy-rail-icon"><AppIcon name="message" :size="27" /></span>
        <span class="dy-rail-count">{{ formatCount(activeAweme.stats.commentCount) }}</span>
      </button>
      <button class="dy-rail-item" type="button" aria-label="复制链接" @click="copyActiveLink">
        <span class="dy-rail-icon"><AppIcon name="copy" :size="25" /></span>
        <span class="dy-rail-count">分享</span>
      </button>
      <button
        v-if="activeAweme.music?.cover"
        class="dy-rail-item dy-music-disc"
        type="button"
        aria-label="背景音乐"
        @click="showAuthorInfo"
      >
        <MediaCover :src="activeAweme.music.cover" :alt="activeAweme.music.title || '背景音乐'" ratio="1 / 1" />
      </button>
    </aside>

    <div v-if="activeAweme?.isImage" class="dy-image-controls">
      <div class="dy-image-counter">{{ activeImageIndex + 1 }} / {{ activeAweme.images.length }}</div>
      <div class="dy-image-meta">
        <span class="dy-author">@{{ activeAweme.author.nickname || '抖音用户' }}</span>
        <p v-if="activeAweme.desc" class="dy-image-desc">{{ activeAweme.desc }}</p>
      </div>
      <div class="dy-image-actions">
        <button class="dy-icon-btn" type="button" aria-label="评论" @click="openComments">
          <AppIcon name="message" :size="20" /> {{ formatCount(activeAweme.stats.commentCount) }}
        </button>
        <button class="dy-icon-btn" type="button" aria-label="复制链接" @click="copyActiveLink">
          <AppIcon name="copy" :size="20" /> 分享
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
        <button class="dy-pill" type="button" @click="openComments">
          <AppIcon name="message" :size="15" /> 评论
        </button>
        <button class="dy-pill" type="button" @click="openSearch">
          <AppIcon name="search" :size="15" /> 搜索
        </button>
        <button class="dy-pill" type="button" @click="openHistory">
          <AppIcon name="history" :size="15" /> 最近
        </button>
      </div>
    </div>

    <div v-if="activeImage" class="dy-sr-only" aria-live="polite">图文作品</div>

    <CommentDrawer
      :open="commentsOpen"
      :aweme-id="activeAweme?.id || ''"
      :comment-count="activeAweme?.stats.commentCount || 0"
      :logged-in="loggedIn"
      :request="request"
      @close="commentsOpen = false"
      @login="openLogin"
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
      @refresh-hot="refreshHot"
    />

    <div v-if="pasteOpen" class="dy-modal-backdrop" @click.self="closePaste">
      <form class="dy-paste-dialog" role="dialog" aria-label="解析抖音链接" @submit.prevent="submitPaste">
        <header class="dy-dialog-header">
          <strong>解析抖音链接</strong>
          <button class="dy-icon-btn" type="button" aria-label="关闭" @click="closePaste">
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
          <button class="dy-secondary-btn" type="button" :disabled="pasteLoading" @click="closePaste">取消</button>
          <button class="dy-primary-btn" type="submit" :disabled="pasteLoading">
            {{ pasteLoading ? '解析中…' : '解析并播放' }}
          </button>
        </footer>
      </form>
    </div>

    <div v-if="historyOpen" class="dy-modal-backdrop" @click.self="historyOpen = false">
      <section class="dy-history-sheet" role="dialog" aria-label="最近观看">
        <header class="dy-dialog-header">
          <strong>最近观看</strong>
          <button class="dy-icon-btn" type="button" aria-label="关闭" @click="historyOpen = false">
            <AppIcon name="close" :size="18" />
          </button>
        </header>
        <div v-if="historyLoading" class="dy-drawer-state">
          <AppIcon name="loader" :size="22" />
          <span>正在读取最近观看…</span>
        </div>
        <div v-else-if="!historyRecords.length" class="dy-drawer-state">
          <AppIcon name="history" :size="24" />
          <strong>还没有观看记录</strong>
          <span>观看视频超过几秒后会自动记录，方便下次继续播放。</span>
        </div>
        <ul v-else class="dy-history-list">
          <li v-for="record in historyRecords" :key="record.id">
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
          </li>
        </ul>
        <footer class="dy-dialog-footer">
          <button class="dy-secondary-btn" type="button" :disabled="!historyRecords.length" @click="clearHistory">
            清空记录
          </button>
          <button class="dy-primary-btn" type="button" @click="historyOpen = false">关闭</button>
        </footer>
      </section>
    </div>
  </div>
</template>
