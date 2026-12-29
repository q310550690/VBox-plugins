// SPDX-License-Identifier: GPL-3.0-only
// Persistent playback cache: series details (episodes/metadata) and resolved
// playback URLs, so re-entering the same drama starts from cache immediately
// instead of waiting for signed detail + play resolution every time.
// SDK 1.12.0+ stores entries in the host `vbox.player.cache` (separate file,
// outside the vbox.storage quota); old hosts fall back to vbox.storage.
// Only non-sensitive, displayable metadata and short-lived signed media URLs
// are cached (never cookies, tokens or keys); expired entries are rejected.
import type { DramaDetail, Playback } from '../protocol/types'

const DETAIL_STORAGE_KEY = 'renren.detail-cache.v1'
const PLAY_STORAGE_KEY = 'renren.play-cache.v1'
const DETAIL_HOST_PREFIX = 'detail:'
const PLAY_HOST_PREFIX = 'play:'
export const DETAIL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const PLAY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DETAIL_TTL_SEC = DETAIL_CACHE_TTL_MS / 1000
const PLAY_UNKNOWN_EXPIRY_TTL_MS = 6 * 60 * 60 * 1000
const PLAY_UNKNOWN_EXPIRY_TTL_SEC = PLAY_UNKNOWN_EXPIRY_TTL_MS / 1000
const PLAY_EXPIRY_MARGIN_MS = 60 * 1000
const MAX_DETAILS = 12
const MAX_PLAYS = 64

interface DetailEntry {
  savedAt: number
  detail: DramaDetail
}

interface PlayEntry {
  savedAt: number
  playback: Playback
}

interface DetailCacheFile {
  version: 1
  entries: Record<string, DetailEntry>
}

interface PlayCacheFile {
  version: 1
  entries: Record<string, PlayEntry>
}

type HostPlayWrite =
  | { expired: true }
  | { expired: false; options: { ttlSec: number; expiresAt?: number } }

let detailEntries: Record<string, DetailEntry> | null = null
let detailLoading: Promise<Record<string, DetailEntry>> | null = null
let playEntries: Record<string, PlayEntry> | null = null
let playLoading: Promise<Record<string, PlayEntry>> | null = null
let playFlushTimer: ReturnType<typeof setTimeout> | null = null
let playDirty = false
let legacyDetailMigrated = false
let legacyDetailMigration: Promise<void> | null = null
let legacyPlayMigrated = false
let legacyPlayMigration: Promise<void> | null = null

function getVbox(): VBoxSdk | null {
  if (typeof window === 'undefined' || !window.vbox) return null
  return window.vbox
}

function getHostCache(): VBoxPlayerCache | null {
  const vbox = getVbox()
  if (!vbox) return null
  if (typeof vbox.supports === 'function' && !vbox.supports('player.cache')) return null
  const cache = vbox.player?.cache as Partial<VBoxPlayerCache> | undefined
  if (
    !cache ||
    typeof cache.get !== 'function' ||
    typeof cache.set !== 'function' ||
    typeof cache.remove !== 'function'
  ) {
    return null
  }
  return cache as VBoxPlayerCache
}

function detailHostKey(dramaId: string): string {
  return `${DETAIL_HOST_PREFIX}${dramaId}`
}

function playHostKey(dramaId: string, episodeSid: string, quality: string): string {
  return `${PLAY_HOST_PREFIX}${playKey(dramaId, episodeSid, quality)}`
}

function cloneJson<T>(value: T): T | null {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return null
  }
}

function isValidDetail(value: unknown, dramaId: string): value is DramaDetail {
  if (!value || typeof value !== 'object') return false
  const detail = value as Partial<DramaDetail>
  if (!detail.drama || detail.drama.id !== dramaId) return false
  if (!Array.isArray(detail.episodes) || detail.episodes.length === 0) return false
  return detail.episodes.every(
    (ep) => !!ep && typeof ep === 'object' && typeof (ep.sid || ep.id) === 'string' && !!(ep.sid || ep.id),
  )
}

function playbackEntryIsFresh(entry: PlayEntry | undefined, now: number): boolean {
  if (!entry || !Number.isFinite(entry.savedAt)) return false
  const playback = entry.playback as Partial<Playback> | null
  if (!playback || typeof playback.url !== 'string' || !/^https?:\/\//i.test(playback.url)) {
    return false
  }
  const expiresAt = Number(playback.expiresAt) || 0
  if (expiresAt > 0) {
    if (expiresAt - now <= PLAY_EXPIRY_MARGIN_MS) return false
    return now - entry.savedAt <= PLAY_CACHE_TTL_MS
  }
  return now - entry.savedAt <= PLAY_UNKNOWN_EXPIRY_TTL_MS
}

