// SPDX-License-Identifier: GPL-3.0-only
// Hongguo "find drama" discovery (landpage) request body and response parser.
// Pure helpers: no network or DOM access.
import type { DiscoveryCursor, DiscoveryGroup, DiscoveryItem, DiscoveryPage } from './types'
import { asArray, asObject, numericId, safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

export const DISCOVERY_DEFAULT_GENRE = 'short_play'
export const DISCOVERY_PAGE_SIZE = 18

const FILTER_KEYS = [
  'category_dim_theme',
  'category_dim_role',
  'category_dim_epoch',
  'sort',
  'update_status',
  'gender',
  'online_time',
] as const

const GROUP_LABELS: Record<string, string> = {
  genre: '类型',
  category_dim_theme: '主题',
  category_dim_role: '设定',
  category_dim_epoch: '背景',
  category_dim_art_style: '画风',
  sort: '排序',
  update_status: '状态',
  gender: '受众',
  online_time: '上架时间',
  content_type: '内容类型',
}

const DISCOVERY_KEY_PATTERN = /^[a-zA-Z0-9_]{1,60}$/

export const DISCOVERY_FALLBACK_GENRES: DiscoveryGroup = {
  type: 'genre',
  label: '类型',
  options: [
    { id: 'short_play', label: '真人剧' },
    { id: 'comic_series', label: '漫剧' },
    { id: 'ai_series', label: 'AI剧' },
  ],
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function number(value: unknown): number {
  const n = Number(text(value))
  return Number.isFinite(n) ? n : 0
}

function flag(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const t = text(value).toLowerCase()
  if (t === 'true' || t === '1') return true
  if (t === 'false' || t === '0') return false
  return fallback
}

function tagNames(value: unknown): string[] {
  let raw: unknown = value
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      return []
    }
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const row of asArray(raw)) {
    const obj = asObject(row)
    const name = cleanText(text(obj?.name ?? obj?.title ?? row), 24)
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out.slice(0, 8)
}

export function isDiscoveryGenre(value: string): boolean {
  return value === 'short_play' || value === 'comic_series' || value === 'ai_series'
}

export function discoveryReqScene(genre: string): string {
  return genre === 'comic_series' || genre === 'ai_series' ? genre : 'default'
}

/** Build the signed POST body for `/reading/distribution/category/landpage/v/`. */
export function buildDiscoveryRequestBody(
  selection: Record<string, string>,
  cursor: DiscoveryCursor | null = null,
  groupKeys: string[] = [],
): Record<string, unknown> {
  const keys: string[] = Array.from(
    new Set([
      'genre',
      ...FILTER_KEYS,
      ...groupKeys
        .map((key) => key.trim())
        .filter((key) => DISCOVERY_KEY_PATTERN.test(key)),
    ]),
  )
  const selectItems: Record<string, string[]> = {}
  for (const key of keys) {
    const value = text(selection[key])
    selectItems[key] = value ? [value] : []
  }
  const genre = text(selection.genre) || DISCOVERY_DEFAULT_GENRE
  return {
    filter_ids: '',
    req_scene: discoveryReqScene(genre),
    offset: cursor ? Math.max(0, Math.floor(cursor.offset)) : 0,
    need_selector_panel: !cursor,
    limit: DISCOVERY_PAGE_SIZE,
    select_items: selectItems,
    session_id: cursor?.sessionId || '',
    req_type: cursor ? 'only_content' : 'default',
    client_req_type: 3,
  }
}

function parseGroups(rawRows: unknown): DiscoveryGroup[] {
  const out: DiscoveryGroup[] = []
  const seenTypes = new Set<string>()
  for (const raw of asArray(rawRows)) {
    const row = asObject(raw)
    if (!row) continue
    const type = text(row.type)
    const fallbackLabel = cleanText(text(row.row_name).replace(/^全部/, ''), 20)
    const label = GROUP_LABELS[type] || fallbackLabel
    if (!type || !label || seenTypes.has(type)) continue
    const options: DiscoveryGroup['options'] = []
    const seenIds = new Set<string>()
    for (const rawItem of asArray(row.items)) {
      const item = asObject(rawItem)
      if (!item) continue
      const labelText = cleanText(text(item.show_name ?? item.name), 40)
      let id = text(item.selector_item_id ?? item.id)
      if (!labelText) continue
      if (labelText === '不限' || labelText.startsWith('全部') || /^all$/i.test(id)) id = ''
      if (!id || !/^[a-zA-Z0-9_-]{1,80}$/.test(id) || seenIds.has(id)) continue
      seenIds.add(id)
      options.push({ id, label: labelText })
      if (options.length >= 128) break
    }
    // Two-option groups are useful; keep server order and skip redundant empty ones.
    if (!options.length) continue
    if (type === 'content_type' && options.length <= 1) continue
    seenTypes.add(type)
    out.push({ type, label, options })
  }
  return out
}

function parseItems(rawRows: unknown): DiscoveryItem[] {
  const out: DiscoveryItem[] = []
  const seen = new Set<string>()
  for (const raw of asArray(rawRows)) {
    const row = asObject(raw)
    if (!row) continue
    const id = numericId(row.series_id, row.seriesId, row.id)
    const title = cleanText(text(row.title), 60)
    if (!id || !title || seen.has(id)) continue
    seen.add(id)
    const tags = tagNames(row.category_schema)
    const episodeCount = Math.max(0, Math.floor(number(row.episode_cnt)))
    out.push({
      id,
      title,
      cover: safeImageUrl(row.cover) || safeImageUrl(row.horiz_cover),
      description: cleanText(text(row.video_desc ?? row.abstract), 120),
      episodeCount,
      badge: episodeCount > 0 ? `全 ${episodeCount} 集` : '',
      tags,
      vid: numericId(row.vid),
      score: text(row.score),
      playCount: Math.max(0, Math.floor(number(row.play_cnt))),
    })
  }
  return out
}

export function parseDiscoveryPage(
  rootJson: unknown,
  cursor: DiscoveryCursor | null = null,
): DiscoveryPage {
  const root = asObject(rootJson)
  if (!root) throw new Error('分类数据格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`分类服务暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data)
  if (!data) throw new Error('分类数据缺失')
  const rows = asArray(data.video_data)
  const items = parseItems(rows)
  const groups = parseGroups(data.selector_rows)
  if (!cursor && groups.length > 0 && !groups.some((group) => group.type === 'genre')) {
    throw new Error('分类筛选条件缺失')
  }
  if (!cursor && groups.length === 0 && asArray(data.selector_rows).length > 0) {
    throw new Error('分类筛选条件缺失')
  }
  const page = cursor?.page ?? 1
  const hasMore = flag(data.has_more, false) && page < 100
  let next: DiscoveryCursor | null = null
  if (hasMore) {
    const offset = Math.floor(number(data.next_offset))
    const previousOffset = cursor?.offset ?? 0
    const sessionId = text(data.session_id) || cursor?.sessionId || ''
    if (!Number.isFinite(offset) || offset <= previousOffset || !sessionId || sessionId.length > 4096) {
      throw new Error('分类续页信息异常，请刷新重试')
    }
    next = { offset, sessionId, page: page + 1 }
  }
  return { items, groups, next }
}
