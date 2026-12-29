// SPDX-License-Identifier: GPL-3.0-only
// Persistent startup cache for series details and resolved playback options.
// Lets the home screen start the last/recommended video immediately after a
// restart instead of waiting for signed detail + provider requests each time.
// SDK 1.12.0+ stores entries in host `vbox.player.cache` (outside the
// vbox.storage quota); old hosts fall back to vbox.storage.
import type { VideoDetail } from '../api/types'
import type { PlaybackOption } from '../protocol/types'
import { getVbox } from '../vbox-client'
import { readLocalJson, writeLocalJson } from './local-store'

const DETAIL_STORAGE_KEY = 'hongguo.detail-cache.v1'
const OPTIONS_STORAGE_KEY = 'hongguo.options-cache.v1'
const DETAIL_HOST_PREFIX = 'detail:'
const OPTIONS_HOST_PREFIX = 'options:'

// 详情/分集列表与播放地址都优先复用本地缓存；播放地址若过期由播放失败自动重解析兜底。
export const DETAIL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const OPTIONS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DETAIL_TTL_SEC = DETAIL_CACHE_TTL_MS / 1000
const OPTIONS_TTL_SEC = OPTIONS_CACHE_TTL_MS / 1000
const MAX_DETAILS = 6
const MAX_OPTIONS = 64

interface DetailEntry {
  savedAt: number
  detail: VideoDetail
}

interface OptionsEntry {
  savedAt: number
  options: PlaybackOption[]
}

interface DetailCacheFile {
  version: 1
  entries: Record<string, DetailEntry>
}

interface OptionsCacheFile {
  version: 1
  entries: Record<string, OptionsEntry>
}

let detailEntries: Record<string, DetailEntry> | null = null
let detailLoading: Promise<Record<string, DetailEntry>> | null = null
let optionsEntries: Record<string, OptionsEntry> | null = null
let optionsLoading: Promise<Record<string, OptionsEntry>> | null = null
let optionsFlushTimer: ReturnType<typeof setTimeout> | null = null
let optionsDirty = false
let legacyDetailMigrated = false
let legacyDetailMigration: Promise<void> | null = null
let legacyOptionsMigrated = false
let legacyOptionsMigration: Promise<void> | null = null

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

function detailHostKey(seriesId: string): string {
  return `${DETAIL_HOST_PREFIX}${seriesId}`
}

function optionsHostKey(vid: string): string {
  return `${OPTIONS_HOST_PREFIX}${vid}`
}

function cloneJson<T>(value: T): T | null {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return null
  }
}

function isValidDetail(value: unknown, seriesId: string): value is VideoDetail {
  if (!value || typeof value !== 'object') return false
  const detail = value as Partial<VideoDetail>
  return (
    detail.series?.id === seriesId &&
    Array.isArray(detail.episodes) &&
    detail.episodes.length > 0 &&
    detail.episodes.every(
      (episode) =>
        !!episode &&
        typeof episode.vid === 'string' &&
        episode.vid.length > 0 &&
        typeof episode.index === 'number',
    )
  )
}

function isValidOptions(value: unknown): value is PlaybackOption[] {
  if (!Array.isArray(value) || !value.length) return false
  return value.every(
    (option) =>
      !!option &&
      typeof option === 'object' &&
      typeof (option as PlaybackOption).URL === 'string' &&
      (option as PlaybackOption).URL.length > 0,
  )
}

