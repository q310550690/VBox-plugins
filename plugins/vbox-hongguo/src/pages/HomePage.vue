<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Immersive short-drama feed: full-bleed embedded playback, vertical swipe
// between recommended dramas, category cover walls, inline episode switching,
// comments/danmaku drawer and the host-rendered VBox player control bar.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import { VideoBuffering } from '@vbox/ui-kit'
import AppIcon from '../components/AppIcon.vue'
import CommentDrawer from '../components/CommentDrawer.vue'
import ContinueWatchingRail from '../components/ContinueWatchingRail.vue'
import DetailExtrasSheet from '../components/DetailExtrasSheet.vue'
import EpisodeSheet from '../components/EpisodeSheet.vue'
import SeriesInfoSheet from '../components/SeriesInfoSheet.vue'
import CoverWall from '../components/immersive/CoverWall.vue'
import FeedMetaPanel from '../components/immersive/FeedMetaPanel.vue'
import FeedTopBar from '../components/immersive/FeedTopBar.vue'
import ImmersiveActionRail from '../components/immersive/ImmersiveActionRail.vue'
import MediaCover from '../components/MediaCover.vue'
import type {
  DanmakuItem,
  DiscoveryCursor,
  DiscoveryItem,
  Episode,
  FeedCard,
  FeedTab,
  RelatedWorkItem,
  VideoDetail,
} from '../api/types'
import { buildHighlightTrack } from '../control-highlights'
import { formatCount, formatDuration, formatHostError, formatSpeed, friendlyError } from '../format'
import type { HttpFn, PlaybackOption } from '../protocol/types'
import { createResolver, type Resolver } from '../protocol/resolver'
import {
  isAuthExpiredError,
  loadFavoriteIds,
  loadLikes,
  resolveViewer,
  setFavorite,
  setSeriesLike,
} from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { loadDanmakuWindow, sendDanmaku } from '../services/danmaku'
import { loadVideoDetail } from '../services/detail'
import { loadDiscoveryPage } from '../services/discover'
import {
  MAX_FEED_PAGES,
  getRecommendIdentity,
  loadFeedEntry,
  loadFeedMore,
  type FeedRequestState,
} from '../services/recommend'
import { reportFeedImpression } from '../services/recommend-report'
import {
  followingInputFromDetail,
  followSeries,
  isFollowingSeries,
  loadFollowing,
  unfollowSeries,
  type FollowingEntry,
} from '../services/following'
import {
  flushPlaybackCache,
  invalidateCachedDetail,
  invalidateCachedOptions,
  readCachedDetail,
  readCachedOptions,
  saveCachedDetail,
  saveCachedOptions,
} from '../services/playback-cache'
import {
  getEpisodeProgressMap,
  getLatestWatchRecord,
  getRecentWatchRecords,
  persistWatchRecord,
  pickResumeEpisode,
  resolveResumePoint,
  type EpisodeProgress,
  type WatchRecord,
} from '../services/watch-history'
import { createVboxHttp, getVbox } from '../vbox-client'

interface TabDescriptor {
  key: FeedTab
  label: string
}

interface TabState {
  items: FeedCard[]
  request: FeedRequestState | null
  discoveryCursor: DiscoveryCursor | null
  loading: boolean
  loadingMore: boolean
  loaded: boolean
  hasMore: boolean
  error: string
  moreError: string
  pages: number
  token: number
}

interface DirectResume {
  id: string
  vid: string
  startSec: number
}

const props = withDefaults(
  defineProps<{
    playId?: string
    playVid?: string
    playStart?: string
    initialTab?: string
    requestKey?: string
    pageActive?: boolean
    /** 独立插件窗口：从共享存储恢复主窗口接力过来的播放状态 */
    handoff?: boolean
  }>(),
  { playId: '', playVid: '', playStart: '', initialTab: '', requestKey: '', pageActive: true, handoff: false },
)

const TABS: TabDescriptor[] = [
  { key: '16', label: '推荐' },
  { key: '39', label: '真人剧' },
  { key: '36', label: '漫剧' },
  { key: 'ai', label: 'AI剧' },
]

const vbox = getVbox()
const available = !!vbox

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const caps = {
  net: available && supports('net'),
  crypto: available && !!vbox?.crypto && supports('crypto'),
  media: available && supports('media.image'),
  player: available && (supports('player.overlay') || supports('player.embed')),
  embed: available && supports('player.embed'),
  controls:
    available &&
    supports('player.controls') &&
    !!vbox?.player?.controls &&
    typeof vbox.player.controls.mount === 'function',
  download:
    available &&
    supports('download') &&
    !!vbox?.download &&
    typeof vbox.download.create === 'function',
  danmaku:
    available &&
    supports('danmaku') &&
    !!vbox?.danmaku &&
    typeof vbox.danmaku.mount === 'function',
  auth: available && supports('auth.login') && !!vbox?.auth,
  systemClock:
    available &&
    supports('system.clock') &&
    !!vbox?.system &&
    typeof vbox.system.clock === 'function',
}

const http: HttpFn | null = vbox && caps.net ? createVboxHttp(vbox) : null
const resolver: Resolver | null =
  http && caps.crypto
    ? createResolver(http, { identity: () => getRecommendIdentity(http) })
    : null
const feedReady = computed(() => !!http && caps.crypto && !!resolver)

function newTabState(): TabState {
  return {
    items: [],
    request: null,
    discoveryCursor: null,
    loading: false,
    loadingMore: false,
    loaded: false,
    hasMore: true,
    error: '',
    moreError: '',
    pages: 0,
    token: 0,
  }
}

function initialTab(): FeedTab {
  const raw = String(props.initialTab || '')
  return raw === '39' || raw === '36' || raw === 'ai' ? raw : '16'
}

const activeTab = ref<FeedTab>(initialTab())
const tabStates = reactive<Record<FeedTab, TabState>>({
  '16': newTabState(),
  '39': newTabState(),
  '36': newTabState(),
  ai: newTabState(),
})

const recommendIndex = ref(0)
const categoryQueue = ref<FeedCard[]>([])
const categoryIndex = ref(0)
const categoryPlaying = ref(false)
let pendingDirect: DirectResume | null = null

const feedVisible = computed(() => activeTab.value === '16' || categoryPlaying.value)
const activeCoverItems = computed(() =>
  activeTab.value === '16' ? [] : tabStates[activeTab.value].items,
)
const activeCoverState = computed(() => tabStates[activeTab.value])
const displayQueue = computed<FeedCard[]>(() =>
  activeTab.value === '16' ? tabStates['16'].items : categoryQueue.value,
)
const displayIndex = computed(() => (activeTab.value === '16' ? recommendIndex.value : categoryIndex.value))
const currentCard = computed<FeedCard | null>(() => displayQueue.value[displayIndex.value] || null)


/* ---------------- detail / options caches ---------------- */

const detailCache = new Map<string, VideoDetail>()
const detailPending = new Map<string, Promise<VideoDetail>>()
const optionCache = new Map<string, PlaybackOption[]>()
const optionPending = new Map<string, Promise<PlaybackOption[]>>()
/** 当前选项来自持久化缓存（不是本次启动新解析的），失败时需要失效并重试。 */
const cachedOptionVids = new Set<string>()

async function getDetail(seriesId: string, fresh = false): Promise<VideoDetail> {
  if (!fresh) {
    const cached = detailCache.get(seriesId)
    if (cached) return cached
    const pending = detailPending.get(seriesId)
    if (pending) return pending
    const persisted = await readCachedDetail(seriesId)
    if (persisted) {
      detailCache.set(seriesId, persisted)
      return persisted
    }
  }
  const pending = detailPending.get(seriesId)
  if (pending) return pending
  if (!http) throw new Error('当前 VBox 缺少网络能力')
  const promise = loadVideoDetail(http, seriesId, Date.now())
    .then((result) => {
      detailCache.set(seriesId, result.detail)
      detailPending.delete(seriesId)
      void saveCachedDetail(result.detail)
      return result.detail
    })
    .catch((error) => {
      detailPending.delete(seriesId)
      throw error
    })
  detailPending.set(seriesId, promise)
  return promise
}

async function getOptions(vid: string, fresh = false): Promise<PlaybackOption[]> {
  if (!fresh) {
    const cached = optionCache.get(vid)
    if (cached) return cached
    const pending = optionPending.get(vid)
    if (pending) return pending
    const persisted = await readCachedOptions(vid)
    if (persisted) {
      optionCache.set(vid, persisted)
      cachedOptionVids.add(vid)
      return persisted
    }
  }
  const pending = optionPending.get(vid)
  if (pending) return pending
  if (!resolver) throw new Error('当前 VBox 缺少加密原语或网络能力')
  const promise = resolver
    .resolve({ vid, codec_mode: 'default', content_type: '1004' })
    .then((result) => {
      optionPending.delete(vid)
      if (!('options' in result)) {
        const failure = new Error(friendlyError(result.error_code)) as Error & { code?: string }
        failure.code = result.error_code
        throw failure
      }
      if (!result.options.length) {
        const failure = new Error(friendlyError('VIDEO_MODEL_LIST_EMPTY')) as Error & { code?: string }
        failure.code = 'VIDEO_MODEL_LIST_EMPTY'
        throw failure
      }
      optionCache.set(vid, result.options)
      cachedOptionVids.delete(vid)
      void saveCachedOptions(vid, result.options)
      return result.options
    })
    .catch((error) => {
      optionPending.delete(vid)
      throw error
    })
  optionPending.set(vid, promise)
  return promise
}

function forgetCachedOptions(vid: string): void {
  if (!vid) return
  optionCache.delete(vid)
  cachedOptionVids.delete(vid)
  void invalidateCachedOptions(vid)
}

function chooseOption(options: PlaybackOption[], preferredQuality: string): PlaybackOption {
  const preferred = preferredQuality
    ? options.find((option) => option.Quality === preferredQuality)
    : undefined
  if (preferred) return preferred
  const sorted = options.slice().sort((a, b) => {
    const aH264 = /^(h264|avc1?)$/i.test(a.Codec) ? 1 : 0
    const bH264 = /^(h264|avc1?)$/i.test(b.Codec) ? 1 : 0
    if (aH264 !== bH264) return bH264 - aH264
    return (b.Height || 0) - (a.Height || 0)
  })
  return sorted[0] || options[0]
}

/* ---------------- auth / reactions ---------------- */

const loggedIn = ref(false)
const viewerOwner = ref('guest')
const favoriteIds = ref<Set<string>>(new Set())
const likedIds = ref<Set<string>>(new Set())
const favoriteBusy = ref(false)
const likeBusy = ref(false)

const currentFavorited = computed(() => !!currentCard.value && favoriteIds.value.has(currentCard.value.id))
const currentLiked = computed(() => !!currentCard.value && likedIds.value.has(currentCard.value.id))
const interactLikeCount = computed<number | null>(() => {
  const count = currentEpisode.value?.diggCount
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : null
})
const interactFavoriteCount = computed<number | null>(() => {
  const count = currentDetail.value?.followedCount
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : null
})
const interactCommentCount = computed<number | null>(() => {
  const count = currentEpisode.value?.commentCount
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : null
})

const HONGGUO_WEB_HOST = 'https://hongguoduanju.com'

function currentShareUrl(): string {
  const seriesId = currentDetail.value?.series.id || currentCard.value?.id || ''
  return seriesId ? `${HONGGUO_WEB_HOST}/detail?series_id=${encodeURIComponent(seriesId)}` : `${HONGGUO_WEB_HOST}/`
}

async function shareCurrentDrama(): Promise<void> {
  const card = currentCard.value
  if (!card) return
  const title = currentDetail.value?.series.title || card.title || '红果短剧'
  const url = currentShareUrl()
  const shareText = `${title} ${url}`
  try {
    if (vbox?.ui?.copyText) {
      await vbox.ui.copyText(shareText)
      toast('短剧链接已复制', 'success')
      return
    }
  } catch {
    // fall through to clipboard fallback
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareText)
      toast('短剧链接已复制', 'success')
      return
    }
  } catch {
    // clipboard unavailable in sandbox
  }
  toast(`短剧链接：${url}`, 'info')
}

async function refreshAuth(): Promise<void> {
  const host = vbox
  if (!host || !caps.auth) {
    loggedIn.value = false
    viewerOwner.value = 'guest'
    return
  }
  try {
    const viewer = await resolveViewer(http, host.auth)
    loggedIn.value = viewer.loggedIn
    viewerOwner.value = viewer.owner
  } catch {
    loggedIn.value = false
    viewerOwner.value = 'guest'
  }
  if (!loggedIn.value || !http || !caps.crypto) {
    favoriteIds.value = new Set()
    likedIds.value = new Set()
    return
  }
  const now = Date.now()
  const [fav, likes] = await Promise.allSettled([loadFavoriteIds(http, now), loadLikes(http, 0, 50, now)])
  if (fav.status === 'fulfilled') favoriteIds.value = fav.value
  if (likes.status === 'fulfilled') likedIds.value = new Set(likes.value.items.map((item) => item.id))
}

function requireLogin(): boolean {
  if (loggedIn.value) return true
  toast('登录后才能使用该功能', 'warning')
  goMine()
  return false
}

async function toggleFavorite(): Promise<void> {
  const id = currentCard.value?.id
  if (!id || !http || !caps.crypto || favoriteBusy.value) return
  if (!requireLogin()) return
  favoriteBusy.value = true
  try {
    const next = !favoriteIds.value.has(id)
    await setFavorite(http, id, next, Date.now())
    if (disposed) return
    const set = new Set(favoriteIds.value)
    if (next) set.add(id)
    else set.delete(id)
    favoriteIds.value = set
    if (currentDetail.value) {
      currentDetail.value.followedCount = Math.max(
        0,
        (currentDetail.value.followedCount || 0) + (next ? 1 : -1),
      )
    }
    toast(next ? '已收藏' : '已取消收藏', 'success')
  } catch (error) {
    if (!disposed) {
      toast(
        `收藏操作失败：${
          isAuthExpiredError(error) ? '登录状态已失效，请重新登录' : friendlyServiceError(error, '请稍后重试')
        }`,
        'error',
      )
    }
  } finally {
    if (!disposed) favoriteBusy.value = false
  }
}

async function toggleLike(): Promise<void> {
  const id = currentCard.value?.id
  if (!id || !http || !caps.crypto || likeBusy.value) return
  if (!requireLogin()) return
  likeBusy.value = true
  try {
    const next = !likedIds.value.has(id)
    await setSeriesLike(
      http,
      { seriesId: id, videoId: currentEpisode.value?.vid || undefined, liked: next },
      Date.now(),
    )
    if (disposed) return
    const set = new Set(likedIds.value)
    if (next) set.add(id)
    else set.delete(id)
    likedIds.value = set
    if (currentEpisode.value) {
      currentEpisode.value.diggCount = Math.max(
        0,
        (currentEpisode.value.diggCount || 0) + (next ? 1 : -1),
      )
    }
    toast(next ? '已点赞' : '已取消点赞', 'success')
  } catch (error) {
    if (!disposed) {
      toast(
        `点赞操作失败：${
          isAuthExpiredError(error) ? '登录状态已失效，请重新登录' : friendlyServiceError(error, '请稍后重试')
        }`,
        'error',
      )
    }
  } finally {
    if (!disposed) likeBusy.value = false
  }
}

/* ---------------- feed loading ---------------- */

function toast(message: string, type: VBoxToastType = 'info'): void {
  if (!vbox) return
  try {
    vbox.ui.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failures must never break the feed.
  }
}

