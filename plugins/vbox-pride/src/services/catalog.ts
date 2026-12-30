// SPDX-License-Identifier: GPL-3.0-only
// Aggregation logic shared by home, filter and detail pages: in-memory
// catalog cache, curated channels and GagaOOLala catalogue filters.
import type { HomeCatalog, HttpJsonClient, MediaItem } from '../api/types'
import { fetchGagaPlaylists } from '../api/gaga'
import { fetchVikiCurated } from '../api/viki'
import { fetchYouTubeOfficial } from '../api/youtube'

export type HomeChannelId = 'recommend' | 'youtube' | 'bl' | 'gay' | 'free' | 'originals' | 'viki'

export interface HomeChannel {
  id: HomeChannelId
  label: string
}

export const HOME_CHANNELS: readonly HomeChannel[] = [
  { id: 'recommend', label: '推荐' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'bl', label: 'BL' },
  { id: 'gay', label: 'Gay' },
  { id: 'free', label: '免费' },
  { id: 'originals', label: '原创' },
  { id: 'viki', label: 'Viki' },
]

const GAGA_TTL_MS = 10 * 60 * 1000
const VIKI_TTL_MS = 30 * 60 * 1000
const YOUTUBE_TTL_MS = 10 * 60 * 1000
const GAY_FOCUS_TAGS = ['Gay', 'BL', 'Queer', 'Transgender', 'Bisexual']

interface CacheEntry<T> {
  at: number
  value: T
}

let gagaCache: CacheEntry<HomeCatalog> | null = null
let vikiCache: CacheEntry<MediaItem[]> | null = null
let youtubeCache: CacheEntry<MediaItem[]> | null = null

export function clearCatalogCache(): void {
  gagaCache = null
  vikiCache = null
  youtubeCache = null
}

export async function loadGagaCatalog(
  client: HttpJsonClient,
  options: { fresh?: boolean } = {},
): Promise<HomeCatalog> {
  const now = Date.now()
  if (!options.fresh && gagaCache && now - gagaCache.at < GAGA_TTL_MS) return gagaCache.value
  try {
    const catalog = await fetchGagaPlaylists(client)
    gagaCache = { at: Date.now(), value: catalog }
    return catalog
  } catch (error) {
    if (gagaCache) return gagaCache.value
    throw error
  }
}

export async function loadVikiCurated(
  client: HttpJsonClient,
  options: { fresh?: boolean } = {},
): Promise<MediaItem[]> {
  const now = Date.now()
  if (!options.fresh && vikiCache && now - vikiCache.at < VIKI_TTL_MS) return vikiCache.value
  try {
    const items = await fetchVikiCurated(client)
    vikiCache = { at: Date.now(), value: items }
    return items
  } catch (error) {
    if (vikiCache) return vikiCache.value
    throw error
  }
}

export async function loadYouTubeOfficial(
  client: HttpJsonClient,
  options: { fresh?: boolean } = {},
): Promise<MediaItem[]> {
  const now = Date.now()
  if (!options.fresh && youtubeCache && now - youtubeCache.at < YOUTUBE_TTL_MS) return youtubeCache.value
  try {
    const items = await fetchYouTubeOfficial(client)
    youtubeCache = { at: Date.now(), value: items }
    return items
  } catch (error) {
    if (youtubeCache) return youtubeCache.value
    throw error
  }
}

function playlistItems(catalog: HomeCatalog, name: string): MediaItem[] {
  return catalog.playlists.find((playlist) => playlist.name === name)?.items ?? []
}

function mergeUnique(...groups: MediaItem[][]): MediaItem[] {
  const seen = new Set<string>()
  const out: MediaItem[] = []
  for (const group of groups) {
    for (const item of group) {
      if (seen.has(item.key)) continue
      seen.add(item.key)
      out.push(item)
    }
  }
  return out
}

export function hasAnyTag(item: MediaItem, tags: readonly string[]): boolean {
  return item.tags.some((tag) => tags.includes(tag))
}

export function isFreeTier(item: MediaItem): boolean {
  return typeof item.freeTier === 'number' && item.freeTier > 0
}

export function selectHomeChannel(catalog: HomeCatalog, channel: HomeChannelId): MediaItem[] {
  if (channel === 'viki' || channel === 'youtube') return []
  const bl = playlistItems(catalog, 'New BL Releases')
  const gay = playlistItems(catalog, 'New Gay Releases')
  if (channel === 'recommend') {
    const merged = mergeUnique(
      bl.slice(0, 24),
      gay.slice(0, 24),
      playlistItems(catalog, 'Must-Watch Series: Streaming Now').slice(0, 12),
    )
    return merged.length ? merged : catalog.all.slice(0, 48)
  }
  if (channel === 'bl') {
    return mergeUnique(
      bl,
      playlistItems(catalog, 'The Best of BL Movies'),
      playlistItems(catalog, 'My CBL Addiction'),
      playlistItems(catalog, "Top Dark BL Dramas You Can't Miss"),
    )
  }
  if (channel === 'gay') {
    return gay.length ? gay : catalog.all.filter((item) => item.tags.includes('Gay'))
  }
  if (channel === 'free') {
    return catalog.all.filter(
      (item) => isFreeTier(item) && hasAnyTag(item, GAY_FOCUS_TAGS) && !item.isComingSoon,
    )
  }
  if (channel === 'originals') {
    const originals = playlistItems(catalog, 'GagaOOLala Originals')
    if (originals.length) return originals
    return catalog.all.filter((item) => item.tags.includes('Originals'))
  }
  return []
}

