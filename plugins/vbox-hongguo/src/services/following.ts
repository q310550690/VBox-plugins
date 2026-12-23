// SPDX-License-Identifier: GPL-3.0-only
// Local "追更" list: remembers serializing dramas and detects newly added episodes.
import type { SeriesSummary, VideoDetail, HistoryEntry } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { loadVideoDetail } from './detail'
import { loadRemoteHistory } from './history-sync'
import { readLocalJson, writeLocalJson } from './local-store'
import { getRecentWatchRecords } from './watch-history'

export const FOLLOWING_STORAGE_KEY = 'hongguo.following.v1'
const MAX_FOLLOWING = 100

function normalizeOwner(owner?: string): string {
  const value = String(owner ?? '').trim()
  if (!value || value === 'guest') return 'guest'
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'guest'
}

function followingStorageKey(owner?: string): string {
  const normalized = normalizeOwner(owner)
  return normalized === 'guest'
    ? FOLLOWING_STORAGE_KEY
    : `${FOLLOWING_STORAGE_KEY}.${normalized}`
}

export interface FollowingEntry {
  seriesId: string
  title: string
  cover: string
  description: string
  /** Episode count when the user followed (or last marked seen). */
  baseline: number
  /** Latest episode count observed from detail API. */
  latestCount: number
  updatedAt: number
}

export interface FollowingInput {
  id: string
  title: string
  cover?: string
  description?: string
  episodeCount?: number
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function integer(value: unknown): number {
  const n = Number(text(value))
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}

function validId(value: string): boolean {
  return /^[1-9][0-9]{0,29}$/.test(value)
}

function normalizeEntry(raw: unknown): FollowingEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const seriesId = text(row.seriesId)
  const title = text(row.title).slice(0, 200)
  if (!validId(seriesId) || !title) return null
  const baseline = integer(row.baseline)
  const latestCount = Math.max(baseline, integer(row.latestCount))
  return {
    seriesId,
    title,
    cover: text(row.cover).slice(0, 2048),
    description: text(row.description).slice(0, 1000),
    baseline,
    latestCount,
    updatedAt: integer(row.updatedAt),
  }
}

export function normalizeFollowing(raw: unknown): FollowingEntry[] {
  if (!raw || typeof raw !== 'object') return []
  const data = raw as Record<string, unknown>
  if (data.version !== 1 || !Array.isArray(data.entries)) return []
  const out: FollowingEntry[] = []
  const seen = new Set<string>()
  for (const item of data.entries) {
    const entry = normalizeEntry(item)
    if (!entry || seen.has(entry.seriesId)) continue
    seen.add(entry.seriesId)
    out.push(entry)
    if (out.length >= MAX_FOLLOWING) break
  }
  return out
}

export function newFollowingEntry(input: FollowingInput, now = Date.now()): FollowingEntry | null {
  const count = Math.max(0, Math.min(99999, integer(input.episodeCount)))
  return normalizeEntry({
    seriesId: input.id,
    title: input.title,
    cover: input.cover || '',
    description: input.description || '',
    baseline: count,
    latestCount: count,
    updatedAt: now,
  })
}

export function followingNewCount(entry: FollowingEntry): number {
  return Math.max(0, entry.latestCount - entry.baseline)
}

export function isFollowingSeries(entries: FollowingEntry[], seriesId: string): boolean {
  return entries.some((entry) => entry.seriesId === seriesId)
}

export async function loadFollowing(owner?: string): Promise<FollowingEntry[]> {
  return normalizeFollowing(await readLocalJson<unknown>(followingStorageKey(owner)))
}

export async function saveFollowing(entries: FollowingEntry[], owner?: string): Promise<boolean> {
  return writeLocalJson(followingStorageKey(owner), {
    version: 1,
    entries: entries.slice(0, MAX_FOLLOWING),
  })
}

export async function followSeries(
  input: FollowingInput,
  now = Date.now(),
  owner?: string,
): Promise<FollowingEntry[]> {
  const list = await loadFollowing(owner)
  const existing = list.find((entry) => entry.seriesId === input.id)
  const entry = existing
    ? {
        ...existing,
        title: input.title || existing.title,
        cover: input.cover || existing.cover,
        description: input.description || existing.description,
        updatedAt: now,
      }
    : newFollowingEntry(input, now)
  if (!entry) return list
  const next = [entry, ...list.filter((item) => item.seriesId !== entry.seriesId)].slice(0, MAX_FOLLOWING)
  await saveFollowing(next, owner)
  return next
}

export async function unfollowSeries(seriesId: string, owner?: string): Promise<FollowingEntry[]> {
  const list = await loadFollowing(owner)
  const next = list.filter((entry) => entry.seriesId !== seriesId)
  await saveFollowing(next, owner)
  return next
}

export async function markFollowingSeen(
  seriesId: string,
  seenCount?: number,
  owner?: string,
): Promise<FollowingEntry[]> {
  const list = await loadFollowing(owner)
  const next = list.map((entry) => {
    if (entry.seriesId !== seriesId) return entry
    const target = Math.min(entry.latestCount, Math.max(entry.baseline, integer(seenCount)))
    return { ...entry, baseline: target, updatedAt: Date.now() }
  })
  await saveFollowing(next, owner)
  return next
}

