// SPDX-License-Identifier: GPL-3.0-only
// Guest recommendation feed built from the public `aweme/related` endpoint.
// It works without login; each batch seeds the next one to keep content fresh.
import { PATHS, QUERY_DEFAULTS } from '../api/endpoints'
import { parseRelatedResponse } from '../api/normalize'
import type { DouyinAweme } from '../api/types'
import { DouyinError, signedJson, standardWebParams, type DouyinRequest } from './http'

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
