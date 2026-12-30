<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Immersive playback page aligned with 红果短剧:
// compact top bar, bottom-left meta (title / episode pill / 剧集详情 / 简介 / tags),
// compact right interaction rail, host player controls (quality, danmaku input,
// enhance filters, download), shared comment drawer and episode sheet.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import {
  AppIcon,
  MediaCover,
  VideoBuffering,
  VideoCommentDrawer,
  VideoEpisodeSheet,
} from '@vbox/ui-kit'
import type {
  VideoComment,
  VideoCommentPage,
  VideoDanmaku,
  VideoDanmakuPage,
  VideoEpisode,
  VideoEpisodeProgress,
} from '@vbox/ui-kit'
import type { Drama, DramaDetail, Episode, Playback, Season, Trailer } from '../protocol/types'
import { normalizeImageURL, WEB_REFERER, USER_AGENT } from '../protocol/crypto'
import { getService } from '../services/singleton'
import { getVbox, describeHostError } from '../vbox-client'
import { openDrama } from '../poster'
import { handleAuthError, isLoggedIn, loginWithHost, subscribeAuth } from '../services/auth'
import { flushCloudHistorySave, queueCloudHistorySave } from '../services/cloud-history'
import { formatDuration, formatSpeed, posterSubtitle } from '../format'
import {
  episodeProgressMap,
  findWatchEntry,
  loadWatchHistory,
  saveWatchProgress,
  type EpisodeProgress,
} from '../services/watch-history'
import { cachedLoad } from '../services/cache'
import {
  flushPlaybackCache,
  invalidateCachedDetail,
  invalidateCachedPlay,
  readCachedDetail,
  readCachedPlay,
  saveCachedDetail,
  saveCachedPlay,
} from '../services/playback-cache'
import {
  loadPlaybackPrefs,
  savePlaybackPrefs,
  type PlaybackPrefs,
} from '../services/prefs'
import { buildHighlightTrack } from '../control-highlights'

const props = withDefaults(
  defineProps<{
    dramaId: string
    episodeSid?: string
    startSec?: number
    quality?: string
  }>(),
  { episodeSid: '', startSec: 0, quality: 'AI4K' },
)

type Sheet = '' | 'episodes' | 'detail' | 'comments'

const service = getService()
const vbox = getVbox()
const surfaceRef = ref<HTMLElement | null>(null)

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const canEmbed = !!vbox && supports('player.embed')
const hasControlsApi =
  !!vbox &&
  supports('player.controls') &&
  !!vbox.player?.controls &&
  typeof vbox.player.controls.mount === 'function'

const detail = ref<DramaDetail | null>(null)
const intro = ref('')
const seasons = ref<Season[]>([])
const related = ref<Drama[]>([])
const playback = ref<Playback | null>(null)
const activeQuality = ref(props.quality || 'AI4K')
const activeEpisodeIndex = ref(0)
const loading = ref(true)
const error = ref('')
const sheet = ref<Sheet>('')
const controlsVisible = ref(!hasControlsApi)
const danmakuEnabled = ref(true)
const danmakuItems = ref<VideoDanmaku[]>([])
const fallbackToast = ref('')
const hudClock = ref('')
const hudSpeed = ref('0 KB/s')
const playState = ref<VBoxPlaybackState>('idle')
const currentTimeSec = ref(0)
const durationSec = ref(0)
const favorited = ref(false)
const favoriteBusy = ref(false)
const loggedIn = ref(isLoggedIn())
const loginBusy = ref(false)
const loopEnabled = ref(false)
const danmakuOpacity = ref(0.9)
const danmakuSpeed = ref(150)
const danmakuFontSize = ref(16)
const danmakuArea = ref<'quarter' | 'half' | 'threeQuarter' | 'full'>('quarter')
const danmakuFontFamily = ref<VBoxDanmakuFontFamily>('default')
const danmakuFontWeight = ref(600)
const danmakuColor = ref('#ffffff')
const miniProgressEnabled = ref(true)
const introSec = ref<number | null>(null)
const outroSec = ref<number | null>(null)
const autoIntroSec = ref<number | null>(null)
const trailerMode = ref(false)
const activeTrailer = ref<Trailer | null>(null)
const episodeProgress = ref<Record<string, EpisodeProgress>>({})
const downloadBusy = ref(false)
const downloadAllBusy = ref(false)
const downloadTaskByEpisode = ref<Record<string, string>>({})
const downloadStatusByTask = ref<Record<string, VBoxDownloadStatus>>({})
let outroFired = false
let prefsTimer: ReturnType<typeof setTimeout> | null = null

let handle: VBoxPlaybackHandle | null = null
let controlsHandle: VBoxPlayerControlsHandle | null = null
let danmakuHandle: VBoxDanmakuHandle | null = null
let unsubControls: (() => void) | null = null
let unsubAction: (() => void) | null = null
let unsubProgress: (() => void) | null = null
let unsubState: (() => void) | null = null
let unsubEnded: (() => void) | null = null
let unsubError: (() => void) | null = null
let unsubVisibility: (() => void) | null = null
let unsubscribeAuth: (() => void) | null = null
let unsubscribeDownload: (() => void) | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null
let requestSeq = 0
let lastSavedSec = -1
let detailFromCache = false
let playbackFromCache = false

const CONTROL_BUTTONS: VBoxPlayerControlButton[] = [
  'prev',
  'play',
  'next',
  'replay',
  'loop',
  'episodes',
  'intro',
  'outro',
  'danmaku',
  'mini-progress',
  'enhance',
  'quality',
  'rate',
  'volume',
  'fullscreen',
]

function controlButtons(): VBoxPlayerControlButton[] {
  return supports('download') ? [...CONTROL_BUTTONS, 'download'] : [...CONTROL_BUTTONS]
}

const drama = computed(() => detail.value?.drama || null)
const seriesCover = computed(() => normalizeImageURL(drama.value?.coverUrl || '', true))
const episodes = computed(() => detail.value?.episodes || [])
const currentEpisode = computed(() => episodes.value[activeEpisodeIndex.value] || null)
const currentEpisodeNo = computed(() => currentEpisode.value?.episodeNo || activeEpisodeIndex.value + 1)
const totalEpisodeCount = computed(() => drama.value?.episodeTotal || episodes.value.length)
const qualities = computed(() => playback.value?.qualities || detail.value?.initialPlay?.qualities || [])
const playableQualities = computed(() => qualities.value.filter((q) => q.canPlay))
const drawerOpen = computed(() => sheet.value === 'comments')
const detailSheetOpen = computed(() => sheet.value === 'detail')
const descriptionText = computed(() => intro.value || drama.value?.brief || '')
const episodeKey = computed(
  () => currentEpisode.value?.sid || currentEpisode.value?.id || props.dramaId || '',
)
const downloadState = computed<'idle' | 'downloading' | 'paused'>(() => {
  const taskId = downloadTaskByEpisode.value[episodeKey.value]
  const status = taskId ? downloadStatusByTask.value[taskId] : ''
  if (status === 'downloading' || status === 'queued') return 'downloading'
  if (status === 'paused') return 'paused'
  return 'idle'
})
const commentContext = computed(() => {
  const title = drama.value?.title || ''
  const ep = currentEpisode.value
  if (!title) return ep ? `第 ${ep.episodeNo} 集` : ''
  return ep ? `${title} · 第 ${ep.episodeNo} 集` : title
})
const videoOpening = computed(() => loading.value || playState.value === 'opening')
const videoVisible = computed(
  () => playState.value === 'playing' || playState.value === 'paused',
)
const bufferingLabel = computed(() => {
  if (!detail.value) return '正在加载短剧…'
  if (loading.value) return '正在解析播放地址…'
  return '正在打开视频…'
})

const kitEpisodes = computed<VideoEpisode[]>(() =>
  episodes.value.map((episode, index) => ({
    id: episode.sid || episode.id || String(index),
    number: episode.episodeNo > 0 ? episode.episodeNo : index + 1,
    title: episode.title,
    description: episode.feeMode === 'vip' ? 'VIP 专享' : '',
  })),
)

