// SPDX-License-Identifier: GPL-3.0-only
// Viki public web/API adapter. Search uses the public same-origin endpoint
// used by viki.com, detail uses the public v4 container endpoint.
import type {
  HttpJsonClient,
  MediaDetail,
  MediaItem,
  MediaKind,
  VikiSearchPage,
} from './types'
import { USER_AGENT } from './gaga'

export const VIKI_WEB = 'https://www.viki.com'
export const VIKI_API = 'https://api.viki.io/v4'
export const VIKI_APP_ID = '100000a'

export const VIKI_SEARCH_HEADERS: Record<string, string> = {
  'User-Agent': USER_AGENT,
  Accept: 'application/json',
  Origin: VIKI_WEB,
  Referer: `${VIKI_WEB}/search`,
}

export const VIKI_API_HEADERS: Record<string, string> = {
  'User-Agent': USER_AGENT,
  Accept: 'application/json',
  Referer: `${VIKI_WEB}/`,
}

/**
 * Curated Viki BL / LGBTQ+ titles (all containers currently carry the
 * Viki BL + LGBTQ+ genre tags). Metadata is always fetched live from Viki.
 */
export const VIKI_CURATED_IDS = [
  '36971c', // Because of You 2020
  '37111c', // Where Your Eyes Linger
  '30705c', // Addicted
  '36748c', // HIStory 3: Make Our Days Count
  '36410c', // HIStory 3: Trapped
  '36096c', // HIStory 2
  '35898c', // HIStory 1
  '38763c', // My Tooth Your Love
  '38784c', // About Youth
  '38455c', // Plus and Minus
  '38172c', // Until We Meet Again
  '38300c', // Cherry Blossoms After Winter
  '38416c', // Cutie Pie
  '38510c', // Close Friend Season 2
  '38984c', // HIStory 5: Love In The Future
  '38978c', // Candy Color Paradox
  '39520c', // 2gether the Series
  '38218c', // My Love Mix-Up!
  '38232c', // My Beautiful Man
  '40085c', // You Are Mine
  '39525c', // Star in My Mind
  '40010c', // Stay With Me
  '38790c', // Roommates of Poongduck 304
  '38972c', // A Shoulder to Cry on
  '39518c', // My School President
  '38906c', // The New Employee
  '39574c', // Our Dating Sim
  '38561c', // To My Star 2
  '39516c', // 1000 Stars
  '39897c', // I Will Knock You
  '38983c', // Advance Bravely
] as const

export const VIKI_GENRE_NAMES: Record<string, string> = {
  '1g': '动作',
  '2g': '动画',
  '6g': '喜剧',
  '7g': '犯罪悬疑',
  '8g': '纪录',
  '9g': '剧情',
  '10g': '娱乐',
  '12g': '超自然',
  '17g': '音乐',
  '18g': '浪漫喜剧',
  '19g': '奇幻',
  '20g': '运动',
  '24g': '家庭',
  '25g': '古装',
  '26g': '惊悚悬疑',
  '1037g': '历史',
  '1038g': '偶像剧',
  '1040g': '医疗',
  '1041g': '情节剧',
  '1044g': '综艺',
  '1045g': '网络剧',
  '1047g': '短片',
  '1050g': '战争',
  '1055g': '旅行',
  '1063g': '恐怖',
  '1064g': '科幻',
  '1067g': 'BL',
  '1068g': '爱情',
  '1069g': '奖项',
  '1070g': '表演',
  '1071g': 'GL',
  '1072g': '冒险',
  '1073g': 'LGBTQ+',
}