function friendlyFeedError(error: unknown): string {
  const record = (error || {}) as { code?: unknown; message?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  if (code === 'E_PERMISSION_DENIED' || code === 'E_NOT_ALLOWED') {
    return '网络请求被拒绝，请检查插件的 net 权限与 net 白名单'
  }
  if (code === 'E_TIMEOUT') return '请求超时，请稍后重试'
  if (code === 'E_NETWORK') return '网络请求失败，请检查网络后重试'
  const message = typeof record.message === 'string' ? record.message.trim() : ''
  return message || '加载推荐失败，请稍后重试'
}

function shuffle<T>(list: T[]): T[] {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function placeholderCard(seriesId: string): FeedCard {
  return {
    id: seriesId,
    title: '',
    cover: '',
    description: '',
    episodeCount: 0,
    badge: '',
    tags: [],
    firstEpisodeVid: '',
    recommendInfo: '',
    contentType: 1004,
    showType: 0,
    groupId: '',
    filterInfo: '',
  }
}

function mergeUnique(base: FeedCard[], incoming: FeedCard[]): FeedCard[] {
  const seen = new Set(base.map((item) => item.id))
  const out = base.slice()
  for (const item of incoming) {
    if (!item.id || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

function normalizeStoredCard(raw: unknown): FeedCard | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const id = typeof row.id === 'string' ? row.id.trim() : ''
  if (!/^[1-9][0-9]{0,29}$/.test(id)) return null
  const str = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')
  const num = (value: unknown, fallback: number) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  const tags = Array.isArray(row.tags)
    ? row.tags
        .filter((tag): tag is string => typeof tag === 'string')
        .slice(0, 8)
        .map((tag) => tag.slice(0, 40))
    : []
  return {
    id,
    title: str(row.title, 200),
    cover: str(row.cover, 2048),
    description: str(row.description, 4000),
    episodeCount: Math.max(0, Math.floor(num(row.episodeCount, 0))),
    badge: str(row.badge, 80),
    tags,
    firstEpisodeVid: str(row.firstEpisodeVid, 40),
    recommendInfo: str(row.recommendInfo, 4000),
    contentType: num(row.contentType, 1004),
    showType: num(row.showType, 0),
    groupId: str(row.groupId, 100),
    filterInfo: str(row.filterInfo, 500),
  }
}

function normalizeStoredFeedRequest(raw: unknown): FeedRequestState | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const flowRaw = row.flow
  const flow =
    flowRaw && typeof flowRaw === 'object'
      ? (() => {
          const item = flowRaw as Record<string, unknown>
          const flowValue = {
            cellId: typeof item.cellId === 'string' ? item.cellId.slice(0, 200) : '',
            planId: typeof item.planId === 'string' ? item.planId.slice(0, 200) : '',
            versionTag: typeof item.versionTag === 'string' ? item.versionTag.slice(0, 200) : '',
          }
          return flowValue.cellId && flowValue.planId && flowValue.versionTag ? flowValue : null
        })()
      : null
  const filterIds = Array.isArray(row.filterIds)
    ? row.filterIds
        .filter((id): id is string => typeof id === 'string' && /^[1-9][0-9]{0,29}$/.test(id))
        .slice(0, 240)
    : []
  return {
    host: typeof row.host === 'string' ? row.host : '',
    unsigned: Boolean(row.unsigned),
    flow,
    filterIds,
    offset: Math.max(0, Math.floor(Number(row.offset) || 0)),
    sessionId: typeof row.sessionId === 'string' ? row.sessionId.slice(0, 200) : '',
    sessionUuid: typeof row.sessionUuid === 'string' ? row.sessionUuid.slice(0, 200) : '',
    pageCount: Math.max(0, Math.floor(Number(row.pageCount) || 0)),
  }
}

async function restoreFeedState(): Promise<boolean> {
  const storage = vbox?.storage
  if (!storage || typeof storage.get !== 'function') return false
  try {
    const raw = await storage.get<Record<string, unknown>>(FEED_STORAGE_KEY)
    if (!raw || typeof raw !== 'object' || raw.version !== 1) return false
    const items = Array.isArray(raw.items)
      ? raw.items.map(normalizeStoredCard).filter((item): item is FeedCard => !!item)
      : []
    if (!items.length) return false
    const state = tabStates['16']
    if (state.loaded || state.loading || state.items.length) return false
    state.items = items
    state.request = normalizeStoredFeedRequest(raw.request)
    state.hasMore = raw.hasMore !== false
    state.pages = Math.max(1, Math.min(MAX_FEED_PAGES, Math.floor(Number(raw.pages) || 1)))
    state.loaded = true
    recommendIndex.value = Math.max(0, Math.min(items.length - 1, Math.floor(Number(raw.index) || 0)))
    return true
  } catch {
    return false
  }
}

async function restoreLatestWatchedCard(): Promise<boolean> {
  const latest = await getLatestWatchRecord().catch(() => null)
  if (!latest) return false
  const state = tabStates['16']
  if (state.loaded || state.loading || state.items.length) return false
  const card: FeedCard = {
    ...placeholderCard(latest.seriesId),
    title: latest.seriesTitle,
    cover: latest.cover,
    episodeCount: latest.episodeCount,
  }
  state.items = [card]
  state.loaded = true
  recommendIndex.value = 0
  // 后台补齐推荐队列，保证之后仍可继续上下滑切换
  const client = http
  if (client && caps.crypto) {
    void loadFeedEntry(client, '16', undefined, Date.now())
      .then((result) => {
        if (disposed) return
        const extra = shuffle(result.page.items).filter((item) => item.id !== card.id)
        state.items = mergeUnique(state.items, extra)
        state.request = result.state
        state.hasMore = result.page.hasMore
        state.pages = 1
        schedulePersistFeedState()
      })
      .catch(() => {})
  }
  return true
}

function persistFeedState(): void {
  const storage = vbox?.storage
  if (!storage || typeof storage.set !== 'function') return
  const state = tabStates['16']
  try {
    // 通过 postMessage 传给宿主，必须先转成普通对象，不能直接传 Vue 响应式代理
    const payload = JSON.parse(
      JSON.stringify({
        version: 1,
        items: state.items,
        request: state.request,
        index: recommendIndex.value,
        hasMore: state.hasMore,
        pages: state.pages,
        savedAt: Date.now(),
      }),
    ) as Record<string, unknown>
    void storage.set(FEED_STORAGE_KEY, payload).catch(() => {})
  } catch {
    // 忽略存储失败，不阻塞推荐加载。
  }
}

function schedulePersistFeedState(): void {
  if (feedPersistTimer) clearTimeout(feedPersistTimer)
  feedPersistTimer = setTimeout(() => {
    feedPersistTimer = null
    if (!disposed) persistFeedState()
  }, 160)
}

const COVER_PAGE_SIZE = 20

function discoveryToFeedCard(item: DiscoveryItem): FeedCard {
  return {
    id: item.id,
    title: item.title,
    cover: item.cover,
    description: item.description,
    episodeCount: item.episodeCount,
    badge: item.badge,
    tags: item.tags,
    firstEpisodeVid: item.vid || '',
    recommendInfo: '',
    contentType: 1007,
    showType: 0,
    groupId: '',
    filterInfo: '',
  }
}

async function fetchFirst(tab: FeedTab): Promise<void> {
  const client = http
  if (!client || !caps.crypto) return
  const state = tabStates[tab]
  if (state.loading) return
  const token = ++state.token
  state.loading = true
  state.loadingMore = false
  state.loaded = false
  state.error = ''
  state.moreError = ''
  state.hasMore = true
  state.pages = 0
  state.request = null
  state.discoveryCursor = null
  try {
    if (tab === 'ai') {
      const result = await loadDiscoveryPage(
        client,
        { genre: 'ai_series', sort: 'online_time' },
        null,
        Date.now(),
        [],
      )
      if (disposed || token !== state.token) return
      state.items = result.page.items.map(discoveryToFeedCard)
      state.discoveryCursor = result.next
      state.hasMore = !!result.next
      state.pages = 1
      state.loaded = true
      return
    }
    let result = await loadFeedEntry(client, tab, undefined, Date.now())
    if (disposed || token !== state.token) return
    if (tab === '16') {
      const existing = tabStates['16'].items
      if (existing.length) {
        state.items = mergeUnique(existing, shuffle(result.page.items))
      } else {
        state.items = shuffle(result.page.items)
      }
      recommendIndex.value = 0
      state.request = result.state
      state.hasMore = result.page.hasMore
      state.pages = 1
    } else {
      let collected = result.page.items.slice()
      let requestState = result.state
      let hasMore = result.page.hasMore
      let pages = 1
      while (hasMore && collected.length < COVER_PAGE_SIZE && pages < MAX_FEED_PAGES) {
        const next = await loadFeedMore(client, tab, requestState, Date.now())
        if (disposed || token !== state.token) return
        collected = mergeUnique(collected, next.page.items)
        requestState = next.state
        pages += 1
        hasMore = next.page.hasMore && next.page.items.length > 0 && pages < MAX_FEED_PAGES
        if (next.page.items.length === 0) break
      }
      state.items = mergeUnique(state.items, collected)
      state.request = requestState
      state.hasMore = hasMore
      state.pages = pages
    }
    state.loaded = true
    if (tab === '16') schedulePersistFeedState()
  } catch (error) {
    if (disposed || token !== state.token) return
    state.error = friendlyFeedError(error)
    state.loaded = true
  } finally {
    if (!disposed && token === state.token) state.loading = false
  }
}

async function loadMore(tab: FeedTab, retry = false): Promise<void> {
  const client = http
  const state = tabStates[tab]
  if (
    !client ||
    !caps.crypto ||
    state.loading ||
    state.loadingMore ||
    !state.loaded ||
    !state.hasMore ||
    state.pages >= MAX_FEED_PAGES ||
    (state.moreError && !retry)
  ) {
    return
  }
  if (tab !== 'ai' && !state.request) return
  if (tab === 'ai' && !state.discoveryCursor) return
  const token = state.token
  state.loadingMore = true
  state.moreError = ''
  try {
    if (tab === '16') {
      const result = await loadFeedMore(client, tab, state.request!, Date.now())
      if (disposed || token !== state.token) return
      const incoming = shuffle(result.page.items)
      state.items = mergeUnique(state.items, incoming)
      state.request = result.state
      state.pages += 1
      state.hasMore =
        result.page.hasMore && result.page.items.length > 0 && state.pages < MAX_FEED_PAGES
      if (result.page.items.length === 0) state.hasMore = false
      schedulePersistFeedState()
      return
    }
    if (tab === 'ai') {
      const result = await loadDiscoveryPage(
        client,
        { genre: 'ai_series', sort: 'online_time' },
        state.discoveryCursor,
        Date.now(),
        [],
      )
      if (disposed || token !== state.token) return
      state.items = mergeUnique(state.items, result.page.items.map(discoveryToFeedCard))
      state.discoveryCursor = result.next
      state.pages += 1
      state.hasMore = !!result.next
      return
    }
    let requestState = state.request!
    let pages = state.pages
    let hasMore: boolean = state.hasMore
    let addedCount = 0
    const allAdded: FeedCard[] = []
    let attempts = 0
    while (
      hasMore &&
      addedCount < COVER_PAGE_SIZE &&
      pages < MAX_FEED_PAGES &&
      attempts < MAX_FEED_PAGES
    ) {
      const result = await loadFeedMore(client, tab, requestState, Date.now())
      if (disposed || token !== state.token) return
      attempts += 1
      const before = new Set(state.items.map((item) => item.id))
      const newItems = result.page.items.filter((item) => !before.has(item.id))
      if (newItems.length) {
        state.items = mergeUnique(state.items, newItems)
        allAdded.push(...newItems)
        addedCount += newItems.length
      }
      requestState = result.state
      pages += 1
      hasMore = result.page.hasMore && result.page.items.length > 0 && pages < MAX_FEED_PAGES
      if (result.page.items.length === 0) break
    }
    state.request = requestState
    state.pages = pages
    state.hasMore = hasMore
    if (activeTab.value === tab && categoryPlaying.value && allAdded.length) {
      categoryQueue.value = mergeUnique(categoryQueue.value, allAdded)
    }
  } catch (error) {
    if (!disposed && token === state.token) state.moreError = friendlyFeedError(error)
  } finally {
    if (!disposed && token === state.token) state.loadingMore = false
  }
}

function ensureTabLoaded(tab: FeedTab): void {
  const state = tabStates[tab]
  if (!http || !caps.crypto || state.loaded || state.loading || state.error) return
  void fetchFirst(tab)
}

function retryTab(tab: FeedTab): void {
  const state = tabStates[tab]
  state.error = ''
  state.loading = false
  state.token += 1
  void fetchFirst(tab)
}

/* ---------------- navigation / tabs / covers ---------------- */

function goSearch(): void {
  if (typeof location !== 'undefined') location.hash = '#/search'
}

function goMine(): void {
  if (typeof location !== 'undefined') location.hash = '#/mine'
}

function goDiscover(): void {
  if (typeof location !== 'undefined') location.hash = '#/discover'
}

function goCalendar(): void {
  if (typeof location !== 'undefined') location.hash = '#/calendar'
}

function goRank(): void {
  if (typeof location !== 'undefined') location.hash = '#/rank'
}

async function refreshRecommendFeed(): Promise<void> {
  const state = tabStates['16']
  const hadPlayback = !!(currentCard.value || rawHandle || currentDetail.value)
  state.token += 1
  state.loading = false
  state.loadingMore = false
  state.loaded = false
  state.error = ''
  state.moreError = ''
  state.hasMore = true
  state.pages = 0
  state.request = null
  state.items = []
  recommendIndex.value = 0
  prefetchAttempts.clear()
  playToken += 1
  if (hadPlayback) {
    await stopPlayback(true)
  }
  if (disposed) return
  await fetchFirst('16')
}

function selectTab(tab: FeedTab): void {
  if (tab === activeTab.value) {
    if (tab === '16') {
      void refreshRecommendFeed()
    } else if (categoryPlaying.value) {
      categoryPlaying.value = false
    }
    return
  }
  activeTab.value = tab
  categoryPlaying.value = false
  ensureTabLoaded(tab)
}

function playFromCover(item: FeedCard): void {
  const tab = activeTab.value
  if (tab === '16') return
  const state = tabStates[tab]
  const hit = state.items.find((entry) => entry.id === item.id)
  const clicked = hit || item
  const rest = state.items.filter((entry) => entry.id !== clicked.id)
  categoryQueue.value = [clicked, ...rest]
  categoryIndex.value = 0
  categoryPlaying.value = true
}

function applyDetailToCard(card: FeedCard, detail: VideoDetail): void {
  const series = detail.series
  if (series.title) card.title = series.title
  if (series.cover) card.cover = series.cover
  if (series.description) card.description = series.description
  if (series.episodeCount) card.episodeCount = series.episodeCount
  if (series.badge) card.badge = series.badge
  if (series.tags?.length) card.tags = series.tags
  const firstVid = detail.episodes[0]?.vid
  if (firstVid) card.firstEpisodeVid = firstVid
  if (!card.episodeCount) card.episodeCount = detail.episodes.length
}

/* ---------------- playback state ---------------- */

let rawHandle: VBoxPlaybackHandle | null = null
let handleOffs: Array<() => void> = []
let playToken = 0

const currentDetail = ref<VideoDetail | null>(null)
const currentEpisodeIndex = ref(-1)
const episodes = computed<Episode[]>(() => currentDetail.value?.episodes || [])
const currentEpisode = computed<Episode | null>(
  () => episodes.value[currentEpisodeIndex.value] || null,
)
const currentOptions = ref<PlaybackOption[]>([])
const currentOption = ref<PlaybackOption | null>(null)
const detailLoading = ref(false)
const episodeLoading = ref(false)
const playState = ref<VBoxPlaybackState>('idle')
const playError = ref('')
const currentTime = ref(0)
const duration = ref(0)
const progressPercent = ref(0)
const muted = ref(false)
const volume = ref(100)
const preferredQuality = ref('')
const autoNext = ref(true)
/** 剩余不足 60 秒时提前预解析下一集播放地址 */
const NEXT_PREFETCH_REMAINING_SEC = 120
const NEXT_PREFETCH_RETRY_MS = 12_000
const prefetchAttempts = new Map<string, number>()
/** 宿主控制条声明的状态（播放/进度/音量等原生命令由宿主直接执行） */
const loopEpisode = ref(false)
const danmakuEnabled = ref(true)
const danmakuOpacity = ref(0.9)
const danmakuSpeed = ref(150)
const danmakuFontSize = ref(16)
const danmakuArea = ref<'quarter' | 'half' | 'threeQuarter' | 'full'>('quarter')
const danmakuFontFamily = ref<VBoxDanmakuFontFamily>('default')
const danmakuFontWeight = ref(600)
const danmakuColor = ref('#ffffff')
const miniProgressEnabled = ref(true)

const PREFS_STORAGE_KEY = 'hongguo.prefs.v1'
const FEED_STORAGE_KEY = 'hongguo.feed.v1'
let prefsSaveTimer: ReturnType<typeof setTimeout> | null = null
let feedPersistTimer: ReturnType<typeof setTimeout> | null = null

/** 宿主控制条显隐由宿主实时事件同步，避免插件自己的计时器与宿主不同步 */
const controlsVisible = ref(false)
let stopControlsVisibility: (() => void) | null = null

function setControlsVisible(visible: boolean): void {
  controlsVisible.value = Boolean(visible)
}

/** 旧宿主兼容：官方 onVisibility 缺失时退回 SDK 派发的窗口事件 */
function onLegacyControlsVisible(event: Event): void {
  const detail = (event as CustomEvent<{ visible?: boolean }>).detail
  setControlsVisible(Boolean(detail?.visible))
}

/* ---------------- player HUD: host clock + buffer speed ---------------- */

/** 右上角播放信息 HUD：宿主本地时间 + 当前缓冲/下载速度（与 VBox 点播顶部一致） */
const clockText = ref('')
const bufferSpeedBps = ref(0)
const speedText = computed(() => formatSpeed(bufferSpeedBps.value))
let hudClockTimer: ReturnType<typeof setInterval> | null = null
let hudClockPending = false

function localClockText(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}

async function refreshHudClock(): Promise<void> {
  if (hudClockPending || disposed) return
  hudClockPending = true
  try {
    const host = vbox
    if (caps.systemClock && host?.system && typeof host.system.clock === 'function') {
      const result = await host.system.clock()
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

const videoOpening = computed(
  () => detailLoading.value || episodeLoading.value || playState.value === 'opening',
)

const introSec = ref<number | null>(null)
const outroSec = ref<number | null>(null)
let outroFired = false
let playerControls: VBoxPlayerControlsHandle | null = null
let playerControlsOff: (() => void) | null = null
let controlsMountToken = 0
let danmakuHandle: VBoxDanmakuHandle | null = null
let danmakuMountToken = 0
let lastSyncedDanmaku: DanmakuItem[] = []

function formatClock(seconds: number): string {
  const value = Math.max(0, Number(seconds) || 0)
  return value > 0.01 ? formatDuration(value) : '0:00'
}

const currentSeriesTitle = computed(() => currentDetail.value?.series.title || currentCard.value?.title || '红果短剧')
const currentDescription = computed(
  () => currentDetail.value?.series.description || currentCard.value?.description || '',
)
const currentTags = computed(() => {
  const tags = currentDetail.value?.series.tags || currentCard.value?.tags || []
  const merged = tags.slice(0, 4)
  const categories = currentDetail.value?.categories || []
  for (const category of categories) {
    if (merged.includes(category)) continue
    if (merged.length >= 5) break
    merged.push(category)
  }
  return merged
})

const currentMetaLine = computed(() => {
  const detail = currentDetail.value
  if (!detail) return ''
  const bits: string[] = []
  if (detail.status) bits.push(detail.status)
  const categories = detail.categories.slice(0, 3)
  if (categories.length) bits.push(categories.join(' / '))
  if (detail.playCount > 0) bits.push(`播放 ${formatCount(detail.playCount)}`)
  if (detail.followedCount > 0) bits.push(`追剧 ${formatCount(detail.followedCount)}`)
  return bits.join(' · ')
})

const currentCastLine = computed(() => {
  const list = currentDetail.value?.celebrities || []
  return list
    .slice(0, 6)
    .map((person) => `${person.name}${person.role ? `（${person.role}）` : ''}`)
    .join(' · ')
})

const extrasOpen = ref(false)
const extrasTab = ref<'related' | 'reviews'>('related')
const infoOpen = ref(false)
const followingEntries = ref<FollowingEntry[]>([])
const followBusy = ref(false)
const recentResume = ref<WatchRecord[]>([])
let continueRefreshTimer: ReturnType<typeof setTimeout> | null = null
const CONTINUE_AUTO_HIDE_MS = 5000
const continueOpen = ref(false)
let continueAutoShown = false
let continueHideTimer: ReturnType<typeof setTimeout> | null = null
let continueActivityBound = false
let lastContinueActivityAt = 0

const currentFollowed = computed(
  () => !!currentDetail.value && isFollowingSeries(followingEntries.value, currentDetail.value.series.id),
)
const currentFollowAvailable = computed(() => {
  const detail = currentDetail.value
  if (!detail) return false
  return detail.episodes.length > 0 || (detail.series.episodeCount || 0) > 0
})
const displayResumeRecords = computed(() => {
  if (detailMode.value) return []
  const currentId = currentDetail.value?.series.id || ''
  return recentResume.value
    .filter((record) => {
      if (!record.seriesId) return false
      if (currentId && record.seriesId === currentId) return false
      if (props.playId && props.playId === record.seriesId) return false
      return true
    })
    .slice(0, 6)
})
const hasContinueRecords = computed(() => displayResumeRecords.value.length > 0)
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
  if (!hasContinueRecords.value || detailMode.value) return
  continueOpen.value = true
  lastContinueActivityAt = 0
  scheduleContinueHide()
}

function toggleContinueBar(): void {
  if (continueOpen.value) {
    hideContinueBar()
    return
  }
  openContinueBar()
}

function maybeAutoShowContinue(): void {
  if (continueAutoShown || !props.pageActive || detailMode.value) return
  if (!hasContinueRecords.value) return
  continueAutoShown = true
  openContinueBar()
}

function onContinueResume(record: WatchRecord): void {
  hideContinueBar()
  resumeRecord(record)
}

async function refreshFollowingState(): Promise<void> {
  try {
    const list = await loadFollowing(viewerOwner.value)
    if (!disposed) followingEntries.value = list
  } catch {
    // Local follow list failure must not affect playback.
  }
}

async function refreshContinueWatching(): Promise<void> {
  try {
    const list = await getRecentWatchRecords(8)
    if (!disposed) {
      recentResume.value = list
      maybeAutoShowContinue()
    }
  } catch {
    if (!disposed) {
      recentResume.value = []
    }
  }
}

function scheduleContinueRefresh(delay = 800): void {
  if (continueRefreshTimer) clearTimeout(continueRefreshTimer)
  continueRefreshTimer = setTimeout(() => {
    continueRefreshTimer = null
    if (!disposed) void refreshContinueWatching()
  }, delay)
}
function currentEpisodeValueNumber(): number {
  const ep = currentEpisode.value
  if (!ep) return 1
  return ep.index > 0 ? ep.index : Math.max(1, currentEpisodeIndex.value + 1)
}
const currentEpisodeTotal = computed(() => {
  const detail = currentDetail.value
  if (!detail) return currentCard.value?.episodeCount || 0
  return detail.series.episodeCount || detail.episodes.length || currentCard.value?.episodeCount || 0
})

const videoVisible = computed(
  () =>
    !!currentOption.value &&
    (playState.value === 'playing' || playState.value === 'paused'),
)
/** Cover transition: hide the live/libmpv frame while the feed is moving or a new episode is opening. */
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
  // 剧集详情模式直接在固定视频区切集，不使用封面过渡。
  if (detailMode.value) {
    feedCoverHold.value = false
    return
  }
  feedCoverHold.value = true
}
function scheduleCoverRelease(delay = COVER_MIN_HOLD_MS, token = playToken): void {
  clearCoverReleaseTimer()
  if (!feedCoverHold.value) return
  coverReleaseTimer = setTimeout(() => {
    coverReleaseTimer = null
    if (disposed || token !== playToken) return
    // 拖拽或滚动还没结束、或新视频仍在打开时不揭幕，交给 settle / playing 事件兜底。
    if (dragging || scrollTimer) return
    if (playState.value === 'opening') return
    feedCoverHold.value = false
  }, Math.max(0, delay))
}

function errorMessage(error: unknown, fallback: string): string {
  const record = error as { code?: unknown; message?: unknown } | null
  const code = typeof record?.code === 'string' ? record.code : ''
  if (code && /^[A-Z][A-Z0-9_]+$/.test(code) && code !== 'APP_BUSINESS_ERROR') {
    const friendly = friendlyError(code)
    if (!friendly.startsWith('解析失败')) return friendly
  }
  return friendlyServiceError(error, fallback)
}

/* ---------------- danmaku ---------------- */

const danmakuItems = ref<DanmakuItem[]>([])
const danmakuLoading = ref(false)
const danmakuEnded = ref(true)
let danmakuEpoch = 0
let danmakuNextStart = 0
let danmakuCursor = ''
let danmakuDurationMs = 0
let danmakuEpisodeId = ''

function resetDanmaku(): void {
  danmakuEpoch += 1
  danmakuItems.value = []
  danmakuLoading.value = false
  danmakuEnded.value = true
  danmakuNextStart = 0
  danmakuCursor = ''
  danmakuDurationMs = 0
  danmakuEpisodeId = ''
}

async function loadDanmakuPage(
  epVid: string,
  durationMs: number,
  startMs: number,
  cursor: string,
  reset: boolean,
): Promise<void> {
  const client = http
  const seriesId = currentDetail.value?.series.id
  if (!client || !caps.crypto || !seriesId) return
  if (danmakuLoading.value && !reset) return
  const epoch = reset ? ++danmakuEpoch : danmakuEpoch
  danmakuLoading.value = true
  try {
    const page = await loadDanmakuWindow(
      client,
      seriesId,
      epVid,
      durationMs,
      startMs,
      cursor,
      Date.now(),
    )
    if (disposed || epoch !== danmakuEpoch) return
    if (reset) {
      danmakuItems.value = page.items
    } else {
      const seen = new Set(danmakuItems.value.map((item) => item.id || `${item.offsetMs}:${item.text}`))
      const merged = danmakuItems.value.slice()
      for (const item of page.items) {
        const key = item.id || `${item.offsetMs}:${item.text}`
        if (seen.has(key)) continue
        seen.add(key)
        merged.push(item)
      }
      danmakuItems.value = merged
    }
    danmakuNextStart = page.nextStartMs
    danmakuCursor = page.cursor
    danmakuEnded.value = !page.hasMore || page.nextStartMs <= startMs
  } catch {
    if (disposed || epoch !== danmakuEpoch) return
    danmakuEnded.value = true
  } finally {
    if (!disposed && epoch === danmakuEpoch) danmakuLoading.value = false
  }
}

function startDanmakuFor(ep: Episode, durationSec: number): void {
  resetDanmaku()
  if (!http || !caps.crypto || !currentDetail.value) return
  const seconds = ep.duration > 0 ? ep.duration : Number(durationSec) || 0
  danmakuDurationMs = Math.max(0, Math.floor(seconds * 1000))
  danmakuEpisodeId = ep.vid
  if (!danmakuDurationMs) return
  void loadDanmakuPage(ep.vid, danmakuDurationMs, 0, '', true)
}

function maybeLoadNextDanmaku(): void {
  const ep = currentEpisode.value
  if (!ep || danmakuEnded.value || danmakuLoading.value) return
  if (danmakuEpisodeId !== ep.vid) return
  if (currentTime.value * 1000 + 5000 < danmakuNextStart) return
  void loadDanmakuPage(danmakuEpisodeId, danmakuDurationMs, danmakuNextStart, danmakuCursor, false)
}

function onDanmakuSent(payload: { text: string; offsetMs: number }): void {
  const item: DanmakuItem = {
    id: `local-${Date.now()}`,
    offsetMs: Math.max(0, Math.floor(payload.offsetMs)),
    text: payload.text,
    diggCount: 0,
  }
  danmakuItems.value = [...danmakuItems.value, item]
}

function onCommentSent(): void {
  if (currentEpisode.value) {
    currentEpisode.value.commentCount = Math.max(0, (currentEpisode.value.commentCount || 0) + 1)
  }
}

/* ---------------- comments / host controls ---------------- */

const commentsOpen = ref(false)
const episodesOpen = ref(false)
const detailMode = ref(false)
const episodeProgress = ref<Record<string, EpisodeProgress>>({})
const episodesAvailable = computed(() => episodes.value.length > 0)
const sheetProgress = computed<Record<string, EpisodeProgress>>(() => {
  const map: Record<string, EpisodeProgress> = { ...episodeProgress.value }
  const ep = currentEpisode.value
  if (ep && currentEpisodeIndex.value >= 0 && currentTime.value > 0) {
    const total = duration.value || currentOption.value?.Duration || ep.duration || 0
    map[ep.vid] = {
      positionMs: Math.max(0, Math.floor(currentTime.value * 1000)),
      durationMs: Math.max(0, Math.floor(total * 1000)),
      updatedAt: map[ep.vid]?.updatedAt || 0,
    }
  }
  return map
})
let progressRefreshToken = 0

async function refreshEpisodeProgress(): Promise<void> {
  const seriesId = currentDetail.value?.series.id || currentCard.value?.id || ''
  if (!seriesId) return
  const token = ++progressRefreshToken
  try {
    const map = await getEpisodeProgressMap(seriesId)
    if (disposed || token !== progressRefreshToken) return
    if ((currentDetail.value?.series.id || currentCard.value?.id || '') !== seriesId) return
    episodeProgress.value = { ...map }
  } catch {
    // 本地观看进度读取失败时选集仍可打开，仅不显示进度条
  }
}

function openEpisodeSheet(): void {
  if (!episodes.value.length) {
    toast('该短剧暂无可播放的分集', 'info')
    return
  }
  commentsOpen.value = false
  extrasOpen.value = false
  episodesOpen.value = true
  void refreshEpisodeProgress()
  syncPlayerControls()
}

function closeEpisodeSheet(): void {
  if (!episodesOpen.value) return
  episodesOpen.value = false
  syncPlayerControls()
  if (props.pageActive && feedVisible.value) void nextTick(() => restoreFeedFocus())
}

function selectEpisodeFromSheet(index: number): void {
  if (index < 0 || index >= episodes.value.length) return
  const same = index === currentEpisodeIndex.value
  closeEpisodeSheet()
  if (same) return
  void switchEpisode(index)
}

function selectEpisodeFromStrip(index: number): void {
  if (index < 0 || index >= episodes.value.length) return
  if (index !== currentEpisodeIndex.value) void switchEpisode(index)
  if (props.pageActive && feedVisible.value) void nextTick(() => restoreFeedFocus())
}

function onDetailMetaWheel(event: WheelEvent): void {
  if (!detailMode.value || !event.deltaY) return
  event.preventDefault()
  if (Date.now() < wheelLockUntil) return
  wheelLockUntil = Date.now() + 420
  stepEpisodeByGesture(event.deltaY > 0 ? 1 : -1)
}

const CONTROL_BUTTONS: VBoxPlayerControlButton[] = [
  'prev',
  'play',
  'next',
  'replay',
  'loop',
  'episodes',
  'danmaku',
  'mini-progress',
  'enhance',
  'quality',
  'rate',
  'volume',
  'fullscreen',
]

function controlButtons(): VBoxPlayerControlButton[] {
  return caps.download ? [...CONTROL_BUTTONS, 'download'] : [...CONTROL_BUTTONS]
}

function openComments(): void {
  episodesOpen.value = false
  extrasOpen.value = false
  infoOpen.value = false
  commentsOpen.value = true
}

function openExtras(tab: 'related' | 'reviews'): void {
  episodesOpen.value = false
  commentsOpen.value = false
  infoOpen.value = false
  extrasTab.value = tab
  extrasOpen.value = true
}

function closeExtras(): void {
  extrasOpen.value = false
}

function openSeriesInfo(): void {
  commentsOpen.value = false
  episodesOpen.value = false
  extrasOpen.value = false
  infoOpen.value = true
  syncPlayerControls()
}

function closeSeriesInfo(): void {
  if (!infoOpen.value) return
  infoOpen.value = false
  syncPlayerControls()
  if (props.pageActive && feedVisible.value) void nextTick(() => restoreFeedFocus())
}

async function toggleFollow(): Promise<void> {
  const detail = currentDetail.value
  if (!detail || followBusy.value) return
  const id = detail.series.id
  const owner = viewerOwner.value
  const remove = isFollowingSeries(followingEntries.value, id)
  followBusy.value = true
  try {
    const list = remove
      ? await unfollowSeries(id, owner)
      : await followSeries(followingInputFromDetail(detail), Date.now(), owner)
    if (disposed) return
    followingEntries.value = list
    toast(remove ? '已取消追更' : '已追更，有新集时会提示', 'success')
    if (!remove) void refreshFollowingState()
  } catch {
    if (!disposed) toast(remove ? '取消追更失败' : '追更失败，请稍后重试', 'error')
  } finally {
    if (!disposed) followBusy.value = false
  }
}

function handleOpenRelated(item: RelatedWorkItem): void {
  extrasOpen.value = false
  if (typeof location === 'undefined') return
  if (item.upcoming) {
    location.hash = `#/search?q=${encodeURIComponent(item.title)}`
  } else {
    location.hash = `#/home?play=${encodeURIComponent(item.id)}`
  }
}

function resumeRecord(record: WatchRecord): void {
  if (!record || typeof location === 'undefined') return
  const parts = [`play=${encodeURIComponent(record.seriesId)}`]
  if (record.episodeId) parts.push(`vid=${encodeURIComponent(record.episodeId)}`)
  const seconds = Math.floor(record.positionMs / 1000)
  if (seconds > 0) parts.push(`start=${seconds}`)
  location.hash = `#/home?${parts.join('&')}`
}

function needLoginFromDrawer(): void {
  toast('请先在“我的”完成登录', 'warning')
  goMine()
}

function controlEpisodes(): Array<{ title: string }> {
  return episodes.value.map((ep, index) => ({
    title: ep.title || `第${ep.index > 0 ? ep.index : index + 1}集`,
  }))
}

function controlQualities(): Array<{ id: string; label: string; detail?: string }> {
  return currentOptions.value.map((option) => {
    const resolution =
      option.Width > 0 && option.Height > 0 ? `${option.Width}×${option.Height}` : ''
    const codec = option.Codec ? option.Codec.toUpperCase() : ''
    return {
      id: option.URL,
      label: option.Quality || (option.Height > 0 ? `${option.Height}P` : '默认'),
      detail: [resolution, codec].filter(Boolean).join(' · ') || undefined,
    }
  })
}

function buildControlsPatch(): VBoxPlayerControlsOptions {
  const ep = currentEpisode.value
  const total = duration.value || ep?.duration || currentOption.value?.Duration || 0
  // 红果接口不提供章节/时间点数据，插件不合成 chapters；高能进度条仅使用本集真实弹幕分布。
  const highlightPoints =
    ep && total > 0
      ? buildHighlightTrack({
          durationSec: total,
          items: danmakuItems.value,
        })
      : []
  return {
    episodes: controlEpisodes(),
    episodesExternal: true,
    activeEpisode: currentEpisodeIndex.value,
    qualities: controlQualities(),
    activeQuality: currentOption.value?.URL || '',
    loop: loopEpisode.value,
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
    downloadState: currentDownloadState.value,
    introSec: introSec.value,
    outroSec: outroSec.value,
    highlightPoints,
    hidden:
      !props.pageActive ||
      !feedVisible.value ||
      commentsOpen.value ||
      episodesOpen.value ||
      extrasOpen.value ||
      infoOpen.value,
    loading: detailLoading.value || episodeLoading.value || playState.value === 'opening',
  }
}

function syncPlayerControls(): void {
  if (!playerControls) return
  void playerControls.update(buildControlsPatch()).catch(() => {})
}

function toggleLoopEpisode(): void {
  loopEpisode.value = !loopEpisode.value
  toast(loopEpisode.value ? '已开启循环播放' : '已关闭循环播放', 'info')
}

function toggleDanmaku(): void {
  danmakuEnabled.value = !danmakuEnabled.value
}

function sendDanmakuFromBar(raw: string): void {
  const text = raw.trim()
  if (!text) {
    toast('请输入弹幕内容', 'warning')
    return
  }
  if (Array.from(text).length > 50) {
    toast('弹幕最多 50 字', 'warning')
    return
  }
  const client = http
  const ep = currentEpisode.value
  const seriesId = currentDetail.value?.series.id || currentCard.value?.id || ''
  if (!client || !ep || !seriesId) {
    toast('当前暂不支持发送弹幕', 'info')
    return
  }
  if (!loggedIn.value) {
    needLoginFromDrawer()
    return
  }
  const offsetMs = Math.max(0, Math.floor(currentTime.value * 1000))
  const durationMs = Math.max(
    0,
    Math.floor((duration.value || currentOption.value?.Duration || ep.duration || 0) * 1000),
  )
  void sendDanmaku(
    client,
    { kind: 'danmaku', seriesId, videoId: ep.vid, text, offsetMs, durationMs },
    Date.now(),
  )
    .then(() => {
      onDanmakuSent({ text, offsetMs })
      toast('弹幕已发送', 'success')
    })
    .catch((failure) => {
      const record = failure as { cooldownMs?: unknown } | null
      const reason =
        record && typeof record.cooldownMs === 'number' && record.cooldownMs > 0
          ? `发送过于频繁，请 ${Math.max(1, Math.round(record.cooldownMs / 1000))} 秒后再试`
          : isAuthExpiredError(failure)
            ? '登录状态已失效，请重新登录'
            : friendlyServiceError(failure, '请稍后重试')
      toast(`发送弹幕失败：${reason}`, 'error')
    })
}

function toggleMiniProgress(): void {
  miniProgressEnabled.value = !miniProgressEnabled.value
}

function setIntroMarker(): void {
  introSec.value = Math.max(0, Math.round(currentTime.value))
  toast(`片头已设为 ${formatClock(introSec.value)}`, 'success')
}

function clearIntroMarker(): void {
  introSec.value = null
  toast('已清除片头标记', 'info')
}

function setOutroMarker(): void {
  outroSec.value = Math.max(0, Math.round(currentTime.value))
  outroFired = false
  toast(`片尾已设为 ${formatClock(outroSec.value)}`, 'success')
}

function clearOutroMarker(): void {
  outroSec.value = null
  outroFired = false
  toast('已清除片尾标记', 'info')
}

function maybeTriggerOutro(): void {
  const outro = outroSec.value
  if (outro === null || outroFired || currentTime.value < outro) return
  outroFired = true
  if (loopEpisode.value) {
    void replayCurrent()
    return
  }
  if (currentEpisodeIndex.value >= 0 && currentEpisodeIndex.value < episodes.value.length - 1) {
    void switchEpisode(currentEpisodeIndex.value + 1, 0)
  }
}

/* ---------------- 下载 ---------------- */

const downloadTasks = ref<VBoxDownloadTask[]>([])
let downloadBusy = false
let downloadSubOff: (() => void) | null = null
const downloadDanmakuCache = new Map<string, VBoxDanmakuItem[]>()

/**
 * 拉取一整集的弹幕（按 30 秒窗口翻页），用于随视频一起保存。
 * 失败时返回空数组，不阻断下载本身。
 */
async function collectEpisodeDanmaku(
  seriesId: string,
  ep: Episode,
): Promise<VBoxDanmakuItem[]> {
  const cached = downloadDanmakuCache.get(ep.vid)
  if (cached) return cached
  const client = http
  if (!client || !caps.crypto || !seriesId) return []
  const durationMs = Math.max(0, Math.floor(Number(ep.duration || 0) * 1000))
  if (!durationMs) return []
  const collected = new Map<string, DanmakuItem>()
  let startMs = 0
  let cursor = ''
  try {
    for (let pageCount = 0; pageCount < 200; pageCount += 1) {
      const page = await loadDanmakuWindow(
        client,
        seriesId,
        ep.vid,
        durationMs,
        startMs,
        cursor,
        Date.now(),
      )
      for (const item of page.items) {
        const key = item.id || `${item.offsetMs}:${item.text}`
        if (!collected.has(key)) collected.set(key, item)
      }
      if (!page.hasMore || page.nextStartMs <= startMs || page.nextStartMs >= durationMs) break
      startMs = page.nextStartMs
      cursor = page.cursor
    }
  } catch {
    // 弹幕接口失败：仍然下载视频，只是没有弹幕边车文件
    return []
  }
  const items: VBoxDanmakuItem[] = Array.from(collected.values())
    .sort((a, b) => a.offsetMs - b.offsetMs)
    .slice(0, 20000)
    .map((item) => ({ timeMs: Math.max(0, Math.floor(item.offsetMs)), text: item.text }))
  downloadDanmakuCache.set(ep.vid, items)
  return items
}

function canUseDownload(): boolean {
  return caps.download && !!vbox?.download && typeof vbox.download.create === 'function'
}

function downloadEpisodeMeta(
  detail: VideoDetail,
  ep: Episode,
  epIndex: number,
): { title: string; seriesTitle: string; episodeTitle: string } {
  const seriesTitle = (detail.series.title || '红果短剧').trim() || '红果短剧'
  const number = ep.index > 0 ? ep.index : epIndex + 1
  const episodeTitle = (ep.title || '').trim() || `第${number}集`
  return {
    title: `${seriesTitle} · ${episodeTitle}`,
    seriesTitle,
    episodeTitle,
  }
}

function upsertDownloadTask(task: VBoxDownloadTask): void {
  downloadTasks.value = [task, ...downloadTasks.value.filter((item) => item.id !== task.id)]
}

async function refreshDownloadTasks(): Promise<void> {
  if (!caps.download || !vbox?.download || typeof vbox.download.list !== 'function') return
  try {
    const tasks = await vbox.download.list()
    if (!disposed) downloadTasks.value = tasks
  } catch {
    // 下载任务列表读取失败不影响播放；事件到达后会继续更新
  }
}

function subscribeDownloads(): void {
  if (
    !caps.download ||
    !vbox?.download ||
    typeof vbox.download.onChange !== 'function' ||
    downloadSubOff
  ) {
    return
  }
  try {
    downloadSubOff = vbox.download.onChange((task) => {
      if (disposed) return
      upsertDownloadTask(task)
    })
  } catch {
    downloadSubOff = null
  }
  void refreshDownloadTasks()
}

function currentEpisodeDownloadTasks(): VBoxDownloadTask[] {
  const detail = currentDetail.value
  const ep = currentEpisode.value
  if (!detail || !ep) return []
  const meta = downloadEpisodeMeta(detail, ep, currentEpisodeIndex.value)
  const url = currentOption.value?.URL || ''
  return downloadTasks.value.filter(
    (task) => task.title === meta.title || (url && task.url === url),
  )
}

function currentEpisodeDownloadTask(): VBoxDownloadTask | null {
  const tasks = currentEpisodeDownloadTasks()
  return (
    tasks.find((task) => task.status === 'downloading' || task.status === 'queued') ||
    tasks.find((task) => task.status === 'paused') ||
    null
  )
}

const currentDownloadState = computed<'idle' | 'downloading' | 'paused'>(() => {
  const tasks = currentEpisodeDownloadTasks()
  if (tasks.some((task) => task.status === 'downloading' || task.status === 'queued')) {
    return 'downloading'
  }
  if (tasks.some((task) => task.status === 'paused')) return 'paused'
  return 'idle'
})

async function pauseCurrentEpisodeDownload(): Promise<void> {
  if (!canUseDownload()) return
  const task = currentEpisodeDownloadTask()
  if (!task || task.status === 'paused') return
  try {
    await vbox!.download.pause(task.id)
    toast('已暂停当前集下载', 'info')
    await refreshDownloadTasks()
  } catch (error) {
    toast(`暂停下载失败：${formatHostError(error)}`, 'error')
  }
}

async function resumeCurrentEpisodeDownload(): Promise<void> {
  if (!canUseDownload()) return
  const task = currentEpisodeDownloadTask()
  if (!task || task.status !== 'paused') return
  try {
    await vbox!.download.resume(task.id)
    toast('已继续当前集下载', 'success')
    await refreshDownloadTasks()
  } catch (error) {
    toast(`继续下载失败：${formatHostError(error)}`, 'error')
  }
}

function downloadEpisodeCover(detail: VideoDetail, ep: Episode): string | undefined {
  const cover = (ep.cover || detail.series.cover || '').trim()
  return cover || undefined
}

async function activeDownloadUrls(): Promise<Set<string>> {
  const host = vbox
  const urls = new Set<string>()
  if (!host?.download) return urls
  const tasks = await host.download.list()
  for (const task of tasks) {
    if (task.status === 'failed' || task.status === 'cancelled') continue
    if (task.url) urls.add(task.url)
  }
  return urls
}

async function addEpisodeDownload(
  detail: VideoDetail,
  ep: Episode,
  epIndex: number,
  option: PlaybackOption,
  existingUrls: Set<string>,
): Promise<'added' | 'exists'> {
  const host = vbox
  if (!host?.download) throw new Error('当前 VBox 不支持下载能力')
  if (!option.URL) throw new Error('未解析到可下载地址')
  if (existingUrls.has(option.URL)) return 'exists'
  const meta = downloadEpisodeMeta(detail, ep, epIndex)
  const danmaku = await collectEpisodeDanmaku(detail.series.id, ep)
  const task = await host.download.create({
    url: option.URL,
    title: meta.title,
    seriesTitle: meta.seriesTitle,
    episodeTitle: meta.episodeTitle,
    cover: downloadEpisodeCover(detail, ep),
    decryptKey: option.Key || undefined,
    danmaku: danmaku.length ? danmaku : undefined,
  })
  upsertDownloadTask(task)
  existingUrls.add(option.URL)
  return 'added'
}

async function downloadCurrentEpisode(): Promise<void> {
  if (!canUseDownload()) {
    toast('当前 VBox 不支持下载能力', 'warning')
    return
  }
  const detail = currentDetail.value
  const ep = currentEpisode.value
  if (!detail || !ep) {
    toast('当前没有可下载的剧集', 'info')
    return
  }
  if (downloadBusy) {
    toast('正在处理下载任务，请稍候', 'info')
    return
  }
  downloadBusy = true
  try {
    const existing = await activeDownloadUrls().catch(() => new Set<string>())
    const options = await getOptions(ep.vid)
    if (disposed) return
    const option = chooseOption(options, currentOption.value?.Quality || preferredQuality.value)
    const result = await addEpisodeDownload(
      detail,
      ep,
      currentEpisodeIndex.value,
      option,
      existing,
    )
    if (result === 'exists') {
      toast('该集已在下载队列中', 'info')
    } else {
      toast(
        `已加入下载队列：${downloadEpisodeMeta(detail, ep, currentEpisodeIndex.value).title}`,
        'success',
      )
    }
  } catch (error) {
    toast(`创建下载失败：${formatHostError(error)}`, 'error')
  } finally {
    downloadBusy = false
  }
}

async function downloadAllEpisodes(): Promise<void> {
  if (!canUseDownload()) {
    toast('当前 VBox 不支持下载能力', 'warning')
    return
  }
  const detail = currentDetail.value
  const list = detail?.episodes || []
  if (!detail || !list.length) {
    toast('暂无可下载的分集', 'info')
    return
  }
  if (downloadBusy) {
    toast('正在处理下载任务，请稍候', 'info')
    return
  }
  downloadBusy = true
  try {
    const existing = await activeDownloadUrls().catch(() => new Set<string>())
    const preferred = currentOption.value?.Quality || preferredQuality.value
    let added = 0
    let exists = 0
    let failed = 0
    toast(`正在解析并加入 ${list.length} 集下载任务…`, 'info')
    for (let i = 0; i < list.length; i += 1) {
      if (disposed) break
      const ep = list[i]
      try {
        if (!ep?.vid) {
          failed += 1
          continue
        }
        const options = await getOptions(ep.vid)
        if (disposed) break
        const option = chooseOption(options, preferred)
        const result = await addEpisodeDownload(detail, ep, i, option, existing)
        if (result === 'exists') exists += 1
        else added += 1
      } catch {
        failed += 1
      }
    }
    if (added > 0) {
      const extras: string[] = []
      if (exists > 0) extras.push(`${exists} 集已在队列`)
      if (failed > 0) extras.push(`${failed} 集失败`)
      toast(
        `已加入 ${added} 集下载任务${extras.length ? `（${extras.join('，')}）` : ''}`,
        failed > 0 ? 'warning' : 'success',
      )
    } else if (exists > 0) {
      toast('所选分集已在下载队列中', 'info')
    } else if (failed > 0) {
      toast(`下载任务创建失败（${failed} 集）`, 'error')
    } else {
      toast('没有可加入下载的分集', 'warning')
    }
  } catch (error) {
    toast(`下载全集失败：${formatHostError(error)}`, 'error')
  } finally {
    downloadBusy = false
  }
}

function onPlayerControlAction(action: VBoxPlayerControlsAction): void {
  switch (action.type) {
    case 'prev':
      playPrevEpisode()
      break
    case 'next':
      playNextEpisode()
      break
    case 'replay':
      void replayCurrent()
      break
    case 'select-episode':
      if (typeof action.index === 'number') selectEpisode(action.index)
      break
    case 'episodes':
      openEpisodeSheet()
      break
    case 'download-current':
      void downloadCurrentEpisode()
      break
    case 'download-all':
      void downloadAllEpisodes()
      break
    case 'download-pause':
      void pauseCurrentEpisodeDownload()
      break
    case 'download-resume':
      void resumeCurrentEpisodeDownload()
      break
    case 'toggle-loop':
      toggleLoopEpisode()
      break
    case 'send-danmaku':
      if (typeof action.text === 'string') sendDanmakuFromBar(action.text)
      break
    case 'toggle-danmaku':
      toggleDanmaku()
      break
    case 'set-danmaku-opacity':
      if (typeof action.value === 'number') {
        danmakuOpacity.value = clampNumber(action.value, 0.1, 1)
      }
      break
    case 'set-danmaku-speed':
      if (typeof action.value === 'number') {
        danmakuSpeed.value = clampNumber(Math.round(action.value), 60, 320)
      }
      break
    case 'set-danmaku-font-size':
      if (typeof action.value === 'number') {
        danmakuFontSize.value = clampNumber(Math.round(action.value), 12, 30)
      }
      break
    case 'set-danmaku-area':
      if (
        action.area === 'quarter' ||
        action.area === 'half' ||
        action.area === 'threeQuarter' ||
        action.area === 'full'
      ) {
        danmakuArea.value = action.area
      }
      break
    case 'set-danmaku-font-family':
      if (
        action.fontFamily === 'default' ||
        action.fontFamily === 'sans' ||
        action.fontFamily === 'serif' ||
        action.fontFamily === 'kai' ||
        action.fontFamily === 'round'
      ) {
        danmakuFontFamily.value = action.fontFamily
      }
      break
    case 'set-danmaku-font-weight':
      if (typeof action.fontWeight === 'number' && Number.isFinite(action.fontWeight)) {
        danmakuFontWeight.value = clampNumber(Math.round(action.fontWeight / 100) * 100, 100, 900)
      }
      break
    case 'set-danmaku-color':
      if (typeof action.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(action.color.trim())) {
        danmakuColor.value = action.color.trim().toLowerCase()
      }
      break
    case 'toggle-mini-progress':
      toggleMiniProgress()
      break
    case 'select-quality': {
      const option = currentOptions.value.find((item) => item.URL === action.qualityId)
      if (option) void changeQuality(option)
      break
    }
    case 'set-intro':
      setIntroMarker()
      break
    case 'clear-intro':
      clearIntroMarker()
      break
    case 'set-outro':
      setOutroMarker()
      break
    case 'clear-outro':
      clearOutroMarker()
      break
    case 'volume':
      if (typeof action.value === 'number') {
        volume.value = Math.max(0, Math.min(100, Math.round(action.value)))
      }
      if (typeof action.muted === 'boolean') muted.value = action.muted
      break
    case 'mute':
      if (typeof action.muted === 'boolean') muted.value = action.muted
      break
    default:
      break
  }
}

function mountPlayerControls(): void {
  if (!caps.controls || !vbox?.player?.controls) return
  const token = ++controlsMountToken
  const buttons = controlButtons()
  void vbox.player.controls
    .mount({ buttons, ...buildControlsPatch() })
    .catch((error) => {
      if (!buttons.includes('download')) throw error
      const record = (error || {}) as { message?: unknown; code?: unknown }
      const text = `${String(record.message || '')} ${String(record.code || '')}`
      // 旧宿主控制条按钮白名单没有 download：降级为不显示下载按钮，保证控制条仍可挂载
      if (!/download|不支持的播放器控制按钮/i.test(text)) throw error
      return vbox.player.controls.mount({ buttons: CONTROL_BUTTONS, ...buildControlsPatch() })
    })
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
      // 宿主未提供控制条能力时保持无控制条；播放与手势切换仍可用。
    })
}

function unmountPlayerControls(): void {
  controlsMountToken += 1
  if (playerControlsOff) {
    try {
      playerControlsOff()
    } catch {
      // Listener already detached.
    }
    playerControlsOff = null
  }
  const handle = playerControls
  playerControls = null
  if (handle) void handle.destroy().catch(() => {})
}

/* ---------------- host danmaku overlay (vbox.danmaku) ---------------- */

function danmakuKeyOf(item: DanmakuItem): string {
  return item.id || `${item.offsetMs}:${item.text}`
}

function toSdkDanmakuItem(item: DanmakuItem): VBoxDanmakuItem {
  return {
    id: danmakuKeyOf(item),
    timeMs: Math.max(0, Math.floor(item.offsetMs)),
    text: item.text,
    mode: 'rtl',
  }
}

function danmakuVisible(): boolean {
  return (
    props.pageActive &&
    danmakuEnabled.value &&
    !commentsOpen.value &&
    !episodesOpen.value &&
    !extrasOpen.value &&
    !infoOpen.value
  )
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function syncDanmakuSettings(): void {
  if (!danmakuHandle) return
  void danmakuHandle
    .update({
      enabled: danmakuVisible(),
      opacity: clampNumber(danmakuOpacity.value, 0.1, 1),
      speed: clampNumber(danmakuSpeed.value, 60, 320),
      fontSize: clampNumber(danmakuFontSize.value, 12, 30),
      area: danmakuArea.value,
      fontFamily: danmakuFontFamily.value,
      fontWeight: clampNumber(danmakuFontWeight.value, 100, 900),
      color: danmakuColor.value,
    })
    .catch(() => {})
}

function syncDanmakuVisibility(): void {
  syncDanmakuSettings()
}

async function loadPreferences(): Promise<void> {
  const storage = vbox?.storage
  if (!storage || typeof storage.get !== 'function') return
  try {
    const raw = await storage.get<Record<string, unknown>>(PREFS_STORAGE_KEY)
    if (!raw || typeof raw !== 'object') return
    if (typeof raw.danmakuEnabled === 'boolean') danmakuEnabled.value = raw.danmakuEnabled
    if (typeof raw.danmakuOpacity === 'number' && Number.isFinite(raw.danmakuOpacity)) {
      danmakuOpacity.value = clampNumber(raw.danmakuOpacity, 0.1, 1)
    }
    if (typeof raw.danmakuSpeed === 'number' && Number.isFinite(raw.danmakuSpeed)) {
      danmakuSpeed.value = clampNumber(Math.round(raw.danmakuSpeed), 60, 320)
    }
    if (typeof raw.danmakuFontSize === 'number' && Number.isFinite(raw.danmakuFontSize)) {
      danmakuFontSize.value = clampNumber(Math.round(raw.danmakuFontSize), 12, 30)
    }
    if (
      raw.danmakuArea === 'quarter' ||
      raw.danmakuArea === 'half' ||
      raw.danmakuArea === 'threeQuarter' ||
      raw.danmakuArea === 'full'
    ) {
      danmakuArea.value = raw.danmakuArea
    } else if (raw.danmakuArea === 'most') {
      danmakuArea.value = 'quarter'
    }
    if (
      raw.danmakuFontFamily === 'default' ||
      raw.danmakuFontFamily === 'sans' ||
      raw.danmakuFontFamily === 'serif' ||
      raw.danmakuFontFamily === 'kai' ||
      raw.danmakuFontFamily === 'round'
    ) {
      danmakuFontFamily.value = raw.danmakuFontFamily
    }
    if (typeof raw.danmakuFontWeight === 'number' && Number.isFinite(raw.danmakuFontWeight)) {
      danmakuFontWeight.value = clampNumber(Math.round(raw.danmakuFontWeight / 100) * 100, 100, 900)
    }
    if (typeof raw.danmakuColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.danmakuColor.trim())) {
      danmakuColor.value = raw.danmakuColor.trim().toLowerCase()
    }
    if (typeof raw.miniProgressEnabled === 'boolean') {
      miniProgressEnabled.value = raw.miniProgressEnabled
    }
  } catch {
    // 读取偏好失败时保持默认值。
  }
}

function scheduleSavePreferences(): void {
  if (prefsSaveTimer) clearTimeout(prefsSaveTimer)
  prefsSaveTimer = setTimeout(() => {
    prefsSaveTimer = null
    void savePreferences()
  }, 180)
}

async function savePreferences(): Promise<void> {
  const storage = vbox?.storage
  if (!storage || typeof storage.set !== 'function') return
  try {
    await storage.set(PREFS_STORAGE_KEY, {
      version: 1,
      danmakuEnabled: danmakuEnabled.value,
      danmakuOpacity: danmakuOpacity.value,
      danmakuSpeed: danmakuSpeed.value,
      danmakuFontSize: danmakuFontSize.value,
      danmakuArea: danmakuArea.value,
      danmakuFontFamily: danmakuFontFamily.value,
      danmakuFontWeight: danmakuFontWeight.value,
      danmakuColor: danmakuColor.value,
      miniProgressEnabled: miniProgressEnabled.value,
    })
  } catch {
    // 偏好保存失败不影响播放。
  }
}

function syncDanmakuItems(items: DanmakuItem[]): void {
  if (!danmakuHandle) return
  const next = items.map(toSdkDanmakuItem)
  const previous = lastSyncedDanmaku
  let append = previous.length > 0 && items.length > previous.length
  if (append) {
    for (let i = 0; i < previous.length; i += 1) {
      if (danmakuKeyOf(previous[i]) !== danmakuKeyOf(items[i])) {
        append = false
        break
      }
    }
  }
  lastSyncedDanmaku = items.slice()
  if (append) {
    const added = next.slice(previous.length)
    if (added.length) void danmakuHandle.addItems(added).catch(() => {})
    return
  }
  void danmakuHandle.setItems(next).catch(() => {})
}

function mountDanmakuOverlay(): void {
  if (!caps.danmaku || !vbox?.danmaku) return
  const token = ++danmakuMountToken
  void vbox.danmaku
    .mount({
      items: danmakuItems.value.map(toSdkDanmakuItem),
      enabled: danmakuVisible(),
      speed: clampNumber(danmakuSpeed.value, 60, 320),
      fontSize: clampNumber(danmakuFontSize.value, 12, 30),
      opacity: clampNumber(danmakuOpacity.value, 0.1, 1),
      area: danmakuArea.value,
      fontFamily: danmakuFontFamily.value,
      fontWeight: clampNumber(danmakuFontWeight.value, 100, 900),
      color: danmakuColor.value,
    })
    .then((handle) => {
      if (disposed || token !== danmakuMountToken) {
        void handle.destroy().catch(() => {})
        return
      }
      danmakuHandle = handle
      lastSyncedDanmaku = []
      syncDanmakuItems(danmakuItems.value)
      syncDanmakuVisibility()
    })
    .catch(() => {
      // 宿主缺少 danmaku 能力时保持无弹幕叠加，不影响播放。
    })
}

function unmountDanmakuOverlay(): void {
  danmakuMountToken += 1
  const handle = danmakuHandle
  danmakuHandle = null
  lastSyncedDanmaku = []
  if (handle) void handle.destroy().catch(() => {})
}

watch(
  danmakuItems,
  (items) => {
    syncDanmakuItems(items)
    // 弹幕分布参与高能进度条曲线计算，弹幕分页到达后同步刷新控制条
    syncPlayerControls()
  },
  { deep: false },
)

watch([danmakuEnabled, commentsOpen, episodesOpen, extrasOpen, infoOpen, () => props.pageActive], () => {
  syncDanmakuSettings()
})

watch(
  [
    danmakuEnabled,
    danmakuOpacity,
    danmakuSpeed,
    danmakuFontSize,
    danmakuArea,
    danmakuFontFamily,
    danmakuFontWeight,
    danmakuColor,
    miniProgressEnabled,
  ],
  () => {
    syncDanmakuSettings()
    syncPlayerControls()
    scheduleSavePreferences()
  },
)

watch(
  () => [
    props.pageActive,
    feedVisible.value,
    currentDetail.value,
    currentEpisodeIndex.value,
    currentOptions.value,
    currentOption.value,
    loopEpisode.value,
    danmakuEnabled.value,
    miniProgressEnabled.value,
    currentDownloadState.value,
    introSec.value,
    outroSec.value,
    commentsOpen.value,
    episodesOpen.value,
    extrasOpen.value,
    infoOpen.value,
    detailLoading.value,
    episodeLoading.value,
    playState.value,
    duration.value,
  ] as const,
  () => syncPlayerControls(),
)

/* ---------------- playback lifecycle ---------------- */

function persistCurrent(): void {
  const detail = currentDetail.value
  const ep = currentEpisode.value
  if (!detail || !ep) return
  const time = currentTime.value
  const total = duration.value || currentOption.value?.Duration || ep.duration || 0
  if (time <= 0) return
  persistWatchRecord(http, detail, currentEpisodeIndex.value, ep.vid, time, total, loggedIn.value)
  episodeProgress.value = {
    ...episodeProgress.value,
    [ep.vid]: {
      positionMs: Math.max(0, Math.floor(time * 1000)),
      durationMs: Math.max(0, Math.floor(total * 1000)),
      updatedAt: Date.now(),
    },
  }
  scheduleContinueRefresh(900)
  scheduleHandoffSave(120)
}

let lastSaveAt = 0
function maybePersistProgress(): void {
  if (!currentDetail.value || !currentEpisode.value) return
  const now = Date.now()
  if (now - lastSaveAt < 8000) return
  lastSaveAt = now
  persistCurrent()
}

function detachHandleOnly(): void {
  rawHandle = null
  const offs = handleOffs
  handleOffs = []
  for (const off of offs) {
    try {
      off()
    } catch {
      // Listener already detached.
    }
  }
}

async function stopHandleOnly(): Promise<void> {
  const handle = rawHandle
  if (handle && pagePauseHandle === handle) {
    pagePauseHandle = null
    pagePausePromise = null
    resumeOnPageReturn = false
  }
  detachHandleOnly()
  if (handle) {
    try {
      await handle.stop()
    } catch {
      // Handle already stopped.
    }
  }
}

/* 进入搜索/我的等子页面时只暂停，不销毁播放句柄；返回首页继续播放 */
let resumeOnPageReturn = false
let pagePauseHandle: VBoxPlaybackHandle | null = null
let pagePausePromise: Promise<void> | null = null

function pauseForPageHide(): void {
  if (props.pageActive) return
  const handle = rawHandle
  if (!handle) return
  const state = playState.value
  if (state !== 'playing' && state !== 'opening') return
  resumeOnPageReturn = true
  if (pagePausePromise && pagePauseHandle === handle) return
  pagePauseHandle = handle
  const request = handle
    .pause()
    .catch(() => {})
    .finally(() => {
      if (pagePausePromise === request) pagePausePromise = null
    })
  pagePausePromise = request
}

function resumeAfterPageReturn(): void {
  if (!props.pageActive) return
  const shouldResume = resumeOnPageReturn
  resumeOnPageReturn = false
  const handle = rawHandle
  if (!shouldResume || !handle) return
  const pending = pagePausePromise
  const resume = () => {
    if (!props.pageActive || rawHandle !== handle) return
    if (playState.value === 'ended' || playState.value === 'error' || playState.value === 'idle') {
      return
    }
    // 若暂停请求刚结束，状态事件可能还没回流，直接恢复播放；否则只在确实暂停时恢复
    if (!pending && playState.value === 'playing') return
    void handle.play().catch(() => {})
  }
  if (pending) void pending.then(resume)
  else resume()
}

async function stopPlayback(clear = true): Promise<void> {
  clearCoverReleaseTimer()
  feedCoverHold.value = false
  if (currentDetail.value && currentEpisode.value) persistCurrent()
  await stopHandleOnly()
  if (clear) {
    currentDetail.value = null
    currentEpisodeIndex.value = -1
    currentOptions.value = []
    currentOption.value = null
    detailLoading.value = false
    episodeLoading.value = false
    playState.value = 'idle'
    playError.value = ''
    currentTime.value = 0
    duration.value = 0
    progressPercent.value = 0
    bufferSpeedBps.value = 0
    resetDanmaku()
  }
}

async function startEpisode(
  epIndex: number,
  startSec: number,
  token: number,
  autoAdvance = false,
): Promise<void> {
  if (token !== playToken) return
  beginCoverHold()
  const detail = currentDetail.value
  const ep = detail?.episodes[epIndex]
  if (!detail || !ep) {
    playState.value = 'error'
    playError.value = '该短剧暂无可播放的分集'
    detailLoading.value = false
    episodeLoading.value = false
    return
  }
  const intro = introSec.value
  const effectiveStart = intro !== null && startSec < intro ? intro : startSec
  currentEpisodeIndex.value = epIndex
  detailLoading.value = false
  const cachedOptions = optionCache.get(ep.vid)
  // 已预解析的剧集直接进入打开播放阶段，不再显示“正在解析播放地址”
  episodeLoading.value = !(cachedOptions && cachedOptions.length) && !autoAdvance
  playError.value = ''
  outroFired = false
  playState.value = 'opening'
  currentTime.value = effectiveStart > 0 ? effectiveStart : 0
  duration.value = ep.duration || 0
  progressPercent.value = 0
  bufferSpeedBps.value = 0
  try {
    const options =
      cachedOptions && cachedOptions.length ? cachedOptions : await getOptions(ep.vid)
    if (token !== playToken) return
    const usingPersistedOptions = cachedOptionVids.has(ep.vid)
    currentOptions.value = options
    const option = chooseOption(options, preferredQuality.value)
    const started = await startPlayback(option, ep, epIndex, effectiveStart, token)
    if (!started && token === playToken && usingPersistedOptions) {
      // 持久化播放地址可能已过期：失效缓存后重新解析一次
      forgetCachedOptions(ep.vid)
      const fresh = await getOptions(ep.vid, true)
      if (token !== playToken || !fresh.length) return
      playError.value = ''
      playState.value = 'opening'
      currentOptions.value = fresh
      const freshOption = chooseOption(fresh, preferredQuality.value)
      await startPlayback(freshOption, ep, epIndex, effectiveStart, token)
    }
  } catch (error) {
    if (token !== playToken) return
    playState.value = 'error'
    playError.value = errorMessage(error, '播放解析失败，请稍后重试')
  } finally {
    if (token === playToken) episodeLoading.value = false
  }
}

const prefetchedMedia = new Set<string>()
const prefetchFailedAt = new Map<string, number>()
const initialOpening = ref(false)
let firstActivationDone = false

/** 缓冲/打开提示延后 2 秒出现，避免缓存命中时一闪而过 */
const BUFFERING_OVERLAY_DELAY_MS = 2000
const showBufferingOverlay = ref(false)
let bufferingOverlayTimer: ReturnType<typeof setTimeout> | null = null
const bufferingPending = computed(
  () => detailLoading.value || episodeLoading.value || playState.value === 'opening',
)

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

watch(playState, (state) => {
  if (state !== 'opening' && state !== 'idle') {
    initialOpening.value = false
  }
  // 邻页媒体预热必须等当前视频真正起播后再做，避免和当前集的下载解密抢带宽
  if (state === 'playing') scheduleNeighborPrefetch()
  else cancelNeighborPrefetch()
  if (!props.pageActive && state === 'playing') pauseForPageHide()
})

function prefetchEpisodeMedia(option: PlaybackOption, title: string): void {
  const host = vbox?.player
  if (!host || typeof host.prefetch !== 'function' || !option.URL) return
  if (prefetchedMedia.has(option.URL)) return
  const failedAt = prefetchFailedAt.get(option.URL) || 0
  if (Date.now() - failedAt < NEXT_PREFETCH_RETRY_MS) return
  if (prefetchedMedia.size > 512) prefetchedMedia.clear()
  prefetchedMedia.add(option.URL)
  const source: VBoxPlaySource = { url: option.URL, title }
  if (option.Key) source.decryptKey = option.Key
  void host
    .prefetch(source)
    .then((started) => {
      if (started) {
        prefetchFailedAt.delete(option.URL)
      } else {
        prefetchedMedia.delete(option.URL)
        prefetchFailedAt.set(option.URL, Date.now())
      }
    })
    .catch(() => {
      prefetchedMedia.delete(option.URL)
      prefetchFailedAt.set(option.URL, Date.now())
    })
}

function prefetchNextEpisode(): void {
  const detail = currentDetail.value
  if (!detail || !autoNext.value || loopEpisode.value) return
  const index = currentEpisodeIndex.value
  if (index < 0 || index >= detail.episodes.length - 1) return
  const next = detail.episodes[index + 1]
  if (!next?.vid) return
  const nextTitle = `${detail.series.title || '红果短剧'} · 第${
    next.index > 0 ? next.index : index + 2
  }集`
  const applyOptions = (options: PlaybackOption[]) => {
    if (disposed || !options.length) return
    prefetchEpisodeMedia(chooseOption(options, preferredQuality.value), nextTitle)
  }
  const cached = optionCache.get(next.vid)
  if (cached && cached.length) {
    applyOptions(cached)
    return
  }
  const pending = optionPending.get(next.vid)
  if (pending) {
    void pending.then(applyOptions).catch(() => {})
    return
  }
  const now = Date.now()
  const lastAttempt = prefetchAttempts.get(next.vid) || 0
  if (now - lastAttempt < NEXT_PREFETCH_RETRY_MS) return
  if (prefetchAttempts.size > 256) prefetchAttempts.clear()
  prefetchAttempts.set(next.vid, now)
  // 预解析地址后真正下载/解密该集媒体到宿主缓存
  void getOptions(next.vid).then(applyOptions).catch(() => {})
}

function maybePrefetchNextEpisode(): void {
  const total = duration.value || currentOption.value?.Duration || 0
  if (total <= 0) return
  const remaining = total - currentTime.value
  if (remaining <= NEXT_PREFETCH_REMAINING_SEC || progressPercent.value >= 90) {
    prefetchNextEpisode()
  }
}

function attachHandleEvents(handle: VBoxPlaybackHandle, option: PlaybackOption, token: number): void {
  let endedOnce = false
  const offs: Array<() => void> = []
  offs.push(
    handle.on('state', (state) => {
      if (token !== playToken || rawHandle !== handle) return
      playState.value = state
      if (state !== 'playing' && state !== 'opening') bufferSpeedBps.value = 0
      if (state === 'paused') persistCurrent()
      if (state === 'playing' && playError.value) playError.value = ''
      if (state === 'playing') scheduleCoverRelease(COVER_MIN_HOLD_MS, token)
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
      else if (!duration.value && option.Duration > 0) duration.value = option.Duration
      const total = duration.value || option.Duration || 0
      progressPercent.value =
        typeof progress.percent === 'number'
          ? Math.max(0, Math.min(100, progress.percent))
          : total > 0
            ? Math.max(0, Math.min(100, (currentTime.value / total) * 100))
            : 0
      maybePersistProgress()
      maybeSaveHandoffProgress()
      maybePrefetchNextEpisode()
      maybeLoadNextDanmaku()
      maybeTriggerOutro()
    }),
  )
  offs.push(
    handle.on('ended', () => {
      if (token !== playToken || rawHandle !== handle || endedOnce) return
      endedOnce = true
      playState.value = 'ended'
      progressPercent.value = 100
      persistCurrent()
      if (loopEpisode.value) {
        void replayCurrent()
      } else if (autoNext.value && currentEpisodeIndex.value < episodes.value.length - 1) {
        void switchEpisode(currentEpisodeIndex.value + 1, 0, true)
      } else if (currentEpisodeIndex.value >= episodes.value.length - 1) {
        toast('最后一集已播完，上下滑动切换短剧', 'info')
      }
    }),
  )
  offs.push(
    handle.on('error', (failure) => {
      if (token !== playToken || rawHandle !== handle) return
      const current = currentEpisode.value
      if (current && cachedOptionVids.has(current.vid)) {
        // 缓存的播放地址失效时自动用最新解析结果重试一次
        const retryIndex = currentEpisodeIndex.value
        const retryStart = Math.max(0, currentTime.value)
        const retryToken = ++playToken
        forgetCachedOptions(current.vid)
        void stopHandleOnly().finally(() => {
          if (disposed || retryToken !== playToken) return
          void startEpisode(retryIndex, retryStart, retryToken)
        })
        return
      }
      playState.value = 'error'
      playError.value = failure?.message || '播放器播放失败，请稍后重试'
    }),
  )
  handleOffs = offs
}

async function startPlayback(
  option: PlaybackOption,
  ep: Episode,
  epIndex: number,
  startSec: number,
  token: number,
): Promise<boolean> {
  const host = vbox
  const card = currentCard.value
  const detail = currentDetail.value
  if (!host || !card || !detail) return false
  if (!caps.player) {
    throw new Error('当前 VBox 不支持播放器能力')
  }
  beginCoverHold()
  await nextTick()
  if (token !== playToken) return false
  const screen = screenEl.value
  // 宿主没有 player.controls 时退回覆盖层播放，使用宿主播放器自带的原版控制条。
  const useEmbed = caps.embed && caps.controls && !!screen
  const source: VBoxPlaySource = {
    url: option.URL,
    title: `${detail.series.title || '红果短剧'} · 第${ep.index > 0 ? ep.index : epIndex + 1}集`,
  }
  if (option.Key) source.decryptKey = option.Key
  if (startSec > 0) source.startSec = startSec
  const options: VBoxPlayOptions = {
    muted: muted.value,
    volume: volume.value,
    fit: 'contain',
  }
  if (useEmbed && screen) options.element = screen
  let handle: VBoxPlaybackHandle
  try {
    handle = await host.player.play(source, options)
  } catch (error) {
    if (token === playToken) {
      playState.value = 'error'
      playError.value = friendlyServiceError(error, '启动播放失败，请稍后重试')
    }
    return false
  }
  if (token !== playToken || !feedVisible.value) {
    try {
      await handle.stop()
    } catch {
      // Stale handle already stopped.
    }
    return false
  }
  rawHandle = handle
  currentOption.value = option
  playState.value = handle.state || 'opening'
  currentTime.value = startSec > 0 ? startSec : 0
  duration.value = option.Duration || ep.duration || 0
  progressPercent.value =
    duration.value > 0 ? Math.max(0, Math.min(100, (currentTime.value / duration.value) * 100)) : 0
  lastSaveAt = Date.now()
  attachHandleEvents(handle, option, token)
  if (playState.value === 'playing') scheduleCoverRelease(COVER_MIN_HOLD_MS, token)
  if (!props.pageActive) pauseForPageHide()
  startDanmakuFor(ep, option.Duration || ep.duration || 0)
  return true
}

let neighborPrefetchTimer: ReturnType<typeof setTimeout> | null = null

/** 当前集稳定起播后再预热下一个推荐，避免抢占当前集打开所需的下载带宽 */
const NEIGHBOR_PREFETCH_DELAY_MS = 3500

function cancelNeighborPrefetch(): void {
  if (neighborPrefetchTimer) {
    clearTimeout(neighborPrefetchTimer)
    neighborPrefetchTimer = null
  }
}

function scheduleNeighborPrefetch(): void {
  cancelNeighborPrefetch()
  neighborPrefetchTimer = setTimeout(() => {
    neighborPrefetchTimer = null
    if (disposed || !feedVisible.value || playState.value !== 'playing') return
    const queue = displayQueue.value
    // 只预热下一个推荐短片，避免同时下载多集把当前集拖慢并挤占缓存
    const card = queue[displayIndex.value + 1]
    if (!card) return
    void (async () => {
      if (disposed) return
      if (detailCache.has(card.id)) {
        await warmNeighborEpisode(card.id, detailCache.get(card.id)!)
        return
      }
      try {
        const detail = await getDetail(card.id)
        if (disposed) return
        await warmNeighborEpisode(card.id, detail)
      } catch {
        // 邻页预热失败不影响当前播放
      }
    })()
  }, NEIGHBOR_PREFETCH_DELAY_MS)
}

async function warmNeighborEpisode(_cardId: string, detail: VideoDetail): Promise<void> {
  const episode = detail.episodes[0]
  if (!episode?.vid) return
  try {
    const options = await getOptions(episode.vid)
    if (disposed || !options.length) return
    prefetchEpisodeMedia(
      chooseOption(options, preferredQuality.value),
      `${detail.series.title || '红果短剧'} · 第${episode.index > 0 ? episode.index : 1}集`,
    )
  } catch {
    // 预热失败时真正切到该短剧仍会重新解析
  }
}

async function activateSlide(cardId: string): Promise<void> {
  const card = currentCard.value
  if (!card || card.id !== cardId || !feedVisible.value) return
  const token = ++playToken
  beginCoverHold()
  await stopHandleOnly()
  if (token !== playToken) return
  detailLoading.value = true
  episodeLoading.value = false
  playError.value = ''
  playState.value = 'opening'
  initialOpening.value = !firstActivationDone
  firstActivationDone = true
  currentDetail.value = null
  currentEpisodeIndex.value = -1
  currentOptions.value = []
  currentOption.value = null
  currentTime.value = 0
  duration.value = 0
  progressPercent.value = 0
  bufferSpeedBps.value = 0
  episodeProgress.value = {}
  introSec.value = null
  outroSec.value = null
  outroFired = false
  prefetchAttempts.clear()
  resetDanmaku()
  try {
    if (!http || !caps.crypto || !resolver) {
      throw new Error('当前 VBox 缺少网络或加密原语能力（net / crypto），无法解析播放地址')
    }
    const detail = await getDetail(card.id)
    if (disposed || token !== playToken || !feedVisible.value) return
    if (activeTab.value === '16' && http) {
      void reportFeedImpression(http, card, Date.now())
    }
    applyDetailToCard(card, detail)
    currentDetail.value = detail
    void refreshEpisodeProgress()
    let epIndex = 0
    let startSec = 0
    const direct = pendingDirect && pendingDirect.id === card.id ? pendingDirect : null
    if (direct) {
      pendingDirect = null
      if (direct.vid) {
        const found = detail.episodes.findIndex((episode) => episode.vid === direct.vid)
        if (found >= 0) epIndex = found
      }
      startSec = Math.max(0, direct.startSec)
    } else {
      const point = await resolveResumePoint(http, card.id, loggedIn.value)
      if (disposed || token !== playToken) return
      const picked = pickResumeEpisode(detail, point)
      epIndex = picked.index
      startSec = picked.startSec
    }
    await startEpisode(epIndex, startSec, token)
  } catch (error) {
    if (disposed || token !== playToken) return
    detailLoading.value = false
    episodeLoading.value = false
    playState.value = 'error'
    playError.value = errorMessage(error, '加载短剧播放地址失败，请稍后重试')
  }
}

async function retryCurrent(): Promise<void> {
  const card = currentCard.value
  if (!card || !feedVisible.value) return
  detailCache.delete(card.id)
  detailPending.delete(card.id)
  prefetchAttempts.clear()
  await invalidateCachedDetail(card.id)
  const episodes = currentDetail.value?.episodes || []
  await Promise.all(
    episodes.map((ep) => {
      forgetCachedOptions(ep.vid)
      return invalidateCachedOptions(ep.vid)
    }),
  )
  await activateSlide(card.id)
}

async function switchEpisode(index: number, startSec = 0, autoAdvance = false): Promise<void> {
  const detail = currentDetail.value
  if (!detail || index < 0 || index >= detail.episodes.length) return
  if (index === currentEpisodeIndex.value && rawHandle && startSec === 0) return
  initialOpening.value = false
  if (currentEpisode.value) persistCurrent()
  const token = ++playToken
  beginCoverHold()
  // 只解绑旧句柄监听，不调用 stop：宿主的嵌入表面会复用同一个 mpv 实例
  // 直接替换媒体，自动切集时不会先收起视频洞再重新打开。
  detachHandleOnly()
  if (token !== playToken) return
  await startEpisode(index, startSec, token, autoAdvance)
}

function playPrevEpisode(): void {
  if (currentEpisodeIndex.value > 0) void switchEpisode(currentEpisodeIndex.value - 1)
  else toast('已经是第一集', 'info')
}

function playNextEpisode(): void {
  if (currentEpisodeIndex.value >= 0 && currentEpisodeIndex.value < episodes.value.length - 1) {
    void switchEpisode(currentEpisodeIndex.value + 1)
  } else toast('已经是最后一集', 'info')
}

async function togglePlayback(): Promise<void> {
  if (!rawHandle) {
    if (currentDetail.value?.episodes.length) {
      initialOpening.value = false
      const token = ++playToken
      await startEpisode(Math.max(0, currentEpisodeIndex.value), 0, token)
    }
    return
  }
  try {
    if (rawHandle.state === 'paused') await rawHandle.play()
    else if (rawHandle.state === 'playing') await rawHandle.pause()
    else await rawHandle.play()
  } catch (error) {
    toast(`播放控制失败：${friendlyServiceError(error, '请稍后重试')}`, 'error')
  }
}

async function replayCurrent(): Promise<void> {
  const detail = currentDetail.value
  if (!detail?.episodes.length) return
  const index = Math.max(0, currentEpisodeIndex.value)
  initialOpening.value = false
  persistCurrent()
  const token = ++playToken
  beginCoverHold()
  await stopHandleOnly()
  if (token !== playToken) return
  outroFired = false
  await startEpisode(index, 0, token)
}

async function changeQuality(option: PlaybackOption): Promise<void> {
  const ep = currentEpisode.value
  if (!ep) return
  if (currentOption.value?.URL === option.URL) return
  preferredQuality.value = option.Quality || ''
  initialOpening.value = false
  const time = currentTime.value
  persistCurrent()
  const token = ++playToken
  beginCoverHold()
  await stopHandleOnly()
  if (token !== playToken) return
  currentOption.value = option
  await startPlayback(option, ep, currentEpisodeIndex.value, time, token)
}


function selectEpisode(index: number): void {
  void switchEpisode(index)
}

/* ---------------- episode detail mode ---------------- */

const detailBounce = ref<-1 | 0 | 1>(0)
let detailBounceTimer: ReturnType<typeof setTimeout> | null = null
let detailStepGuardUntil = 0
const DETAIL_STEP_GUARD_MS = 380

function bumpDetailEdge(direction: 1 | -1): void {
  if (detailBounceTimer) {
    clearTimeout(detailBounceTimer)
    detailBounceTimer = null
  }
  detailBounce.value = 0
  void nextTick(() => {
    if (disposed) return
    detailBounce.value = direction
    detailBounceTimer = setTimeout(() => {
      detailBounceTimer = null
      detailBounce.value = 0
    }, 240)
  })
}

/** 详情模式上下手势：只切当前短剧的上一集/下一集，边界回弹并提示，不切别的剧。 */
function stepEpisodeByGesture(direction: 1 | -1): boolean {
  if (!detailMode.value || !episodes.value.length) return false
  const index = currentEpisodeIndex.value
  if (index < 0) return false
  if (direction > 0) {
    if (index >= episodes.value.length - 1) {
      bumpDetailEdge(1)
      toast('已经是最后一集', 'info')
      return false
    }
  } else {
    if (index <= 0) {
      bumpDetailEdge(-1)
      toast('已经是第一集', 'info')
      return false
    }
  }
  const now = Date.now()
  if (now < detailStepGuardUntil) return false
  detailStepGuardUntil = now + DETAIL_STEP_GUARD_MS
  wheelLockUntil = Math.max(wheelLockUntil, now + DETAIL_STEP_GUARD_MS)
  void switchEpisode(index + direction)
  return true
}

function enterDetailMode(): void {
  if (detailMode.value) return
  if (!episodes.value.length) {
    toast('分集信息加载中，请稍后再试', 'info')
    return
  }
  detailMode.value = true
  closeEpisodeSheet()
  clearCoverReleaseTimer()
  feedCoverHold.value = false
  wheelLockUntil = Date.now() + 280
  detailStepGuardUntil = Date.now() + 280
  void refreshEpisodeProgress()
  if (props.pageActive && feedVisible.value) void nextTick(() => restoreFeedFocus())
}

function exitDetailMode(): void {
  if (!detailMode.value) return
  detailMode.value = false
  if (detailBounceTimer) {
    clearTimeout(detailBounceTimer)
    detailBounceTimer = null
  }
  detailBounce.value = 0
  wheelLockUntil = Date.now() + 320
  void nextTick(() => restoreFeedFocus())
}

function toggleDetailMode(): void {
  if (detailMode.value) exitDetailMode()
  else enterDetailMode()
}

watch(
  () => currentCard.value?.id || '',
  () => {
    if (detailMode.value) exitDetailMode()
    if (episodesOpen.value || extrasOpen.value || infoOpen.value) {
      episodesOpen.value = false
      extrasOpen.value = false
      infoOpen.value = false
      syncPlayerControls()
    }
    detailStepGuardUntil = 0
    episodeProgress.value = {}
  },
)

watch(feedVisible, (visible) => {
  if (visible) return
  if (detailMode.value) exitDetailMode()
  if (episodesOpen.value || extrasOpen.value || infoOpen.value) {
    episodesOpen.value = false
    extrasOpen.value = false
    infoOpen.value = false
    syncPlayerControls()
  }
})

watch(
  () => props.pageActive,
  (active) => {
    if (active) return
    if (episodesOpen.value || extrasOpen.value || infoOpen.value) {
      episodesOpen.value = false
      extrasOpen.value = false
      infoOpen.value = false
      syncPlayerControls()
    }
  },
)

/* ---------------- vertical swipe feed ---------------- */

const feedScrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)
const feedViewport = ref<HTMLElement | null>(null)
const screenEl = ref<HTMLElement | null>(null)
let scrollTimer: ReturnType<typeof setTimeout> | null = null
let feedSnapTimer: ReturnType<typeof setTimeout> | null = null
let feedSmoothScrollTarget = -1
let feedSmoothScrollUntil = 0
let wheelLockUntil = 0
let dragging = false
let dragStartY = 0
let dragStartScroll = 0
let dragPointerId = -1
let dragMoved = false
let suppressFeedClickUntil = 0
const DRAG_CLICK_THRESHOLD_PX = 6

function feedWrap(): HTMLElement | null {
  return feedScrollRef.value?.wrapRef ?? null
}

function clearFeedScrollTimer(): void {
  if (scrollTimer) {
    clearTimeout(scrollTimer)
    scrollTimer = null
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
  const viewport = feedWrap()
  if (!viewport) return
  const queue = displayQueue.value
  if (!queue.length) return
  const height = viewport.clientHeight
  if (height <= 0) return
  const clamped = Math.max(0, Math.min(queue.length - 1, index))
  const top = clamped * height
  if (smooth) {
    feedSmoothScrollTarget = clamped
    feedSmoothScrollUntil = Date.now() + 700
    markFeedSnapping(viewport)
  } else if (feedSmoothScrollTarget === clamped || Date.now() >= feedSmoothScrollUntil) {
    feedSmoothScrollTarget = -1
  }
  if (Math.abs(viewport.scrollTop - top) <= 1) return
  viewport.scrollTo({
    top,
    behavior: smooth ? 'smooth' : 'auto',
  })
}

function setSlideIndex(index: number): void {
  const clamped = Math.max(0, Math.min(Math.max(0, displayQueue.value.length - 1), index))
  if (activeTab.value === '16') recommendIndex.value = clamped
  else categoryIndex.value = clamped
}

function syncSlideFromScroll(forcedIndex?: number): void {
  if (disposed || dragging || !feedVisible.value || detailMode.value) return
  const viewport = feedWrap()
  const queue = displayQueue.value
  if (!viewport || !queue.length) return
  const height = Math.max(1, viewport.clientHeight)
  const raw = forcedIndex === undefined ? Math.round(viewport.scrollTop / height) : forcedIndex
  const clamped = Math.max(0, Math.min(queue.length - 1, raw))
  if (clamped >= queue.length - 2) void loadMore(activeTab.value)
  if (clamped !== displayIndex.value) {
    setSlideIndex(clamped)
  } else if (feedCoverHold.value && playState.value !== 'opening') {
    // 回到原页：当前句柄一直在播放，封面保持约 100ms 后直接揭幕，不重新打开视频。
    scheduleCoverRelease(COVER_MIN_HOLD_MS)
  }
}

function goToSlide(index: number): void {
  const queue = displayQueue.value
  if (!queue.length || detailMode.value) return
  const target = Math.max(0, Math.min(queue.length - 1, index))
  wheelLockUntil = Date.now() + 460
  if (target >= queue.length - 2) void loadMore(activeTab.value)
  if (target === displayIndex.value) return
  beginCoverHold()
  scrollToSlide(target, true)
}

function onFeedScroll(): void {
  if (detailMode.value) return
  beginCoverHold()
  clearFeedScrollTimer()
  scrollTimer = setTimeout(() => {
    scrollTimer = null
    syncSlideFromScroll()
  }, 140)
}

function onFeedWheel(event: WheelEvent): void {
  if (extrasOpen.value || infoOpen.value) return
  if (!feedVisible.value || !event.deltaY) return
  event.preventDefault()
  if (Date.now() < wheelLockUntil) return
  if (detailMode.value) {
    wheelLockUntil = Date.now() + 420
    stepEpisodeByGesture(event.deltaY > 0 ? 1 : -1)
    return
  }
  const queue = displayQueue.value
  if (!queue.length) return
  const direction = event.deltaY > 0 ? 1 : -1
  const target = Math.max(0, Math.min(queue.length - 1, displayIndex.value + direction))
  if (target === displayIndex.value) {
    if (direction > 0) void loadMore(activeTab.value)
    return
  }
  goToSlide(target)
}

function onFeedKeydown(event: KeyboardEvent): void {
  if (extrasOpen.value || infoOpen.value) return
  if (!feedVisible.value) return
  if (detailMode.value) {
    if (event.key === 'ArrowDown' || event.key === 'PageDown') {
      event.preventDefault()
      if (!event.repeat) stepEpisodeByGesture(1)
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'PageUp') {
      event.preventDefault()
      if (!event.repeat) stepEpisodeByGesture(-1)
      return
    }
    if (event.key === ' ') {
      event.preventDefault()
      void togglePlayback()
      return
    }
    if (event.key === 'Escape' && !episodesOpen.value) {
      event.preventDefault()
      exitDetailMode()
    }
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault()
    goToSlide(displayIndex.value + 1)
  } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault()
    goToSlide(displayIndex.value - 1)
  } else if (event.key === ' ') {
    event.preventDefault()
    void togglePlayback()
  }
}

function onFeedPointerDown(event: PointerEvent): void {
  if (!feedVisible.value || detailMode.value) return
  if (event.pointerType !== 'mouse' || event.button !== 0) return
  if (isInteractiveFeedTarget(event.target)) return
  const viewport = feedWrap()
  const content = feedViewport.value
  if (!viewport || !content) return
  clearFeedScrollTimer()
  clearFeedSnapTimer()
  viewport.classList.remove('is-snapping')
  dragging = true
  dragMoved = false
  dragStartY = event.clientY
  dragStartScroll = viewport.scrollTop
  dragPointerId = event.pointerId
  viewport.classList.add('is-dragging')
  content.classList.add('is-dragging')
  try {
    content.setPointerCapture(event.pointerId)
  } catch {
    // Pointer capture unavailable.
  }
}

function onFeedPointerMove(event: PointerEvent): void {
  if (detailMode.value || !dragging || event.pointerId !== dragPointerId) return
  const viewport = feedWrap()
  if (!viewport) return
  const deltaY = event.clientY - dragStartY
  beginCoverHold()
  if (Math.abs(deltaY) > DRAG_CLICK_THRESHOLD_PX) dragMoved = true
  viewport.scrollTop = dragStartScroll - deltaY
}

function snapFeedAfterDrag(index: number, wrap: HTMLElement, fromScrollTop: number): void {
  const queue = displayQueue.value
  if (!queue.length) return
  const clamped = Math.max(0, Math.min(queue.length - 1, index))
  const height = Math.max(1, wrap.clientHeight)
  const top = clamped * height
  const alreadyThere = Math.abs(fromScrollTop - top) <= 1
  const sameItem = clamped === displayIndex.value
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
    if (dragging) return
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

function onFeedPointerUp(event?: PointerEvent): void {
  if (!dragging) return
  const viewport = feedWrap()
  const content = feedViewport.value
  const wasDrag = dragMoved
  // 必须在移除 is-dragging 之前记录滚动位置：否则 scroll-snap 会先瞬间吸回。
  const fromScrollTop = viewport ? viewport.scrollTop : 0
  const queue = displayQueue.value
  const willSnap = wasDrag && !!viewport && queue.length > 0
  if (willSnap && viewport) markFeedSnapping(viewport)
  dragging = false
  dragMoved = false
  if (wasDrag) suppressFeedClickUntil = Date.now() + 260
  content?.classList.remove('is-dragging')
  viewport?.classList.remove('is-dragging')
  try {
    content?.releasePointerCapture(event?.pointerId ?? dragPointerId)
  } catch {
    // No capture to release.
  }
  dragPointerId = -1
  if (!viewport || !wasDrag || !willSnap) return
  const height = Math.max(1, viewport.clientHeight)
  const index = Math.max(0, Math.min(queue.length - 1, Math.round(fromScrollTop / height)))
  snapFeedAfterDrag(index, viewport, fromScrollTop)
}

function isInteractiveFeedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest(
    'button, a, input, textarea, select, label, [role="button"], [role="slider"], [data-feed-click="ignore"]',
  )
}

/** 点击视频区域切换暂停/继续；拖拽滚动后的 click 不触发。 */
function onFeedClick(event: MouseEvent): void {
  if (
    !feedVisible.value ||
    !props.pageActive ||
    commentsOpen.value ||
    episodesOpen.value ||
    extrasOpen.value ||
    infoOpen.value
  ) {
    return
  }
  if (event.button !== 0) return
  if (Date.now() < suppressFeedClickUntil) return
  if (isInteractiveFeedTarget(event.target)) return
  void togglePlayback()
}

/* ---------------- watchers / lifecycle ---------------- */

/** 恢复播放区焦点；切到对齐索引时跳过正在进行的平滑滚动，避免打断切页动画。 */
function restoreFeedFocus(alignSlide = false): void {
  const viewport = feedWrap()
  if (alignSlide && viewport) {
    const targetIndex = displayIndex.value
    const smoothScrolling =
      targetIndex === feedSmoothScrollTarget && Date.now() < feedSmoothScrollUntil
    if (!smoothScrolling && Math.abs(viewport.scrollTop - targetIndex * viewport.clientHeight) > 2) {
      scrollToSlide(targetIndex, false)
    }
  }
  const content = feedViewport.value
  if (content) {
    try {
      content.focus({ preventScroll: true })
    } catch {
      content.focus()
    }
  }
}

  watch(
    () => [feedVisible.value, activeTab.value, currentCard.value?.id || ''] as const,
    ([visible, , id]) => {
      if (!props.pageActive) return
      if (applyingHandoff) return
      if (!visible) {
        void stopPlayback(false)
        return
      }
      if (!id) return
      void nextTick(() => {
        restoreFeedFocus(true)
        void activateSlide(id)
      })
    },
  )

watch(
  () => props.pageActive,
  (active) => {
    if (!active) {
      pauseForPageHide()
      return
    }
    const directId = props.playId
    const switchingDirect =
      !!directId &&
      (directId !== currentCard.value?.id ||
        (!!currentDetail.value && currentDetail.value.series.id !== directId))
    if (switchingDirect) resumeOnPageReturn = false
    else resumeAfterPageReturn()
    if (!feedVisible.value) return
    const id = currentCard.value?.id || ''
    if (!id) return
    // 返回首页时保留仍在进行的播放现场；只在隐藏期间从未激活过当前卡片时补一次激活
    if (
      rawHandle ||
      currentDetail.value ||
      detailLoading.value ||
      episodeLoading.value ||
      playState.value === 'opening' ||
      playState.value === 'error'
    ) {
      void nextTick(restoreFeedFocus)
      return
    }
    void nextTick(() => {
      restoreFeedFocus(true)
      void activateSlide(id)
    })
  },
)

watch(
  activeTab,
  (tab) => {
    ensureTabLoaded(tab)
    if (tab !== '16' && categoryPlaying.value) categoryPlaying.value = false
    schedulePersistFeedState()
  },
)

watch(recommendIndex, () => {
  if (activeTab.value === '16') schedulePersistFeedState()
})

watch(continueOpen, (open) => {
  bindContinueActivity(open)
  if (open) scheduleContinueHide()
  else clearContinueHideTimer()
})

watch(hasContinueRecords, (has) => {
  if (!has) hideContinueBar()
})

watch(
  () => props.pageActive,
  (active) => {
    if (active) {
      void refreshFollowingState()
      void refreshContinueWatching()
      maybeAutoShowContinue()
    } else {
      hideContinueBar()
    }
  },
)

watch(
  () => currentDetail.value?.series.id || '',
  () => {
    if (extrasOpen.value) extrasOpen.value = false
    if (infoOpen.value) infoOpen.value = false
  },
)

watch(
  () => props.playId,
  (nextId, oldId) => {
    if (nextId && nextId !== oldId) {
      // 从搜索/我的点回当前正在播放的同一部剧：保持现场，不重新起播
      if (
        nextId === currentCard.value?.id &&
        currentDetail.value?.series.id === nextId &&
        rawHandle
      ) {
        pendingDirect = null
        return
      }
      resumeOnPageReturn = false
      pagePausePromise = null
      pagePauseHandle = null
      const card = placeholderCard(nextId)
      tabStates['16'].items = mergeUnique([card], tabStates['16'].items)
      recommendIndex.value = 0
      activeTab.value = '16'
      pendingDirect = {
        id: nextId,
        vid: props.playVid || '',
        startSec: Math.max(0, Math.floor(Number(props.playStart) || 0)),
      }
    }
  },
)

/* ---------------- popup window handoff (same plugin storage) ---------------- */

const HANDOFF_STORAGE_KEY = 'hongguo.handoff.v1'
const HANDOFF_MAX_AGE_MS = 180_000

interface HandoffSnapshot {
  version: number
  savedAt: number
  activeTab: FeedTab
  categoryPlaying: boolean
  recommendIndex: number
  tabItems: FeedCard[]
  tabRequest: FeedRequestState | null
  tabHasMore: boolean
  tabPages: number
  categoryQueue: FeedCard[]
  categoryIndex: number
  cardId: string
  detail: VideoDetail | null
  episodeIndex: number
  timeSec: number
  durationSec: number
  detailMode: boolean
}

let applyingHandoff = false
let handoffSaveTimer: ReturnType<typeof setTimeout> | null = null
let handoffSaving = false
let handoffLastSaveAt = 0

function buildHandoffSnapshot(): HandoffSnapshot | null {
  const card = currentCard.value
  const detail = currentDetail.value
  if (!card || !detail || currentEpisodeIndex.value < 0 || !detail.episodes.length) return null
  const state16 = tabStates['16']
  return {
    version: 1,
    savedAt: Date.now(),
    activeTab: activeTab.value,
    categoryPlaying: categoryPlaying.value,
    recommendIndex: recommendIndex.value,
    tabItems: state16.items.map((item) => ({ ...item })),
    tabRequest: state16.request
      ? {
          ...state16.request,
          flow: state16.request.flow ? { ...state16.request.flow } : null,
          filterIds: [...state16.request.filterIds],
        }
      : null,
    tabHasMore: state16.hasMore,
    tabPages: state16.pages,
    categoryQueue: categoryQueue.value.map((item) => ({ ...item })),
    categoryIndex: categoryIndex.value,
    cardId: card.id,
    detail: JSON.parse(JSON.stringify(detail)) as VideoDetail,
    episodeIndex: currentEpisodeIndex.value,
    timeSec: Math.max(0, currentTime.value),
    durationSec: Math.max(0, duration.value || currentOption.value?.Duration || 0),
    detailMode: detailMode.value,
  }
}

async function saveHandoffNow(): Promise<void> {
  const storage = vbox?.storage
  if (
    !storage ||
    typeof storage.set !== 'function' ||
    handoffSaving ||
    disposed ||
    applyingHandoff
  ) {
    return
  }
  const snapshot = buildHandoffSnapshot()
  if (!snapshot) return
  handoffSaving = true
  handoffLastSaveAt = Date.now()
  try {
    await storage.set(HANDOFF_STORAGE_KEY, JSON.parse(JSON.stringify(snapshot)))
  } catch {
    // 状态接力只是增强；存储失败不影响正常播放
  } finally {
    handoffSaving = false
  }
}

function scheduleHandoffSave(delay = 300): void {
  if (handoffSaveTimer) clearTimeout(handoffSaveTimer)
  handoffSaveTimer = setTimeout(() => {
    handoffSaveTimer = null
    if (!disposed) void saveHandoffNow()
  }, delay)
}

function maybeSaveHandoffProgress(): void {
  if (handoffSaving || applyingHandoff) return
  if (Date.now() - handoffLastSaveAt < 1000) return
  void saveHandoffNow()
}

function parseHandoffSnapshot(raw: unknown): HandoffSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (row.version !== 1) return null
  const savedAt = Number(row.savedAt) || 0
  const now = Date.now()
  if (!savedAt || savedAt > now + 5000 || now - savedAt > HANDOFF_MAX_AGE_MS) return null
  const detail = row.detail as VideoDetail | null
  if (!detail || typeof detail !== 'object' || !detail.series?.id || !Array.isArray(detail.episodes)) {
    return null
  }
  if (!detail.episodes.length) return null
  const episodeIndex = Math.floor(Number(row.episodeIndex))
  if (!Number.isFinite(episodeIndex) || episodeIndex < 0 || episodeIndex >= detail.episodes.length) {
    return null
  }
  const rawTab = row.activeTab
  const activeTabValue: FeedTab =
    rawTab === '16' || rawTab === '39' || rawTab === '36' || rawTab === 'ai' ? rawTab : '16'
  const parseCards = (value: unknown): FeedCard[] =>
    Array.isArray(value)
      ? value.map(normalizeStoredCard).filter((item): item is FeedCard => !!item)
      : []
  const tabItems = parseCards(row.tabItems)
  const categoryQueue = parseCards(row.categoryQueue)
  const queue = activeTabValue === '16' ? tabItems : categoryQueue
  if (!queue.length) return null
  const cardId = typeof row.cardId === 'string' ? row.cardId : ''
  const detailCardId = String(detail.series.id || '')
  if (cardId && detailCardId && cardId !== detailCardId) return null
  let index =
    activeTabValue === '16'
      ? Math.floor(Number(row.recommendIndex))
      : Math.floor(Number(row.categoryIndex))
  if (!Number.isFinite(index)) index = 0
  index = Math.max(0, Math.min(queue.length - 1, index))
  if (detailCardId && queue[index]?.id !== detailCardId) {
    const found = queue.findIndex((item) => item.id === detailCardId)
    if (found >= 0) index = found
    else return null
  }
  const recommendIndexValue =
    activeTabValue === '16' ? index : Math.max(0, Math.floor(Number(row.recommendIndex) || 0))
  const categoryIndexValue =
    activeTabValue === '16' ? Math.max(0, Math.floor(Number(row.categoryIndex) || 0)) : index
  return {
    version: 1,
    savedAt,
    activeTab: activeTabValue,
    categoryPlaying: row.categoryPlaying === true && categoryQueue.length > 0,
    recommendIndex: Math.max(0, Math.min(Math.max(0, tabItems.length - 1), recommendIndexValue)),
    tabItems,
    tabRequest: normalizeStoredFeedRequest(row.tabRequest),
    tabHasMore: row.tabHasMore !== false,
    tabPages: Math.max(1, Math.floor(Number(row.tabPages) || 1)),
    categoryQueue,
    categoryIndex: categoryIndexValue,
    cardId: detailCardId || cardId,
    detail,
    episodeIndex,
    timeSec: Math.max(0, Number(row.timeSec) || 0),
    durationSec: Math.max(0, Number(row.durationSec) || 0),
    detailMode: row.detailMode === true,
  }
}