const kitProgress = computed<Record<string, VideoEpisodeProgress>>(() => {
  const out: Record<string, VideoEpisodeProgress> = {}
  for (const [sid, record] of Object.entries(episodeProgress.value)) {
    out[sid] = {
      positionSec: Math.max(0, record.positionSec),
      durationSec: Math.max(0, record.durationSec),
    }
  }
  if (trailerMode.value) return out
  const ep = currentEpisode.value
  if (!ep) return out
  if (currentTimeSec.value <= 0 && durationSec.value <= 0) return out
  const id = ep.sid || ep.id
  if (!id) return out
  out[id] = {
    positionSec: Math.max(0, currentTimeSec.value),
    durationSec: Math.max(0, durationSec.value || playback.value?.durationSec || 0),
  }
  return out
})

const highlightPoints = computed(() => {
  if (!danmakuItems.value.length) return []
  const total = durationSec.value || playback.value?.durationSec || 0
  if (total <= 0) return []
  return buildHighlightTrack({ durationSec: total, items: danmakuItems.value })
})

const controlIntroSec = computed(() => introSec.value ?? autoIntroSec.value)

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function prefsSnapshot(): PlaybackPrefs {
  return {
    quality: activeQuality.value,
    loop: loopEnabled.value,
    miniProgress: miniProgressEnabled.value,
    danmakuEnabled: danmakuEnabled.value,
    danmakuOpacity: danmakuOpacity.value,
    danmakuSpeed: danmakuSpeed.value,
    danmakuFontSize: danmakuFontSize.value,
    danmakuArea: danmakuArea.value,
    danmakuFontFamily: danmakuFontFamily.value,
    danmakuFontWeight: danmakuFontWeight.value,
    danmakuColor: danmakuColor.value,
    introSec: introSec.value,
    outroSec: outroSec.value,
  }
}

function schedulePrefsSave(): void {
  if (prefsTimer) clearTimeout(prefsTimer)
  prefsTimer = setTimeout(() => {
    prefsTimer = null
    void savePlaybackPrefs(prefsSnapshot())
  }, 250)
}

function flushPrefsSave(): void {
  if (prefsTimer) {
    clearTimeout(prefsTimer)
    prefsTimer = null
  }
  void savePlaybackPrefs(prefsSnapshot())
}

async function applySavedPrefs(): Promise<void> {
  const prefs = await loadPlaybackPrefs()
  const explicitQuality = props.quality && props.quality !== 'AI4K' ? props.quality : ''
  activeQuality.value = explicitQuality || prefs.quality || activeQuality.value
  loopEnabled.value = prefs.loop
  miniProgressEnabled.value = prefs.miniProgress
  danmakuEnabled.value = prefs.danmakuEnabled
  danmakuOpacity.value = prefs.danmakuOpacity
  danmakuSpeed.value = prefs.danmakuSpeed
  danmakuFontSize.value = prefs.danmakuFontSize
  danmakuArea.value = prefs.danmakuArea
  danmakuFontFamily.value = prefs.danmakuFontFamily
  danmakuFontWeight.value = prefs.danmakuFontWeight
  danmakuColor.value = prefs.danmakuColor
  introSec.value = prefs.introSec
  outroSec.value = prefs.outroSec
}

function showToast(message: string, type: VBoxToastType = 'info'): void {
  const ui = vbox?.ui
  if (ui && typeof ui.toast === 'function') {
    try {
      ui.toast(message, { type, duration: 2400 })
      return
    } catch {
      // Fall back to in-page toast below.
    }
  }
  fallbackToast.value = message
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    fallbackToast.value = ''
  }, 2400)
}

function backHome(): void {
  location.hash = '#/home'
}

function setSheet(next: Sheet): void {
  sheet.value = next
  void syncControls({ hidden: next !== '' })
}

function toggleDanmaku(): void {
  danmakuEnabled.value = !danmakuEnabled.value
  void danmakuHandle?.setEnabled(danmakuEnabled.value).catch(() => {})
  schedulePrefsSave()
  void syncControls()
}

function toggleLoop(): void {
  loopEnabled.value = !loopEnabled.value
  showToast(loopEnabled.value ? '已开启循环播放' : '已关闭循环播放', 'info')
  schedulePrefsSave()
  void syncControls()
}

function setIntroMarker(): void {
  introSec.value = Math.max(0, Math.round(currentTimeSec.value))
  showToast(`片头已设为 ${formatDuration(introSec.value)}`, 'success')
  schedulePrefsSave()
  void syncControls()
}

function clearIntroMarker(): void {
  introSec.value = null
  autoIntroSec.value = null
  showToast('已取消片头标记', 'info')
  schedulePrefsSave()
  void syncControls()
}

function setOutroMarker(): void {
  outroSec.value = Math.max(0, Math.round(currentTimeSec.value))
  outroFired = false
  showToast(`片尾已设为 ${formatDuration(outroSec.value)}`, 'success')
  schedulePrefsSave()
  void syncControls()
}

function clearOutroMarker(): void {
  outroSec.value = null
  outroFired = false
  showToast('已取消片尾标记', 'info')
  schedulePrefsSave()
  void syncControls()
}

function sendDanmakuFromBar(raw?: string): void {
  const text = (raw || '').trim()
  if (!text) {
    showToast('请输入弹幕内容', 'warning')
    return
  }
  if (!loggedIn.value) {
    showToast('请先登录人人视频账号', 'warning')
    void loginForPlayback()
    return
  }
  showToast('当前版本暂不支持发送弹幕', 'warning')
}

function onDrawerNeedLogin(): void {
  void loginForPlayback()
}

async function loginForPlayback(): Promise<void> {
  if (loginBusy.value) return
  loginBusy.value = true
  try {
    const account = await loginWithHost()
    if (!account) {
      showToast('已取消登录', 'info')
      return
    }
    loggedIn.value = true
    showToast(`欢迎回来，${account.nickname || '人人视频用户'}`, 'success')
    void refreshFavorite()
  } catch (err) {
    showToast(describeHostError(err), 'error')
  } finally {
    loginBusy.value = false
  }
}

function hostClock(): number {
  try {
    const t = vbox?.system?.clock?.()
    if (typeof t === 'number' && Number.isFinite(t)) return t
  } catch {
    // fallback
  }
  return Date.now()
}

function startClock(): void {
  if (clockTimer) clearInterval(clockTimer)
  const tick = (): void => {
    const d = new Date(hostClock())
    const pad = (value: number): string => String(value).padStart(2, '0')
    hudClock.value = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }
  tick()
  clockTimer = setInterval(tick, 1000)
}

async function syncControls(patch: Record<string, unknown> = {}): Promise<void> {
  if (!controlsHandle) return
  const options: Partial<VBoxPlayerControlsOptions> = {
    buttons: controlButtons(),
    episodesExternal: true,
    loading: loading.value || playState.value === 'opening',
    episodes: episodes.value.map((ep) => ({
      title: ep.title ? `第${ep.episodeNo}集 · ${ep.title}` : `第${ep.episodeNo}集`,
    })),
    activeEpisode: activeEpisodeIndex.value,
    loop: loopEnabled.value,
    qualities: playableQualities.value.map((q) => ({ id: q.code, label: q.label || q.code })),
    activeQuality: activeQuality.value,
    danmaku: danmakuEnabled.value,
    danmakuInput: true,
    danmakuInputPlaceholder: '发一条友善的弹幕吧…',
    danmakuSettings: true,
    danmakuOpacity: danmakuOpacity.value,
    danmakuSpeed: danmakuSpeed.value,
    danmakuFontSize: danmakuFontSize.value,
    danmakuArea: danmakuArea.value,
    danmakuFontFamily: danmakuFontFamily.value,
    danmakuFontWeight: danmakuFontWeight.value,
    danmakuColor: danmakuColor.value,
    miniProgress: miniProgressEnabled.value,
    introSec: controlIntroSec.value,
    outroSec: outroSec.value,
    highlightPoints: highlightPoints.value,
    downloadState: downloadState.value,
    hidden: !!sheet.value,
    ...patch,
  }
  try {
    await controlsHandle.update(options)
  } catch {
    // older host ignores some fields
  }
}

