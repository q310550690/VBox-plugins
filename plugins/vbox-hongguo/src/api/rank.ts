// SPDX-License-Identifier: GPL-3.0-only
// Pure parser for Hongguo's public rank pages (server-rendered `_ROUTER_DATA`).
// No scripts are executed; only the serialized JSON payload is read.
import type { RankBoardKey, RankItem, RankPage } from './types'
import { safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

export interface RankBoardDefinition {
  key: RankBoardKey
  label: string
  route: string
  loader: string
  rankKey: string
  upcoming?: boolean
}

export const RANK_BOARDS: RankBoardDefinition[] = [
  { key: 'all', label: '综合', route: 'hot-drama', loader: 'rank_hot-drama/page', rankKey: 'hongguo' },
  { key: 'real', label: '真人剧', route: 'hot-real-drama', loader: 'rank_hot-real-drama/page', rankKey: 'real' },
  { key: 'comic', label: '漫剧', route: 'hot-comic-drama', loader: 'rank_hot-comic-drama/page', rankKey: 'comic' },
  { key: 'ai', label: 'AI剧', route: 'hot-ai-drama', loader: 'rank_hot-ai-drama/page', rankKey: 'ai' },
  {
    key: 'subscribe',
    label: '预约榜',
    route: 'subscribe-drama',
    loader: 'rank_subscribe-drama/page',
    rankKey: 'hongguo-subscribe',
    upcoming: true,
  },
]

export function getRankBoard(key: string): RankBoardDefinition {
  const board = RANK_BOARDS.find((item) => item.key === key)
  if (!board) throw new Error('不支持的榜单')
  return board
}

function asObj(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : null
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function integer(value: unknown, fallback = 0): number {
  const n = Number(text(value))
  return Number.isFinite(n) ? Math.floor(n) : fallback
}

function truthy(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const lower = text(value).toLowerCase()
  if (lower === 'true' || lower === '1') return true
  if (lower === 'false' || lower === '0') return false
  return fallback
}

/** Extract the balanced JSON object assigned to `_ROUTER_DATA = {...}`. */
export function extractRouterData(html: string): Record<string, any> | null {
  if (!html) return null
  const marker = '_ROUTER_DATA'
  const at = html.indexOf(marker)
  if (at < 0) return null
  const eq = html.indexOf('=', at + marker.length)
  if (eq < 0) return null
  const start = html.indexOf('{', eq)
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        try {
          return asObj(JSON.parse(html.slice(start, i + 1)))
        } catch {
          return null
        }
      }
    }
  }
  return null
}

function rankTopics(rawTags: unknown): { tags: string[]; topics: string[] } {
  const tags: string[] = []
  const topics: string[] = []
  const seenTags = new Set<string>()
  const seenTopics = new Set<string>()
  const excluded = new Set(['真人剧', '漫剧', 'AI剧', 'AI 剧'])
  for (const raw of asList(rawTags)) {
    const tag = cleanText(text(raw), 32)
    if (!tag || seenTags.has(tag)) continue
    seenTags.add(tag)
    if (tags.length < 8) tags.push(tag)
    // Tags with a middle dot join actor/role names; do not turn people into filter topics.
    if (tag.includes('·') || excluded.has(tag) || seenTopics.has(tag)) continue
    seenTopics.add(tag)
    topics.push(tag)
  }
  return { tags, topics }
}

export function parseRankPage(html: string, boardKey: string, page: number): RankPage {
  const board = getRankBoard(boardKey)
  const wantedPage = Math.max(1, Math.floor(Number(page) || 1))
  const router = extractRouterData(html)
  const loaderData = asObj(router?.loaderData)
  const route = asObj(loaderData?.[board.loader])
  if (!route) throw new Error('榜单数据缺失或格式已变化')
  if (text(route.rankKey) !== board.rankKey) throw new Error('榜单类型不匹配')
  if (integer(route.pageNum, wantedPage) !== wantedPage) throw new Error('榜单分页信息异常')
  const content = asObj(route.content)
  if (!content || !truthy(content.isSuccess, true)) throw new Error('榜单暂不可用')
  const rows = asList(content.rankList)
  const pagination = asObj(content.pagination)
  const totalPages = Math.min(100, Math.max(0, integer(pagination?.totalPages)))
  if (totalPages < 1 || integer(pagination?.pageNum, wantedPage) !== wantedPage) {
    throw new Error('榜单分页信息异常')
  }

  const items: RankItem[] = []
  const seen = new Set<string>()
  for (const raw of rows) {
    const row = asObj(raw)
    if (!row) continue
    const id = text(row.seriesId) || text(row.id)
    const title = cleanText(text(row.title), 60)
    if (!/^[1-9][0-9]{0,29}$/.test(id) || !title || seen.has(id)) continue
    seen.add(id)
    const episodeCount = Math.max(0, integer(row.episodeCount))
    const { tags, topics } = rankTopics(row.tags)
    const reservationOnly = truthy(row.reservationOnly) || Boolean(board.upcoming)
    items.push({
      id,
      title,
      cover: safeImageUrl(row.cover),
      description: cleanText(text(row.description), 160),
      episodeCount,
      badge: reservationOnly ? '待播' : episodeCount > 0 ? `全 ${episodeCount} 集` : '',
      tags,
      rank: Math.max(0, integer(row.rank)),
      heat: text(row.heatText) || text(row.primaryMetricText),
      score: text(row.scoreText),
      favorite: text(row.favoriteText),
      like: text(row.likeText),
      topics,
      statusTags: asList(row.statusTags).map((tag) => cleanText(text(tag), 16)).filter(Boolean),
      reservationOnly,
      expectedPublishText: text(row.expectedPublishText),
      subscribeText: text(row.subscribeText),
    })
  }
  return {
    board: board.key,
    items,
    page: wantedPage,
    totalPages,
    updatedText: text(route.updatedText),
    hasMore: wantedPage < totalPages && items.length > 0,
  }
}
