// SPDX-License-Identifier: GPL-3.0-only
// Jellyfin media-server adapter: browse the user's own server library and
// build direct stream URLs for in-app playback / download.
import type { EpisodeItem, HttpJsonClient, MediaDetail, MediaItem } from './types'

export interface JellyfinConfig {
  url: string
  apiKey: string
  userId?: string
}

interface JellyfinUserRaw {
  Id?: unknown
  Name?: unknown
}

interface JellyfinItemRaw {
  Id?: unknown
  Name?: unknown
  Type?: unknown
  ProductionYear?: unknown
  Overview?: unknown
  CommunityRating?: unknown
  RunTimeTicks?: unknown
  ImageTags?: unknown
  Genres?: unknown
  IndexNumber?: unknown
  ParentIndexNumber?: unknown
  SeriesName?: unknown
  ChildCount?: unknown
}

interface JellyfinItemsResponse {
  Items?: unknown
  TotalRecordCount?: unknown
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

export function normalizeJellyfinBase(raw: string): string {
  const text = raw.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(text)) throw new Error('Jellyfin 地址需以 http:// 或 https:// 开头')
  try {
    const url = new URL(text)
    if (!url.hostname) throw new Error('invalid')
  } catch {
    throw new Error('Jellyfin 地址格式无效')
  }
  return text
}

function withKey(url: string, apiKey: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(apiKey)}`
}

export function buildJellyfinStreamUrl(config: JellyfinConfig, itemId: string): string {
  const base = normalizeJellyfinBase(config.url)
  return withKey(
    `${base}/Videos/${encodeURIComponent(itemId)}/stream?static=true&MediaSourceId=${encodeURIComponent(itemId)}`,
    config.apiKey,
  )
}

export function buildJellyfinDownloadUrl(config: JellyfinConfig, itemId: string): string {
  const base = normalizeJellyfinBase(config.url)
  return withKey(`${base}/Videos/${encodeURIComponent(itemId)}/download`, config.apiKey)
}

function jellyfinAuthHeaders(config: JellyfinConfig): Record<string, string> {
  return {
    Accept: 'application/json',
    'X-Emby-Token': config.apiKey,
  }
}

export async function fetchJellyfinUsers(
  client: HttpJsonClient,
  config: JellyfinConfig,
): Promise<{ id: string; name: string }[]> {
  const base = normalizeJellyfinBase(config.url)
  if (!config.apiKey.trim()) throw new Error('缺少 Jellyfin API Key')
  const raw = await client.json<unknown>(withKey(`${base}/Users`, config.apiKey), {
    headers: jellyfinAuthHeaders(config),
    timeoutMs: 15000,
  })
  if (!Array.isArray(raw)) throw new Error('Jellyfin 用户列表返回无效')
  const users: { id: string; name: string }[] = []
  for (const entry of raw as JellyfinUserRaw[]) {
    const id = asString(entry?.Id)
    if (!id) continue
    users.push({ id, name: asString(entry?.Name) || id })
  }
  if (!users.length) throw new Error('Jellyfin 服务器没有可用用户')
  return users
}

async function resolveUserId(client: HttpJsonClient, config: JellyfinConfig): Promise<string> {
  const saved = asString(config.userId)
  if (saved) return saved
  const users = await fetchJellyfinUsers(client, config)
  return users[0].id
}

function jellyfinImageUrl(config: JellyfinConfig, id: string, raw: JellyfinItemRaw): string | undefined {
  const tags = raw.ImageTags
  if (!tags || typeof tags !== 'object') return undefined
  const primary = asString((tags as Record<string, unknown>).Primary)
  if (!primary) return undefined
  const base = normalizeJellyfinBase(config.url)
  return withKey(
    `${base}/Items/${encodeURIComponent(id)}/Images/Primary?maxHeight=450&tag=${encodeURIComponent(primary)}`,
    config.apiKey,
  )
}

function mapJellyfinItem(
  raw: JellyfinItemRaw,
  config: JellyfinConfig,
  overrideKind?: 'episode',
): MediaItem | null {
  const id = asString(raw.Id)
  if (!id) return null
  const type = asString(raw.Type)
  const isSeries = type === 'Series'
  const isMovie = type === 'Movie'
  if (overrideKind !== 'episode' && !isSeries && !isMovie) return null
  const base = normalizeJellyfinBase(config.url)
  const genres = Array.isArray(raw.Genres)
    ? raw.Genres.map((entry) => asString(entry)).filter((entry) => entry.length > 0)
    : []
  const year = asNumber(raw.ProductionYear)
  const rating = asNumber(raw.CommunityRating)
  const ticks = asNumber(raw.RunTimeTicks)
  const durationMin = ticks && ticks > 0 ? Math.round(ticks / 600_000_000) : undefined
  const playable = overrideKind === 'episode' || isMovie
  return {
    key: `jellyfin:${id}`,
    source: 'jellyfin',
    sourceId: id,
    slug: id,
    title: asString(raw.Name) || `Jellyfin #${id}`,
    year: year && year > 0 ? year : undefined,
    cover: jellyfinImageUrl(config, id, raw),
    description: asString(raw.Overview) || undefined,
    tags: ['Jellyfin', ...genres.slice(0, 4)],
    countries: [],
    kind: isSeries ? 'series' : overrideKind === 'episode' ? 'other' : 'movie',
    isSeries,
    rating: rating && rating > 0 ? rating : undefined,
    url: `${base}/web/#/details?id=${encodeURIComponent(id)}`,
    channelName: 'Jellyfin',
    durationMin: durationMin && durationMin > 0 ? durationMin : undefined,
    playable,
    playUrl: playable ? buildJellyfinStreamUrl(config, id) : undefined,
  }
}