function applyDanmakuSettings(): void {
  if (!danmakuHandle) return
  void danmakuHandle
    .update({
      opacity: danmakuOpacity.value,
      speed: danmakuSpeed.value,
      fontSize: danmakuFontSize.value,
      area: danmakuArea.value,
      fontFamily: danmakuFontFamily.value,
      fontWeight: danmakuFontWeight.value,
      color: danmakuColor.value,
    })
    .catch(() => {})
  schedulePrefsSave()
}

async function mountHostControls(): Promise<void> {
  if (!hasControlsApi || !vbox) {
    controlsVisible.value = true
    return
  }
  try {
    if (!controlsHandle) {
      controlsHandle = await vbox.player.controls.mount({
        buttons: controlButtons(),
        episodesExternal: true,
        loading: true,
        hidden: !!sheet.value,
      })
      unsubAction = controlsHandle.on('action', (action) => {
        if (action.type === 'prev' || action.type === 'episodes') {
          if (action.type === 'episodes') setSheet('episodes')
          else void switchEpisode(activeEpisodeIndex.value - 1)
        } else if (action.type === 'next') {
          void switchEpisode(activeEpisodeIndex.value + 1)
        } else if (action.type === 'replay') {
          void startEpisode(activeEpisodeIndex.value, 0)
        } else if (action.type === 'toggle-loop') {
          toggleLoop()
        } else if (action.type === 'select-episode') {
          const idx = typeof action.index === 'number' ? action.index : -1
          if (idx >= 0) {
            setSheet('')
            void switchEpisode(idx)
          }
        } else if (action.type === 'select-quality' && action.qualityId) {
          void switchQuality(action.qualityId)
        } else if (action.type === 'toggle-danmaku') {
          toggleDanmaku()
        } else if (action.type === 'download-current') {
          void downloadCurrent()
        } else if (action.type === 'download-all') {
          void downloadAllEpisodes()
        } else if (action.type === 'download-pause') {
          void controlCurrentDownload(false)
        } else if (action.type === 'download-resume') {
          void controlCurrentDownload(true)
        } else if (action.type === 'set-intro') {
          setIntroMarker()
        } else if (action.type === 'clear-intro') {
          clearIntroMarker()
        } else if (action.type === 'set-outro') {
          setOutroMarker()
        } else if (action.type === 'clear-outro') {
          clearOutroMarker()
        } else if (action.type === 'send-danmaku') {
          sendDanmakuFromBar(action.text)
        } else if (action.type === 'toggle-mini-progress') {
          miniProgressEnabled.value = !miniProgressEnabled.value
          schedulePrefsSave()
          void syncControls()
        } else if (action.type === 'set-danmaku-opacity') {
          if (typeof action.value === 'number') {
            danmakuOpacity.value = clampNumber(action.value, 0.1, 1)
            applyDanmakuSettings()
            void syncControls()
          }
        } else if (action.type === 'set-danmaku-speed') {
          if (typeof action.value === 'number') {
            danmakuSpeed.value = clampNumber(Math.round(action.value), 60, 320)
            applyDanmakuSettings()
            void syncControls()
          }
        } else if (action.type === 'set-danmaku-font-size') {
          if (typeof action.value === 'number') {
            danmakuFontSize.value = clampNumber(Math.round(action.value), 12, 30)
            applyDanmakuSettings()
            void syncControls()
          }
        } else if (action.type === 'set-danmaku-area') {
          if (
            action.area === 'quarter' ||
            action.area === 'half' ||
            action.area === 'threeQuarter' ||
            action.area === 'full'
          ) {
            danmakuArea.value = action.area
            applyDanmakuSettings()
            void syncControls()
          }
        } else if (action.type === 'set-danmaku-font-family') {
          if (
            action.fontFamily === 'default' ||
            action.fontFamily === 'sans' ||
            action.fontFamily === 'serif' ||
            action.fontFamily === 'kai' ||
            action.fontFamily === 'round'
          ) {
            danmakuFontFamily.value = action.fontFamily
            applyDanmakuSettings()
            void syncControls()
          }
        } else if (action.type === 'set-danmaku-font-weight') {
          if (typeof action.value === 'number') {
            danmakuFontWeight.value = clampNumber(Math.round(action.value), 100, 900)
            applyDanmakuSettings()
            void syncControls()
          }
        } else if (action.type === 'set-danmaku-color' && typeof action.color === 'string' && action.color.trim()) {
          danmakuColor.value = action.color.trim()
          applyDanmakuSettings()
          void syncControls()
        }
      })
    }
    if (!unsubVisibility) {
      unsubVisibility = vbox.player.controls.onVisibility((visible) => {
        controlsVisible.value = visible
      })
    }
    await syncControls()
  } catch {
    // Fallback to overlay playback without host controls.
    if (!controlsHandle) controlsVisible.value = true
  }
}

function hostDanmakuItems(): VBoxDanmakuItem[] {
  return danmakuItems.value.map((d) => ({
    id: d.id,
    timeMs: d.offsetMs,
    text: d.text,
  }))
}

async function mountDanmaku(): Promise<void> {
  if (!vbox?.danmaku || !danmakuItems.value.length || !supports('danmaku')) return
  try {
    const items = hostDanmakuItems()
    if (!danmakuHandle) {
      danmakuHandle = await vbox.danmaku.mount({
        items,
        enabled: danmakuEnabled.value,
        opacity: danmakuOpacity.value,
        speed: danmakuSpeed.value,
        fontSize: danmakuFontSize.value,
        area: danmakuArea.value,
        fontFamily: danmakuFontFamily.value,
        fontWeight: danmakuFontWeight.value,
        color: danmakuColor.value,
      })
    } else {
      await danmakuHandle.setItems(items)
    }
  } catch {
    // danmaku layer is optional
  }
}

async function loadDanmaku(sid: string): Promise<void> {
  if (!sid) {
    danmakuItems.value = []
    return
  }
  try {
    const list = await service.danmaku(sid)
    danmakuItems.value = list.map((d) => ({
      id: d.id,
      offsetMs: d.offsetMs,
      text: d.text,
      diggCount: d.likes,
    }))
    await mountDanmaku()
  } catch {
    danmakuItems.value = []
  }
}

async function saveProgress(positionSec: number, durationSecValue: number): Promise<void> {
  if (!drama.value || !currentEpisode.value || trailerMode.value) return
  const ep = currentEpisode.value
  const sid = ep.sid || ep.id
  if (!sid) return
  const floorPos = Math.max(0, Math.floor(positionSec))
  const floorDur = Math.max(0, Math.floor(durationSecValue))
  episodeProgress.value = {
    ...episodeProgress.value,
    [sid]: {
      episodeSid: sid,
      episodeNo: ep.episodeNo || 1,
      positionSec: floorPos,
      durationSec: floorDur,
      updatedAt: Date.now(),
    },
  }
  if (Math.abs(positionSec - lastSavedSec) < 3) return
  lastSavedSec = positionSec
  const entry = {
    dramaId: drama.value.id,
    title: drama.value.title,
    coverUrl: drama.value.coverUrl,
    episodeSid: sid,
    episodeNo: ep.episodeNo,
    positionSec: floorPos,
    durationSec: floorDur,
    quality: activeQuality.value,
    updatedAt: Date.now(),
  }
  await saveWatchProgress(entry)
  queueCloudHistorySave(entry)
}

function maybeTriggerOutro(timeSec: number): void {
  const outro = outroSec.value
  if (outro === null || outroFired || trailerMode.value) return
  if (timeSec < outro) return
  outroFired = true
  if (loopEnabled.value) {
    void startEpisode(activeEpisodeIndex.value, 0)
    return
  }
  if (activeEpisodeIndex.value + 1 < episodes.value.length) {
    void switchEpisode(activeEpisodeIndex.value + 1)
  }
}

