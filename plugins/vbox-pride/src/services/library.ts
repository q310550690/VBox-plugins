// SPDX-License-Identifier: GPL-3.0-only
// Local favorites / viewing history persisted in vbox.storage and mirrored to
// the host library (vbox.favorites / vbox.history) when available.
import type { MediaItem } from '../api/types'
import { isMediaSource } from '../api/types'
import { getVbox } from '../vbox-client'

const FAVORITES_KEY = 'pride.favorites.v1'
const HISTORY_KEY = 'pride.history.v1'
const MAX_FAVORITES = 120
const MAX_HISTORY = 60

export interface HistoryEntry {
  item: MediaItem
  visitedAt: number
}

function vbox() {
  return getVbox()
}

async function readStorage<T>(key: string): Promise<T | undefined> {
  const host = vbox()
  if (!host || !host.storage || typeof host.storage.get !== 'function') return undefined
  try {
    return await host.storage.get<T>(key)
  } catch {
    return undefined
  }
}

async function writeStorage(key: string, value: unknown): Promise<void> {
  const host = vbox()
  if (!host || !host.storage || typeof host.storage.set !== 'function') return
  try {
    await host.storage.set(key, value)
  } catch {
    // Ignore storage quota failures; UI remains usable for this session.
  }
}

function sanitizeItems(raw: unknown): MediaItem[] {
  if (!Array.isArray(raw)) return []
  const out: MediaItem[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const item = value as MediaItem
    if (!item.key || typeof item.key !== 'string' || seen.has(item.key)) continue
    if (!isMediaSource(item.source)) continue
    if (!item.title || typeof item.title !== 'string') continue
    seen.add(item.key)
    if (!Array.isArray(item.tags)) item.tags = []
    if (!Array.isArray(item.countries)) item.countries = []
    out.push(item)
  }
  return out
}

function sanitizeHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return []
  const out: HistoryEntry[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const entry = value as Partial<HistoryEntry>
    const item = entry.item
    if (!item || typeof item !== 'object' || !item.key || seen.has(item.key)) continue
    if (!isMediaSource(item.source)) continue
    if (!item.title || typeof item.title !== 'string') continue
    seen.add(item.key)
    if (!Array.isArray(item.tags)) item.tags = []
    if (!Array.isArray(item.countries)) item.countries = []
    out.push({
      item,
      visitedAt: typeof entry.visitedAt === 'number' && Number.isFinite(entry.visitedAt) ? entry.visitedAt : Date.now(),
    })
  }
  return out
}

export async function listFavorites(): Promise<MediaItem[]> {
  const raw = await readStorage<unknown>(FAVORITES_KEY)
  return sanitizeItems(raw)
}

export async function isFavorite(key: string): Promise<boolean> {
  const items = await listFavorites()
  return items.some((item) => item.key === key)
}

export async function addFavorite(item: MediaItem): Promise<void> {
  const items = await listFavorites()
  const next = [item, ...items.filter((entry) => entry.key !== item.key)].slice(0, MAX_FAVORITES)
  await writeStorage(FAVORITES_KEY, next)
  const host = vbox()
  if (host && host.supports('favorites') && host.favorites && typeof host.favorites.add === 'function') {
    try {
      await host.favorites.add({
        id: item.key,
        name: item.title,
        cover: item.cover,
        year: item.year ? String(item.year) : undefined,
        area: item.countries.join(' / ') || undefined,
        remark: item.tags.slice(0, 3).join(' · ') || undefined,
        createdAt: Date.now(),
      })
    } catch {
      // Host library mirror is best-effort.
    }
  }
}

export async function removeFavorite(key: string): Promise<void> {
  const items = await listFavorites()
  await writeStorage(
    FAVORITES_KEY,
    items.filter((item) => item.key !== key),
  )
  const host = vbox()
  if (host && host.supports('favorites') && host.favorites && typeof host.favorites.remove === 'function') {
    try {
      await host.favorites.remove(key)
    } catch {
      // Ignore.
    }
  }
}

export async function toggleFavorite(item: MediaItem): Promise<boolean> {
  if (await isFavorite(item.key)) {
    await removeFavorite(item.key)
    return false
  }
  await addFavorite(item)
  return true
}

export async function listHistory(): Promise<HistoryEntry[]> {
  const raw = await readStorage<unknown>(HISTORY_KEY)
  return sanitizeHistory(raw).sort((a, b) => b.visitedAt - a.visitedAt)
}

export async function recordHistory(item: MediaItem): Promise<void> {
  const entries = await listHistory()
  const next = [{ item, visitedAt: Date.now() }, ...entries.filter((entry) => entry.item.key !== item.key)].slice(
    0,
    MAX_HISTORY,
  )
  await writeStorage(HISTORY_KEY, next)
  const host = vbox()
  if (host && host.supports('history') && host.history && typeof host.history.record === 'function') {
    try {
      await host.history.record({
        id: item.key,
        name: item.title,
        cover: item.cover,
        epTitle: item.tags.slice(0, 2).join(' / ') || undefined,
        updatedAt: Date.now(),
      })
    } catch {
      // Ignore.
    }
  }
}

export async function removeHistory(key: string): Promise<void> {
  const entries = await listHistory()
  await writeStorage(
    HISTORY_KEY,
    entries.filter((entry) => entry.item.key !== key),
  )
  const host = vbox()
  if (host && host.supports('history') && host.history && typeof host.history.remove === 'function') {
    try {
      await host.history.remove(key)
    } catch {
      // Ignore.
    }
  }
}

export async function clearHistory(): Promise<void> {
  await writeStorage(HISTORY_KEY, [])
  const host = vbox()
  if (host && host.supports('history') && host.history && typeof host.history.clear === 'function') {
    try {
      await host.history.clear()
    } catch {
      // Ignore.
    }
  }
}
