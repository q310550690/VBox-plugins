// SPDX-License-Identifier: GPL-3.0-only
// Official YouTube channels crawler (RSS feeds are public and tiny) and a
// public Invidious API resolver for HLS playback streams. No DRM bypass:
// only videos that the channel itself publishes publicly are handled.
import type { HttpJsonClient, MediaDetail, MediaItem } from './types'

export const YOUTUBE_WEB = 'https://www.youtube.com'
export const YOUTUBE_FEED = `${YOUTUBE_WEB}/feeds/videos.xml`

export const YOUTUBE_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
}

export const YT_API_HEADERS: Record<string, string> = {
  'User-Agent': YOUTUBE_HEADERS['User-Agent'],
  Accept: 'application/json',
}

export interface YouTubeChannel {
  id: string
  name: string
  handle: string
}

/** Verified official channels (BL / LGBTQ+ focused or with large official BL libraries). */
export const YOUTUBE_CHANNELS: readonly YouTubeChannel[] = [
  { id: 'UC8BzJM6_VbZTdiNLD4R1jxQ', name: 'GMMTV OFFICIAL', handle: '@GMMTV' },
  { id: 'UC400oGKKf-GMgVBfmO9F7bg', name: 'MeMindY Official', handle: '@MeMindYOfficial' },
  { id: 'UCtcAQTSa2Ogq-eNzHQNBchQ', name: 'DomundiTV', handle: '@DomundiTV' },
  { id: 'UCPXE51seODgcGxLQF_X5jzQ', name: 'Studio Wabi Sabi', handle: '@StudioWabiSabi' },
  { id: 'UCB86p_-7ueY4yQwDLBXxCgw', name: 'STRONGBERRY', handle: '@StrongberryKr' },
  { id: 'UC_HtEPrXQYKJ9Pihwg0u1Rw', name: 'Mandee Channel', handle: '@MandeeWork' },
  { id: 'UCISGtaTLXAEliMLp1VJZsSg', name: 'CHANGE2561', handle: '@Change2561' },
]

/** Public Invidious instances used to resolve official public videos to HLS URLs. */
export const INVIDIOUS_INSTANCES: readonly string[] = [
  'https://yt.chocolatemoo53.com',
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
  'https://yewtu.be',
  'https://inv.nadeko.net',
]

const NOISE_PATTERN =
  /(?:#shorts|\btrailer\b|\bteaser\b|\bost\b|music video|behind the scenes|reaction|highlight|recap|preview|interview|fan meeting|concert|deleted scene)/i

function decodeXml(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (full, entity: string) => {
    const key = entity.toLowerCase()
    if (key === 'amp') return '&'
    if (key === 'lt') return '<'
    if (key === 'gt') return '>'
    if (key === 'quot') return '"'
    if (key === 'apos') return "'"
    if (key === 'nbsp') return ' '
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : full
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : full
    }
    return full
  })
}

function stripCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim()
}

function tagText(xml: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = xml.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, 'i'))
  return match ? decodeXml(stripCdata(match[1])) : ''
}

function entryThumbnail(entry: string, videoId: string): string {
  const match = entry.match(/<media:thumbnail[^>]*\burl=["']([^"']+)["']/i)
  const url = match ? decodeXml(match[1]) : ''
  if (url) return url
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''
}

export function parseYouTubeFeed(xml: string, channel: Pick<YouTubeChannel, 'name'>): MediaItem[] {
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].map((match) => match[1])
  const out: MediaItem[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const videoId = tagText(entry, 'yt:videoId') || tagText(entry, 'id').replace(/^yt:video:/, '')
    if (!/^[\w-]{6,20}$/.test(videoId) || seen.has(videoId)) continue
    seen.add(videoId)
    const title = tagText(entry, 'title').trim() || tagText(entry, 'media:title').trim() || `YouTube ${videoId}`
    const published = tagText(entry, 'published').trim()
    const channelName = tagText(entry, 'name').trim() || channel.name
    const description = tagText(entry, 'media:description').trim()
    const cover = entryThumbnail(entry, videoId)
    out.push({
      key: `youtube:${videoId}`,
      source: 'youtube',
      sourceId: videoId,
      slug: videoId,
      title,
      cover: cover || undefined,
      description: description ? description.slice(0, 800) : undefined,
      tags: ['YouTube', '官方频道', channel.name],
      countries: [],
      kind: 'other',
      url: `${YOUTUBE_WEB}/watch?v=${videoId}`,
      channelName,
      publishedText: published ? published.slice(0, 10) : undefined,
      playable: true,
    })
  }
  return out
}

export async function fetchYouTubeFeed(
  client: HttpJsonClient,
  channel: YouTubeChannel,
): Promise<MediaItem[]> {
  if (!client.text) throw new Error('当前网络客户端不支持文本请求')
  const xml = await client.text(`${YOUTUBE_FEED}?channel_id=${encodeURIComponent(channel.id)}`, {
    headers: YOUTUBE_HEADERS,
    timeoutMs: 20000,
  })
  return parseYouTubeFeed(xml, channel)
}

/** Fetch the latest videos of all configured official channels. */
export async function fetchYouTubeOfficial(client: HttpJsonClient): Promise<MediaItem[]> {
  const results = await Promise.allSettled(
    YOUTUBE_CHANNELS.map((channel) => fetchYouTubeFeed(client, channel)),
  )
  const merged: MediaItem[] = []
  const seen = new Set<string>()
  let failures = 0
  for (const result of results) {
    if (result.status === 'rejected') {
      failures += 1
      continue
    }
    for (const item of result.value) {
      if (seen.has(item.key)) continue
      if (NOISE_PATTERN.test(item.title)) continue
      seen.add(item.key)
      merged.push(item)
    }
  }
  if (failures === results.length) throw new Error('YouTube 官方频道加载失败')
  return merged.sort((a, b) => (b.publishedText || '').localeCompare(a.publishedText || ''))
}

