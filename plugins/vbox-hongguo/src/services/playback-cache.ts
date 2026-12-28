// SPDX-License-Identifier: GPL-3.0-only
// Persistent startup cache for series details and resolved playback options.
// Lets the home screen start the last/recommended video immediately after a
// restart instead of waiting for signed detail + provider requests each time.
import type { VideoDetail } from '../api/types'
import type { PlaybackOption } from '../protocol/types'
import { readLocalJson, writeLocalJson } from './local-store'

const DETAIL_STORAGE_KEY = 'hongguo.detail-cache.v1'
const OPTIONS_STORAGE_KEY = 'hongguo.options-cache.v1'

// 详情/分集列表与播放地址都优先复用本地缓存；播放地址若过期由播放失败自动重解析兜底。
export const DETAIL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const OPTIONS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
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
  const map = await ensureDetails()
  try {
    map[seriesId] = {
      savedAt: Date.now(),
      detail: JSON.parse(JSON.stringify(detail)) as VideoDetail,
    }
  } catch {
    return
  }
  pruneEntries(map, MAX_DETAILS, DETAIL_CACHE_TTL_MS)
  await persistDetails()
}

export async function invalidateCachedDetail(seriesId: string): Promise<void> {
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
  const map = await ensureOptions()
  try {
    map[vid] = {
      savedAt: Date.now(),
      options: JSON.parse(JSON.stringify(options)) as PlaybackOption[],
    }
  } catch {
    return
  }
  pruneEntries(map, MAX_OPTIONS, OPTIONS_CACHE_TTL_MS)
  scheduleOptionsPersist()
}

export async function invalidateCachedOptions(vid: string): Promise<void> {
  if (!vid) return
  const map = await ensureOptions()
  if (!(vid in map)) return
  delete map[vid]
  scheduleOptionsPersist()
}

/** Flush pending debounced writes (called on pagehide/unmount). */
export async function flushPlaybackCache(): Promise<void> {
  if (optionsFlushTimer) {
    clearTimeout(optionsFlushTimer)
    optionsFlushTimer = null
  }
  if (optionsDirty) await persistOptions()
}