async function playSource(source: Playback, startSec = 0): Promise<void> {
  if (!vbox) return
  unsubProgress?.()
  unsubState?.()
  unsubEnded?.()
  unsubError?.()
  await handle?.stop().catch(() => {})
  handle = null
  const play: VBoxPlaySource = {
    url: source.url,
    headers: plainHeaders(source.headers),
    referer: WEB_REFERER,
    userAgent: USER_AGENT,
    title: drama.value?.title || '',
    startSec,
  }
  const options: VBoxPlayOptions = surfaceRef.value && canEmbed ? { element: surfaceRef.value } : {}
  try {
    handle = await vbox.player.play(play, options)
    playState.value = handle.state || 'opening'
    unsubProgress = handle.on('progress', (p) => {
      const time = Math.max(0, Number(p?.time) || 0)
      currentTimeSec.value = time
      durationSec.value = Math.max(0, Number(p?.duration) || durationSec.value || 0)
      hudSpeed.value = formatSpeed(p?.bufferSpeedBps || 0)
      maybeTriggerOutro(time)
      void saveProgress(p.time, p.duration || 0)
    })
    unsubState = handle.on('state', (state) => {
      playState.value = state
      void syncControls({ loading: loading.value || state === 'opening' })
    })
    unsubError = handle.on('error', (failure) => {
      if (playbackFromCache && !trailerMode.value) {
        playbackFromCache = false
        const dramaId = drama.value?.id
        const ep = currentEpisode.value
        const sid = ep?.sid || ep?.id || ''
        if (dramaId) {
          void invalidateCachedPlay(dramaId, sid, activeQuality.value)
          void invalidateCachedDetail(dramaId)
        }
        showToast('缓存播放地址已失效，正在重新解析…', 'info')
        void startEpisode(activeEpisodeIndex.value, currentTimeSec.value || 0, true)
        return
      }
      error.value = describeHostError(failure)
      playState.value = 'error'
      showToast(error.value || '播放失败', 'error')
    })
    unsubEnded = handle.on('ended', () => {
      if (loopEnabled.value) {
        void startEpisode(activeEpisodeIndex.value, 0)
        return
      }
      if (activeEpisodeIndex.value + 1 < episodes.value.length) {
        void switchEpisode(activeEpisodeIndex.value + 1)
      }
    })
  } catch (err) {
    error.value = describeHostError(err)
    playState.value = 'error'
    throw err
  }
}

function playbackUsable(playbackValue: Playback | null | undefined): playbackValue is Playback {
  if (!playbackValue || !playbackValue.url) return false
  const expiresAt = Number(playbackValue.expiresAt) || 0
  if (expiresAt > 0 && expiresAt - Date.now() <= 60_000) return false
  return true
}

async function resolvePlaybackWithFallback(
  dramaId: string,
  sid: string,
  quality: string,
  announce = true,
): Promise<Playback> {
  try {
    return await service.resolvePlay(dramaId, sid, quality)
  } catch (primaryErr) {
    const options = (detail.value?.initialPlay?.qualities || []).filter(
      (q) => q.canPlay && q.code !== quality,
    )
    for (const option of options) {
      try {
        const play = await service.resolvePlay(dramaId, sid, option.code)
        if (announce) {
          activeQuality.value = option.code
          schedulePrefsSave()
          showToast(`已切换至可播放清晰度：${option.label || option.code}`, 'info')
        }
        return play
      } catch {
        // try next playable quality
      }
    }
    throw primaryErr
  }
}

async function startEpisode(index: number, startSec = 0, forceFresh = false): Promise<void> {
  const ep = episodes.value[index]
  if (!ep || !drama.value) return
  activeEpisodeIndex.value = index
  trailerMode.value = false
  activeTrailer.value = null
  loading.value = true
  error.value = ''
  playState.value = 'opening'
  outroFired = false
  autoIntroSec.value = null
  playbackFromCache = false
  const requestedStart = Math.max(0, startSec)
  currentTimeSec.value = requestedStart
  durationSec.value = 0
  lastSavedSec = -1
  await syncControls({ loading: true })
  const sid = ep.sid || ep.id
  if (drama.value) void hydrateEpisodeDownload(drama.value.title, ep)
  try {
    let source: Playback | null = null
    let fromCache = false
    if (!forceFresh) {
      const cached = await readCachedPlay(drama.value.id, sid, activeQuality.value).catch(() => null)
      if (playbackUsable(cached)) {
        source = cached
        fromCache = true
      }
    }
    if (
      !source &&
      index === 0 &&
      detail.value?.initialPlay &&
      detail.value.initialPlay.quality === activeQuality.value &&
      playbackUsable(detail.value.initialPlay)
    ) {
      source = detail.value.initialPlay
      fromCache = detailFromCache
    }
    if (!source) {
      source = await resolvePlaybackWithFallback(drama.value.id, sid, activeQuality.value)
    }
    playbackFromCache = fromCache
    if (!fromCache) void saveCachedPlay(drama.value.id, sid, activeQuality.value, source)
    playback.value = source
    autoIntroSec.value = source.openingLengthSec > 0 ? Math.floor(source.openingLengthSec) : null
    const startingOffset = startSec <= 0 && source.startingLengthSec > 0 ? source.startingLengthSec : 0
    const baseStart = Math.max(requestedStart, startingOffset)
    const intro = introSec.value ?? autoIntroSec.value
    const effectiveStart = intro !== null && baseStart < intro ? intro : baseStart
    currentTimeSec.value = effectiveStart
    await playSource(source, effectiveStart)
    await loadDanmaku(sid)
    await saveProgress(effectiveStart, source.durationSec)
  } catch (err) {
    if (playbackFromCache && !forceFresh && drama.value) {
      playbackFromCache = false
      void invalidateCachedPlay(drama.value.id, sid, activeQuality.value)
      void invalidateCachedDetail(drama.value.id)
      showToast('缓存播放地址已失效，正在重新解析…', 'info')
      loading.value = false
      await syncControls()
      await startEpisode(index, startSec, true)
      return
    }
    error.value = describeHostError(err)
    playState.value = 'error'
    showToast(error.value || '播放地址解析失败', 'error')
  } finally {
    loading.value = false
    await syncControls()
    await mountHostControls()
  }
}

async function switchEpisode(index: number): Promise<void> {
  if (index < 0 || index >= episodes.value.length) {
    showToast(index < 0 ? '已经是第一集' : '已经是最后一集', 'info')
    return
  }
  await syncControls({ loading: true })
  await startEpisode(index)
}

async function switchQuality(code: string): Promise<void> {
  if (!code || code === activeQuality.value) return
  activeQuality.value = code
  schedulePrefsSave()
  await startEpisode(activeEpisodeIndex.value, 0)
  showToast(`已切换至 ${playableQualities.value.find((q) => q.code === code)?.label || code}`, 'success')
}

/** 只把普通字符串键值传给宿主：Vue 响应式代理无法被 postMessage 结构化克隆。 */
function plainHeaders(headers: Record<string, string> | undefined | null): Record<string, string> | undefined {
  if (!headers) return undefined
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === 'string') out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

function rememberDownloadTask(key: string, task: VBoxDownloadTask): void {
  if (!key || !task?.id) return
  downloadTaskByEpisode.value = { ...downloadTaskByEpisode.value, [key]: task.id }
  downloadStatusByTask.value = { ...downloadStatusByTask.value, [task.id]: task.status }
  void syncControls()
}

function danmakuDownloadItems(): VBoxDanmakuItem[] | undefined {
  if (!danmakuItems.value.length) return undefined
  return danmakuItems.value.map((d) => ({ id: d.id, timeMs: d.offsetMs, text: d.text }))
}

