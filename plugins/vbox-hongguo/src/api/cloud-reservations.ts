// SPDX-License-Identifier: GPL-3.0-only
// Parser for the signed-in account reservation list (`/reading/user/subscribe/list/v0/`).
import type { CloudReservation } from './types'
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

function timestampMs(raw: unknown): number {
  const n = Math.floor(Number(text(raw)))
  if (!Number.isFinite(n) || n <= 0) return 0
  return n < 10_000_000_000 ? n * 1000 : n
}

export interface CloudReservationPage {
  items: CloudReservation[]
  hasMore: boolean
  nextOffset: number
  sessionId: string
}

export function parseCloudReservationPage(
  rootJson: unknown,
  online: boolean,
  _requestedOffset = 0,
): CloudReservationPage {
  const root = asObject(rootJson)
  if (!root) throw new Error('账号预约格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`账号预约暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data)
  if (!data) throw new Error('账号预约数据缺失')
  if (!Object.prototype.hasOwnProperty.call(data, 'subscribe_items')) {
    throw new Error('账号预约列表格式已变化')
  }
  const rows = asArray(data.subscribe_items).map(asObject)
  const items: CloudReservation[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row) continue
    const video = asObject(row.subscribe_data) ?? asObject(row.video_data) ?? row
    const rawItemId = text(row.item_id_str) || text(row.item_id)
    const itemType = row.item_type === null || row.item_type === undefined ? null : integer(row.item_type)
    const seriesRaw = text(video.series_id ?? row.series_id ?? row.book_id)
    let key = ''
    if (/^[1-9][0-9]{0,29}$/.test(seriesRaw)) key = seriesRaw
    else if (!online && video === row && /^[0-9]{1,29}$/.test(rawItemId) && rawItemId !== '0') {
      key = `reservation:${rawItemId}`
    } else continue
    const title = cleanText(
      text(row.series_title ?? video.title ?? video.book_name ?? row.name),
      80,
    )
    if (!title) continue
    if (
      row.is_online !== undefined &&
      row.is_online !== null &&
      truthy(row.is_online, online) !== online
    ) {
      continue
    }
    const publishAt =
      timestampMs(row.schedule_publish_time) ||
      timestampMs(video.schedule_publish_time) ||
      timestampMs(row.expected_publish_time) ||
      timestampMs(video.expected_publish_time) ||
      timestampMs(row.publish_time) ||
      timestampMs(video.publish_time) ||
      timestampMs(row.online_time) ||
      timestampMs(video.online_time)
    const publishText = cleanText(
      text(
        row.expected_rec_text ??
          video.expected_rec_text ??
          row.sub_info ??
          video.sub_info ??
          row.release_time_text ??
          video.release_time_text ??
          row.online_time_text ??
          video.online_time_text,
      ),
      80,
    )
    if (seen.has(key)) continue
    seen.add(key)
    const coverRaw = row.series_cover_url ?? video.cover ?? video.cover_url ?? video.thumb_url
    const episodeCount = Math.max(0, integer(video.episode_cnt ?? row.episode_cnt))
    items.push({
      key,
      seriesId: /^[1-9][0-9]{0,29}$/.test(seriesRaw) ? seriesRaw : '',
      title,
      cover: safeImageUrl(coverRaw),
      description: cleanText(text(video.video_desc ?? row.abstract ?? row.item_desc), 160),
      online,
      publishAt,
      publishText,
      itemId: rawItemId,
      itemType,
      episodeCount,
    })
  }
  if (rows.length > 0 && !items.length) throw new Error('账号预约条目格式已变化')
  const nextOffset = Math.max(0, integer(data.next_offset))
  const hasMore = truthy(data.has_more, false)
  return {
    items,
    hasMore,
    nextOffset,
    sessionId: text(data.session_id),
  }
}