async function restoreHandoffState(): Promise<boolean> {
  const storage = vbox?.storage
  if (!storage || typeof storage.get !== 'function') return false
  let snapshot: HandoffSnapshot | null = null
  try {
    const raw = await storage.get<unknown>(HANDOFF_STORAGE_KEY)
    if (disposed) return false
    snapshot = parseHandoffSnapshot(raw)
  } catch {
    return false
  }
  if (!snapshot || !snapshot.detail) return false
  applyingHandoff = true
  try {
    const state16 = tabStates['16']
    state16.items = snapshot.tabItems
    state16.request = snapshot.tabRequest
    state16.hasMore = snapshot.tabHasMore
    state16.pages = snapshot.tabPages
    state16.loaded = snapshot.tabItems.length > 0
    state16.loading = false
    state16.loadingMore = false
    state16.error = ''
    state16.moreError = ''
    state16.token += 1
    categoryQueue.value = snapshot.categoryQueue
    categoryIndex.value = snapshot.categoryIndex
    categoryPlaying.value = snapshot.categoryPlaying
    recommendIndex.value = snapshot.recommendIndex
    activeTab.value = snapshot.activeTab
    currentDetail.value = snapshot.detail
    currentEpisodeIndex.value = snapshot.episodeIndex
    detailMode.value = snapshot.detailMode
    episodeProgress.value = {}
    currentTime.value = snapshot.timeSec
    duration.value = snapshot.durationSec
    playState.value = 'opening'
    initialOpening.value = false
    firstActivationDone = true
    const card = currentCard.value
    if (card) applyDetailToCard(card, snapshot.detail)
    void refreshEpisodeProgress()
    await nextTick()
  } finally {
    applyingHandoff = false
  }
  if (disposed) return false
  const token = ++playToken
  await startEpisode(snapshot.episodeIndex, snapshot.timeSec, token)
  if (!disposed && feedVisible.value) void nextTick(() => restoreFeedFocus(true))
  return true
}