async function hydrateEpisodeDownload(dramaTitle: string, episode: Episode): Promise<void> {
  const key = episode.sid || episode.id
  if (!key || downloadTaskByEpisode.value[key] || !vbox?.download?.list) return
  try {
    const list = await vbox.download.list()
    const expected = `${dramaTitle || '人人视频'} 第${episode.episodeNo || 1}集`
    const match = list.find((task) => task.title === expected)
    if (match) rememberDownloadTask(key, match)
  } catch {
    // download list is optional for resuming UI state
  }
}

async function controlCurrentDownload(resume: boolean): Promise<void> {
  const taskId = downloadTaskByEpisode.value[episodeKey.value]
  if (!taskId || !vbox?.download) return
  try {
    if (resume) await vbox.download.resume(taskId)
    else await vbox.download.pause(taskId)
    downloadStatusByTask.value = {
      ...downloadStatusByTask.value,
      [taskId]: resume ? 'downloading' : 'paused',
    }
    void syncControls()
  } catch (err) {
    showToast(describeHostError(err), 'error')
  }
}

async function downloadCurrent(): Promise<void> {
  if (!vbox?.download?.create) {
    showToast('当前宿主不支持下载', 'warning')
    return
  }
  if (downloadBusy.value) return
  if (trailerMode.value) {
    const trailer = activeTrailer.value
    if (!trailer?.url) {
      showToast('当前预告片无法下载', 'warning')
      return
    }
    downloadBusy.value = true
    try {
      await vbox.download.create({
        url: trailer.url,
        title: `${drama.value?.title || '人人视频'} 预告片`,
        cover: seriesCover.value || undefined,
        headers: plainHeaders(detail.value?.initialPlay?.headers),
        referer: WEB_REFERER,
        userAgent: USER_AGENT,
      })
      showToast('已加入下载队列', 'success')
    } catch (err) {
      showToast(describeHostError(err), 'error')
    } finally {
      downloadBusy.value = false
    }
    return
  }
  if (!playback.value || !currentEpisode.value) {
    showToast('当前没有可下载的剧集', 'warning')
    return
  }
  downloadBusy.value = true
  try {
    const episode = currentEpisode.value
    const episodeTitle = `第${episode.episodeNo || 1}集${
      episode.title ? ` · ${episode.title}` : ''
    }`
    const task = await vbox.download.create({
      url: playback.value.url,
      title: `${drama.value?.title || '人人视频'} 第${episode.episodeNo || 1}集`,
      seriesTitle: drama.value?.title || undefined,
      episodeTitle,
      cover: seriesCover.value || undefined,
      headers: plainHeaders(playback.value.headers),
      referer: WEB_REFERER,
      userAgent: USER_AGENT,
      danmaku: danmakuDownloadItems(),
    })
    rememberDownloadTask(episode.sid || episode.id, task)
    showToast('已加入下载队列', 'success')
  } catch (err) {
    showToast(describeHostError(err), 'error')
  } finally {
    downloadBusy.value = false
  }
}

async function downloadAllEpisodes(): Promise<void> {
  if (!vbox?.download?.create) {
    showToast('当前宿主不支持下载', 'warning')
    return
  }
  if (!drama.value || !episodes.value.length) {
    showToast('当前剧集没有可下载的分集', 'warning')
    return
  }
  if (downloadAllBusy.value) return
  downloadAllBusy.value = true
  const dramaId = drama.value.id
  const title = drama.value.title
  const cover = seriesCover.value || undefined
  const quality = activeQuality.value
  let queued = 0
  showToast('正在解析并加入下载队列…', 'info')
  try {
    for (let i = 0; i < episodes.value.length; i += 1) {
      const ep = episodes.value[i]
      const sid = ep.sid || ep.id
      if (!sid) continue
      let source: Playback
      try {
        source = await resolvePlaybackWithFallback(dramaId, sid, quality, false)
      } catch {
        continue
      }
      let danmaku: VBoxDanmakuItem[] | undefined
      try {
        const list = await service.danmaku(sid)
        if (list.length) {
          danmaku = list.map((d) => ({ id: d.id, timeMs: d.offsetMs, text: d.text }))
        }
      } catch {
        // danmaku is optional for downloads
      }
      const task = await vbox.download.create({
        url: source.url,
        title: `${title} 第${ep.episodeNo || i + 1}集`,
        seriesTitle: title,
        episodeTitle: ep.title
          ? `第${ep.episodeNo || i + 1}集 · ${ep.title}`
          : `第${ep.episodeNo || i + 1}集`,
        cover,
        headers: plainHeaders(source.headers),
        referer: WEB_REFERER,
        userAgent: USER_AGENT,
        danmaku,
      })
      rememberDownloadTask(sid, task)
      queued += 1
    }
    showToast(queued ? `已加入 ${queued} 集下载队列` : '没有可下载的剧集', queued ? 'success' : 'warning')
  } catch (err) {
    showToast(`下载队列创建失败：${describeHostError(err)}`, 'error')
  } finally {
    downloadAllBusy.value = false
  }
}

async function playTrailer(trailer: Trailer): Promise<void> {
  if (!vbox || !trailer?.url) {
    showToast('该预告片暂无播放地址', 'warning')
    return
  }
  setSheet('')
  loading.value = true
  error.value = ''
  playState.value = 'opening'
  trailerMode.value = true
  activeTrailer.value = trailer
  playback.value = null
  currentTimeSec.value = 0
  durationSec.value = Math.max(0, trailer.durationSec || 0)
  outroFired = false
  unsubProgress?.()
  unsubState?.()
  unsubEnded?.()
  unsubError?.()
  await handle?.stop().catch(() => {})
  handle = null
  await syncControls({ loading: true })
  try {
    const play: VBoxPlaySource = {
      url: trailer.url,
      headers: plainHeaders(detail.value?.initialPlay?.headers),
      referer: WEB_REFERER,
      userAgent: USER_AGENT,
      title: `${drama.value?.title || '人人视频'} 预告片`,
      startSec: 0,
    }
    handle = await vbox.player.play(play, surfaceRef.value && canEmbed ? { element: surfaceRef.value } : {})
    playState.value = handle.state || 'opening'
    unsubProgress = handle.on('progress', (p) => {
      currentTimeSec.value = Math.max(0, Number(p?.time) || 0)
      durationSec.value = Math.max(0, Number(p?.duration) || durationSec.value || 0)
      hudSpeed.value = formatSpeed(p?.bufferSpeedBps || 0)
    })
    unsubState = handle.on('state', (state) => {
      playState.value = state
      void syncControls({ loading: loading.value || state === 'opening' })
    })
    unsubError = handle.on('error', (failure) => {
      error.value = describeHostError(failure)
      playState.value = 'error'
      showToast(error.value || '预告片播放失败', 'error')
    })
  } catch (err) {
    error.value = describeHostError(err)
    playState.value = 'error'
    showToast(error.value || '预告片播放失败', 'error')
  } finally {
    loading.value = false
    await syncControls()
    await mountHostControls()
  }
}

async function refreshFavorite(): Promise<void> {
  if (!props.dramaId) return
  if (loggedIn.value) {
    try {
      const secondary = await service.dramaSecondary(props.dramaId)
      favorited.value = secondary.favorite
      return
    } catch (err) {
      if (await handleAuthError(err)) {
        showToast('登录已过期，请重新登录', 'warning')
        await refreshFavorite()
        return
      }
      // Network failure falls back to the local host favorite state.
    }
  }
  const favorites = vbox?.favorites
  if (!favorites || typeof favorites.check !== 'function') return
  try {
    favorited.value = !!(await favorites.check(props.dramaId))
  } catch {
    favorited.value = false
  }
}

