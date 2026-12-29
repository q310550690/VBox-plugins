// SPDX-License-Identifier: GPL-3.0-only
// Pure normalization helpers for Douyin responses and SSR share pages.
// No network or DOM access here so every parser is unit-testable offline.
import { uriPlayUrl, watermarkFreePlayUrl } from './endpoints'
import type {
  DouyinAuthor,
  DouyinAuthorPostPage,
  DouyinAweme,
  DouyinMusicPostPage,
  DouyinChapter,
  DouyinComment,
  DouyinCommentPage,
  DouyinDanmakuItem,
  DouyinDanmakuPage,
  DouyinHotBoard,
  DouyinHotItem,
  DouyinImage,
  DouyinMix,
  DouyinMixAwemePage,
  DouyinMixDetail,
  DouyinMusic,
  DouyinPreview,
  DouyinPreviewSheet,
  DouyinSearchPage,
  DouyinStream,
} from './types'

type Json = Record<string, any>

export function asObject(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function scalar(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

export function text(value: unknown, limit = 500): string {
  return scalar(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, limit)
}

function numeric(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function integer(value: unknown): number {
  return Math.max(0, Math.floor(numeric(value)))
}

function firstUrl(value: unknown): string {
  const node = asObject(value)
  if (!node) return scalar(value)
  for (const key of ['url_list', 'urlList']) {
    for (const item of asArray(node[key])) {
      const url = scalar(item).trim()
      if (/^https?:\/\//i.test(url)) return url
    }
  }
  return ''
}

function imageUrl(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const url = firstUrl(candidate)
    if (url) return url
  }
  return ''
}

export function parseAuthor(raw: unknown): DouyinAuthor {
  const node = asObject(raw) ?? {}
  return {
    secUid: scalar(node.sec_uid) || scalar(node.secUid),
    uid: scalar(node.uid) || scalar(node.user_id),
    nickname: text(node.nickname || node.name || node.user_name, 60),
    uniqueId: text(node.unique_id || node.uniqueId, 60).replace(/^@/, ''),
    signature: text(node.signature || node.desc, 300),
    avatar: imageUrl(node.avatar_thumb, node.avatar_medium, node.avatar_larger, node.avatar, node.avatar_url),
    // Aweme author objects often carry follower_count=0 with the real total in
    // mplatform_followers_count; legacy user_info only exposes the latter.
    followerCount: Math.max(
      integer(node.follower_count),
      integer(node.followers_count),
      integer(node.mplatform_followers_count),
    ),
    awemeCount: integer(node.aweme_count ?? node.awemeCount),
    followingCount: integer(node.following_count ?? node.followingCount),
    totalFavorited: integer(node.total_favorited ?? node.totalFavorited),
    verify: text(node.custom_verify || node.enterprise_verify_reason || node.verify, 80),
    following: integer(node.follow_status) === 2 || node.following === true || node.following === 1,
  }
}

function parseMixNode(raw: unknown): DouyinMix | null {
  const node = asObject(raw)
  if (!node) return null
  const id = scalar(node.mix_id) || scalar(node.mixId)
  if (!id) return null
  const statis = asObject(node.statis) || asObject(node.stats) || {}
  const episodeCount =
    integer(statis.updated_to_episode) ||
    integer(statis.updatedToEpisode) ||
    integer(node.episode_count) ||
    integer(node.episodeCount)
  return {
    id,
    name: text(node.mix_name || node.name, 80),
    desc: text(node.desc, 1000),
    cover: imageUrl(node.cover_url, node.cover, node.share_info?.cover),
    episodeCount,
    shareUrl:
      scalar(node.share_url) ||
      scalar(node.shareUrl) ||
      `https://www.douyin.com/collection/${id}`,
  }
}

function codecLabel(gear: Json): string {
  return gear.is_h265 || gear.is_h265 === 1 ? 'H.265' : 'H.264'
}

function parseStreams(raw: Json, source: 'related' | 'share' | 'post'): DouyinStream[] {
  const video = asObject(raw.video) ?? {}
  const best = new Map<string, DouyinStream>()
  for (const entry of asArray(video.bit_rate)) {
    const gear = asObject(entry)
    if (!gear) continue
    const addr = asObject(gear.play_addr)
    const url = firstUrl(addr)
    if (!url) continue
    const height = integer(addr?.height) || integer(video.height)
    const width = integer(addr?.width) || integer(video.width)
    const codec = codecLabel(gear)
    const bitrate = integer(gear.bit_rate)
    const key = `${height}:${codec}`
    const existing = best.get(key)
    if (existing && existing.bitrate >= bitrate) continue
    const label = height > 0 ? `${height}P` : '默认'
    const detailParts = [codec]
    if (bitrate > 0) detailParts.push(`${Math.round(bitrate / 1000)} kbps`)
    best.set(key, {
      id: `br-${key}`,
      label,
      detail: detailParts.join(' · '),
      url,
      width,
      height,
      bitrate,
      codec,
    })
  }
  if (best.size > 0) {
    return [...best.values()].sort((left, right) => {
      if (right.height !== left.height) return right.height - left.height
      if (left.codec !== right.codec) return left.codec === 'H.264' ? -1 : 1
      return right.bitrate - left.bitrate
    })
  }
  // Share SSR pages expose only play_addr (playwm). Convert it to the
  // watermark-free endpoint and expose a single honest "默认" stream.
  const playAddr = asObject(video.play_addr)
  const playUrl = watermarkFreePlayUrl(firstUrl(playAddr))
  const playUri = scalar(playAddr?.uri) || scalar(video.play_addr_uri)
  const streams: DouyinStream[] = []
  if (playUrl) {
    streams.push({
      id: 'play-default',
      label: '默认',
      url: playUrl,
      width: integer(playAddr?.width) || integer(video.width),
      height: integer(playAddr?.height) || integer(video.height),
      bitrate: 0,
      codec: '',
    })
  }
  if (!streams.length && playUri) {
    streams.push({
      id: 'play-uri',
      label: '默认',
      detail: '公开播放地址',
      url: uriPlayUrl(playUri),
      width: integer(video.width),
      height: integer(video.height),
      bitrate: 0,
      codec: '',
    })
  }
  void source
  return streams
}

function chapterStartSec(node: Json, durationSec: number): number | null {
  const timeKeys = [
    'timestamp',
    'chapter_time',
    'start_time',
    'start_sec',
    'startTime',
    'time',
    'offset_time',
  ] as const
  let key = ''
  let rawValue: unknown
  for (const candidate of timeKeys) {
    if (node[candidate] !== undefined && node[candidate] !== null) {
      key = candidate
      rawValue = node[candidate]
      break
    }
  }
  if (rawValue === undefined || rawValue === null) return null
  const raw = numeric(rawValue)
  if (!Number.isFinite(raw) || raw < 0) return null
  let start = raw
  if (key === 'timestamp') {
    // chapter_list.timestamp is emitted in milliseconds by Douyin Web.
    if (raw >= 100) start = raw / 1000
  } else if (raw > durationSec && raw >= 100 && raw / 1000 <= durationSec + 1) {
    // Legacy chapter_time fields mix seconds and milliseconds.
    start = raw / 1000
  }
  if (!Number.isFinite(start) || start < 0 || start > durationSec + 0.5) return null
  return Math.min(start, durationSec)
}

function parseChapters(raw: Json, durationSec: number): DouyinChapter[] {
  const list = asArray(raw.chapter_list)
  if (!list.length || durationSec <= 0) return []
  const chapters: DouyinChapter[] = []
  for (const item of list) {
    const node = asObject(item)
    if (!node) continue
    const title = text(
      node.desc || node.chapter_title || node.title || node.chapter_desc || node.name,
      60,
    )
    const start = chapterStartSec(node, durationSec)
    if (start === null) continue
    const image = imageUrl(node.url, node.image, node.cover, node.icon)
    const chapter: DouyinChapter = {
      startSec: Math.round(start * 1000) / 1000,
      title: title || `章节 ${chapters.length + 1}`,
    }
    if (/^https?:\/\//i.test(image)) chapter.image = image
    chapters.push(chapter)
  }
  chapters.sort((left, right) => left.startSec - right.startSec)
  const deduped: DouyinChapter[] = []
  for (const chapter of chapters) {
    if (deduped.length && Math.abs(deduped[deduped.length - 1].startSec - chapter.startSec) < 0.001) continue
    deduped.push(chapter)
  }
  for (let index = 0; index < deduped.length; index += 1) {
    const next = deduped[index + 1]
    deduped[index].endSec = next ? next.startSec : Math.round(durationSec * 1000) / 1000
  }
  return deduped.slice(0, 200)
}

function parsePreview(video: Json): DouyinPreview | null {
  const list = asArray(video.big_thumbs)
  if (!list.length) return null
  const sheets: DouyinPreviewSheet[] = []
  let intervalSec = 0
  let totalFrames = 0
  for (const entry of list) {
    if (sheets.length >= 64 || totalFrames >= 5000) break
    const node = asObject(entry)
    if (!node) continue
    const interval = numeric(node.interval)
    const cols = integer(node.img_x_len)
    const rows = integer(node.img_y_len)
    const cellWidth = integer(node.img_x_size)
    const cellHeight = integer(node.img_y_size)
    if (!Number.isFinite(interval) || interval <= 0 || interval > 3600) continue
    if (cols < 1 || cols > 32 || rows < 1 || rows > 32) continue
    if (cellWidth <= 0 || cellWidth > 4096 || cellHeight <= 0 || cellHeight > 4096) continue
    if (!intervalSec) intervalSec = interval
    if (Math.abs(interval - intervalSec) > 0.001) continue
    const urlList = asArray(node.img_urls)
      .map((item) => firstUrl(item).trim())
      .filter((url) => /^https?:\/\//i.test(url))
    if (!urlList.length) {
      const single = imageUrl(node.img_url)
      if (single) urlList.push(single)
    }
    if (!urlList.length) continue
    const perSheet = cols * rows
    const total = Math.min(5000, integer(node.img_num) || perSheet * urlList.length)
    for (const url of urlList) {
      if (sheets.length >= 64 || totalFrames >= total || totalFrames >= 5000) break
      const frameCount = Math.min(perSheet, total - totalFrames, 5000 - totalFrames)
      if (frameCount < 1) break
      const sheet: DouyinPreviewSheet = {
        url,
        cols,
        rows,
        cellWidth,
        cellHeight,
        frameCount,
      }
      if (totalFrames > 0) sheet.startSec = Math.round(totalFrames * intervalSec * 1000) / 1000
      sheets.push(sheet)
      totalFrames += frameCount
    }
  }
  if (!sheets.length || intervalSec <= 0) return null
  return { intervalSec: Math.round(intervalSec * 1000) / 1000, sheets }
}

function parseImages(raw: Json): DouyinImage[] {
  const out: DouyinImage[] = []
  for (const entry of asArray(raw.images)) {
    const node = asObject(entry)
    if (!node) continue
    const url = imageUrl(node, node.video?.cover)
    if (!url) continue
    out.push({
      url,
      width: integer(node.width),
      height: integer(node.height),
    })
  }
  return out
}

function parseMusic(raw: Json): DouyinMusic | null {
  const node = asObject(raw.music)
  if (!node) return null
  const title = text(node.title, 100)
  const author = text(node.author, 60)
  const cover = imageUrl(node.cover_large, node.cover_medium, node.cover_thumb, node.cover_hd)
  const url = firstUrl(node.play_url)
  const id = scalar(node.id_str) || scalar(node.mid) || scalar(node.id)
  if (!title && !author && !url && !id) return null
  return { id, title, author, cover, url }
}

function parseHashtags(raw: Json): string[] {
  const tags: string[] = []
  for (const entry of asArray(raw.text_extra)) {
    const node = asObject(entry)
    const name = text(node?.hashtag_name, 60).replace(/^#/, '')
    if (name && !tags.includes(name)) tags.push(name)
  }
  return tags
}

export function normalizeAweme(raw: unknown, source: 'related' | 'share' | 'post'): DouyinAweme | null {
  const node = asObject(raw)
  if (!node) return null
  const id = scalar(node.aweme_id) || scalar(node.aweme_id_str) || scalar(node.group_id)
  if (!id) return null
  const video = asObject(node.video) ?? {}
  const author = parseAuthor(node.author)
  const images = parseImages(node)
  const durationMs = integer(video.duration) || integer(node.duration)
  const durationSec = durationMs > 0 ? durationMs / 1000 : 0
  const playAddr = asObject(video.play_addr)
  const playUri = scalar(playAddr?.uri)
  const streams = parseStreams(node, source)
  const statsNode = asObject(node.statistics) ?? {}
  const mix = parseMixNode(node.mix_info)
  const description = text(node.desc, 1000)
  const isImage = images.length > 0
  const cover =
    (isImage && images[0]?.url) ||
    imageUrl(video.cover, video.origin_cover, video.dynamic_cover, node.origin_images) ||
    author.avatar
  return {
    id,
    desc: description,
    createTime: integer(node.create_time),
    author,
    durationSec,
    width: integer(video.width),
    height: integer(video.height),
    cover,
    streams,
    playUri,
    images,
    music: parseMusic(node),
    stats: {
      diggCount: integer(statsNode.digg_count),
      commentCount: integer(statsNode.comment_count),
      shareCount: integer(statsNode.share_count),
      collectCount: integer(statsNode.collect_count),
    },
    hashtags: parseHashtags(node),
    chapters: parseChapters(node, durationSec),
    preview: parsePreview(video),
    mix,
    episodeInMix: 0,
    shareUrl: text(node.share_url, 500),
    isImage,
    userDigged: integer(node.user_digged) === 1 || node.user_digged === true,
    userCollected: integer(node.user_collected) === 1 || node.user_collected === true,
    source,
    isLive: false,
  }
}

function parseAwemeListPage(
  root: Record<string, any>,
  cursorValue: unknown,
): { items: DouyinAweme[]; restricted: boolean; hasMore: boolean } {
  const rawList = Array.isArray(root.aweme_list) ? root.aweme_list : null
  if (!rawList) return { items: [], restricted: true, hasMore: false }
  const items: DouyinAweme[] = []
  const seen = new Set<string>()
  for (const entry of rawList) {
    const aweme = normalizeAweme(entry, 'post')
    if (!aweme || seen.has(aweme.id)) continue
    seen.add(aweme.id)
    items.push(aweme)
  }
  const cursor = numeric(cursorValue)
  return {
    items,
    restricted: false,
    hasMore: Boolean(numeric(root.has_more)) && items.length > 0 && cursor > 0,
  }
}

export interface MusicPostsParseResult {
  page: DouyinMusicPostPage
  statusCode: number
  statusMessage: string
}

export function parseMusicAwemeResponse(rootJson: unknown): MusicPostsParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg || root.statusMsg, 160)
  if (statusCode !== 0) {
    return {
      page: { items: [], cursor: 0, hasMore: false, restricted: false },
      statusCode,
      statusMessage,
    }
  }
  const parsed = parseAwemeListPage(root, root.cursor ?? root.max_cursor)
  const cursorRaw = root.cursor ?? root.max_cursor
  const cursor = numeric(cursorRaw)
  return {
    page: {
      items: parsed.items,
      cursor: cursor > 0 ? cursor : 0,
      hasMore: parsed.hasMore && parsed.items.length > 0,
      restricted: parsed.restricted,
    },
    statusCode: 0,
    statusMessage,
  }
}

export interface AuthorPostsParseResult {
  page: DouyinAuthorPostPage
  statusCode: number
  statusMessage: string
}

export function parseAuthorPostsResponse(rootJson: unknown): AuthorPostsParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg || root.statusMsg, 160)
  const emptyPage = (restricted: boolean): DouyinAuthorPostPage => ({
    items: [],
    cursor: 0,
    hasMore: false,
    restricted,
  })
  if (statusCode !== 0) {
    return { page: emptyPage(false), statusCode, statusMessage }
  }
  const cursorRaw = root.max_cursor ?? root.cursor
  const parsed = parseAwemeListPage(root, cursorRaw)
  if (parsed.restricted) {
    // Douyin answers later pages with a bare {"status_code":0} when guest
    // access is limited; treat it as end-of-list rather than an error.
    return { page: emptyPage(true), statusCode: 0, statusMessage }
  }
  const cursor = numeric(cursorRaw)
  return {
    page: {
      items: parsed.items,
      cursor: cursor > 0 ? cursor : 0,
      hasMore: parsed.hasMore,
      restricted: false,
    },
    statusCode: 0,
    statusMessage,
  }
}

function parseEpisodeMap(value: unknown): Map<string, number> {
  let source: unknown = value
  if (typeof source === 'string' && source.trim()) {
    try {
      source = JSON.parse(source)
    } catch {
      source = null
    }
  }
  const map = new Map<string, number>()
  const node = asObject(source)
  if (!node) return map
  for (const [key, raw] of Object.entries(node)) {
    const episode = integer(raw)
    if (key && episode > 0) map.set(key, episode)
  }
  return map
}

export interface MixAwemeParseResult {
  page: DouyinMixAwemePage
  statusCode: number
  statusMessage: string
}

export function parseMixAwemeResponse(rootJson: unknown): MixAwemeParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg, 120)
  if (statusCode !== 0) {
    return {
      page: { items: [], cursor: 0, hasMore: false },
      statusCode,
      statusMessage,
    }
  }
  const episodeMap = parseEpisodeMap(root.item_id_to_episode)
  const items: DouyinAweme[] = []
  const seen = new Set<string>()
  for (const entry of asArray(root.aweme_list)) {
    const aweme = normalizeAweme(entry, 'related')
    if (!aweme || seen.has(aweme.id)) continue
    const node = asObject(entry) ?? {}
    const mapped =
      episodeMap.get(aweme.id) ||
      integer(asObject(node.mix_info)?.episode_number) ||
      integer(asObject(node.mix_info)?.episodeNumber)
    if (mapped > 0) aweme.episodeInMix = mapped
    seen.add(aweme.id)
    items.push(aweme)
  }
  if (items.some((item) => item.episodeInMix > 0)) {
    items.sort((left, right) => {
      const a = left.episodeInMix || Number.MAX_SAFE_INTEGER
      const b = right.episodeInMix || Number.MAX_SAFE_INTEGER
      return a - b
    })
  }
  const cursor = Math.max(0, Math.floor(numeric(root.cursor)))
  const hasMore = Boolean(numeric(root.has_more))
  return {
    page: { items, cursor, hasMore },
    statusCode,
    statusMessage,
  }
}

