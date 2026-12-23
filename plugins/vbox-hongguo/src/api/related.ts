// SPDX-License-Identifier: GPL-3.0-only
// Pure parser for the reading-plan "相关作品" cell (other seasons / same-IP works).
import type { RelatedWorkItem } from './types'
import { asArray, asObject, numericId, safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

const ONLINE_TYPES = new Set([1, 1004])
const UPCOMING_TYPES = new Set([1002, 1007])
const SAME_IP = /同\s*IP/i
const SEASON_DIGITS = /第(\d{1,3})[季部]/
const SEASON_CHINESE = /第([一二两三四五六七八九十]{1,4})[季部]/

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

function parseChineseNumber(input: string): number {
  const digit = (ch: string): number => {
    switch (ch) {
      case '一':
        return 1
      case '二':
      case '两':
        return 2
      case '三':
        return 3
      case '四':
        return 4
      case '五':
        return 5
      case '六':
        return 6
      case '七':
        return 7
      case '八':
        return 8
      case '九':
        return 9
      default:
        return -1
    }
  }
  const ten = input.indexOf('十')
  if (ten < 0) return input.length === 1 ? Math.max(0, digit(input[0])) : 0
  let tens: number
  if (ten === 0) tens = 1
  else if (ten === 1) {
    tens = digit(input[0])
    if (tens <= 0) return 0
  } else return 0
  const rest = input.slice(ten + 1)
  let ones = 0
  if (rest.length === 1) {
    ones = digit(rest[0])
    if (ones <= 0) return 0
  } else if (rest.length > 1) return 0
  return tens * 10 + ones
}

export function parseSeasonNumber(input: string): number {
  const digits = SEASON_DIGITS.exec(input)
  if (digits) {
    const n = integer(digits[1], 0)
    if (n > 0) return n
  }
  const cn = SEASON_CHINESE.exec(input)
  if (!cn) return 0
  return parseChineseNumber(cn[1])
}

export function parseRelatedWorks(rootJson: unknown, currentId: string): RelatedWorkItem[] {
  const root = asObject(rootJson)
  if (!root) throw new Error('相关作品数据格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error('相关作品暂不可用')
  }
  if (!Array.isArray(root.data)) throw new Error('相关作品数据格式已变化')
  const cells = asArray(root.data)
    .map(asObject)
    .filter(
      (cell): cell is Record<string, any> =>
        !!cell && (integer(cell.show_type) === 547 || text(cell.cell_name) === '相关作品'),
    )
  const rows = cells.flatMap((cell) => asArray(cell.video_data).map(asObject).filter((row): row is Record<string, any> => !!row))
  const out: RelatedWorkItem[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const id = numericId(row.series_id, row.seriesId)
    const title = cleanText(text(row.title), 60)
    if (!id || id === currentId || !title || seen.has(id)) continue
    const type = integer(row.content_type)
    const upcoming = UPCOMING_TYPES.has(type)
    const episodes = Math.max(0, integer(row.episode_cnt))
    if (!upcoming && (!ONLINE_TYPES.has(type) || truthy(row.disable_play) || episodes <= 0)) continue
    const tag = text(asObject(row.tag_info)?.text)
    const rawIndex = integer(row.season_index)
    const seasonNumber = SAME_IP.test(tag)
      ? 0
      : parseSeasonNumber(tag) || (rawIndex >= 1 && rawIndex <= 999 ? rawIndex : 0) || parseSeasonNumber(title)
    const season = tag || (seasonNumber > 0 ? `第${seasonNumber}季` : '')
    seen.add(id)
    out.push({
      id,
      title,
      cover: safeImageUrl(row.cover),
      description: cleanText(text(row.video_desc), 160),
      episodeCount: upcoming ? 0 : episodes,
      badge: upcoming ? '待上线' : `全 ${episodes} 集`,
      tags: season ? [season] : [],
      upcoming,
      season,
      seasonNumber,
    })
    if (out.length >= 30) break
  }
  return out
}