async function toggleFavorite(): Promise<void> {
  const favorites = vbox?.favorites
  const current = drama.value
  if (!current || favoriteBusy.value) return
  if (!loggedIn.value && !favorites) {
    showToast('当前宿主不支持收藏', 'warning')
    return
  }
  favoriteBusy.value = true
  try {
    const next = !favorited.value
    if (loggedIn.value) {
      await service.setFavorite(current.id, next)
    }
    if (favorites) {
      try {
        if (next) {
          await favorites.add({
            id: current.id,
            name: current.title,
            cover: current.coverUrl || undefined,
            year: current.year || undefined,
            area: current.area || undefined,
            remark: current.score ? `评分 ${current.score}` : undefined,
          })
        } else {
          await favorites.remove(current.id)
        }
      } catch (err) {
        // Signed-in cloud favorite already succeeded; host library mirror is optional.
        if (!loggedIn.value) throw err
      }
    }
    favorited.value = next
    showToast(next ? '已收藏' : '已取消收藏', 'success')
  } catch (err) {
    if (await handleAuthError(err)) {
      showToast('登录已过期，请重新登录', 'warning')
    } else {
      showToast(describeHostError(err), 'error')
    }
  } finally {
    favoriteBusy.value = false
  }
}

const SHARE_HOST = 'https://mh.yichengwlkj.com'

function currentShareUrl(): string {
  const id = drama.value?.id || props.dramaId
  return id ? `${SHARE_HOST}/detail?dramaId=${encodeURIComponent(id)}` : `${SHARE_HOST}/`
}

async function shareCurrentDrama(): Promise<void> {
  const title = drama.value?.title || '人人视频'
  const url = currentShareUrl()
  const text = `${title} ${url}`
  try {
    if (vbox?.ui?.copyText) {
      await vbox.ui.copyText(text)
      showToast('链接已复制', 'success')
      return
    }
  } catch {
    // fall through to clipboard fallback
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      showToast('链接已复制', 'success')
      return
    }
  } catch {
    // clipboard unavailable in sandbox
  }
  showToast(`链接：${url}`, 'info')
}

async function openRelated(id: string): Promise<void> {
  if (!id) return
  setSheet('')
  openDrama(id)
}

async function hydrateExtras(seq: number, fresh = false): Promise<void> {
  const dramaId = props.dramaId
  const authScope = loggedIn.value ? 'auth' : 'guest'
  const [introText, secondary, rec] = await Promise.all([
    cachedLoad(`intro:${dramaId}`, 24 * 60 * 60 * 1000, () => service.dramaIntro(dramaId), { fresh }).catch(() => ''),
    cachedLoad(
      `secondary:${dramaId}:${authScope}`,
      6 * 60 * 60 * 1000,
      () => service.dramaSecondary(dramaId),
      { fresh },
    ).catch(() => ({ seasons: [], favorite: false, likeCount: 0 })),
    cachedLoad(
      `recommend:${dramaId}`,
      6 * 60 * 60 * 1000,
      () => service.dramaRecommend(dramaId),
      { fresh },
    ).catch(() => []),
  ])
  if (seq !== requestSeq) return
  intro.value = introText
  seasons.value = secondary.seasons
  if (loggedIn.value) favorited.value = secondary.favorite
  related.value = rec
}

async function refreshDetailInBackground(seq: number): Promise<void> {
  try {
    const fresh = await service.dramaDetail(props.dramaId, activeQuality.value)
    if (seq !== requestSeq) return
    if (!isPlayableDetail(fresh)) return
    void saveCachedDetail(fresh)
    if (detail.value?.drama?.id && fresh.drama?.id && detail.value.drama.id !== fresh.drama.id) return
    detail.value = fresh
    detailFromCache = false
    void refreshFavorite()
  } catch {
    // keep using the cached detail
  }
}

function isPlayableDetail(value: DramaDetail | null | undefined): value is DramaDetail {
  if (!value || !value.drama) return false
  return value.episodes.length > 0 || value.authorityRestricted > 1
}

async function loadDetail(fresh = false): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  playState.value = 'opening'
  try {
    const cached = fresh ? null : await readCachedDetail(props.dramaId).catch(() => null)
    if (seq !== requestSeq) return
    if (cached && cached.episodes.length) {
      // Same drama re-entry: show cached metadata and start playback from the
      // cached play URL immediately, while metadata refreshes in background.
      detail.value = cached
      detailFromCache = true
      void refreshFavorite()
      const history = await loadWatchHistory()
      if (seq !== requestSeq) return
      const saved = findWatchEntry(history, props.dramaId)
      episodeProgress.value = episodeProgressMap(saved)
      const matched = cached.episodes.findIndex((ep) =>
        (props.episodeSid && (ep.sid === props.episodeSid || ep.id === props.episodeSid)) ||
        (saved && (ep.sid === saved.episodeSid || ep.id === saved.episodeSid)),
      )
      const index = matched >= 0 ? matched : 0
      const startSec = props.startSec > 0 ? props.startSec : (matched >= 0 && saved ? saved.positionSec : 0)
      void hydrateExtras(seq)
      void refreshDetailInBackground(seq)
      await mountHostControls()
      if (cached.authorityRestricted > 1) {
        const trailer = cached.trailers.find((item) => item.url) || cached.trailers[0]
        if (trailer?.url) {
          await playTrailer(trailer)
          return
        }
        throw new Error('该片源在网页端受限，暂无可播放预告片')
      }
      await startEpisode(index, startSec)
      return
    }

    const [d, history] = await Promise.all([service.dramaDetail(props.dramaId, activeQuality.value), loadWatchHistory()])
    if (seq !== requestSeq) return
    detail.value = d
    detailFromCache = false
    if (isPlayableDetail(d)) void saveCachedDetail(d)
    void refreshFavorite()
    const saved = findWatchEntry(history, props.dramaId)
    episodeProgress.value = episodeProgressMap(saved)
    const matched = d.episodes.findIndex((ep) =>
      (props.episodeSid && (ep.sid === props.episodeSid || ep.id === props.episodeSid)) ||
      (saved && (ep.sid === saved.episodeSid || ep.id === saved.episodeSid)),
    )
    const index = matched >= 0 ? matched : 0
    const startSec = props.startSec > 0 ? props.startSec : (matched >= 0 && saved ? saved.positionSec : 0)
    void hydrateExtras(seq, fresh)
    await mountHostControls()
    if (d.authorityRestricted > 1) {
      const trailer = d.trailers.find((item) => item.url) || d.trailers[0]
      if (trailer?.url) {
        await playTrailer(trailer)
        return
      }
      throw new Error('该片源在网页端受限，暂无可播放预告片')
    }
    if (!d.episodes.length) {
      throw new Error('未获取到剧集')
    }
    await startEpisode(index, startSec, fresh)
  } catch (err) {
    if (seq !== requestSeq) return
    error.value = describeHostError(err)
    loading.value = false
    playState.value = 'error'
    await syncControls()
  }
}

function retryPlayback(): void {
  if (trailerMode.value && activeTrailer.value?.url) {
    void playTrailer(activeTrailer.value)
    return
  }
  if (!detail.value) {
    void loadDetail(true)
    return
  }
  void startEpisode(
    activeEpisodeIndex.value,
    currentTimeSec.value > 0 ? currentTimeSec.value : props.startSec,
    true,
  )
}

function selectEpisodeFromSheet(index: number): void {
  setSheet('')
  if (index < 0 || index >= episodes.value.length) return
  if (index === activeEpisodeIndex.value) return
  void switchEpisode(index)
}

async function loadCommentsPage(cursor: string | null): Promise<VideoCommentPage> {
  const page = Number(cursor || '1')
  const res = await service.comments(props.dramaId, page, 20)
  return {
    items: res.items.map((c): VideoComment => ({
      id: c.id,
      author: c.author || '匿名',
      authorId: c.authorId,
      avatarUrl: normalizeImageURL(c.avatar, true),
      text: c.content,
      createdAt: c.createdAt || null,
      likes: c.likes,
      replyCount: c.replyCount,
    })),
    nextCursor: res.hasMore ? String(page + 1) : null,
  }
}

async function loadReplies(comment: VideoComment, cursor: string | null): Promise<VideoCommentPage> {
  const page = Number(cursor || '1')
  const res = await service.commentReplies(comment.id, page, 20)
  return {
    items: res.items.map((c): VideoComment => ({
      id: c.id,
      author: c.author || '匿名',
      authorId: c.authorId,
      avatarUrl: normalizeImageURL(c.avatar, true),
      text: c.content,
      createdAt: c.createdAt || null,
      likes: c.likes,
    })),
    nextCursor: res.hasMore ? String(page + 1) : null,
  }
}