const VIKI_COUNTRY_NAMES: Record<string, string> = {
  cn: '中国大陆',
  tw: '中国台湾',
  hk: '中国香港',
  mo: '中国澳门',
  kr: '韩国',
  jp: '日本',
  th: '泰国',
  us: '美国',
  gb: '英国',
  ph: '菲律宾',
  sg: '新加坡',
  vn: '越南',
  my: '马来西亚',
  id: '印度尼西亚',
  in: '印度',
  au: '澳大利亚',
  ca: '加拿大',
  fr: '法国',
  de: '德国',
  es: '西班牙',
  it: '意大利',
  br: '巴西',
  mx: '墨西哥',
  ar: '阿根廷',
  tr: '土耳其',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function localizedText(value: unknown, preferred: string[] = ['en', 'zh', 'zt']): string {
  if (!isRecord(value)) return str(value)
  for (const key of preferred) {
    const text = str(value[key])
    if (text) return text
  }
  for (const entry of Object.values(value)) {
    const text = str(entry)
    if (text) return text
  }
  return ''
}

function localTitleOf(titles: unknown, title: string): string | undefined {
  if (!isRecord(titles)) return undefined
  for (const key of ['zh', 'zt', 'zh-Hant', 'zh-Hans']) {
    const text = str(titles[key])
    if (text && text !== title) return text
  }
  return undefined
}

function imageUrl(images: unknown): string | undefined {
  if (!isRecord(images)) return undefined
  const poster = images.poster
  if (isRecord(poster)) {
    const url = str(poster.url)
    if (url) return url
  }
  const groups = ['thumbnails', 'title_thumbnails', 'billboards']
  for (const groupKey of groups) {
    const group = images[groupKey]
    if (!isRecord(group)) continue
    for (const shape of ['2:3', '2x3', '16:9', '16x9']) {
      const value = group[shape]
      if (Array.isArray(value) && isRecord(value[0])) {
        const url = str(value[0].url)
        if (url) return url
      } else if (isRecord(value)) {
        if (str(value.url)) return str(value.url)
        for (const nested of Object.values(value)) {
          if (isRecord(nested) && str(nested.url)) return str(nested.url)
        }
      }
    }
  }
  return undefined
}

function vikiGenres(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const entry of value) {
    const code = str(entry)
    if (!code) continue
    const name = VIKI_GENRE_NAMES[code] || code
    if (!out.includes(name)) out.push(name)
  }
  return out
}

function vikiCountry(value: unknown): string[] {
  if (!isRecord(value)) return []
  const code = str(value.country).toLowerCase()
  if (!code) return []
  const name = VIKI_COUNTRY_NAMES[code] || code.toUpperCase()
  return [name]
}

function vikiKind(raw: Record<string, unknown>, episodeCount?: number): MediaKind {
  const type = str(raw.type)
  if (type === 'movie') return 'movie'
  if (type === 'series') return 'series'
  if (episodeCount !== undefined && episodeCount > 0) return 'series'
  return 'other'
}

function normalizeVikiContainer(raw: unknown): MediaItem | null {
  if (!isRecord(raw)) return null
  if (str(raw.type) === 'person') return null
  const id = str(raw.id)
  if (!id) return null
  const titles = raw.titles
  const title = localizedText(titles, ['en', 'zh', 'zt']) || `Viki #${id}`
  const localTitle = localTitleOf(titles, title)
  const episodeCountRaw = isRecord(raw.episodes) ? num(raw.episodes.count) : undefined
  const blocking = isRecord(raw.blocking) ? raw.blocking : {}
  const reviewStats = isRecord(raw.review_stats) ? raw.review_stats : {}
  const rating = num(reviewStats.average_rating)
  const tags = vikiGenres(raw.genres)
  const kind = vikiKind(raw, episodeCountRaw)
  const webUrl = isRecord(raw.url) ? str(raw.url.web) : ''
  const item: MediaItem = {
    key: `viki:${id}`,
    source: 'viki',
    sourceId: id,
    slug: id,
    title,
    localTitle,
    cover: imageUrl(raw.images),
    description: localizedText(raw.descriptions) || undefined,
    tags,
    countries: vikiCountry(raw.origin),
    isSeries: kind === 'series',
    kind,
    rating: rating && rating > 0 ? rating : undefined,
    url: webUrl || `${VIKI_WEB}/tv/${id}`,
    isComingSoon: blocking.upcoming === true,
  }
  return item
}