export interface MixDetailParseResult {
  detail: DouyinMixDetail | null
  statusCode: number
  statusMessage: string
}

export function parseMixDetailResponse(rootJson: unknown): MixDetailParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg, 120)
  if (statusCode !== 0) {
    return { detail: null, statusCode, statusMessage }
  }
  const node = asObject(root.mix_info)
  const mix = parseMixNode(node)
  if (!node || !mix) {
    return { detail: null, statusCode, statusMessage }
  }
  const statis = asObject(node.statis) || asObject(node.stats) || {}
  const updatedEpisode =
    integer(statis.updated_to_episode) ||
    integer(statis.updatedToEpisode) ||
    mix.episodeCount
  if (updatedEpisode > mix.episodeCount) mix.episodeCount = updatedEpisode
  const authorRaw = asObject(node.author)
  const author = authorRaw ? parseAuthor(authorRaw) : null
  return {
    detail: {
      mix,
      author: author && (author.nickname || author.secUid) ? author : null,
      playCount: integer(statis.play_vv ?? statis.playCount),
      collectCount: integer(statis.collect_vv ?? statis.collectCount),
      updatedEpisode,
    },
    statusCode,
    statusMessage,
  }
}

export interface RelatedParseResult {
  items: DouyinAweme[]
  hasMore: boolean
  statusCode: number
  statusMessage: string
}