function hostPlayWriteOptions(playback: Playback, now = Date.now()): HostPlayWrite {
  const expiresAt = Number(playback.expiresAt) || 0
  if (expiresAt > 0) {
    const effectiveExpiresAt = expiresAt - PLAY_EXPIRY_MARGIN_MS
    if (!Number.isFinite(effectiveExpiresAt) || effectiveExpiresAt <= now) {
      return { expired: true }
    }
    const ttlSec = Math.min(
      PLAY_CACHE_TTL_MS / 1000,
      Math.max(60, Math.ceil((effectiveExpiresAt - now) / 1000)),
    )
    return { expired: false, options: { ttlSec, expiresAt: effectiveExpiresAt } }
  }
  return {
    expired: false,
    options: {
      ttlSec: Math.min(PLAY_CACHE_TTL_MS / 1000, Math.max(60, PLAY_UNKNOWN_EXPIRY_TTL_SEC)),
    },
  }
}

function pruneBySavedAt<T extends { savedAt: number }>(
  entries: Record<string, T>,
  max: number,
  ttlMs: number,
  now = Date.now(),
): void {
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || !Number.isFinite(entry.savedAt) || now - entry.savedAt > ttlMs) {
      delete entries[key]
    }
  }
  const keys = Object.keys(entries)
  if (keys.length <= max) return
  keys
    .sort((a, b) => (entries[a]?.savedAt || 0) - (entries[b]?.savedAt || 0))
    .slice(0, keys.length - max)
    .forEach((key) => delete entries[key])
}

function prunePlays(entries: Record<string, PlayEntry>, now = Date.now()): void {
  for (const [key, entry] of Object.entries(entries)) {
    if (!playbackEntryIsFresh(entry, now)) delete entries[key]
  }
  const keys = Object.keys(entries)
  if (keys.length <= MAX_PLAYS) return
  keys
    .sort((a, b) => (entries[a]?.savedAt || 0) - (entries[b]?.savedAt || 0))
    .slice(0, keys.length - MAX_PLAYS)
    .forEach((key) => delete entries[key])
}

/* ---------------- 旧版 vbox.storage 缓存（首次在支持 player.cache 的宿主上自动迁移） ---------------- */

function ensureLegacyDetailsMigrated(cache: VBoxPlayerCache): Promise<void> {
  if (legacyDetailMigrated) return Promise.resolve()
  if (!legacyDetailMigration) {
    legacyDetailMigration = (async () => {
      try {
        const vbox = getVbox()
        if (!vbox?.storage) return
        const raw = await vbox.storage.get<DetailCacheFile>(DETAIL_STORAGE_KEY)
        if (!raw || raw.version !== 1 || !raw.entries || typeof raw.entries !== 'object') return
        const now = Date.now()
        let failed = false
        for (const [dramaId, entry] of Object.entries(raw.entries)) {
          const savedAt = Number(entry?.savedAt) || 0
          if (!savedAt || !isValidDetail(entry?.detail, dramaId)) continue
          const remainingMs = DETAIL_CACHE_TTL_MS - (now - savedAt)
          if (remainingMs <= 0) continue
          const key = detailHostKey(dramaId)
          try {
            const existing = await cache.get(key)
            if (!existing) {
              await cache.set(key, entry.detail, {
                ttlSec: Math.min(DETAIL_TTL_SEC, Math.max(60, Math.ceil(remainingMs / 1000))),
              })
            }
          } catch {
            failed = true
          }
        }
        if (!failed) await vbox.storage.remove(DETAIL_STORAGE_KEY)
      } catch {
        // legacy migration is best-effort; failures fall back to network refresh
      }
    })().finally(() => {
      legacyDetailMigrated = true
      legacyDetailMigration = null
    })
  }
  return legacyDetailMigration
}

