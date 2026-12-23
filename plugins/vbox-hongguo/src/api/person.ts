// SPDX-License-Identifier: GPL-3.0-only
// Parsers for person pages and their works.
import type {
  PersonProfile,
  PersonWork,
  PersonWorksPage,
  PersonWorksCursor,
} from './types'
import { asArray, asObject, numericId, safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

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

function labelTexts(rows: unknown): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of asArray(rows)) {
    const row = asObject(raw)
    const label = cleanText(text(row ? row.text : raw), 30)
    if (!label || seen.has(label)) continue
    seen.add(label)
    out.push(label)
  }
  return out
}

export function parsePersonProfile(rootJson: unknown, fallbackUserId = ''): PersonProfile {
  const root = asObject(rootJson)
  if (!root) throw new Error('演员资料格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`演员资料暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data)
  const user = asObject(data?.ugc_user) ?? asObject(data) ?? {}
  const base = asObject(user.base_info) ?? {}
  const tag = asObject(user.user_tag) ?? {}
  const relation = asObject(user.user_relation) ?? {}
  const expand = asObject(user.user_expand) ?? {}
  const userId = text(user.user_id ?? base.user_id) || fallbackUserId
  if (!/^[1-9][0-9]{0,29}$/.test(userId)) throw new Error('演员资料缺少用户编号')
  const name = cleanText(text(base.user_name ?? user.user_name), 60)
  return {
    userId,
    name: name || '红果用户',
    description: cleanText(text(base.description ?? user.description), 500),
    avatarUrl: safeImageUrl(base.user_avatar ?? base.expand_user_avatar ?? user.user_avatar),
    tags: labelTexts(tag.sub_title_list),
    labels: labelTexts(expand.sub_title_list),
    followers: Math.max(0, integer(relation.fans_num ?? user.fans_num)),
    likes: Math.max(0, integer(relation.recv_digged_count ?? user.recv_digged_count)),
  }
}

export function parsePersonWorksTab(rootJson: unknown): { tab: number; sub: number } | null {
  const root = asObject(rootJson)
  if (!root) return null
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') return null
  const data = asObject(root.data)
  if (!data) return null
  let tabs = asArray(data.tabs).map(asObject).filter((tab): tab is Record<string, any> => !!tab)
  if (!tabs.length) {
    const highlight = asObject(data.hightlight)
    if (highlight) tabs = [highlight]
  }
  for (const tab of tabs) {
    for (const rawSub of asArray(tab.sub_tabs)) {
      const sub = asObject(rawSub)
      if (sub && text(sub.name) === '剧作') {
        return { tab: integer(tab.tab_type), sub: integer(sub.tab_type) }
      }
    }
  }
  for (const tab of tabs) {
    if (text(tab.name) !== '剧作') continue
    const subs = asArray(tab.sub_tabs).map(asObject).filter((sub): sub is Record<string, any> => !!sub)
    if (!subs.length) continue
    const chosen = subs.find((sub) => text(sub.name) === '全部') || subs[0]
    return { tab: integer(tab.tab_type), sub: integer(chosen.tab_type) }
  }
  return null
}

export function parsePersonWorksPage(
  rootJson: unknown,
  tab: number,
  sub: number,
  previousCursor = '',
): PersonWorksPage {
  const root = asObject(rootJson)
  if (!root) throw new Error('演员作品格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`演员作品暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data) ?? {}
  const items: PersonWork[] = []
  const seen = new Set<string>()
  for (const raw of asArray(data.data_list)) {
    const row = asObject(raw)
    const video = asObject(row?.video)
    if (!video) continue
    const seriesId = numericId(video.video_id, video.videoId)
    const common = asObject(video.common) ?? {}
    const title = cleanText(text(common.title), 80)
    if (!seriesId || !title || seen.has(seriesId)) continue
    seen.add(seriesId)
    const expand = asObject(video.expand) ?? {}
    const stat = asObject(video.stat) ?? {}
    items.push({
      seriesId,
      title,
      description: cleanText(text(common.intro), 160),
      coverUrl: safeImageUrl(common.cover),
      episodeCount: Math.max(0, integer(expand.episode_cnt)),
      tags: labelTexts(expand.sub_title_list),
      heat: Math.max(0, integer(stat.hot)),
      plays: Math.max(0, integer(stat.play_cnt)),
    })
  }
  const info = asObject(data.common_list_info) ?? {}
  const hasMore = truthy(info.has_more, false) && items.length > 0
  const rawCursor = text(info.cursor)
  const next: PersonWorksCursor | null =
    hasMore && rawCursor && rawCursor !== previousCursor
      ? { cursor: rawCursor, tab, sub }
      : null
  return { items, hasMore: Boolean(next), next }
}