function pruneEntries<T extends { savedAt: number }>(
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

/* ---------------- 旧版 vbox.storage 缓存（首次在支持 player.cache 的宿主上自动迁移） ---------------- */

function ensureLegacyDetailsMigrated(cache: VBoxPlayerCache): Promise<void> {
  if (legacyDetailMigrated) return Promise.resolve()
  if (!legacyDetailMigration) {
    legacyDetailMigration = (async () => {
      try {
        const raw = await readLocalJson<DetailCacheFile>(DETAIL_STORAGE_KEY)
        if (!raw || raw.version !== 1 || !raw.entries || typeof raw.entries !== 'object') return
        const now = Date.now()
        let failed = false
        for (const [seriesId, entry] of Object.entries(raw.entries)) {
          const savedAt = Number(entry?.savedAt) || 0
          if (!savedAt || !isValidDetail(entry?.detail, seriesId)) continue
          const remainingMs = DETAIL_CACHE_TTL_MS - (now - savedAt)
          if (remainingMs <= 0) continue
          const key = detailHostKey(seriesId)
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
        if (!failed) {
          const vbox = getVbox()
          try {
            await vbox?.storage?.remove?.(DETAIL_STORAGE_KEY)
          } catch {
            // legacy key cleanup failure is non-fatal
          }
        }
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

function ensureLegacyOptionsMigrated(cache: VBoxPlayerCache): Promise<void> {
  if (legacyOptionsMigrated) return Promise.resolve()
  if (!legacyOptionsMigration) {
    legacyOptionsMigration = (async () => {
      try {
        const raw = await readLocalJson<OptionsCacheFile>(OPTIONS_STORAGE_KEY)
        if (!raw || raw.version !== 1 || !raw.entries || typeof raw.entries !== 'object') return
        const now = Date.now()
        let failed = false
        for (const [vid, entry] of Object.entries(raw.entries)) {
          const savedAt = Number(entry?.savedAt) || 0
          if (!savedAt || !isValidOptions(entry?.options)) continue
          const remainingMs = OPTIONS_CACHE_TTL_MS - (now - savedAt)
          if (remainingMs <= 0) continue
          const key = optionsHostKey(vid)
          try {
            const existing = await cache.get(key)
            if (!existing) {
              await cache.set(key, entry.options, {
                ttlSec: Math.min(OPTIONS_TTL_SEC, Math.max(60, Math.ceil(remainingMs / 1000))),
              })
            }
          } catch {
            failed = true
          }
        }
        if (!failed) {
          const vbox = getVbox()
          try {
            await vbox?.storage?.remove?.(OPTIONS_STORAGE_KEY)
          } catch {
            // legacy key cleanup failure is non-fatal
          }
        }
      } catch {
        // legacy migration is best-effort; failures fall back to network refresh
      }
    })().finally(() => {
      legacyOptionsMigrated = true
      legacyOptionsMigration = null
    })
  }
  return legacyOptionsMigration
}

async function ensureDetails(): Promise<Record<string, DetailEntry>> {
  if (detailEntries) return detailEntries
  if (!detailLoading) {
    detailLoading = (async () => {
      const raw = await readLocalJson<DetailCacheFile>(DETAIL_STORAGE_KEY)
      const map: Record<string, DetailEntry> = {}
      if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
        for (const [seriesId, entry] of Object.entries(raw.entries)) {
          const savedAt = Number(entry?.savedAt) || 0
          if (!savedAt || !isValidDetail(entry?.detail, seriesId)) continue
          map[seriesId] = { savedAt, detail: entry.detail }
        }
      }
      pruneEntries(map, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
      detailEntries = map
      return map
    })().finally(() => {
      detailLoading = null
    })
  }
  return detailLoading
}

async function ensureOptions(): Promise<Record<string, OptionsEntry>> {
  if (optionsEntries) return optionsEntries
  if (!optionsLoading) {
    optionsLoading = (async () => {
      const raw = await readLocalJson<OptionsCacheFile>(OPTIONS_STORAGE_KEY)
      const map: Record<string, OptionsEntry> = {}
      if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
        for (const [vid, entry] of Object.entries(raw.entries)) {
          const savedAt = Number(entry?.savedAt) || 0
          if (!savedAt || !isValidOptions(entry?.options)) continue
          map[vid] = { savedAt, options: entry.options }
        }
      }
      pruneEntries(map, MAX_OPTIONS, OPTIONS_CACHE_TTL_MS)
      optionsEntries = map
      return map
    })().finally(() => {
      optionsLoading = null
    })
  }
  return optionsLoading
}

async function persistDetails(): Promise<void> {
  if (!detailEntries) return
  pruneEntries(detailEntries, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
  await writeLocalJson(DETAIL_STORAGE_KEY, { version: 1, entries: detailEntries } satisfies DetailCacheFile)
}

async function persistOptions(): Promise<void> {
  if (!optionsEntries) return
  pruneEntries(optionsEntries, MAX_OPTIONS, OPTIONS_CACHE_TTL_MS)
  optionsDirty = false
  await writeLocalJson(OPTIONS_STORAGE_KEY, {
    version: 1,
    entries: optionsEntries,
  } satisfies OptionsCacheFile)
}

function scheduleOptionsPersist(): void {
  optionsDirty = true
  if (optionsFlushTimer) return
  optionsFlushTimer = setTimeout(() => {
    optionsFlushTimer = null
    if (optionsDirty) void persistOptions()
  }, 200)
}

/** Load a cached series detail (including episode list) if it is still fresh. */
export async function readCachedDetail(
  seriesId: string,
  now = Date.now(),
): Promise<VideoDetail | null> {
  if (!/^[1-9][0-9]{0,29}$/.test(seriesId)) return null
  const host = getHostCache()
  if (host) {
    await ensureLegacyDetailsMigrated(host)
    const key = detailHostKey(seriesId)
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
      if (!copy || !isValidDetail(copy, seriesId)) {
        await host.remove(key).catch(() => {})
        return null
      }
      return copy
    } catch {
      return null
    }
  }
  const map = await ensureDetails()
  const entry = map[seriesId]
  if (!entry) return null
  if (now - entry.savedAt > DETAIL_CACHE_TTL_MS) {
    delete map[seriesId]
    void persistDetails()
    return null
  }
  return entry.detail
}

export async function saveCachedDetail(detail: VideoDetail): Promise<void> {
  const seriesId = detail?.series?.id
  if (!seriesId || !isValidDetail(detail, seriesId)) return
  const copy = cloneJson(detail)
  if (!copy) return
  const host = getHostCache()
  if (host) {
    try {
      await host.set(detailHostKey(seriesId), copy, { ttlSec: DETAIL_TTL_SEC })
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensureDetails()
  map[seriesId] = { savedAt: Date.now(), detail: copy }
  pruneEntries(map, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
  await persistDetails()
}

export async function invalidateCachedDetail(seriesId: string): Promise<void> {
  const host = getHostCache()
  if (host) {
    await ensureLegacyDetailsMigrated(host)
    try {
      await host.remove(detailHostKey(seriesId))
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensureDetails()
  if (!(seriesId in map)) return
  delete map[seriesId]
  await persistDetails()
}

/** Load cached playback options for a video id if they are still fresh. */
export async function readCachedOptions(
  vid: string,
  now = Date.now(),
): Promise<PlaybackOption[] | null> {
  if (!vid) return null
  const host = getHostCache()
  if (host) {
    await ensureLegacyOptionsMigrated(host)
    const key = optionsHostKey(vid)
    try {
      const entry = await host.get(key)
      if (!entry) return null
      const savedAt = Number(entry.savedAt)
      const expiresAt = Number(entry.expiresAt)
      if (
        !Number.isFinite(savedAt) ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= now ||
        now - savedAt > OPTIONS_CACHE_TTL_MS
      ) {
        await host.remove(key).catch(() => {})
        return null
      }
      const copy = cloneJson(entry.value)
      if (!copy || !isValidOptions(copy)) {
        await host.remove(key).catch(() => {})
        return null
      }
      return copy
    } catch {
      return null
    }
  }
  const map = await ensureOptions()
  const entry = map[vid]
  if (!entry) return null
  if (now - entry.savedAt > OPTIONS_CACHE_TTL_MS) {
    delete map[vid]
    scheduleOptionsPersist()
    return null
  }
  return entry.options
}

export async function saveCachedOptions(vid: string, options: PlaybackOption[]): Promise<void> {
  if (!vid || !isValidOptions(options)) return
  const copy = cloneJson(options)
  if (!copy) return
  const host = getHostCache()
  if (host) {
    try {
      await host.set(optionsHostKey(vid), copy, { ttlSec: OPTIONS_TTL_SEC })
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensureOptions()
  map[vid] = { savedAt: Date.now(), options: copy }
  pruneEntries(map, MAX_OPTIONS, OPTIONS_CACHE_TTL_MS)
  scheduleOptionsPersist()
}

export async function invalidateCachedOptions(vid: string): Promise<void> {
  if (!vid) return
  const host = getHostCache()
  if (host) {
    await ensureLegacyOptionsMigrated(host)
    try {
      await host.remove(optionsHostKey(vid))
    } catch {
      // cache failure is non-fatal
    }
    return
  }
  const map = await ensureOptions()
  if (!(vid in map)) return
  delete map[vid]
  scheduleOptionsPersist()
}

/** Flush pending debounced writes (called on pagehide/unmount). */
export async function flushPlaybackCache(): Promise<void> {
  // Host cache writes are immediate; nothing to flush.
  if (getHostCache()) return
  if (optionsFlushTimer) {
    clearTimeout(optionsFlushTimer)
    optionsFlushTimer = null
  }
  if (optionsDirty) await persistOptions()
}