watch(
  () => [
    activeTab.value,
    recommendIndex.value,
    categoryIndex.value,
    categoryPlaying.value,
    currentCard.value?.id || '',
    currentDetail.value?.series.id || '',
    currentEpisodeIndex.value,
    detailMode.value,
  ] as const,
  () => scheduleHandoffSave(260),
)

let disposed = false

watch(
  () => props.pageActive && feedVisible.value,
  (active) => {
    if (active) startHudClock()
    else stopHudClock()
  },
  { immediate: true },
)

function onPageHide(): void {
  persistCurrent()
  persistFeedState()
  void flushPlaybackCache()
}

onMounted(() => {
  disposed = false
  mountPlayerControls()
  subscribeDownloads()
  mountDanmakuOverlay()
  void loadPreferences()
  const directPlay = !!props.playId
  if (props.playId) {
    pendingDirect = {
      id: props.playId,
      vid: props.playVid || '',
      startSec: Math.max(0, Math.floor(Number(props.playStart) || 0)),
    }
    const card = placeholderCard(props.playId)
    tabStates['16'].items = [card]
    recommendIndex.value = 0
    activeTab.value = '16'
  }
  void (async () => {
    if (props.handoff) {
      const restored = await restoreHandoffState()
      if (disposed) return
      if (restored) {
        ensureTabLoaded(activeTab.value)
        return
      }
    }
    if (!directPlay) {
      const restored = await restoreFeedState()
      if (disposed) return
      if (!restored) {
        await restoreLatestWatchedCard()
        if (disposed) return
      }
    }
    ensureTabLoaded(activeTab.value)
    if (activeTab.value === '16') ensureTabLoaded('16')
  })()
  void refreshAuth()
  void refreshFollowingState()
  void refreshContinueWatching()
  const controlsApi = vbox?.player?.controls
  if (controlsApi && typeof controlsApi.onVisibility === 'function') {
    stopControlsVisibility = controlsApi.onVisibility(setControlsVisible)
  } else {
    window.addEventListener('vbox:controls-visible', onLegacyControlsVisible)
  }
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide)
})

