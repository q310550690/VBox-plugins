// SPDX-License-Identifier: GPL-3.0-only
// Local reservation list ("我的预约") with optional release check via detail API.
// Only public metadata is stored; no cookies, tokens or playback URLs.
import type { RankItem } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { loadVideoDetail } from './detail'
import { readLocalJson, writeLocalJson } from './local-store'

export const RESERVATIONS_STORAGE_KEY = 'hongguo.reservations.v1'
const MAX_RESERVATIONS = 100

export interface ReservationEntry {
  /** Series/video id (numeric) used by detail/play routes. */
  id: string
  title: string
  cover: string
  description: string
  episodeCount: number
  /** Upstream release text such as 预计1月15日上线 / 已上线. */
  releaseText: string
  reservedAt: number
  online: boolean
  checkedAt: number
}

export interface ReservationInput {
  id: string
  title: string
  cover?: string
  description?: string
  episodeCount?: number
  releaseText?: string
  reservedAt?: number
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

function normalizeEntry(raw: unknown): ReservationEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const id = text(row.id)
  const title = text(row.title).slice(0, 200)
  if (!validId(id) || !title) return null
  return {
    id,
    title,
    cover: text(row.cover).slice(0, 2048),
    description: text(row.description).slice(0, 1000),
    episodeCount: Math.max(0, Math.min(99999, integer(row.episodeCount))),
    releaseText: text(row.releaseText).slice(0, 100),
    reservedAt: integer(row.reservedAt),
    online: row.online === true,
    checkedAt: integer(row.checkedAt),
  }
}

export function normalizeReservations(raw: unknown): ReservationEntry[] {
  if (!raw || typeof raw !== 'object') return []
  const data = raw as Record<string, unknown>
  if (data.version !== 1 || !Array.isArray(data.entries)) return []
  const out: ReservationEntry[] = []
  const seen = new Set<string>()
  for (const item of data.entries) {
    const entry = normalizeEntry(item)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    out.push(entry)
    if (out.length >= MAX_RESERVATIONS) break
  }
  return out
}

export function makeReservation(input: ReservationInput, now = Date.now()): ReservationEntry | null {
  return normalizeEntry({
    ...input,
    reservedAt: input.reservedAt ?? now,
    online: false,
    checkedAt: 0,
  })
}

export async function loadReservations(): Promise<ReservationEntry[]> {
  return normalizeReservations(await readLocalJson<unknown>(RESERVATIONS_STORAGE_KEY))
}

export async function saveReservations(entries: ReservationEntry[]): Promise<boolean> {
  return writeLocalJson(RESERVATIONS_STORAGE_KEY, {
    version: 1,
    entries: entries.slice(0, MAX_RESERVATIONS),
  })
}

export async function addReservation(
  input: ReservationInput,
  now = Date.now(),
): Promise<ReservationEntry[]> {
  const entry = makeReservation(input, now)
  if (!entry) return loadReservations()
  const list = await loadReservations()
  const next = [entry, ...list.filter((item) => item.id !== entry.id)].slice(0, MAX_RESERVATIONS)
  await saveReservations(next)
  return next
}

export async function removeReservation(id: string): Promise<ReservationEntry[]> {
  const list = await loadReservations()
  const next = list.filter((item) => item.id !== id)
  await saveReservations(next)
  return next
}

/** Best-effort check whether reserved upcoming dramas now have playable episodes. */
export async function checkReservations(
  http: HttpFn | null,
  now = Date.now(),
): Promise<{ entries: ReservationEntry[]; newlyOnline: ReservationEntry[] }> {
  const list = await loadReservations()
  if (!http || !list.length) return { entries: list, newlyOnline: [] }
  const pending = list.filter((item) => !item.online).slice(0, 24)
  const results = await Promise.allSettled(
    pending.map(async (entry) => ({
      entry,
      detail: (await loadVideoDetail(http, entry.id, now)).detail,
    })),
  )
  const updated = new Map<string, ReservationEntry>()
  const newlyOnline: ReservationEntry[] = []
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    const { entry, detail } = result.value
    if (!detail.episodes.length) continue
    const next: ReservationEntry = {
      ...entry,
      title: detail.series.title || entry.title,
      cover: detail.series.cover || entry.cover,
      description: detail.series.description || entry.description,
      episodeCount: detail.series.episodeCount || detail.episodes.length || entry.episodeCount,
      online: true,
      checkedAt: now,
    }
    updated.set(entry.id, next)
    newlyOnline.push(next)
  }
  if (!updated.size) return { entries: list, newlyOnline: [] }
  const nextList = list.map((entry) => updated.get(entry.id) || entry)
  await saveReservations(nextList)
  return { entries: nextList, newlyOnline }
}

export function reservationFromRankItem(item: RankItem, now = Date.now()): ReservationEntry | null {
  return makeReservation(
    {
      id: item.id,
      title: item.title,
      cover: item.cover,
      description: item.description || item.tags.join(' · '),
      episodeCount: item.episodeCount,
      releaseText: item.expectedPublishText || item.subscribeText || '待上线',
    },
    now,
  )
}