export interface FollowingWatchedHint {
  seriesId: string
  /** 0-based watched episode index (latest episode with progress). */
  episodeIndex: number
}

/**
 * Advance each followed series' watched baseline from playback history. This
 * mirrors the official client behavior of automatically treating the latest
 * watched episode as seen instead of requiring manual "marked seen" taps.
 */
export function applyFollowingWatched(
  entries: FollowingEntry[],
  hints: FollowingWatchedHint[],
  now = Date.now(),
): FollowingEntry[] {
  const latestIndexBySeries = new Map<string, number>()
  for (const hint of hints) {
    const id = String(hint?.seriesId ?? '').trim()
    const index = Math.floor(Number(hint?.episodeIndex))
    if (!validId(id) || !Number.isFinite(index) || index < 0) continue
    const previous = latestIndexBySeries.get(id)
    if (previous === undefined || index > previous) latestIndexBySeries.set(id, index)
  }
  if (!latestIndexBySeries.size) return entries
  let changed = false
  const out = entries.map((entry) => {
    const watchedCount = (latestIndexBySeries.get(entry.seriesId) ?? -1) + 1
    if (watchedCount <= entry.baseline || watchedCount <= 0) return entry
    changed = true
    const latestCount = Math.max(entry.latestCount, watchedCount)
    const baseline = Math.min(latestCount, Math.max(entry.baseline, watchedCount))
    return { ...entry, baseline, latestCount, updatedAt: Math.max(entry.updatedAt, now) }
  })
  return changed ? out : entries
}

function watchedHintsFromHistory(entries: HistoryEntry[]): FollowingWatchedHint[] {
  const out: FollowingWatchedHint[] = []
  for (const entry of entries) {
    if (!validId(entry.seriesId)) continue
    if (entry.updatedAt <= 0 && entry.episodeIndex <= 0 && entry.positionMs <= 0) continue
    out.push({ seriesId: entry.seriesId, episodeIndex: Math.max(0, entry.episodeIndex) })
  }
  return out
}

/** Refresh followed dramas from detail API; auto-advance watched baseline from local/cloud history. */
export async function refreshFollowing(
  http: HttpFn | null,
  now = Date.now(),
  options: { owner?: string; loggedIn?: boolean } = {},
): Promise<{ entries: FollowingEntry[]; updatedIds: string[] }> {
  const owner = options.owner
  const list = await loadFollowing(owner)
  if (!http || !list.length) return { entries: list, updatedIds: [] }
  const targets = list.slice(0, 24)
  const results = await Promise.allSettled(
    targets.map(async (entry) => ({
      entry,
      detail: (await loadVideoDetail(http, entry.seriesId, now)).detail,
    })),
  )
  const updates = new Map<string, FollowingEntry>()
  const updatedIds: string[] = []
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    const { entry, detail } = result.value
    const count = detail.series.episodeCount || detail.episodes.length
    if (count <= 0) continue
    const latestCount = Math.max(entry.latestCount, count)
    const next: FollowingEntry = {
      ...entry,
      title: detail.series.title || entry.title,
      cover: detail.series.cover || entry.cover,
      description: detail.series.description || entry.description,
      latestCount,
      updatedAt: now,
    }
    if (latestCount > entry.latestCount) updatedIds.push(entry.seriesId)
    updates.set(entry.seriesId, next)
  }
  let nextList = updates.size ? list.map((entry) => updates.get(entry.seriesId) || entry) : list

  // Auto-mark watched episodes using local playback records (and cloud history when signed in).
  const hints: FollowingWatchedHint[] = []
  try {
    const localRecords = await getRecentWatchRecords(200)
    for (const record of localRecords) {
      hints.push({ seriesId: record.seriesId, episodeIndex: Math.max(0, record.episodeIndex) })
    }
  } catch {
    // Local watch-history failures must not block follow refresh.
  }
  if (options.loggedIn) {
    try {
      const remote = await loadRemoteHistory(http, now)
      hints.push(...watchedHintsFromHistory(remote))
    } catch {
      // Cloud history is optional; local watch records still advance the baseline.
    }
  }
  nextList = applyFollowingWatched(nextList, hints, now)
  if (updates.size || nextList !== list) {
    await saveFollowing(nextList, owner)
  }
  return { entries: nextList, updatedIds }
}

/** Build following input from a loaded VideoDetail. */
export function followingInputFromDetail(detail: VideoDetail): FollowingInput {
  return {
    id: detail.series.id,
    title: detail.series.title,
    cover: detail.series.cover,
    description: detail.series.description,
    episodeCount: detail.series.episodeCount || detail.episodes.length,
  }
}

export function followingInputFromSummary(series: SeriesSummary): FollowingInput {
  return {
    id: series.id,
    title: series.title,
    cover: series.cover,
    description: series.description,
    episodeCount: series.episodeCount,
  }
}