onBeforeUnmount(() => {
  disposed = true
  playToken += 1
  unmountPlayerControls()
  if (downloadSubOff) {
    try {
      downloadSubOff()
    } catch {
      // Listener already detached.
    }
    downloadSubOff = null
  }
  unmountDanmakuOverlay()
  persistCurrent()
  persistFeedState()
  void savePreferences()
  if (stopControlsVisibility) {
    stopControlsVisibility()
    stopControlsVisibility = null
  }
  window.removeEventListener('vbox:controls-visible', onLegacyControlsVisible)
  if (scrollTimer) clearTimeout(scrollTimer)
  if (feedSnapTimer) clearTimeout(feedSnapTimer)
  clearCoverReleaseTimer()
  if (bufferingOverlayTimer) clearTimeout(bufferingOverlayTimer)
  if (prefsSaveTimer) clearTimeout(prefsSaveTimer)
  if (feedPersistTimer) clearTimeout(feedPersistTimer)
  if (detailBounceTimer) clearTimeout(detailBounceTimer)
  if (handoffSaveTimer) clearTimeout(handoffSaveTimer)
  if (continueRefreshTimer) {
    clearTimeout(continueRefreshTimer)
    continueRefreshTimer = null
  }
  clearContinueHideTimer()
  bindContinueActivity(false)
  stopHudClock()
  cancelNeighborPrefetch()
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide)
  void stopHandleOnly()
  resetDanmaku()
})

