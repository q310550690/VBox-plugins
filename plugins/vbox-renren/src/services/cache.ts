// SPDX-License-Identifier: GPL-3.0-only
// Short-TTL non-sensitive display cache (categories / home shelves / rank /
// filter results). Falls back to the last cached value when the network fails.
const PREFIX = 'renren.cache.v1.'
const memory = new Map<string, { savedAt: number; value: unknown }>()

interface CacheRecord<T> {
  savedAt: number
  value: T
}

function getVbox(): VBoxSdk | null {
  if (typeof window === 'undefined') return null
  return window.vbox ?? null
}

async function readCached<T>(key: string, ttlMs: number): Promise<{ value: T } | null> {
  const now = Date.now()
  const mem = memory.get(key)
  if (mem && now - mem.savedAt < ttlMs) return { value: mem.value as T }
  const vbox = getVbox()
  if (!vbox) return null
  try {
    const record = await vbox.storage.get<CacheRecord<T>>(PREFIX + key)
    if (!record || typeof record !== 'object' || typeof record.savedAt !== 'number') return null
    if (now - record.savedAt >= ttlMs) return null
    memory.set(key, record)
    return { value: record.value }
  } catch {
    return null
  }
}

async function readStale<T>(key: string): Promise<T | null> {
  const mem = memory.get(key)
  if (mem) return mem.value as T
  const vbox = getVbox()
  if (!vbox) return null
  try {
    const record = await vbox.storage.get<CacheRecord<T>>(PREFIX + key)
    if (!record || typeof record !== 'object' || record.value === undefined) return null
    memory.set(key, record)
    return record.value
  } catch {
    return null
  }
}

function persist<T>(key: string, value: T): void {
  const record: CacheRecord<T> = { savedAt: Date.now(), value }
  memory.set(key, record as { savedAt: number; value: unknown })
  const vbox = getVbox()
  if (!vbox) return
  try {
    void vbox.storage.set(PREFIX + key, record).catch(() => {})
  } catch {
    // ignore
  }
}

export async function cachedLoad<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options: { fresh?: boolean } = {},
): Promise<T> {
  if (!options.fresh) {
    const hit = await readCached<T>(key, ttlMs)
    if (hit) return hit.value
  }
  try {
    const value = await loader()
    persist(key, value)
    return value
  } catch (error) {
    const stale = await readStale<T>(key)
    if (stale !== null) return stale
    throw error
  }
}

export function clearDisplayCache(): void {
  memory.clear()
}
