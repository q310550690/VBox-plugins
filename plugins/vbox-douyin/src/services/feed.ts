// SPDX-License-Identifier: GPL-3.0-only
// Guest recommendation feed built from the public `aweme/related` endpoint.
// It works without login; each batch seeds the next one to keep content fresh.
import { PATHS, QUERY_DEFAULTS } from '../api/endpoints'
import {
  parseChannelFeedResponse,
  parseFlowFeedResponse,
  parseLiveFeedResponse,
  parseRelatedResponse,
} from '../api/normalize'
import type { DouyinAweme } from '../api/types'
import {
  DouyinError,
  parseJson,
  signedGet,
  signedJson,
  standardWebParams,
  type DouyinRequest,
} from './http'
import { signedWebGet } from './websign'

export interface FeedPage {
  items: DouyinAweme[]
  cursor: number
  hasMore: boolean
}

export interface RelatedBatch {
  items: DouyinAweme[]
  hasMore: boolean
}

export async function loadRelated(
  request: DouyinRequest,
  seedId: string,
  refreshIndex = 1,
): Promise<RelatedBatch> {
  const seed = /^\d{15,25}$/.test(seedId) ? seedId : '1'
  const params = standardWebParams({
    aweme_id: seed,
    count: String(QUERY_DEFAULTS.relatedCount),
    filterGids: '',
    refresh_index: String(Math.max(1, Math.floor(refreshIndex))),
  })
  const json = await signedJson(request, PATHS.related, params, {
    referer: seed === '1' ? 'https://www.douyin.com/' : `https://www.douyin.com/video/${seed}`,
  })
  const parsed = parseRelatedResponse(json)
  if (parsed.statusCode !== 0) {
    throw new DouyinError(parsed.statusMessage || `相关推荐接口业务错误（${parsed.statusCode}）`, 'BUSINESS_ERROR')
  }
  return { items: parsed.items, hasMore: parsed.hasMore }
}

/** 精选频道：`channel/feed` 按 refresh_index 翻页，游客态也可用。 */
export async function loadFeaturedFeed(
  request: DouyinRequest,
  refreshIndex = 1,
  count = 12,
): Promise<FeedPage> {
  const index = Math.max(1, Math.floor(Number(refreshIndex) || 1))
  const res = await signedGet(
    request,
    PATHS.channelFeed,
    standardWebParams({
      count: String(Math.min(20, Math.max(1, Math.floor(Number(count) || 12)))),
      refresh_index: String(index),
      tag_id: '0',
    }),
    { referer: 'https://www.douyin.com/' },
  )
  const parsed = parseChannelFeedResponse(res.json)
  if (parsed.statusCode !== 0) {
    throw new DouyinError(parsed.statusMessage || `精选频道业务错误（${parsed.statusCode}）`, 'BUSINESS_ERROR')
  }
  return { items: parsed.items, cursor: index, hasMore: parsed.hasMore && parsed.items.length > 0 }
}

function assertFlowStatus(
  parsed: { statusCode: number; statusMessage: string },
  label: string,
): void {
  if (parsed.statusCode === 0) return
  if (parsed.statusCode === 8 || parsed.statusCode === 2483 || /登录|login/i.test(parsed.statusMessage)) {
    throw new DouyinError(`请先登录抖音账号后查看${label}`, 'LOGIN_REQUIRED')
  }
  throw new DouyinError(parsed.statusMessage || `${label}接口业务错误（${parsed.statusCode}）`, 'BUSINESS_ERROR')
}

async function loadFlowFeed(
  request: DouyinRequest,
  path: string,
  cursor: number,
  count: number,
  label: string,
  referer: string,
): Promise<FeedPage> {
  const safeCursor = Math.max(0, Math.floor(Number(cursor) || 0))
  const safeCount = Math.min(20, Math.max(1, Math.floor(Number(count) || 10)))
  const { response } = await signedWebGet(
    request,
    path,
    { count: String(safeCount), cursor: String(safeCursor) },
    { referer },
  )
  if (response.status === 401 || response.status === 403) {
    throw new DouyinError(`请先登录抖音账号后查看${label}`, 'LOGIN_REQUIRED')
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DouyinError(`${label}接口返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const parsed = parseFlowFeedResponse(parseJson<Record<string, any>>(response.text, label))
  assertFlowStatus(parsed, label)
  return { items: parsed.items, cursor: parsed.cursor, hasMore: parsed.hasMore }
}

/** 关注动态（需登录 Cookie）。 */
export function loadFollowFeed(request: DouyinRequest, cursor = 0, count = 10): Promise<FeedPage> {
  return loadFlowFeed(
    request,
    PATHS.followFeed,
    cursor,
    count,
    '关注动态',
    'https://www.douyin.com/follow',
  )
}

/** 朋友动态（需登录 Cookie）。 */
export function loadFriendFeed(request: DouyinRequest, cursor = 0, count = 10): Promise<FeedPage> {
  return loadFlowFeed(
    request,
    PATHS.friendFeed,
    cursor,
    count,
    '朋友动态',
    'https://www.douyin.com/friend',
  )
}

/** 直播推荐：返回可播放 HLS 流的合成作品（isLive=true）。 */
export async function loadLiveFeed(request: DouyinRequest): Promise<FeedPage> {
  const res = await signedGet(
    request,
    PATHS.webcastFeed,
    standardWebParams({
      action: 'load_more',
      is_ssr: 'true',
      enter_source: 'web_homepage_hot_web_live_card',
    }),
    { referer: 'https://www.douyin.com/' },
  )
  const parsed = parseLiveFeedResponse(res.json)
  if (parsed.statusCode !== 0) {
    throw new DouyinError(parsed.statusMessage || `直播推荐业务错误（${parsed.statusCode}）`, 'BUSINESS_ERROR')
  }
  return { items: parsed.items, cursor: 0, hasMore: false }
}

/** Stateful queue that dedupes related batches and chains seeds. */
export class DouyinFeedSource {
  private readonly request: DouyinRequest
  private readonly seen = new Set<string>()
  private readonly seedQueue: string[] = []
  private refreshIndex = 0

  constructor(request: DouyinRequest) {
    this.request = request
  }

  reset(): void {
    this.seen.clear()
    this.seedQueue.length = 0
    this.refreshIndex = 0
  }

  markSeen(awemeId: string): void {
    if (awemeId) this.seen.add(awemeId)
  }

  async next(): Promise<DouyinAweme[]> {
    const tried = new Set<string>()
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let seed = this.seedQueue.shift() || '1'
      if (tried.has(seed)) seed = '1'
      tried.add(seed)
      const refresh = ++this.refreshIndex
      const batch = await loadRelated(this.request, seed, refresh)
      const fresh: DouyinAweme[] = []
      for (const item of batch.items) {
        if (!item || this.seen.has(item.id)) continue
        this.seen.add(item.id)
        fresh.push(item)
        if (this.seedQueue.length < 24 && !this.seedQueue.includes(item.id)) {
          this.seedQueue.push(item.id)
        }
      }
      if (fresh.length > 0) return fresh
    }
    return []
  }
}
