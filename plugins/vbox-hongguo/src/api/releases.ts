// SPDX-License-Identifier: GPL-3.0-only
// Parser for the official new-drama release calendar (`/reading/user/subscribe/list/v1/`).
import type { NewReleaseItem, NewReleasePage } from './types'
import { asArray, asObject, safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function integer(value: unknown): number {
  const n = Number(text(value))
  return Number.isFinite(n) ? Math.floor(n) : 0
}

function truthy(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const lower = text(value).toLowerCase()
  if (lower === 'true' || lower === '1') return true
  if (lower === 'false' || lower === '0') return false
  return fallback
}

function toMilliseconds(value: unknown): number {
  const n = Math.floor(Number(text(value)))
  if (!Number.isFinite(n) || n <= 0) return 0
  return n < 10_000_000_000 ? n * 1000 : n
}

export function parseNewReleases(
  rootJson: unknown,
  options: { date?: string; offset?: number; sessionId?: string } = {},
): NewReleasePage {
  const root = asObject(rootJson)
  if (!root) throw new Error('上新日历数据格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`上新日历暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data)
  if (!data) throw new Error('上新日历数据缺失')
  const calendar = asObject(data.calendar_schema)
  const dates = asArray(calendar?.date_list)
    .map((item) => text(item))
    .filter((item) => /^[0-9]{8}$/.test(item))
  const fallbackDate = /^[0-9]{8}$/.test(options.date || '') ? options.date! : ''
  const date = /^[0-9]{8}$/.test(text(calendar?.default_date))
    ? text(calendar?.default_date)
    : fallbackDate
  const currentDate = /^[0-9]{8}$/.test(text(calendar?.current_date))
    ? text(calendar?.current_date)
    : date

  const items: NewReleaseItem[] = []
  const seen = new Set<string>()
  for (const raw of asArray(data.subscribe_items)) {
    const row = asObject(raw)
    if (!row) continue
    const online = truthy(row.is_online, false)
    const card = asObject(row.subscribe_data)
    const seriesId =
      online && card
        ? text(card.series_id ?? card.seriesId)
        : text(row.item_id ?? card?.series_id ?? card?.seriesId)
    const title = cleanText(
      text(card?.title ?? row.series_title ?? row.name) || (online ? '' : text(card?.title)),
      80,
    )
    if (
      !/^[1-9][0-9]{0,29}$/.test(seriesId) ||
      seriesId === '0' ||
      !title ||
      seen.has(seriesId)
    ) {
      continue
    }
    seen.add(seriesId)
    const tags = asArray(row.categories)
      .map((value) => cleanText(text(value), 20))
      .filter(Boolean)
    const recTag = asArray(row.rec_tags)
      .map(asObject)
      .find((tag) => tag && text(tag.content))
    const heat = online
      ? cleanText(text(recTag?.content), 60)
      : cleanText(text(row.expected_rec_text ?? row.rec_text), 60)
    const when = toMilliseconds(row.schedule_publish_time) || toMilliseconds(row.expected_publish_time)
    const note = cleanText(
      online ? '' : text(row.sub_info ?? row.expected_rec_text),
      100,
    )
    items.push({
      seriesId,
      title,
      description: cleanText(text(card?.video_desc ?? row.item_desc ?? row.description), 160),
      coverUrl: safeImageUrl(card?.cover ?? row.cover ?? row.cover_url),
      episodeCount: Math.max(0, integer(card?.episode_cnt ?? row.episode_cnt)),
      online,
      publishAt: when,
      categories: tags,
      heat,
      note,
    })
  }

  const hasMore = truthy(data.has_more, false)
  const nextOffset = integer(data.next_offset)
  const sessionId = text(data.session_id) || options.sessionId || ''
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0))
  const effectiveDate = date || options.date || ''
  const next =
    hasMore && items.length > 0 && nextOffset > offset && effectiveDate
      ? { offset: nextOffset, sessionId, date: effectiveDate }
      : null
  return { date, dates, currentDate, items, next }
}
