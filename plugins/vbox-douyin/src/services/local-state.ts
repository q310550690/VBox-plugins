// SPDX-License-Identifier: GPL-3.0-only
// Small non-sensitive UI caches (hot board TTL cache, search history) stored
// through vbox.storage. Never used for auth cookies or playback URLs.
import type { DouyinHotBoard } from '../api/types'

export const HOT_CACHE_KEY = 'douyin.hot.v1'
export const SEARCH_HISTORY_KEY = 'douyin.search.history.v1'
export const HOT_CACHE_TTL_MS = 30 * 60_000
export const SEARCH_HISTORY_LIMIT = 12

interface HotCacheEntry {
  savedAt: number
  board: DouyinHotBoard
}

function storage(): VBoxStorage | null {
  if (typeof window === 'undefined') return null
  try {
    const candidate = window.vbox?.storage
    return candidate && typeof candidate.get === 'function' && typeof candidate.set === 'function'
      ? candidate
      : null
  } catch {
    return null
  }
}

function normalizeBoard(raw: unknown): DouyinHotBoard | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (!Array.isArray(value.items)) return null
  const items = value.items
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const item = entry as Record<string, unknown>
      const word = typeof item.word === 'string' ? item.word.trim() : ''
      if (!word) return null
      return {
        word,
        sentenceId: typeof item.sentenceId === 'string' ? item.sentenceId : '',
        hotValue: Number.isFinite(Number(item.hotValue)) ? Number(item.hotValue) : 0,
        rank: Number.isFinite(Number(item.rank)) ? Number(item.rank) : 0,
        tag: typeof item.tag === 'string' ? item.tag : '',
        cover: typeof item.cover === 'string' ? item.cover : '',
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
  if (!items.length) return null
  return {
    items,
    updatedAt: Number.isFinite(Number(value.updatedAt)) ? Number(value.updatedAt) : 0,
  }
}

export async function readHotCache(now = Date.now()): Promise<DouyinHotBoard | null> {
  const store = storage()
  if (!store) return null
  try {
    const raw = await store.get<unknown>(HOT_CACHE_KEY)
    if (!raw || typeof raw !== 'object') return null
    const entry = raw as Partial<HotCacheEntry>
    const savedAt = Number(entry.savedAt)
    if (!Number.isFinite(savedAt) || now - savedAt > HOT_CACHE_TTL_MS || savedAt > now + 60_000) {
      return null
    }
    return normalizeBoard(entry.board)
  } catch {
    return null
  }
}

export async function writeHotCache(board: DouyinHotBoard, now = Date.now()): Promise<void> {
  const store = storage()
  if (!store) return
  try {
    await store.set(HOT_CACHE_KEY, { savedAt: now, board })
  } catch {
    // cache is best effort
  }
}

export async function readSearchHistory(): Promise<string[]> {
  const store = storage()
  if (!store) return []
  try {
    const raw = await store.get<unknown>(SEARCH_HISTORY_KEY)
    if (!Array.isArray(raw)) return []
    const out: string[] = []
    for (const entry of raw) {
      if (typeof entry !== 'string') continue
      const text = entry.trim()
      if (!text || out.includes(text)) continue
      out.push(text.slice(0, 100))
      if (out.length >= SEARCH_HISTORY_LIMIT) break
    }
    return out
  } catch {
    return []
  }
}

export async function writeSearchHistory(history: ReadonlyArray<string>): Promise<void> {
  const store = storage()
  if (!store) return
  try {
    await store.set(SEARCH_HISTORY_KEY, history.slice(0, SEARCH_HISTORY_LIMIT))
  } catch {
    // best effort
  }
}

export function pushSearchHistory(history: ReadonlyArray<string>, keyword: string): string[] {
  const text = keyword.trim().slice(0, 100)
  if (!text) return history.slice(0, SEARCH_HISTORY_LIMIT)
  return [text, ...history.filter((item) => item !== text)].slice(0, SEARCH_HISTORY_LIMIT)
}
