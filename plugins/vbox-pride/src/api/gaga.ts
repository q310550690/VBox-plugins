// SPDX-License-Identifier: GPL-3.0-only
// GagaOOLala public web API adapter. Catalogues and metadata are fetched
// without login with the same public endpoints used by gagaoolala.com.
import type {
  EpisodeItem,
  GagaPlaylist,
  HomeCatalog,
  HttpJsonClient,
  MediaDetail,
  MediaItem,
  MediaKind,
} from './types'

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export const GAGA_ORIGIN = 'https://www.gagaoolala.com'
export const GAGA_LANG = 'en'
export const GAGA_API = `${GAGA_ORIGIN}/api`
export const GAGA_WEB_REFERER = `${GAGA_ORIGIN}/${GAGA_LANG}/home`

export const GAGA_HEADERS: Record<string, string> = {
  'User-Agent': USER_AGENT,
  Accept: 'application/json',
  Referer: GAGA_WEB_REFERER,
  Origin: GAGA_ORIGIN,
}

interface GagaEnvelope<T> {
  success?: number
  msg?: string
  data?: T
}

interface GagaPoster {
  url?: unknown
  thumb_url?: unknown
}

interface GagaVideoRaw {
  id?: unknown
  category_id?: unknown
  slug?: unknown
  name_local?: unknown
  year_released?: unknown
  duration_min?: unknown
  episode?: unknown
  season?: unknown
  subtitles?: unknown
  type?: unknown
  name?: unknown
  description?: unknown
  country?: unknown
  langs?: unknown
  director?: unknown
  actor?: unknown
  tags?: unknown
  is_free?: unknown
  is_series?: unknown
  is_coming_soon?: unknown
  date_start?: unknown
  poster?: GagaPoster | null
  url?: unknown
  __extra?: unknown
}

interface GagaEpisodeRaw {
  id?: unknown
  slug?: unknown
  name?: unknown
  name_local?: unknown
  is_free?: unknown
  is_series?: unknown
  season?: unknown
  episode?: unknown
  availability?: { status?: unknown; available_at?: unknown; available_until?: unknown } | null
  is_coming_soon?: unknown
}

interface GagaAvailabilityRaw {
  status?: unknown
  available_at?: unknown
  available_until?: unknown
}

interface GagaDetailRaw extends GagaVideoRaw {
  episodes?: unknown
  seasons?: unknown
  availability?: GagaAvailabilityRaw | null
  trailers?: unknown
  intro?: unknown
}

interface GagaPlaylistRaw {
  id?: unknown
  name?: unknown
  type?: unknown
  videos?: unknown
}

// Defensive readers for loosely typed upstream JSON.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function strArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      const text = item.trim()
      if (text) out.push(text)
      continue
    }
    if (isRecord(item)) {
      const text = str(item.name) || str(item.name_local) || str(item.key)
      if (text) out.push(text)
    }
  }
  return out
}

const COUNTRY_LABELS: Record<string, string> = {
  'south korea': '韩国',
  korea: '韩国',
  japan: '日本',
  taiwan: '中国台湾',
  china: '中国大陆',
  'hong kong': '中国香港',
  macau: '中国澳门',
  thailand: '泰国',
  philippines: '菲律宾',
  usa: '美国',
  'united states': '美国',
  uk: '英国',
  'u.k.': '英国',
  'united kingdom': '英国',
  france: '法国',
  spain: '西班牙',
  germany: '德国',
  italy: '意大利',
  brazil: '巴西',
  mexico: '墨西哥',
  argentina: '阿根廷',
  india: '印度',
  singapore: '新加坡',
  vietnam: '越南',
  iran: '伊朗',
  belgium: '比利时',
  israel: '以色列',
  denmark: '丹麦',
  hungary: '匈牙利',
  norway: '挪威',
  colombia: '哥伦比亚',
  australia: '澳大利亚',
  canada: '加拿大',
  indonesia: '印度尼西亚',
  malaysia: '马来西亚',
}

export function localizeGagaCountry(raw: string): string {
  const key = raw.trim().toLowerCase()
  return COUNTRY_LABELS[key] || raw.trim()
}

function localizeCountries(value: unknown): string[] {
  const out: string[] = []
  for (const name of strArray(value)) {
    const label = localizeGagaCountry(name)
    if (label && !out.includes(label)) out.push(label)
  }
  return out
}

