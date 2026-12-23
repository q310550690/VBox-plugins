// SPDX-License-Identifier: GPL-3.0-only
// Pure parser for series-level ratings/reviews (`/reading/ugc/novel_comment/book/v1/`).
import type { SeriesReviewItem, SeriesReviewPage, SeriesReviewReply } from './types'
import { asArray, asObject, safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

const SERIES_ID = /^[1-9][0-9]{5,29}$/
const MAX_TEXT = 2000
const MAX_ITEMS = 50

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function number(value: unknown, fallback = 0): number {
  const n = Number(text(value))
  return Number.isFinite(n) ? n : fallback
}

function integer(value: unknown, fallback = 0): number {
  return Math.floor(number(value, fallback))
}

function truthy(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const lower = text(value).toLowerCase()
  if (lower === 'true' || lower === '1') return true
  if (lower === 'false' || lower === '0') return false
  return fallback
}

function readReviewText(value: unknown, depth = 0): string {
  if (depth > 5 || value === null || value === undefined) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('{') || trimmed.startsWith('[{')) {
      try {
        return readReviewText(JSON.parse(trimmed), depth + 1) || trimmed
      } catch {
        return trimmed
      }
    }
    return trimmed
  }
  if (Array.isArray(value)) {
    return value.map((item) => readReviewText(item, depth + 1)).join('')
  }
  const obj = asObject(value)
  if (obj) {
    for (const key of ['text', 'content', 'description']) {
      const out = readReviewText(obj[key], depth + 1)
      if (out.trim()) return out
    }
  }
  return ''
}

function reviewText(row: Record<string, any>): string {
  for (const key of ['text', 'content', 'comment_text', 'comment_content']) {
    const out = readReviewText(row[key])
    if (out.trim()) return out
  }
  return ''
}

function scoreOf(raw: unknown): number {
  const n = number(raw, Number.NaN)
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : 0
}

function validate(seriesId: string, offset: number): void {
  if (!SERIES_ID.test(seriesId)) throw new Error('剧集编号无效')
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) {
    throw new Error('剧评页码无效')
  }
}

export function parseSeriesReviews(
  rootJson: unknown,
  seriesId: string,
  offset: number,
): SeriesReviewPage {
  validate(seriesId, offset)
  const root = asObject(rootJson)
  if (!root) throw new Error('剧评数据格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`剧评接口返回 ${String(code)}`)
  }
  const data = asObject(root.data)
  if (!data) throw new Error('剧评数据缺失')

  const seen = new Set<string>()
  const items: SeriesReviewItem[] = []
  for (const raw of asArray(data.comment)) {
    if (items.length >= MAX_ITEMS) break
    const row = asObject(raw)
    if (!row) continue
    if (row.status !== undefined && row.status !== null && number(row.status, 1) !== 1) continue
    const id = cleanText(text(row.comment_id), 120)
    if (!id || seen.has(id)) continue
    const group = text(row.group_id)
    if (group && group !== seriesId) continue
    const body = cleanText(reviewText(row), MAX_TEXT)
    if (!body) continue
    seen.add(id)
    const user = asObject(row.user_info)
    const base = asObject(user?.base_info)
    const author = cleanText(text(base?.user_name ?? user?.user_name), 60)
    const rawCreated = number(row.create_timestamp, 0)
    const created = Math.floor(rawCreated > 10_000_000_000 ? rawCreated / 1000 : rawCreated)
    const replyCount = Math.max(
      0,
      integer(row.reply_count, 0),
      integer(row.reply_outshow_count, 0),
      integer(asObject(row.common_stat)?.reply_count, 0),
    )
    const likes = Math.max(
      0,
      Math.floor(number(row.digg_count, 0)),
      Math.floor(number(asObject(row.common_stat)?.digg_count, 0)),
    )
    const userAction = asObject(row.user_action)
    const liked = truthy(row.user_digg, false) || truthy(userAction?.digg, false) || truthy(userAction?.user_digg, false)
    items.push({
      id,
      author: author || '红果用户',
      authorId: cleanText(text(base?.user_id ?? user?.user_id), 32) || undefined,
      avatarUrl: safeImageUrl(base?.user_avatar ?? user?.user_avatar ?? user?.avatar_url) || undefined,
      text: body,
      createdAt: Math.max(0, created),
      likes,
      replyCount,
      liked,
      score: scoreOf(row.score),
    })
  }

  const book = asObject(data.book_info)
  const rawTotal = data.comment_cnt
  const totalNumber = Number(text(rawTotal))
  const total =
    rawTotal !== undefined &&
    rawTotal !== null &&
    text(rawTotal) !== '' &&
    Number.isFinite(totalNumber) &&
    totalNumber >= 0
      ? Math.min(2_147_483_647, Math.floor(totalNumber))
      : null
  const rawNext = number(data.next_offset, offset + asArray(data.comment).length)
  const nextOffset = Math.max(0, Math.min(1_000_000, Math.floor(rawNext)))
  const progressed = nextOffset > offset && items.length > 0
  return {
    items,
    total,
    averageScore: scoreOf(book?.score),
    bookName: cleanText(text(book?.book_name), 120),
    nextOffset: progressed ? nextOffset : offset,
    hasMore: truthy(data.has_more, false) && progressed,
  }
}