export type TagFilter = 'all' | 'gay' | 'bl' | 'queer' | 'gl'
export type KindFilter = 'all' | 'series' | 'movie' | 'short' | 'vertical'
export type CountryFilter = 'all' | 'kr' | 'jp' | 'th' | 'tw' | 'cn' | 'west'
export type YearFilter = 'all' | '2026' | '2025' | '2024' | 'older'

export interface CatalogFilters {
  tag: TagFilter
  kind: KindFilter
  country: CountryFilter
  year: YearFilter
  freeOnly: boolean
}

export const DEFAULT_FILTERS: CatalogFilters = {
  tag: 'all',
  kind: 'all',
  country: 'all',
  year: 'all',
  freeOnly: false,
}

export const FILTER_TAG_OPTIONS: readonly { value: TagFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'gay', label: '男同' },
  { value: 'bl', label: 'BL' },
  { value: 'queer', label: '酷儿' },
  { value: 'gl', label: '女同' },
]

export const FILTER_KIND_OPTIONS: readonly { value: KindFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'series', label: '剧集' },
  { value: 'movie', label: '电影' },
  { value: 'short', label: '短片' },
  { value: 'vertical', label: '竖屏短剧' },
]

export const FILTER_COUNTRY_OPTIONS: readonly { value: CountryFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'kr', label: '韩国' },
  { value: 'jp', label: '日本' },
  { value: 'th', label: '泰国' },
  { value: 'tw', label: '中国台湾' },
  { value: 'cn', label: '中国大陆及港澳' },
  { value: 'west', label: '欧美' },
]

export const FILTER_YEAR_OPTIONS: readonly { value: YearFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: '2026', label: '2026' },
  { value: '2025', label: '2025' },
  { value: '2024', label: '2024' },
  { value: 'older', label: '2023 及更早' },
]

const WEST_COUNTRIES = [
  '美国',
  '英国',
  '法国',
  '西班牙',
  '德国',
  '意大利',
  '澳大利亚',
  '加拿大',
  '巴西',
  '墨西哥',
  '阿根廷',
  '新西兰',
  '比利时',
  '丹麦',
  '挪威',
  '匈牙利',
  '哥伦比亚',
]

function matchesTag(item: MediaItem, tag: TagFilter): boolean {
  if (tag === 'all') return true
  if (tag === 'gay') return item.tags.includes('Gay')
  if (tag === 'bl') return item.tags.includes('BL')
  if (tag === 'queer') {
    return item.tags.some((value) => ['Queer', 'Transgender', 'Bisexual'].includes(value))
  }
  if (tag === 'gl') return item.tags.includes('Lesbian') || item.tags.includes('GL')
  return true
}

function matchesCountry(item: MediaItem, country: CountryFilter): boolean {
  if (country === 'all') return true
  const has = (name: string): boolean => item.countries.includes(name)
  if (country === 'kr') return has('韩国')
  if (country === 'jp') return has('日本')
  if (country === 'th') return has('泰国')
  if (country === 'tw') return has('中国台湾')
  if (country === 'cn') return has('中国大陆') || has('中国香港') || has('中国澳门')
  if (country === 'west') return item.countries.some((name) => WEST_COUNTRIES.includes(name))
  return true
}

function matchesYear(item: MediaItem, year: YearFilter): boolean {
  if (year === 'all') return true
  if (!item.year) return false
  if (year === 'older') return item.year <= 2023
  return item.year === Number(year)
}

export function filterCatalog(items: readonly MediaItem[], filters: CatalogFilters): MediaItem[] {
  return items.filter((item) => {
    if (!matchesTag(item, filters.tag)) return false
    if (filters.kind !== 'all' && item.kind !== filters.kind) return false
    if (!matchesCountry(item, filters.country)) return false
    if (!matchesYear(item, filters.year)) return false
    if (filters.freeOnly && !isFreeTier(item)) return false
    return true
  })
}

export function countActiveFilters(filters: CatalogFilters): number {
  let count = 0
  if (filters.tag !== 'all') count += 1
  if (filters.kind !== 'all') count += 1
  if (filters.country !== 'all') count += 1
  if (filters.year !== 'all') count += 1
  if (filters.freeOnly) count += 1
  return count
}
