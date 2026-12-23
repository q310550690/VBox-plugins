// SPDX-License-Identifier: GPL-3.0-only
// Local "追更" list: remembers serializing dramas and detects newly added episodes.
import type { SeriesSummary, VideoDetail } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { loadVideoDetail } from './detail'
import { readLocalJson, writeLocalJson } from './local-store'

export const FOLLOWING_STORAGE_KEY = 'hongguo.following.v1'
const MAX_FOLLOWING = 100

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

export async function loadFollowing(): Promise<FollowingEntry[]> {
  return normalizeFollowing(await readLocalJson<unknown>(FOLLOWING_STORAGE_KEY))
}

export async function saveFollowing(entries: FollowingEntry[]): Promise<boolean> {
  return writeLocalJson(FOLLOWING_STORAGE_KEY, {
    version: 1,
    entries: entries.slice(0, MAX_FOLLOWING),
  })
}

export async function followSeries(input: FollowingInput, now = Date.now()): Promise<FollowingEntry[]> {
  const list = await loadFollowing()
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
  await saveFollowing(next)
  return next
}

export async function unfollowSeries(seriesId: string): Promise<FollowingEntry[]> {
  const list = await loadFollowing()
  const next = list.filter((entry) => entry.seriesId !== seriesId)
  await saveFollowing(next)
  return next
}

export async function markFollowingSeen(seriesId: string, seenCount?: number): Promise<FollowingEntry[]> {
  const list = await loadFollowing()
  const next = list.map((entry) => {
    if (entry.seriesId !== seriesId) return entry
    const target = Math.min(entry.latestCount, Math.max(entry.baseline, integer(seenCount)))
    return { ...entry, baseline: target, updatedAt: Date.now() }
  })
  await saveFollowing(next)
  return next
}

/** Refresh followed dramas from detail API; returns entries with newly observed episode counts. */
export async function refreshFollowing(
  http: HttpFn | null,
  now = Date.now(),
): Promise<{ entries: FollowingEntry[]; updatedIds: string[] }> {
  const list = await loadFollowing()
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
  if (!updates.size) return { entries: list, updatedIds: [] }
  const nextList = list.map((entry) => updates.get(entry.seriesId) || entry)
  await saveFollowing(nextList)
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