export interface YouTubeVideoInfo {
  videoId: string
  title: string
  author: string
  description: string
  lengthSeconds?: number
  publishedText?: string
  viewCount?: number
  cover: string
  hlsUrl?: string
  progressiveUrl?: string
}

interface InvidiousFormat {
  url?: unknown
  qualityLabel?: unknown
  container?: unknown
}

interface InvidiousVideoRaw {
  title?: unknown
  author?: unknown
  description?: unknown
  lengthSeconds?: unknown
  publishedText?: unknown
  viewCount?: unknown
  hlsUrl?: unknown
  formatStreams?: unknown
  videoThumbnails?: unknown
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function normalizeInvidiousVideo(raw: InvidiousVideoRaw, videoId: string): YouTubeVideoInfo {
  const title = asString(raw.title)
  if (!title) throw new Error('Invidious 返回数据无效')
  const formats = Array.isArray(raw.formatStreams) ? (raw.formatStreams as InvidiousFormat[]) : []
  let progressiveUrl: string | undefined
  for (const format of formats) {
    const url = asString(format.url)
    if (url) {
      progressiveUrl = url
      break
    }
  }
  const hlsUrl = asString(raw.hlsUrl)
  if (!hlsUrl && !progressiveUrl) throw new Error('未获取到可播放流')
  const thumbs = Array.isArray(raw.videoThumbnails) ? (raw.videoThumbnails as Array<{ url?: unknown }>) : []
  const cover =
    thumbs.map((entry) => asString(entry?.url)).find((url) => url.length > 0) ||
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
  return {
    videoId,
    title,
    author: asString(raw.author) || 'YouTube',
    description: asString(raw.description),
    lengthSeconds: asNumber(raw.lengthSeconds),
    publishedText: asString(raw.publishedText) || undefined,
    viewCount: asNumber(raw.viewCount),
    cover,
    hlsUrl: hlsUrl || undefined,
    progressiveUrl: progressiveUrl || undefined,
  }
}

async function tryInvidious<T>(
  client: HttpJsonClient,
  path: string,
  validate: (value: unknown) => T,
): Promise<T> {
  let lastError: unknown = null
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const raw = await client.json<unknown>(`${base}${path}`, {
        headers: YT_API_HEADERS,
        timeoutMs: 15000,
      })
      return validate(raw)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Invidious 实例不可用')
}

export async function fetchYouTubeVideo(
  client: HttpJsonClient,
  videoId: string,
): Promise<YouTubeVideoInfo> {
  const id = videoId.trim()
  if (!id) throw new Error('缺少 YouTube 视频 ID')
  return tryInvidious(client, `/api/v1/videos/${encodeURIComponent(id)}`, (raw) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invidious 返回数据无效')
    return normalizeInvidiousVideo(raw as InvidiousVideoRaw, id)
  })
}

export function youtubeInfoToDetail(info: YouTubeVideoInfo): MediaDetail {
  return {
    key: `youtube:${info.videoId}`,
    source: 'youtube',
    sourceId: info.videoId,
    slug: info.videoId,
    title: info.title,
    cover: info.cover,
    description: info.description || undefined,
    tags: ['YouTube', '官方频道', info.author],
    countries: [],
    kind: 'other',
    url: `${YOUTUBE_WEB}/watch?v=${info.videoId}`,
    channelName: info.author,
    publishedText: info.publishedText,
    durationSec: info.lengthSeconds,
    playable: true,
    episodes: [],
    related: [],
    releaseStatus: '官方公开视频',
  }
}

interface InvidiousSearchItem {
  type?: unknown
  videoId?: unknown
  title?: unknown
  author?: unknown
  lengthSeconds?: unknown
  viewCountText?: unknown
  publishedText?: unknown
  videoThumbnails?: unknown
}

export async function searchYouTube(client: HttpJsonClient, query: string): Promise<MediaItem[]> {
  const keyword = query.trim()
  if (!keyword) return []
  try {
    const raw = await tryInvidious(
      client,
      `/api/v1/search?q=${encodeURIComponent(keyword)}&type=video&page=1`,
      (value) => value,
    )
    if (!Array.isArray(raw)) return []
    const out: MediaItem[] = []
    const seen = new Set<string>()
    for (const entry of raw as InvidiousSearchItem[]) {
      if (asString(entry.type) !== 'video') continue
      const videoId = asString(entry.videoId)
      const title = asString(entry.title)
      if (!videoId || !title || seen.has(videoId)) continue
      seen.add(videoId)
      const thumbs = Array.isArray(entry.videoThumbnails)
        ? (entry.videoThumbnails as Array<{ url?: unknown }>)
        : []
      const cover =
        thumbs.map((thumb) => asString(thumb?.url)).find((url) => url.length > 0) ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
      out.push({
        key: `youtube:${videoId}`,
        source: 'youtube',
        sourceId: videoId,
        slug: videoId,
        title,
        cover,
        description: asString(entry.author) || undefined,
        tags: ['YouTube', '官方频道'],
        countries: [],
        kind: 'other',
        url: `${YOUTUBE_WEB}/watch?v=${videoId}`,
        channelName: asString(entry.author) || 'YouTube',
        publishedText: asString(entry.publishedText) || undefined,
        durationSec: asNumber(entry.lengthSeconds),
        playable: true,
      })
    }
    return out
  } catch {
    return []
  }
}