function loadDanmakuDrawer(): Promise<VideoDanmakuPage> {
  return Promise.resolve({ items: danmakuItems.value, nextCursor: null })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && sheet.value) {
    event.preventDefault()
    setSheet('')
  }
}

function onPageHide(): void {
  flushPrefsSave()
  void flushPlaybackCache()
  void flushCloudHistorySave()
}

function cleanup(): void {
  requestSeq++
  flushPrefsSave()
  void flushPlaybackCache()
  void flushCloudHistorySave()
  if (toastTimer) clearTimeout(toastTimer)
  if (clockTimer) clearInterval(clockTimer)
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('pagehide', onPageHide)
  }
  unsubProgress?.()
  unsubState?.()
  unsubEnded?.()
  unsubError?.()
  unsubControls?.()
  unsubAction?.()
  unsubVisibility?.()
  unsubProgress = unsubState = unsubEnded = unsubError = unsubControls = unsubAction = unsubVisibility = null
  unsubscribeAuth?.()
  unsubscribeAuth = null
  unsubscribeDownload?.()
  unsubscribeDownload = null
  void danmakuHandle?.destroy().catch(() => {})
  danmakuHandle = null
  void controlsHandle?.destroy().catch(() => {})
  controlsHandle = null
  void handle?.stop().catch(() => {})
  handle = null
  void vbox?.filters?.clear().catch(() => {})
}

watch(
  () => props.dramaId,
  () => {
    favorited.value = false
    trailerMode.value = false
    activeTrailer.value = null
    episodeProgress.value = {}
    void loadDetail()
  },
)

onMounted(async () => {
  startClock()
  loggedIn.value = isLoggedIn()
  unsubscribeAuth = subscribeAuth((snap) => {
    loggedIn.value = snap.loggedIn
  })
  if (vbox?.download && typeof vbox.download.onChange === 'function') {
    unsubscribeDownload = vbox.download.onChange((task) => {
      if (!task?.id) return
      if (downloadStatusByTask.value[task.id] === task.status) return
      downloadStatusByTask.value = {
        ...downloadStatusByTask.value,
        [task.id]: task.status,
      }
      void syncControls()
    })
  }
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pagehide', onPageHide)
  await applySavedPrefs()
  void refreshFavorite()
  await loadDetail()
})

onBeforeUnmount(cleanup)
</script>