interface VikiSearchEnvelope {
  data?: {
    items?: {
      more?: unknown
      count?: unknown
      response?: unknown
    }
  }
}

export async function fetchVikiSearch(
  client: HttpJsonClient,
  term: string,
  page = 1,
  perPage = 24,
): Promise<VikiSearchPage> {
  const keyword = term.trim()
  if (!keyword) return { items: [], hasMore: false, page, total: 0 }
  const safePage = Math.max(1, Math.floor(page))
  const safePerPage = Math.min(48, Math.max(1, Math.floor(perPage)))
  const query = `term=${encodeURIComponent(keyword)}&with_paging=true&per_page=${safePerPage}&il=en&cl=en&page=${safePage}`
  const url = `${VIKI_WEB}/v2/api/search?${query}`
  const env = await client.json<VikiSearchEnvelope>(url, {
    headers: {
      ...VIKI_SEARCH_HEADERS,
      Referer: `${VIKI_WEB}/search?q=${encodeURIComponent(keyword)}`,
    },
    timeoutMs: 20000,
  })
  const items = env?.data?.items
  if (!isRecord(items)) throw new Error('Viki 搜索返回数据无效')
  const response = Array.isArray(items.response) ? items.response : []
  const out: MediaItem[] = []
  const seen = new Set<string>()
  for (const raw of response) {
    const item = normalizeVikiContainer(raw)
    if (!item || seen.has(item.key)) continue
    seen.add(item.key)
    out.push(item)
  }
  return {
    items: out,
    hasMore: items.more === true,
    page: safePage,
    total: num(items.count) ?? out.length,
  }
}

export async function fetchVikiDetail(client: HttpJsonClient, sourceId: string): Promise<MediaDetail> {
  const id = sourceId.trim()
  if (!id) throw new Error('缺少 Viki 剧集 ID')
  const url = `${VIKI_API}/containers/${encodeURIComponent(id)}.json?app=${VIKI_APP_ID}`
  const raw = await client.json<unknown>(url, {
    headers: VIKI_API_HEADERS,
    timeoutMs: 20000,
  })
  const item = normalizeVikiContainer(raw)
  if (!item) throw new Error('Viki 详情数据无效')
  const record = raw as Record<string, unknown>
  const episodeCount = isRecord(record.episodes) ? num(record.episodes.count) : undefined
  const blocking = isRecord(record.blocking) ? record.blocking : {}
  const releaseStatus = blocking.upcoming === true
    ? '即将上线'
    : blocking.paywall === true
      ? '会员/付费内容'
      : undefined
  return {
    ...item,
    episodes: [],
    episodeCount: episodeCount && episodeCount > 0 ? episodeCount : undefined,
    related: [],
    releaseStatus,
  }
}

export async function fetchVikiCurated(
  client: HttpJsonClient,
  ids: readonly string[] = VIKI_CURATED_IDS,
  concurrency = 6,
): Promise<MediaItem[]> {
  const list = ids.filter((id) => typeof id === 'string' && id.trim().length > 0)
  if (!list.length) return []
  const results: (MediaItem | null)[] = new Array(list.length).fill(null)
  let cursor = 0
  const workers = Math.max(1, Math.min(6, Math.floor(concurrency) || 6))
  async function worker(): Promise<void> {
    while (cursor < list.length) {
      const index = cursor
      cursor += 1
      try {
        const detail = await fetchVikiDetail(client, list[index])
        results[index] = detail
      } catch {
        results[index] = null
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(workers, list.length) }, () => worker()))
  const out = results.filter((item): item is MediaItem => item !== null)
  if (!out.length) throw new Error('Viki 精选加载失败，请检查网络后重试')
  return out
}