export function formatReviewAuthor(author: string): string {
  const name = author.trim()
  const match = /^用户(\d+)$/.exec(name)
  return match ? `红果用户 ${match[1].slice(-4)}` : name || '红果用户'
}

export function parseSeriesReviewReplies(rootJson: unknown): {
  items: SeriesReviewReply[]
  nextCursor: string
  hasMore: boolean
} {
  const root = asObject(rootJson)
  if (!root) throw new Error('剧评回复格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`剧评回复暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data)
  if (!data) throw new Error('剧评回复数据缺失')
  const nestedComment = asObject(data.comment)
  const candidates: unknown[][] = [
    Array.isArray(data.reply_list) ? data.reply_list : [],
    Array.isArray(data.data_list) ? data.data_list : [],
    Array.isArray(data.reply) ? data.reply : [],
    Array.isArray(nestedComment?.reply_list) ? (nestedComment!.reply_list as unknown[]) : [],
  ]
  const rawRows: unknown[] = candidates.find((rows) => rows.length > 0) ?? []
  const items: SeriesReviewReply[] = []
  const seen = new Set<string>()
  for (const raw of rawRows) {
    const wrapper = asObject(raw)
    const row = asObject(wrapper?.reply) ?? wrapper
    if (!row) continue
    const common = asObject(row.common) ?? asObject(row.Common)
    if (!common) continue
    const id = cleanText(text(row.reply_id ?? row.comment_id ?? row.id), 120)
    const body = cleanText(readReviewText(common.content ?? row.text ?? row.content), MAX_TEXT)
    if (!id || !body || seen.has(id)) continue
    seen.add(id)
    const user = asObject(common.user_info) ?? {}
    const base = asObject(user.base_info) ?? user
    const target = asObject(row.reply_to_user_info) ?? {}
    const targetBase = asObject(target.base_info) ?? target
    const rawCreated = number(common.create_timestamp ?? row.create_timestamp, 0)
    const created = Math.floor(rawCreated > 10_000_000_000 ? rawCreated / 1000 : rawCreated)
    const stat = asObject(row.stat) ?? {}
    const likes = Math.max(0, integer(stat.digg_count ?? row.digg_count, 0))
    items.push({
      id,
      author: cleanText(text(base.user_name ?? user.user_name), 60) || '红果用户',
      authorId: cleanText(text(base.user_id ?? user.user_id), 32) || undefined,
      text: body,
      createdAt: Math.max(0, created),
      likes,
      replyTo: cleanText(text(targetBase.user_name ?? target.user_name), 60) || undefined,
    })
  }
  const info =
    asObject(data.comment_list_info) ?? asObject(nestedComment?.comment_list_info) ?? asObject(data.common_list_info) ?? {}
  const nextCursor = text(info.cursor ?? data.cursor) || ''
  return { items, nextCursor, hasMore: truthy(info.has_more, false) && items.length > 0 }
}

export function formatReviewTime(seconds: number, nowSeconds = Math.floor(Date.now() / 1000)): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const diff = Math.max(0, Math.floor(nowSeconds - seconds))
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86_400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86_400 * 30) return `${Math.floor(diff / 86_400)} 天前`
  const date = new Date(seconds * 1000)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