</script>

<template>
  <section
    class="hg-home vbox-video-stage"
    :class="{
      'is-cover-view': !feedVisible,
      'is-ui-hidden': !controlsVisible && feedVisible,
      'is-panel-open': commentsOpen || episodesOpen || extrasOpen || infoOpen,
      'is-video-opening': videoOpening && initialOpening,
      'is-detail-mode': detailMode,
      'is-detail-bounce-prev': detailBounce === -1,
      'is-detail-bounce-next': detailBounce === 1,
    }"
  >
    <div v-if="!available" class="hg-no-host">
      <span class="hg-no-host-mark"><AppIcon name="clapperboard" :size="30" /></span>
      <h1>未检测到 VBox 宿主</h1>
      <p>请在 VBox 中通过插件管理安装并打开本插件，即可使用沉浸式短剧播放。</p>
    </div>

    <template v-else>
      <FeedTopBar
        data-vbox-controls-hover
        :active-tab="activeTab"
        :tabs="TABS"
        :detail-mode="detailMode"
        :series-title="currentSeriesTitle"
        :continue-available="hasContinueRecords"
        :continue-open="showContinueBar"
        @select="selectTab"
        @search="goSearch"
        @calendar="goCalendar"
        @discover="goDiscover"
        @rank="goRank"
        @continue="toggleContinueBar"
        @mine="goMine"
        @exit-detail="exitDetailMode"
      >
        <template #hud>
          <div v-if="feedVisible && detailMode" class="hg-player-hud vbox-video-hud" aria-hidden="true">
            <span class="hg-player-hud-time">{{ clockText || '--:--:--' }}</span>
            <span class="hg-player-hud-speed">↓ {{ speedText }}</span>
          </div>
        </template>
      </FeedTopBar>

      <Transition name="hg-continue-fade">
        <ContinueWatchingRail
          v-if="showContinueBar"
          :records="displayResumeRecords"
          @resume="onContinueResume"
          @focusin="onContinueActivity"
        />
      </Transition>

      <CoverWall
        v-if="!feedVisible"
        :items="activeCoverItems"
        :loading="activeCoverState.loading"
        :loading-more="activeCoverState.loadingMore"
        :loaded="activeCoverState.loaded"
        :error="activeCoverState.error"
        :more-error="activeCoverState.moreError"
        :has-more="activeCoverState.hasMore"
        @play="playFromCover"
        @retry="retryTab(activeTab)"
        @load-more="loadMore(activeTab, $event)"
      />

      <template v-else>
        <div ref="screenEl" class="hg-feed-screen" aria-hidden="true"></div>
        <ElScrollbar
          ref="feedScrollRef"
          class="hg-feed-scroll"
          @scroll="onFeedScroll"
        >
          <div
            ref="feedViewport"
            class="hg-feed-viewport"
            tabindex="0"
            :aria-label="
              detailMode
                ? '上下滑动切换当前剧集，点击视频区域暂停或继续播放'
                : '上下滑动切换推荐短剧，点击视频区域暂停或继续播放'
            "
            @click="onFeedClick"
            @wheel="onFeedWheel"
            @keydown="onFeedKeydown"
            @pointerdown="onFeedPointerDown"
            @pointermove="onFeedPointerMove"
            @pointerup="onFeedPointerUp"
            @pointercancel="onFeedPointerUp"
          >
            <section
              v-for="(item, index) in displayQueue"
              :key="item.id"
              class="hg-feed-slide"
              :class="{
                'is-active': index === displayIndex,
                'is-playing': index === displayIndex && playState === 'playing',
                'is-paused': index === displayIndex && playState === 'paused',
              }"
            >
              <div
                v-if="!detailMode && (index === displayIndex || Math.abs(index - displayIndex) <= 4)"
                class="hg-feed-poster"
                :class="{
                  'is-hidden': index === displayIndex && !feedCoverHold && videoVisible,
                }"
              >
                <MediaCover
                  :src="item.cover"
                  :alt="`${item.title} 封面`"
                  fill
                  icon="clapperboard"
                />
              </div>
              <!-- 详情模式：切集/起播期间宿主会暂时收起视频洞，用纯黑底遮住透明区域，不显示封面也不做过渡 -->
              <div
                v-else-if="detailMode && index === displayIndex && !videoVisible"
                class="hg-feed-poster hg-detail-blackout vbox-video-blackout"
                aria-hidden="true"
              ></div>
              <div class="hg-feed-scrim vbox-video-scrim" aria-hidden="true"></div>
            </section>
          </div>
        </ElScrollbar>

        <div v-if="!displayQueue.length" class="hg-feed-state">
          <template v-if="tabStates['16'].loading">
            <AppIcon name="loader" :size="30" class="hg-spin" />
            <p>正在准备推荐短剧…</p>
          </template>
          <template v-else-if="tabStates['16'].error">
            <AppIcon name="alert" :size="30" />
            <p>{{ tabStates['16'].error }}</p>
            <div class="hg-state-actions">
              <button type="button" class="hg-primary-btn" @click="retryTab('16')">重试</button>
              <button type="button" class="hg-ghost-btn" @click="goSearch">搜索短剧</button>
            </div>
          </template>
          <template v-else>
            <AppIcon name="play" :size="30" />
            <p>暂无推荐短剧</p>
            <button type="button" class="hg-primary-btn" @click="retryTab('16')">换一批</button>
          </template>
        </div>

        <template v-if="currentCard">
          <ImmersiveActionRail
            data-vbox-controls-hover
            :liked="currentLiked"
            :favorited="currentFavorited"
            :like-busy="likeBusy"
            :favorite-busy="favoriteBusy"
            :like-count="interactLikeCount"
            :favorite-count="interactFavoriteCount"
            :comment-count="interactCommentCount"
            @like="toggleLike"
            @favorite="toggleFavorite"
            @comment="openComments"
            @share="shareCurrentDrama"
          />

          <FeedMetaPanel
            data-vbox-controls-hover
            :title="currentDetail ? currentSeriesTitle : '正在加载短剧…'"
            :description="currentDetail ? currentDescription : '正在获取短剧信息与分集列表'"
            :tags="currentTags"
            :meta-line="currentMetaLine"
            :cast-line="currentCastLine"
            :following="currentFollowed"
            :follow-available="currentFollowAvailable"
            :episode-number="currentEpisode ? currentEpisodeValueNumber() : 0"
            :episode-total="currentEpisode ? currentEpisodeTotal : 0"
            :episodes-available="episodesAvailable"
            :detail-mode="detailMode"
            :episodes="episodes"
            :active-episode-index="currentEpisodeIndex"
            @open-episodes="openEpisodeSheet"
            @detail-toggle="toggleDetailMode"
            @select-episode="selectEpisodeFromStrip"
            @open-related="openExtras('related')"
            @open-reviews="openExtras('reviews')"
            @open-info="openSeriesInfo"
            @toggle-follow="toggleFollow"
            @wheel="onDetailMetaWheel"
          />


          <VideoBuffering
            :show="showBufferingOverlay"
            :label="detailLoading ? '正在加载短剧…' : episodeLoading ? '正在解析播放地址…' : '正在打开视频…'"
          />

          <div v-if="playError" class="hg-play-error" role="alert">
            <p>{{ playError }}</p>
            <div class="hg-state-actions">
              <button type="button" class="hg-primary-btn" @click="retryCurrent">重试</button>
              <button
                type="button"
                class="hg-ghost-btn"
                :disabled="
                  detailMode
                    ? currentEpisodeIndex >= episodes.length - 1
                    : displayIndex >= displayQueue.length - 1
                "
                @click="detailMode ? stepEpisodeByGesture(1) : goToSlide(displayIndex + 1)"
              >
                {{ detailMode ? '下一集' : '下一部' }}
              </button>
            </div>
          </div>

          <div
            v-if="currentOption && miniProgressEnabled && !controlsVisible"
            class="hg-mini-progress"
            role="progressbar"
            aria-label="播放进度"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="Math.round(progressPercent)"
          >
            <div class="hg-mini-progress-fill" :style="{ width: `${progressPercent}%` }"></div>
          </div>
        </template>

        <div v-else-if="tabStates['16'].loading || !feedReady" class="hg-feed-state">
          <AppIcon name="loader" :size="30" class="hg-spin" />
          <p>{{ feedReady ? '正在准备推荐短剧…' : '当前 VBox 缺少网络或加密原语能力' }}</p>
        </div>
      </template>

      <CommentDrawer
        :open="commentsOpen"
        :http="http"
        :logged-in="loggedIn"
        :series-id="currentDetail?.series.id || currentCard?.id || ''"
        :episode-id="currentEpisode?.vid || ''"
        :episode-title="currentEpisode?.title || ''"
        :episode-number="currentEpisodeValueNumber()"
        :current-time-sec="currentTime"
        :duration-ms="Math.floor((duration || currentOption?.Duration || currentEpisode?.duration || 0) * 1000)"
        @close="commentsOpen = false"
        @need-login="needLoginFromDrawer"
        @danmaku-sent="onDanmakuSent"
        @comment-sent="onCommentSent"
      />

      <EpisodeSheet
        :open="episodesOpen"
        :episodes="episodes"
        :active-index="currentEpisodeIndex"
        :series-title="currentSeriesTitle"
        :series-cover="currentDetail?.series.cover || currentCard?.cover || ''"
        :series-description="currentDescription"
        :episode-count="currentEpisodeTotal"
        :progress="sheetProgress"
        @close="closeEpisodeSheet"
        @select="selectEpisodeFromSheet"
      />

      <DetailExtrasSheet
        :open="extrasOpen"
        :tab="extrasTab"
        :http="http"
        :logged-in="loggedIn"
        :series-id="currentDetail?.series.id || currentCard?.id || ''"
        :series-title="currentSeriesTitle"
        @close="closeExtras"
        @open-related="handleOpenRelated"
        @need-login="needLoginFromDrawer"
      />

      <SeriesInfoSheet
        :open="infoOpen"
        :detail="currentDetail"
        :fallback-title="currentSeriesTitle"
        :fallback-cover="currentDetail?.series.cover || currentCard?.cover || ''"
        :fallback-description="currentDescription"
        :following="currentFollowed"
        @close="closeSeriesInfo"
      />
    </template>
  </section>
</template>
