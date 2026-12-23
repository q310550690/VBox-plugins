// SPDX-License-Identifier: GPL-3.0-only
// Parsers for the official search discovery payloads (hot search plan page and cues).
import type {
  HotSearchData,
  HotSearchItem,
  HotSearchTopic,
} from './types'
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

function queryFromTopicUrl(raw: string): string {
  if (!raw) return ''
  try {
    return new URL(raw).searchParams.get('directQueryWord')?.trim() || ''
  } catch {
    const match = /[?&]directQueryWord=([^&]+)/i.exec(raw)
    if (!match) return ''
    try {
      return decodeURIComponent(match[1]).trim()
    } catch {
      return match[1].trim()
    }
  }
}

function mapHotItem(raw: unknown, position: number): HotSearchItem | null {
  const row = asObject(raw)
  if (!row) return null
  const title = cleanText(text(row.title ?? row.tag_title ?? row.name ?? row.book_name), 80)
  if (!title) return null
  const seriesId = text(row.series_id ?? row.book_id ?? row.id)
  return {
    position,
    seriesId,
    title,
    coverUrl: safeImageUrl(row.cover ?? row.cover_url),
    episodeCount: Math.max(0, integer(row.episode_cnt ?? row.episode_count)),
    contentType: integer(row.content_type),
    searchScore: cleanText(text(row.card_tips ?? row.search_score), 60),
    heat: cleanText(text(row.rec_text ?? row.heat), 60),
    tag: cleanText(text(asObject(row.tag_info)?.text), 20),
  }
}

function mapItems(rows: unknown[]): HotSearchItem[] {
  const out: HotSearchItem[] = []
  const seen = new Set<string>()
  for (const raw of rows) {
    const item = mapHotItem(raw, out.length + 1)
    if (!item) continue
    const key = `${item.seriesId}|${item.title}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function mapTopics(rows: unknown[]): HotSearchTopic[] {
  const out: HotSearchTopic[] = []
  const seen = new Set<string>()
  for (const raw of rows) {
    const row = asObject(raw)
    if (!row) continue
    const title = cleanText(text(row.title ?? row.topic_title ?? row.content), 80)
    if (!title) continue
    const id = text(row.topic_id ?? row.id)
    const query = queryFromTopicUrl(text(row.url ?? row.schema))
    const heat = cleanText(
      text(asArray(row.secondary_info_list).map(asObject).find((info) => info && text(info.content))?.content),
      60,
    )
    const key = `${id}|${query}|${title}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ id, title, query, heat })
  }
  return out
}

function decodeLynxData(value: unknown): unknown[] {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === 'null') return []
    try {
      raw = JSON.parse(trimmed)
    } catch {
      return []
    }
  }
  return asArray(raw)
}

function collectCell(cell: unknown, data: HotSearchData): void {
  const row = asObject(cell)
  if (!row) return
  const directRows = asArray(row.video_data)
  if (directRows.length) data.guesses.push(...mapItems(directRows))
  const directBoards = asArray(row.cell_data)
  for (const rawBoard of directBoards) {
    const boardRow = asObject(rawBoard)
    if (!boardRow) continue
    const name = cleanText(text(boardRow.cell_name ?? boardRow.name), 40)
    const items = mapItems(asArray(boardRow.video_data))
    const topics = mapTopics(asArray(boardRow.video_topic))
    if (!items.length && !topics.length) continue
    data.boards.push({ name: name || '热搜榜', items, topics })
  }
  const nested = decodeLynxData(row.lynx_data)
  for (const inner of nested) collectCell(inner, data)
}

export function parseHotSearch(rootJson: unknown): HotSearchData {
  const root = asObject(rootJson)
  if (!root) throw new Error('热搜数据格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`热搜暂不可用（错误码 ${String(code)}）`)
  }
  const data: HotSearchData = { guesses: [], boards: [] }
  for (const cell of asArray(root.data)) collectCell(cell, data)
  // Some server variants expose guesses through search_tag_data.
  for (const cell of asArray(root.data)) {
    const row = asObject(cell)
    if (!row) continue
    const direct = asArray(row.search_tag_data)
    if (direct.length) data.guesses.push(...mapItems(direct))
    for (const inner of decodeLynxData(row.lynx_data)) {
      const innerObj = asObject(inner)
      if (!innerObj) continue
      const tags = asArray(innerObj.search_tag_data)
      if (tags.length) data.guesses.push(...mapItems(tags))
    }
  }
  const seenGuesses = new Set<string>()
  data.guesses = data.guesses.filter((item) => {
    const key = `${item.seriesId}|${item.title}`
    if (seenGuesses.has(key)) return false
    seenGuesses.add(key)
    return true
  })
  if (!data.guesses.length && !data.boards.length) throw new Error('热搜数据为空')
  return data
}

export function parseSearchCues(rootJson: unknown): string[] {
  const root = asObject(rootJson)
  if (!root) return []
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') return []
  const out: string[] = []
  const seen = new Set<string>()
  const push = (value: unknown): void => {
    const item = cleanText(text(value), 40)
    if (!item || seen.has(item)) return
    seen.add(item)
    out.push(item)
  }
  for (const row of asArray(root.data_v1)) {
    const obj = asObject(row)
    push(obj ? obj.text : row)
    if (out.length >= 20) return out
  }
  const data = asObject(root.data)
  if (data) {
    push(data.text)
    push(data.display_text)
    for (const row of asArray(data.display_tag)) {
      const obj = asObject(row)
      push(obj ? obj.text : row)
    }
  }
  return out
}

export { truthy as hotSearchFlag }