export function parseRelatedResponse(rootJson: unknown): RelatedParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg, 120)
  if (statusCode !== 0 && statusCode !== undefined && !(statusCode === 0)) {
    return { items: [], hasMore: false, statusCode, statusMessage }
  }
  const items: DouyinAweme[] = []
  for (const entry of asArray(root.aweme_list)) {
    const aweme = normalizeAweme(entry, 'related')
    if (aweme) items.push(aweme)
  }
  return {
    items,
    hasMore: Boolean(root.has_more),
    statusCode: numeric(root.status_code),
    statusMessage,
  }
}

export interface FeedPageParseResult {
  items: DouyinAweme[]
  cursor: number
  hasMore: boolean
  statusCode: number
  statusMessage: string
}

/** 精选频道 feed (`/aweme/v1/web/channel/feed/`)：按 refresh_index 翻页，无游标。 */
export function parseChannelFeedResponse(rootJson: unknown): FeedPageParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg, 120)
  if (statusCode !== 0) {
    return { items: [], cursor: 0, hasMore: false, statusCode, statusMessage }
  }
  const items: DouyinAweme[] = []
  const seen = new Set<string>()
  for (const entry of asArray(root.aweme_list)) {
    const aweme = normalizeAweme(entry, 'related')
    if (!aweme || seen.has(aweme.id)) continue
    seen.add(aweme.id)
    items.push(aweme)
  }
  return { items, cursor: 0, hasMore: items.length > 0, statusCode, statusMessage }
}

