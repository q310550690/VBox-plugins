// SPDX-License-Identifier: GPL-3.0-only
// Pure parser for App actor ranking cells (剧星榜 / 星光榜).
import type { ActorRankBoardKey, ActorRankCursor, ActorRankItem, ActorRankPage } from './types'
import { asArray, asObject, numericId, safeImageUrl } from './normalize'
import { cleanText } from './endpoints'

export interface ActorRankBoardDefinition {
  key: ActorRankBoardKey
  label: string
  selector: string
}

export const ACTOR_RANK_BOARDS: ActorRankBoardDefinition[] = [
  { key: 'drama_stars', label: '剧星榜', selector: 'ranklist_series_actor' },
  { key: 'starlight', label: '星光榜', selector: 'ranklist_actor_fans' },
]

export const ACTOR_RANK_SELECTOR = 'ranklist_celebrity'

export function getActorRankBoard(key: string): ActorRankBoardDefinition {
  const board = ACTOR_RANK_BOARDS.find((item) => item.key === key)
  if (!board) throw new Error('不支持的演员榜')
  return board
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

function selectedItem(selector: unknown): Record<string, any> | null {
  const root = asObject(selector)
  const outer = asObject(root?.outer_row)
  const items = asArray(outer?.items).map(asObject)
  return items.find((item) => item && truthy(item.is_selected)) ?? null
}

export function parseActorRankPage(
  rootJson: unknown,
  boardKey: string,
  cursor: ActorRankCursor | null = null,
): ActorRankPage {
  const board = getActorRankBoard(boardKey)
  const root = asObject(rootJson)
  if (!root) throw new Error('演员榜数据格式异常')
  const code = root.code
  if (code !== undefined && code !== null && String(code) !== '0') {
    throw new Error(`演员榜暂不可用（错误码 ${String(code)}）`)
  }
  const data = asObject(root.data)
  const view = asObject(data?.cell_view)
  if (!data || !view) throw new Error('演员榜数据缺失')
  const selected = selectedItem(view.cell_selector)
  const selectedBoard = selectedItem(selected?.sub_cell_selector)
  if (selected && text(selected.selector_item_id) !== ACTOR_RANK_SELECTOR) {
    throw new Error('平台返回的榜单不是演员榜')
  }
  if (selectedBoard && text(selectedBoard.selector_item_id) !== board.selector) {
    throw new Error(`平台返回的榜单与${board.label}不符`)
  }
  const cells = asArray(view.cell_data).map(asObject).filter((cell): cell is Record<string, any> => !!cell)
  const users = cells.flatMap((cell) => asArray(cell.ugc_user_data))
  const offset = Math.max(0, Math.floor(Number(cursor?.offset) || 0))
  const items: ActorRankItem[] = []
  const seen = new Set<string>()
  users.forEach((raw, index) => {
    const actor = asObject(raw)
    const info = asObject(actor?.user_info)
    const base = asObject(info?.base_info)
    if (!actor || !info || !base) return
    const id = numericId(info.user_id, base.user_id)
    const name = cleanText(text(base.user_name), 60)
    if (!id || !name || seen.has(id)) return
    seen.add(id)
    items.push({
      id,
      name,
      avatar: safeImageUrl(base.user_avatar) || safeImageUrl(base.expand_user_avatar),
      rank: offset + index + 1,
      heat: text(asObject(actor.rec_text_item)?.RecommendText),
      description: cleanText(text(actor.intro), 160),
    })
  })
  if (!items.length) {
    if (cells.length === 0 && !truthy(data.has_more)) {
      return { board: board.key, items: [], next: null }
    }
    throw new Error('演员榜没有可用的演员数据')
  }
  const nextOffset = integer(data.next_offset)
  const next =
    truthy(data.has_more) && nextOffset > offset
      ? {
          offset: nextOffset,
          sessionId: text(data.session_id) || cursor?.sessionId || '',
        }
      : null
  return { board: board.key, items, next }
}