function ensureLegacyPlaysMigrated(cache: VBoxPlayerCache): Promise<void> {
  if (legacyPlayMigrated) return Promise.resolve()
  if (!legacyPlayMigration) {
    legacyPlayMigration = (async () => {
      try {
        const vbox = getVbox()
        if (!vbox?.storage) return
        const raw = await vbox.storage.get<PlayCacheFile>(PLAY_STORAGE_KEY)
        if (!raw || raw.version !== 1 || !raw.entries || typeof raw.entries !== 'object') return
        const now = Date.now()
        let failed = false
        for (const [legacyKey, entry] of Object.entries(raw.entries)) {
          const savedAt = Number(entry?.savedAt) || 0
          const playback = entry?.playback
          if (!savedAt || !playback) continue
          if (!playbackEntryIsFresh({ savedAt, playback }, now)) continue
          const write = hostPlayWriteOptions(playback, now)
          if (write.expired) continue
          const hostKey = `${PLAY_HOST_PREFIX}${legacyKey}`
          try {
            const existing = await cache.get(hostKey)
            if (!existing) await cache.set(hostKey, playback, write.options)
          } catch {
            failed = true
          }
        }
        if (!failed) await vbox.storage.remove(PLAY_STORAGE_KEY)
      } catch {
        // legacy migration is best-effort; failures fall back to network refresh
      }
    })().finally(() => {
      legacyPlayMigrated = true
      legacyPlayMigration = null
    })
  }
  return legacyPlayMigration
}

async function ensureDetails(): Promise<Record<string, DetailEntry>> {
  if (detailEntries) return detailEntries
  if (!detailLoading) {
    detailLoading = (async () => {
      const map: Record<string, DetailEntry> = {}
      const vbox = getVbox()
      if (vbox?.storage) {
        try {
          const raw = await vbox.storage.get<DetailCacheFile>(DETAIL_STORAGE_KEY)
          if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
            for (const [dramaId, entry] of Object.entries(raw.entries)) {
              const savedAt = Number(entry?.savedAt) || 0
              if (!savedAt || !isValidDetail(entry?.detail, dramaId)) continue
              map[dramaId] = { savedAt, detail: entry.detail }
            }
          }
        } catch {
          // corrupt cache is ignored
        }
      }
      pruneBySavedAt(map, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
      detailEntries = map
      return map
    })().finally(() => {
      detailLoading = null
    })
  }
  return detailLoading
}

async function ensurePlays(): Promise<Record<string, PlayEntry>> {
  if (playEntries) return playEntries
  if (!playLoading) {
    playLoading = (async () => {
      const map: Record<string, PlayEntry> = {}
      const vbox = getVbox()
      if (vbox?.storage) {
        try {
          const raw = await vbox.storage.get<PlayCacheFile>(PLAY_STORAGE_KEY)
          if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
            for (const [key, entry] of Object.entries(raw.entries)) {
              const savedAt = Number(entry?.savedAt) || 0
              if (!savedAt || !entry?.playback) continue
              map[key] = { savedAt, playback: entry.playback }
            }
          }
        } catch {
          // corrupt cache is ignored
        }
      }
      prunePlays(map)
      playEntries = map
      return map
    })().finally(() => {
      playLoading = null
    })
  }
  return playLoading
}