/** 关注 / 朋友 feed：条目位于 `data[].aweme`，分页用 `cursor`。 */
export function parseFlowFeedResponse(rootJson: unknown): FeedPageParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg, 120)
  if (statusCode !== 0) {
    return { items: [], cursor: 0, hasMore: false, statusCode, statusMessage }
  }
  const items: DouyinAweme[] = []
  const seen = new Set<string>()
  for (const entry of asArray(root.data)) {
    const node = asObject(entry)
    const aweme = normalizeAweme(node?.aweme, 'related')
    if (!aweme || seen.has(aweme.id)) continue
    seen.add(aweme.id)
    items.push(aweme)
  }
  const cursor = integer(root.cursor)
  return {
    items,
    cursor,
    hasMore: Boolean(numeric(root.has_more)) && items.length > 0,
    statusCode,
    statusMessage,
  }
}

function liveStreamUrl(streamUrl: Json): string {
  const hls = text(streamUrl.hls_pull_url, 3000)
  if (/^https?:\/\//i.test(hls)) return hls
  const flv = asObject(streamUrl.flv_pull_url)
  if (flv) {
    for (const key of ['FULL_HD1', 'HD1', 'SD1', 'SD2']) {
      const value = flv[key]
      const url = typeof value === 'string' ? value : firstUrl(value)
      if (/^https?:\/\//i.test(url)) return url
    }
    for (const value of Object.values(flv)) {
      const url = typeof value === 'string' ? value : firstUrl(value)
      if (/^https?:\/\//i.test(url)) return url
    }
  }
  const rtmp = text(streamUrl.rtmp_pull_url, 3000)
  return /^https?:\/\//i.test(rtmp) ? rtmp : ''
}

export interface LiveFeedParseResult {
  items: DouyinAweme[]
  statusCode: number
  statusMessage: string
}

/** 直播推荐 (`/webcast/feed/`)：把直播间归一化为可播放的合成作品（isLive=true）。 */
export function parseLiveFeedResponse(rootJson: unknown): LiveFeedParseResult {
  const root = asObject(rootJson) ?? {}
  const statusCode = numeric(root.status_code)
  const statusMessage = text(root.status_msg, 120)
  if (statusCode !== 0) {
    return { items: [], statusCode, statusMessage }
  }
  const items: DouyinAweme[] = []
  const seen = new Set<string>()
  for (const entry of asArray(root.data)) {
    const wrapper = asObject(entry)
    const room = asObject(wrapper?.data)
    if (!room) continue
    const roomId = scalar(room.id_str) || scalar(room.id)
    const id = roomId ? `live-${roomId}` : ''
    if (!id || seen.has(id)) continue
    const streamUrl = liveStreamUrl(asObject(room.stream_url) ?? {})
    if (!streamUrl) continue
    const author = parseAuthor(room.owner)
    if (!author.uid) author.uid = scalar(room.owner_user_id)
    if (!author.nickname) author.nickname = '抖音直播'
    const webRid = scalar(wrapper?.web_rid) || scalar(asObject(room.owner)?.web_rid)
    const cover = imageUrl(room.cover, room.dynamic_cover, room.vertical_cover_uri, author.avatar)
    seen.add(id)
    items.push({
      id,
      desc: text(room.title, 300) || `${author.nickname} 的直播`,
      createTime: integer(room.create_time),
      author,
      durationSec: 0,
      width: 0,
      height: 0,
      cover,
      streams: [
        {
          id: 'live-hls',
          label: '直播',
          detail: 'HLS 直播流',
          url: streamUrl,
          width: 0,
          height: 0,
          bitrate: 0,
          codec: '',
        },
      ],
      playUri: '',
      images: [],
      music: null,
      stats: {
        diggCount: integer(room.like_count),
        commentCount: 0,
        shareCount: 0,
        collectCount: 0,
      },
      hashtags: [],
      chapters: [],
      preview: null,
      mix: null,
      episodeInMix: 0,
      shareUrl: webRid ? `https://live.douyin.com/${encodeURIComponent(webRid)}` : 'https://live.douyin.com/',
      isImage: false,
      userDigged: false,
      userCollected: false,
      source: 'related',
      isLive: true,
    })
  }
  return { items, statusCode, statusMessage }
}

export interface ShareParseResult {
  aweme: DouyinAweme | null
  filterReason: string
  statusCode: number
}

function findVideoInfoRes(value: unknown, depth = 0): Json | null {
  if (!value || typeof value !== 'object' || depth > 6) return null
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findVideoInfoRes(entry, depth + 1)
      if (found) return found
    }
    return null
  }
  const node = value as Json
  if (asObject(node.videoInfoRes)) return node.videoInfoRes as Json
  for (const key of Object.keys(node)) {
    const found = findVideoInfoRes(node[key], depth + 1)
    if (found) return found
  }
  return null
}

export function extractRouterData(html: string): Json | null {
  const source = String(html || '')
  const marker = source.indexOf('_ROUTER_DATA')
  if (marker < 0) return null
  const eq = source.indexOf('=', marker)
  if (eq < 0) return null
  const start = source.indexOf('{', eq)
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, index + 1)) as Json
        } catch {
          return null
        }
      }
    }
  }
  return null
}