<template>
  <div
    class="rr-play vbox-video-stage"
    :class="{
      'is-ui-hidden': !controlsVisible,
      'is-panel-open': !!sheet,
    }"
  >
    <!-- 视频未出画前用纯黑垫底；出画后移除，避免遮挡 libmpv 透明挖空区 -->
    <div v-if="!videoVisible" class="vbox-video-blackout" aria-hidden="true" />
    <div ref="surfaceRef" class="rr-play-surface" aria-label="视频播放区域"></div>
    <div class="rr-play-shade vbox-video-scrim" aria-hidden="true"></div>

    <div class="rr-play-ui">
      <header class="rr-play-topbar vbox-video-topbar" data-vbox-controls-hover>
        <div class="rr-play-top-left">
          <button type="button" class="rr-play-glass" title="返回首页" @click="backHome">
            <AppIcon name="arrowLeft" :size="15" />
            <span>返回</span>
          </button>
          <span v-if="drama" class="rr-play-title" :title="drama.title">{{ drama.title }}</span>
        </div>
        <div class="rr-play-hud vbox-video-hud" aria-hidden="true">
          <span class="rr-play-hud-time">{{ hudClock || '--:--:--' }}</span>
          <span class="rr-play-hud-speed">↓ {{ hudSpeed }}</span>
        </div>
      </header>

      <div v-if="drama || descriptionText" class="rr-play-meta vbox-video-meta" data-vbox-controls-hover>
        <div class="rr-meta-info">
          <div class="rr-title-row">
            <h1 v-if="drama" class="rr-play-name">{{ drama.title }}</h1>
            <button
              v-if="episodes.length"
              type="button"
              class="rr-title-pill rr-episode-link"
              :aria-label="`打开选集，当前第 ${currentEpisodeNo} 集`"
              title="打开选集"
              @click="setSheet('episodes')"
            >
              <span>
                第{{ currentEpisodeNo }}集<template v-if="totalEpisodeCount > 0">
                  / 共{{ totalEpisodeCount }}集</template
                >
              </span>
              <AppIcon name="list" :size="12" />
            </button>
            <button
              v-if="drama"
              type="button"
              class="rr-title-pill rr-detail-link"
              @click="setSheet('detail')"
            >
              剧集详情 ›
            </button>
          </div>

          <p v-if="descriptionText" class="rr-play-desc">{{ descriptionText }}</p>

          <div v-if="drama" class="rr-play-tags">
            <span v-if="drama.score" class="rr-play-tag">
              <AppIcon name="sparkles" :size="11" />
              {{ drama.score }}
            </span>
            <span v-if="drama.year" class="rr-play-tag">{{ drama.year }}</span>
            <span v-if="drama.area" class="rr-play-tag">{{ drama.area }}</span>
            <span v-for="tag in (drama.tags || []).slice(0, 4)" :key="tag" class="rr-play-tag">{{ tag }}</span>
            <span v-if="trailerMode && activeTrailer?.title" class="rr-play-tag">
              预告 · {{ activeTrailer.title }}
            </span>
            <span v-else-if="trailerMode" class="rr-play-tag">预告片</span>
            <span v-if="currentEpisode?.feeMode === 'vip' && !trailerMode" class="rr-play-tag">VIP</span>
            <span v-if="playback?.fiveMinutePreview" class="rr-play-tag">试看 5 分钟</span>
          </div>
        </div>
      </div>

      <aside class="rr-play-rail vbox-video-rail" aria-label="互动操作" data-vbox-controls-hover>
        <button
          type="button"
          class="rr-rail-btn"
          :class="{ 'is-active': favorited }"
          :disabled="favoriteBusy"
          :aria-label="favorited ? '取消收藏' : '收藏'"
          :title="favorited ? '取消收藏' : '收藏'"
          @click="toggleFavorite"
        >
          <span class="rr-rail-icon">
            <AppIcon name="star" :size="19" :weight="favorited ? 'line-duotone' : 'linear'" />
          </span>
          <span class="rr-rail-label">{{ favorited ? '已收藏' : '收藏' }}</span>
        </button>

        <button
          type="button"
          class="rr-rail-btn"
          aria-label="评论"
          title="评论"
          @click="setSheet('comments')"
        >
          <span class="rr-rail-icon"><AppIcon name="message" :size="19" /></span>
          <span class="rr-rail-label">评论</span>
        </button>

        <button
          type="button"
          class="rr-rail-btn"
          aria-label="分享"
          title="分享"
          @click="shareCurrentDrama"
        >
          <span class="rr-rail-icon"><AppIcon name="forward" :size="19" /></span>
          <span class="rr-rail-label">分享</span>
        </button>
      </aside>
    </div>

    <VideoBuffering :show="videoOpening && !error" :label="bufferingLabel" />

    <div v-if="error && !sheet" class="rr-play-state" role="alert">
      <span class="rr-play-state-icon" aria-hidden="true">
        <AppIcon name="alert" :size="26" />
      </span>
      <h2 class="rr-play-state-title">播放遇到问题</h2>
      <p class="rr-play-state-desc">{{ error }}</p>
      <div class="rr-play-state-actions">
        <button type="button" class="vbox-video-primary-btn" @click="retryPlayback">重试</button>
        <button type="button" class="rr-play-glass" @click="backHome">返回首页</button>
      </div>
    </div>

    <div v-if="fallbackToast" class="rr-play-toast" role="status">{{ fallbackToast }}</div>

    <Transition name="vbox-video-sheet-layer">
      <div v-if="detailSheetOpen" class="vbox-video-sheet-layer">
        <div class="vbox-video-sheet-backdrop" @click="setSheet('')"></div>
        <section
          class="vbox-video-sheet rr-info-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="剧集详情"
          @click.stop
        >
          <header class="rr-sheet-head">
            <div class="vbox-video-sheet-title">
              <AppIcon name="info" :size="16" />
              <span>剧集详情</span>
              <small v-if="drama">{{ drama.title }}</small>
            </div>
            <button
              type="button"
              class="vbox-video-icon-btn"
              aria-label="关闭剧集详情"
              title="关闭"
              @click="setSheet('')"
            >
              <AppIcon name="close" :size="16" />
            </button>
          </header>

          <ElScrollbar class="rr-sheet-scroll">
            <div class="rr-sheet-body">
              <div v-if="drama" class="rr-detail-hero">
                <span class="rr-detail-cover">
                  <MediaCover
                    :src="seriesCover"
                    :alt="`${drama.title} 封面`"
                    :referer="WEB_REFERER"
                    :user-agent="USER_AGENT"
                    fill
                    icon="clapperboard"
                  />
                </span>
                <div class="rr-detail-info">
                  <h3 class="rr-detail-title">{{ drama.title }}</h3>
                  <p v-if="drama.enName" class="rr-detail-sub">{{ drama.enName }}</p>
                  <div class="rr-detail-tags">
                    <span v-if="drama.score" class="rr-play-tag">
                      <AppIcon name="sparkles" :size="11" />
                      {{ drama.score }}
                    </span>
                    <span v-if="drama.year" class="rr-play-tag">{{ drama.year }}</span>
                    <span v-if="drama.area" class="rr-play-tag">{{ drama.area }}</span>
                    <span v-if="drama.dramaType" class="rr-play-tag">{{ drama.dramaType }}</span>
                    <span v-if="totalEpisodeCount > 0" class="rr-play-tag">全 {{ totalEpisodeCount }} 集</span>
                  </div>
                  <p v-if="drama.actors" class="rr-detail-line">主演：{{ drama.actors }}</p>
                  <p v-if="drama.director" class="rr-detail-line">导演：{{ drama.director }}</p>
                </div>
              </div>

              <section class="rr-detail-section" aria-label="剧情简介">
                <h3 class="rr-detail-section-title">
                  <AppIcon name="clapperboard" :size="14" />
                  <span>剧情简介</span>
                </h3>
                <p class="rr-detail-desc">{{ descriptionText || '暂无剧情简介' }}</p>
              </section>

              <section class="rr-detail-section" aria-label="下载">
                <h3 class="rr-detail-section-title">
                  <AppIcon name="download" :size="14" />
                  <span>下载</span>
                </h3>
                <div class="rr-option-grid">
                  <button
                    type="button"
                    class="vbox-video-more-btn rr-option-btn"
                    :disabled="downloadBusy || (!trailerMode && !playback)"
                    @click="downloadCurrent"
                  >
                    {{ downloadBusy ? '正在加入…' : trailerMode ? '下载本预告片' : '下载当前集' }}
                  </button>
                  <button
                    type="button"
                    class="vbox-video-more-btn rr-option-btn"
                    :disabled="downloadAllBusy || !episodes.length"
                    @click="downloadAllEpisodes"
                  >
                    {{ downloadAllBusy ? '正在加入全部…' : `下载全集（${episodes.length}）` }}
                  </button>
                </div>
              </section>

              <section v-if="detail?.trailers?.length" class="rr-detail-section" aria-label="预告片">
                <h3 class="rr-detail-section-title">
                  <AppIcon name="play" :size="14" />
                  <span>预告片</span>
                  <small>{{ detail.trailers.length }} 部</small>
                </h3>
                <div class="rr-related-list">
                  <button
                    v-for="trailer in detail.trailers"
                    :key="trailer.id || trailer.title"
                    type="button"
                    class="rr-related-row"
                    :disabled="!trailer.url"
                    :aria-label="`播放预告片 ${trailer.title || '预告片'}`"
                    @click="playTrailer(trailer)"
                  >
                    <span class="rr-related-cover">
                      <MediaCover
                        :src="normalizeImageURL(trailer.coverUrl || seriesCover, true)"
                        :alt="trailer.title || '预告片封面'"
                        :referer="WEB_REFERER"
                        :user-agent="USER_AGENT"
                        fill
                        icon="clapperboard"
                      />
                    </span>
                    <span class="rr-related-body">
                      <span class="rr-related-title">{{ trailer.title || '预告片' }}</span>
                      <span class="rr-related-sub">
                        {{ trailer.durationSec > 0 ? formatDuration(trailer.durationSec) : '预告片' }}
                      </span>
                      <span class="rr-related-desc">点击播放预告片</span>
                    </span>
                  </button>
                </div>
              </section>

              <section v-if="seasons.length" class="rr-detail-section" aria-label="其他季">
                <h3 class="rr-detail-section-title">
                  <AppIcon name="list" :size="14" />
                  <span>其他季</span>
                </h3>
                <div class="rr-option-grid">
                  <button
                    v-for="season in seasons"
                    :key="season.dramaId"
                    type="button"
                    class="vbox-video-more-btn rr-option-btn"
                    :class="{ 'is-active': season.dramaId === dramaId }"
                    @click="openRelated(season.dramaId)"
                  >
                    {{ season.label || season.title }}
                  </button>
                </div>
              </section>

              <section v-if="related.length" class="rr-detail-section" aria-label="相关推荐">
                <h3 class="rr-detail-section-title">
                  <AppIcon name="compass" :size="14" />
                  <span>相关推荐</span>
                  <small v-if="related.length">{{ related.length }} 部</small>
                </h3>
                <div class="rr-related-list">
                  <button
                    v-for="item in related"
                    :key="item.id"
                    type="button"
                    class="rr-related-row"
                    :aria-label="`打开 ${item.title}`"
                    :title="item.title"
                    @click="openRelated(item.id)"
                  >
                    <span class="rr-related-cover">
                      <MediaCover
                        :src="normalizeImageURL(item.coverUrl, true)"
                        :alt="item.title"
                        :referer="WEB_REFERER"
                        :user-agent="USER_AGENT"
                        fill
                        icon="clapperboard"
                      />
                    </span>
                    <span class="rr-related-body">
                      <span class="rr-related-title">{{ item.title }}</span>
                      <span class="rr-related-sub">{{ posterSubtitle(item, { withScore: true }) || '相关推荐' }}</span>
                      <span class="rr-related-desc">{{ item.plotType || item.brief || '点击查看' }}</span>
                    </span>
                  </button>
                </div>
              </section>
            </div>
          </ElScrollbar>
        </section>
      </div>
    </Transition>

    <VideoEpisodeSheet
      :open="sheet === 'episodes'"
      :episodes="kitEpisodes"
      :active-index="activeEpisodeIndex"
      :series-title="drama?.title || ''"
      :series-cover="seriesCover"
      :series-description="descriptionText"
      :cover-referer="WEB_REFERER"
      :cover-user-agent="USER_AGENT"
      :episode-count="totalEpisodeCount"
      :progress="kitProgress"
      @close="setSheet('')"
      @select="selectEpisodeFromSheet"
    />

    <VideoCommentDrawer
      :open="drawerOpen"
      :context="commentContext"
      :logged-in="loggedIn"
      :comments-require-login="false"
      :current-time-sec="currentTimeSec"
      :reset-key="episodeKey"
      :load-comments="loadCommentsPage"
      :load-replies="loadReplies"
      :load-danmaku="loadDanmakuDrawer"
      :submit-comment="null"
      :submit-danmaku="null"
      :media-referer="WEB_REFERER"
      :media-user-agent="USER_AGENT"
      login-hint="登录后即可使用评论、点赞与弹幕功能。"
      @close="setSheet('')"
      @need-login="onDrawerNeedLogin"
    />
  </div>
</template>
