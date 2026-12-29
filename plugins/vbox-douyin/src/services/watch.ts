// SPDX-License-Identifier: GPL-3.0-only
// Local watch history stored through vbox.storage (never localStorage).
export interface WatchRecord {
  id: string
  desc: string
  authorName: string
  authorAvatar: string
  cover: string
  positionSec: number
  durationSec: number
  updatedAt: number
}

const KEY = 'douyin.watch.v1'
const LIMIT = 24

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

function sanitizeRecord(raw: unknown): WatchRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const id = typeof value.id === 'string' ? value.id : ''
  if (!/^\d{15,25}$/.test(id)) return null
  const num = (input: unknown): number => {
    const parsed = Number(input)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  }
  return {
    id,
    desc: typeof value.desc === 'string' ? value.desc.slice(0, 200) : '',
    authorName: typeof value.authorName === 'string' ? value.authorName.slice(0, 60) : '',
    authorAvatar: typeof value.authorAvatar === 'string' ? value.authorAvatar : '',
    cover: typeof value.cover === 'string' ? value.cover : '',
    positionSec: num(value.positionSec),
    durationSec: num(value.durationSec),
    updatedAt: num(value.updatedAt),
  }
}

export async function loadWatchRecords(): Promise<WatchRecord[]> {
  const store = storage()
  if (!store) return []
  try {
    const raw = await store.get<unknown>(KEY)
    if (!Array.isArray(raw)) return []
    return raw
      .map(sanitizeRecord)
      .filter((item): item is WatchRecord => !!item)
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, LIMIT)
  } catch {
    return []
  }
}

export async function saveWatchRecord(record: Omit<WatchRecord, 'updatedAt'> & { updatedAt?: number }): Promise<void> {
  const store = storage()
  if (!store) return
  if (!/^\d{15,25}$/.test(record.id)) return
  try {
    const existing = await loadWatchRecords()
    const entry: WatchRecord = {
      ...record,
      desc: (record.desc || '').slice(0, 200),
      authorName: (record.authorName || '').slice(0, 60),
      positionSec: Math.max(0, Number(record.positionSec) || 0),
      durationSec: Math.max(0, Number(record.durationSec) || 0),
      updatedAt: record.updatedAt || Date.now(),
    }
    const next = [entry, ...existing.filter((item) => item.id !== entry.id)].slice(0, LIMIT)
    await store.set(KEY, next)
  } catch {
    // Persistence is best effort.
  }
}

export async function removeWatchRecord(id: string): Promise<void> {
  const store = storage()
  if (!store) return
  const target = String(id || '').trim()
  if (!target) return
  try {
    const existing = await loadWatchRecords()
    const next = existing.filter((item) => item.id !== target)
    await store.set(KEY, next)
  } catch {
    // best effort
  }
}

export async function clearWatchRecords(): Promise<void> {
  const store = storage()
  if (!store) return
  try {
    if (typeof store.remove === 'function') await store.remove(KEY)
    else await store.set(KEY, [])
  } catch {
    // ignore
  }
}