export function parseShareHtml(html: string): ShareParseResult {
  const router = extractRouterData(html)
  if (!router) return { aweme: null, filterReason: '', statusCode: -1 }
  const info = findVideoInfoRes(router)
  if (!info) return { aweme: null, filterReason: '', statusCode: -1 }
  const statusCode = numeric(info.status_code)
  const firstFilter = asObject(asArray(info.filter_list)[0])
  const filterReason = text(firstFilter?.filter_reason, 120)
  const item = asArray(info.item_list)[0]
  return {
    aweme: item ? normalizeAweme(item, 'share') : null,
    filterReason,
    statusCode,
  }
}

export function parseHotSearch(rootJson: unknown): DouyinHotBoard {
  const root = asObject(rootJson) ?? {}
  const data = asObject(root.data) ?? {}
  const items: DouyinHotItem[] = []
  for (const entry of asArray(data.word_list)) {
    const node = asObject(entry)
    if (!node) continue
    const word = text(node.word, 80)
    if (!word) continue
    const position = integer(node.position)
    items.push({
      word,
      sentenceId: scalar(node.sentence_id),
      hotValue: integer(node.hot_value),
      rank: position > 0 ? position : items.length + 1,
      tag: text(node.label, 20),
      cover: imageUrl(node.word_cover),
    })
  }
  return { items, updatedAt: integer(data.active_time) || Date.now() }
}