function uniqueTags(tags: string[]): string[] {
  const out: string[] = []
  for (const raw of tags) {
    const tag = raw.trim()
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

function gagaKind(raw: GagaVideoRaw): MediaKind {
  const type = num(raw.type)
  const series = num(raw.is_series)
  if (type === 4 || series === 4) return 'vertical'
  if (type === 2 || series === 2) return 'series'
  const tags = strArray(raw.tags)
  if (tags.includes('Verticals')) return 'vertical'
  if (tags.includes('Series')) return 'series'
  if (tags.includes('Movies')) return 'movie'
  if (tags.includes('Shorts')) return 'short'
  return 'other'
}

function gagaCover(raw: GagaVideoRaw): string | undefined {
  const poster = raw.poster
  if (!isRecord(poster)) return undefined
  const url = str(poster.url) || str(poster.thumb_url)
  return url || undefined
}

export function normalizeGagaVideo(raw: GagaVideoRaw): MediaItem | null {
  const id = str(raw.id)
  if (!id) return null
  const slug = str(raw.slug)
  const title = str(raw.name) || str(raw.name_local) || `GagaOOLala #${id}`
  const localTitleRaw = str(raw.name_local)
  const localTitle = localTitleRaw && localTitleRaw !== title ? localTitleRaw : undefined
  const tags = uniqueTags(strArray(raw.tags))
  const kind = gagaKind(raw)
  const freeTier = num(raw.is_free) ?? 0
  const year = num(raw.year_released)
  const durationMin = num(raw.duration_min)
  const item: MediaItem = {
    key: `gaga:${id}`,
    source: 'gaga',
    sourceId: id,
    slug,
    title,
    localTitle,
    year: year && year > 0 ? year : undefined,
    cover: gagaCover(raw),
    description: str(raw.description) || undefined,
    tags,
    countries: localizeCountries(raw.country),
    freeTier,
    isSeries: kind === 'series' || kind === 'vertical',
    kind,
    isComingSoon: num(raw.is_coming_soon) === 1,
    durationMin: durationMin && durationMin > 0 ? durationMin : undefined,
    actors: strArray(raw.actor),
    directors: strArray(raw.director),
    url: str(raw.url) || `${GAGA_ORIGIN}/${GAGA_LANG}/videos/${id}/${slug}`,
  }
  return item
}

function normalizeGagaEpisode(raw: GagaEpisodeRaw): EpisodeItem | null {
  const id = str(raw.id)
  if (!id) return null
  const slug = str(raw.slug)
  const availability = isRecord(raw.availability) ? raw.availability : {}
  const status = str(availability.status)
  const availableAt = num(availability.available_at)
  const comingSoon = num(raw.is_coming_soon) === 1
  const available = !comingSoon && (status === '' || status === 'available')
  let statusText: string | undefined
  if (!available) {
    if (status === 'upcoming' && availableAt) statusText = `${formatDate(availableAt)} 上线`
    else if (comingSoon) statusText = '即将上线'
    else if (status) statusText = status === 'expired' ? '已下架' : status
  }
  return {
    id,
    slug,
    title: str(raw.name) || `第 ${num(raw.episode) ?? '?'} 集`,
    episode: num(raw.episode),
    season: num(raw.season),
    freeTier: num(raw.is_free) ?? 0,
    available,
    statusText,
    url: `${GAGA_ORIGIN}/${GAGA_LANG}/videos/${id}/${slug}`,
  }
}

/** Format a GagaOOLala unix timestamp (seconds) as a Beijing-time date. */
export function formatDate(unixSeconds: number): string {
  const date = new Date((unixSeconds + 8 * 3600) * 1000)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

function gagaEnvelopeData<T>(env: GagaEnvelope<T>, label: string): T {
  if (!isRecord(env) || env.success !== 1) {
    const msg = isRecord(env) ? str(env.msg) : ''
    throw new Error(msg || `${label}失败`)
  }
  return (env.data ?? ([] as unknown)) as T
}

function headersFor(pathReferer: string): Record<string, string> {
  return { ...GAGA_HEADERS, Referer: pathReferer || GAGA_HEADERS.Referer }
}

export async function fetchGagaPlaylists(client: HttpJsonClient): Promise<HomeCatalog> {
  const url = `${GAGA_API}/v3.0/${GAGA_LANG}/playlists`
  const env = await client.json<GagaEnvelope<unknown>>(url, {
    headers: headersFor(GAGA_WEB_REFERER),
    timeoutMs: 30000,
  })
  const data = gagaEnvelopeData(env, '加载 GagaOOLala 频道')
  if (!Array.isArray(data)) return { all: [], playlists: [] }

  const seen = new Set<string>()
  const all: MediaItem[] = []
  const playlists: GagaPlaylist[] = []

  for (const rawPlaylist of data as GagaPlaylistRaw[]) {
    if (!isRecord(rawPlaylist)) continue
    const id = num(rawPlaylist.id) ?? 0
    const name = str(rawPlaylist.name)
    const videos = Array.isArray(rawPlaylist.videos) ? rawPlaylist.videos : []
    const items: MediaItem[] = []
    for (const rawVideo of videos) {
      if (!isRecord(rawVideo)) continue
      const item = normalizeGagaVideo(rawVideo as GagaVideoRaw)
      if (!item) continue
      if (!items.some((existing) => existing.key === item.key)) items.push(item)
      if (!seen.has(item.key)) {
        seen.add(item.key)
        all.push(item)
      }
    }
    if (name) playlists.push({ id, name, items })
  }

  return { all, playlists }
}

export async function searchGaga(
  client: HttpJsonClient,
  query: string,
  order: 'rc' | 'p' = 'rc',
): Promise<MediaItem[]> {
  const keyword = query.trim()
  if (!keyword) return []
  const url = `${GAGA_API}/v3.0/${GAGA_LANG}/playlists/search?q=${encodeURIComponent(keyword)}&o=${order}`
  const env = await client.json<GagaEnvelope<{ videos?: unknown }>>(url, {
    headers: headersFor(`${GAGA_ORIGIN}/${GAGA_LANG}/search?q=${encodeURIComponent(keyword)}`),
    timeoutMs: 30000,
  })
  const data = gagaEnvelopeData(env, '搜索 GagaOOLala')
  const videos = isRecord(data) && Array.isArray(data.videos) ? data.videos : []
  const out: MediaItem[] = []
  const seen = new Set<string>()
  for (const raw of videos) {
    if (!isRecord(raw)) continue
    const item = normalizeGagaVideo(raw as GagaVideoRaw)
    if (!item || seen.has(item.key)) continue
    seen.add(item.key)
    out.push(item)
  }
  return out
}

export async function fetchGagaPopularKeywords(client: HttpJsonClient): Promise<string[]> {
  const url = `${GAGA_API}/v3.0/${GAGA_LANG}/popular-keywords`
  const env = await client.json<GagaEnvelope<unknown>>(url, {
    headers: headersFor(GAGA_WEB_REFERER),
    timeoutMs: 15000,
  })
  const data = gagaEnvelopeData(env, '加载热门搜索')
  return Array.isArray(data) ? data.map((item) => str(item)).filter((item) => item.length > 0) : []
}

export async function fetchGagaDetail(
  client: HttpJsonClient,
  sourceId: string,
  slug: string,
): Promise<MediaDetail> {
  const id = sourceId.trim()
  if (!id) throw new Error('缺少 GagaOOLala 剧集 ID')
  const safeSlug = slug.trim() || 'video'
  const url = `${GAGA_API}/v3.0/${GAGA_LANG}/videos/${encodeURIComponent(id)}/${encodeURIComponent(safeSlug)}`
  const env = await client.json<GagaEnvelope<unknown>>(url, {
    headers: headersFor(`${GAGA_ORIGIN}/${GAGA_LANG}/videos/${id}/${safeSlug}`),
    timeoutMs: 20000,
  })
  const data = gagaEnvelopeData(env, '加载 GagaOOLala 详情')
  if (!isRecord(data)) throw new Error('GagaOOLala 详情数据为空')
  const raw = data as GagaDetailRaw
  const base = normalizeGagaVideo(raw)
  if (!base) throw new Error('GagaOOLala 详情数据无效')

  const episodes: EpisodeItem[] = []
  if (Array.isArray(raw.episodes)) {
    for (const epRaw of raw.episodes) {
      if (!isRecord(epRaw)) continue
      const ep = normalizeGagaEpisode(epRaw as GagaEpisodeRaw)
      if (ep) episodes.push(ep)
    }
  }
  episodes.sort((a, b) => {
    const seasonDiff = (a.season ?? 0) - (b.season ?? 0)
    if (seasonDiff !== 0) return seasonDiff
    return (a.episode ?? 0) - (b.episode ?? 0)
  })

  const subtitles = strArray(raw.subtitles)
  const languages = strArray(raw.langs)
  const availability = isRecord(raw.availability) ? raw.availability : undefined
  const releaseStatus = availability ? str(availability.status) : undefined
  const trailerUrl = firstTrailerUrl(raw.trailers)

  return {
    ...base,
    description: base.description || str(raw.intro) || undefined,
    episodes,
    episodeCount: episodes.length || undefined,
    related: [],
    subtitles: subtitles.length ? subtitles : undefined,
    languages: languages.length ? languages : undefined,
    releaseStatus: releaseStatus || undefined,
    trailerUrl,
  }
}

function firstTrailerUrl(trailers: unknown): string | undefined {
  if (!Array.isArray(trailers)) return undefined
  for (const raw of trailers) {
    if (!isRecord(raw)) continue
    const url = str(raw.url)
    if (url) return url
  }
  return undefined
}

export async function fetchGagaRelated(
  client: HttpJsonClient,
  sourceId: string,
  slug: string,
): Promise<MediaItem[]> {
  const id = sourceId.trim()
  if (!id) return []
  const safeSlug = slug.trim() || 'video'
  const url = `${GAGA_API}/v3.0/${GAGA_LANG}/videos/${encodeURIComponent(id)}/${encodeURIComponent(safeSlug)}/related`
  const env = await client.json<GagaEnvelope<unknown>>(url, {
    headers: headersFor(`${GAGA_ORIGIN}/${GAGA_LANG}/videos/${id}/${safeSlug}`),
    timeoutMs: 20000,
  })
  const data = gagaEnvelopeData(env, '加载相关推荐')
  if (!Array.isArray(data)) return []
  const out: MediaItem[] = []
  const seen = new Set<string>()
  for (const raw of data) {
    if (!isRecord(raw)) continue
    const item = normalizeGagaVideo(raw as GagaVideoRaw)
    if (!item || seen.has(item.key)) continue
    seen.add(item.key)
    out.push(item)
  }
  return out
}