export async function fetchJellyfinLibrary(
  client: HttpJsonClient,
  config: JellyfinConfig,
): Promise<{ userId: string; items: MediaItem[] }> {
  const userId = await resolveUserId(client, config)
  const base = normalizeJellyfinBase(config.url)
  const query = new URLSearchParams({
    Recursive: 'true',
    IncludeItemTypes: 'Movie,Series',
    Fields: 'ProductionYear,Overview,CommunityRating,RunTimeTicks,Path',
    ImageTypeLimit: '1',
    EnableImageTypes: 'Primary',
    SortBy: 'SortName',
    Limit: '200',
  })
  const url = withKey(
    `${base}/Users/${encodeURIComponent(userId)}/Items?${query.toString()}`,
    config.apiKey,
  )
  const data = await client.json<JellyfinItemsResponse>(url, {
    headers: jellyfinAuthHeaders(config),
    timeoutMs: 20000,
  })
  if (!data || typeof data !== 'object' || !Array.isArray(data.Items)) {
    throw new Error('Jellyfin 媒体库返回无效')
  }
  const items: MediaItem[] = []
  for (const raw of data.Items as JellyfinItemRaw[]) {
    const item = mapJellyfinItem(raw, config)
    if (item) items.push(item)
  }
  return { userId, items }
}

export async function fetchJellyfinDetail(
  client: HttpJsonClient,
  config: JellyfinConfig,
  itemId: string,
): Promise<MediaDetail> {
  const id = itemId.trim()
  if (!id) throw new Error('缺少 Jellyfin 条目 ID')
  const userId = await resolveUserId(client, config)
  const base = normalizeJellyfinBase(config.url)
  const raw = await client.json<JellyfinItemRaw>(
    withKey(`${base}/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(id)}`, config.apiKey),
    { headers: jellyfinAuthHeaders(config), timeoutMs: 15000 },
  )
  const baseItem = mapJellyfinItem(raw, config)
  if (!baseItem) throw new Error('Jellyfin 条目数据无效')

  const episodes: EpisodeItem[] = []
  if (baseItem.isSeries) {
    const episodeUrl = `${base}/Shows/${encodeURIComponent(id)}/Episodes?userId=${encodeURIComponent(userId)}&Fields=Overview&api_key=${encodeURIComponent(config.apiKey)}`
    const data = await client.json<JellyfinItemsResponse>(episodeUrl, {
      headers: jellyfinAuthHeaders(config),
      timeoutMs: 20000,
    })
    const rawEpisodes = Array.isArray(data?.Items) ? (data.Items as JellyfinItemRaw[]) : []
    for (const rawEpisode of rawEpisodes) {
      const epId = asString(rawEpisode.Id)
      if (!epId) continue
      const streamUrl = buildJellyfinStreamUrl(config, epId)
      episodes.push({
        id: epId,
        slug: epId,
        title: asString(rawEpisode.Name) || `第 ${asNumber(rawEpisode.IndexNumber) ?? '?'} 集`,
        episode: asNumber(rawEpisode.IndexNumber),
        season: asNumber(rawEpisode.ParentIndexNumber),
        available: true,
        url: streamUrl,
        streamUrl,
        playable: true,
      })
    }
    episodes.sort((a, b) => {
      const seasonDiff = (a.season ?? 0) - (b.season ?? 0)
      if (seasonDiff !== 0) return seasonDiff
      return (a.episode ?? 0) - (b.episode ?? 0)
    })
  }

  return {
    ...baseItem,
    playable: true,
    episodes,
    episodeCount: episodes.length || undefined,
    related: [],
    releaseStatus: baseItem.isSeries ? `共 ${episodes.length} 集` : undefined,
  }
}