export function parseCommentNode(entry: unknown, fallbackId = '0'): DouyinComment | null {
  const node = asObject(entry)
  if (!node) return null
  const user = asObject(node.user) ?? {}
  const id = scalar(node.cid) || scalar(node.cid_str) || scalar(node.id)
  const content = text(node.text, 1000)
  if (!id && !content) return null
  return {
    id: id || fallbackId,
    text: content,
    authorName: text(user.nickname || user.unique_id, 60),
    authorSecUid: scalar(user.sec_uid) || scalar(user.secUid),
    authorUid: scalar(user.uid) || scalar(user.user_id),
    authorUniqueId: text(user.unique_id || user.uniqueId, 60).replace(/^@/, ''),
    avatar: imageUrl(user.avatar_thumb, user.avatar_medium, user.avatar_larger),
    // Legacy share API uses camelCase `createTime`; web API uses `create_time`.
    createdAt: integer(node.create_time ?? node.createTime),
    likes: integer(node.digg_count),
    replyCount: integer(node.reply_comment_total ?? node.reply_count),
    ipLabel: text(node.ip_label, 30),
  }
}

export function parsePublishedComment(rootJson: unknown): DouyinComment | null {
  const root = asObject(rootJson) ?? {}
  const node = root.comment ?? root.comment_info ?? asObject(root.data)?.comment
  return parseCommentNode(node)
}