async function persistDetails(): Promise<void> {
  if (!detailEntries) return
  pruneBySavedAt(detailEntries, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
  const vbox = getVbox()
  if (!vbox?.storage) return
  try {
    await vbox.storage.set(DETAIL_STORAGE_KEY, {
      version: 1,
      entries: detailEntries,
    } satisfies DetailCacheFile)
  } catch {
    // storage quota / permission failure degrades silently
  }
}

async function persistPlays(): Promise<void> {
  if (!playEntries) return
  prunePlays(playEntries)
  playDirty = false
  const vbox = getVbox()
  if (!vbox?.storage) return
  try {
    await vbox.storage.set(PLAY_STORAGE_KEY, {
      version: 1,
      entries: playEntries,
    } satisfies PlayCacheFile)
  } catch {
    // storage quota / permission failure degrades silently
  }
}

function schedulePlaysPersist(): void {
  playDirty = true
  if (playFlushTimer) return
  playFlushTimer = setTimeout(() => {
    playFlushTimer = null
    if (playDirty) void persistPlays()
  }, 200)
}

/** Load a cached series detail (episodes + metadata) while it is fresh. */
export async function readCachedDetail(
  dramaId: string,
  now = Date.now(),
): Promise<DramaDetail | null> {
  if (!dramaId) return null
  const host = getHostCache()
  if (host) {
    await ensureLegacyDetailsMigrated(host)
    const key = detailHostKey(dramaId)
    try {
      const entry = await host.get(key)
      if (!entry) return null
      const savedAt = Number(entry.savedAt)
      const expiresAt = Number(entry.expiresAt)
      if (
        !Number.isFinite(savedAt) ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= now ||
        now - savedAt > DETAIL_CACHE_TTL_MS
      ) {
        await host.remove(key).catch(() => {})
        return null
      }
      const copy = cloneJson(entry.value)
      if (!copy || !isValidDetail(copy, dramaId)) {
        await host.remove(key).catch(() => {})
        return null
      }
      return copy
    } catch {
      return null
    }
  }
  const map = await ensureDetails()
  const entry = map[dramaId]
  if (!entry) return null
  if (now - entry.savedAt > DETAIL_CACHE_TTL_MS) {
    delete map[dramaId]
    void persistDetails()
    return null
  }
  const copy = cloneJson(entry.detail)
  return copy && isValidDetail(copy, dramaId) ? copy : null
}

export async function saveCachedDetail(detail: DramaDetail): Promise<void> {
  const dramaId = detail?.drama?.id
  if (!dramaId || !isValidDetail(detail, dramaId)) return
  const copy = cloneJson(detail)
  if (!copy) return
  const host = getHostCache()
  if (host) {
    try {
      await host.set(detailHostKey(dramaId), copy, { ttlSec: DETAIL_TTL_SEC })
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensureDetails()
  map[dramaId] = { savedAt: Date.now(), detail: copy }
  pruneBySavedAt(map, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
  await persistDetails()
}

export async function invalidateCachedDetail(dramaId: string): Promise<void> {
  if (!dramaId) return
  const host = getHostCache()
  if (host) {
    await ensureLegacyDetailsMigrated(host)
    try {
      await host.remove(detailHostKey(dramaId))
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensureDetails()
  if (!(dramaId in map)) return
  delete map[dramaId]
  await persistDetails()
}

function playKey(dramaId: string, episodeSid: string, quality: string): string {
  return `${dramaId}|${episodeSid}|${quality || 'default'}`
}

/** Load a cached resolved playback URL for (drama, episode, quality) while fresh. */
export async function readCachedPlay(
  dramaId: string,
  episodeSid: string,
  quality: string,
  now = Date.now(),
): Promise<Playback | null> {
  if (!dramaId || !episodeSid) return null
  const host = getHostCache()
  if (host) {
    await ensureLegacyPlaysMigrated(host)
    const key = playHostKey(dramaId, episodeSid, quality)
    try {
      const entry = await host.get(key)
      if (!entry) return null
      const savedAt = Number(entry.savedAt)
      const expiresAt = Number(entry.expiresAt)
      if (!Number.isFinite(savedAt) || !Number.isFinite(expiresAt) || expiresAt <= now) {
        await host.remove(key).catch(() => {})
        return null
      }
      const playback = entry.value as Playback
      if (!playbackEntryIsFresh({ savedAt, playback }, now)) {
        await host.remove(key).catch(() => {})
        return null
      }
      const copy = cloneJson(playback)
      if (!copy || !copy.url) {
        await host.remove(key).catch(() => {})
        return null
      }
      return copy
    } catch {
      return null
    }
  }
  const map = await ensurePlays()
  const key = playKey(dramaId, episodeSid, quality)
  const entry = map[key]
  if (!entry) return null
  if (!playbackEntryIsFresh(entry, now)) {
    delete map[key]
    schedulePlaysPersist()
    return null
  }
  const copy = cloneJson(entry.playback)
  return copy && copy.url ? copy : null
}

export async function saveCachedPlay(
  dramaId: string,
  episodeSid: string,
  quality: string,
  playback: Playback,
): Promise<void> {
  if (!dramaId || !episodeSid || !playback?.url) return
  const copy = cloneJson(playback)
  if (!copy || !/^https?:\/\//i.test(copy.url)) return
  const host = getHostCache()
  if (host) {
    const key = playHostKey(dramaId, episodeSid, quality)
    const write = hostPlayWriteOptions(copy)
    try {
      if (write.expired) await host.remove(key)
      else await host.set(key, copy, write.options)
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensurePlays()
  map[playKey(dramaId, episodeSid, quality)] = { savedAt: Date.now(), playback: copy }
  prunePlays(map)
  schedulePlaysPersist()
}

export async function invalidateCachedPlay(
  dramaId: string,
  episodeSid: string,
  quality: string,
): Promise<void> {
  if (!dramaId || !episodeSid) return
  const host = getHostCache()
  if (host) {
    await ensureLegacyPlaysMigrated(host)
    try {
      await host.remove(playHostKey(dramaId, episodeSid, quality))
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensurePlays()
  const key = playKey(dramaId, episodeSid, quality)
  if (!(key in map)) return
  delete map[key]
  schedulePlaysPersist()
}

/** Flush pending debounced writes (called on pagehide/unmount). */
export async function flushPlaybackCache(): Promise<void> {
  // Host cache writes are immediate; nothing to flush.
  if (getHostCache()) return
  if (playFlushTimer) {
    clearTimeout(playFlushTimer)
    playFlushTimer = null
  }
  if (playDirty) await persistPlays()
}