export function parseComments(rootJson: unknown): DouyinCommentPage {
  const root = asObject(rootJson) ?? {}
  const items: DouyinComment[] = []
  for (const entry of asArray(root.comments)) {
    const comment = parseCommentNode(entry, `${items.length}`)
    if (comment) items.push(comment)
  }
  const hasMore = Boolean(numeric(root.has_more))
  const cursorValue = scalar(root.cursor)
  return {
    items,
    cursor: hasMore ? cursorValue || '0' : '0',
    hasMore: hasMore && Boolean(cursorValue),
  }
}

export function parseDanmakuPage(rootJson: unknown): DouyinDanmakuPage {
  const root = asObject(rootJson) ?? {}
  const items: DouyinDanmakuItem[] = []
  for (const entry of asArray(root.danmaku_list)) {
    const node = asObject(entry)
    if (!node) continue
    const content = text(node.text || node.content || node.danmaku_text, 100)
    if (!content) continue
    // Douyin danmaku `offset_time` is documented in milliseconds (same unit as
    // the start_time / end_time request window).
    const rawMs = node.offset_time ?? node.offset_ms ?? node.time_ms
    const offsetMs = rawMs !== undefined ? numeric(rawMs) : numeric(node.time) * 1000
    items.push({
      id: scalar(node.danmaku_id) || scalar(node.id) || scalar(node.did) || `${offsetMs}:${content}`,
      offsetMs: Math.max(0, Math.round(offsetMs)),
      text: content,
      diggCount: integer(node.digg_count),
    })
  }
  items.sort((left, right) => left.offsetMs - right.offsetMs)
  return { items, total: integer(root.total) || items.length }
}

function extractSearchAweme(entry: unknown): DouyinAweme | null {
  const node = asObject(entry)
  if (!node) return null
  for (const key of ['aweme_info', 'aweme', 'aweme_detail']) {
    const candidate = asObject(node[key])
    if (candidate) {
      const parsed = normalizeAweme(candidate, 'related')
      if (parsed) return parsed
    }
  }
  // Some search cells put aweme fields at the top level.
  return normalizeAweme(node, 'related')
}

export function parseSearchResponse(rootJson: unknown): DouyinSearchPage {
  const root = asObject(rootJson) ?? {}
  const items: DouyinAweme[] = []
  const seen = new Set<string>()
  for (const entry of asArray(root.data)) {
    const aweme = extractSearchAweme(entry)
    if (!aweme || seen.has(aweme.id)) continue
    seen.add(aweme.id)
    items.push(aweme)
  }
  const cursorRaw = root.cursor ?? root.min_cursor ?? root.offset
  const cursor = numeric(cursorRaw)
  return {
    items,
    cursor: cursor > 0 ? cursor : 0,
    hasMore: Boolean(numeric(root.has_more)),
    searchId: scalar(root.search_id) || scalar(root.log_pb?.impr_id),
  }
}

export function parseUserProfile(rootJson: unknown): DouyinAuthor | null {
  const root = asObject(rootJson) ?? {}
  const user = asObject(root.user_info) || asObject(root.user)
  if (!user) return null
  const author = parseAuthor(user)
  if (!author.nickname && !author.secUid && !author.uid) return null
  return author
}

export function responseMessage(rootJson: unknown): { statusCode: number; message: string } {
  const root = asObject(rootJson) ?? {}
  return {
    statusCode: numeric(root.status_code),
    message: text(root.status_msg || root.message || root.msg, 160),
  }
}
