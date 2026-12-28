// SPDX-License-Identifier: GPL-3.0-only
// Pure derivation of the player.controls progress tracks:
// - chapters: episode pacing synthesized from duration + optional intro/outro
//   markers (the signed API does not expose chapter metadata);
// - highlightPoints: smile curve built from the episode's danmaku activity,
//   blended with a deterministic pacing baseline so the track stays visible
//   while danmaku pages are still loading or unavailable.
// Keep this module free of Vue/host dependencies so tests can cover it offline.

import type { DanmakuItem } from './api/types'

const MIN_CHAPTER_SPAN_SEC = 2
const MIN_MARKER_CHAPTER_SEC = 1
const MAX_CHAPTERS = 200
const MIN_HIGHLIGHT_POINTS = 4
const MAX_HIGHLIGHT_POINTS = 60

export interface ChapterTrackInput {
  durationSec: number
  introSec?: number | null
  outroSec?: number | null
}

export interface HighlightTrackInput {
  durationSec: number
  items?: ReadonlyArray<Pick<DanmakuItem, 'offsetMs' | 'diggCount'>>
  seed?: string
  engagement?: number
}

function sanitizeDuration(value: unknown): number {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return seconds
}

function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000
}

function roundValue(value: number): number {
  return Math.round(clamp01(value) * 1000) / 1000
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function validMarker(value: unknown): number | null {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return seconds
}

interface ChapterBeat {
  startSec: number
  endSec: number
  title: string
}

function contentBeats(startSec: number, endSec: number): ChapterBeat[] {
  const span = endSec - startSec
  if (span < MIN_CHAPTER_SPAN_SEC) return []
  let titles: string[]
  let fractions: number[]
  if (span >= 45) {
    titles = ['开场', '剧情推进', '高能反转', '收尾']
    fractions = [0, 0.28, 0.58, 0.82]
  } else if (span >= 15) {
    titles = ['开场', '高能反转', '收尾']
    fractions = [0, 0.38, 0.72]
  } else if (span >= MIN_CHAPTER_SPAN_SEC * 2) {
    titles = ['开场', '收尾']
    fractions = [0, 0.5]
  } else {
    titles = ['正片']
    fractions = [0]
  }
  const starts = fractions.map((fraction) => roundTime(startSec + span * fraction))
  const beats: ChapterBeat[] = []
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index]
    const end = index + 1 < starts.length ? starts[index + 1] : roundTime(endSec)
    if (!(end > start)) continue
    beats.push({ startSec: start, endSec: end, title: titles[index] })
  }
  if (!beats.length) {
    beats.push({
      startSec: roundTime(startSec),
      endSec: roundTime(endSec),
      title: '正片',
    })
  }
  return beats
}

/**
 * Build a chapter track for one episode.
 * User-set intro/outro markers become `片头`/`片尾` chapters; the remaining
 * main content is split into deterministic pacing beats based on its length.
 */
export function buildChapterTrack(input: ChapterTrackInput): VBoxPlayerControlChapter[] {
  const duration = sanitizeDuration(input.durationSec)
  if (duration <= 0) return []
  const total = roundTime(duration)
  if (total < MIN_CHAPTER_SPAN_SEC) {
    return [{ startSec: 0, endSec: total, title: '正片' }]
  }

  const introRaw = validMarker(input.introSec)
  const intro =
    introRaw !== null &&
    introRaw < total &&
    total - introRaw >= MIN_CHAPTER_SPAN_SEC &&
    introRaw >= MIN_MARKER_CHAPTER_SEC
      ? introRaw
      : null
  const contentStart = intro !== null ? roundTime(intro) : 0

  const outroRaw = validMarker(input.outroSec)
  const outro =
    outroRaw !== null &&
    outroRaw > contentStart + MIN_CHAPTER_SPAN_SEC &&
    outroRaw < total &&
    total - outroRaw >= MIN_MARKER_CHAPTER_SEC
      ? roundTime(outroRaw)
      : null
  const contentEnd = outro !== null ? outro : total

  const chapters: VBoxPlayerControlChapter[] = []
  if (contentStart > 0) {
    chapters.push({ startSec: 0, endSec: contentStart, title: '片头' })
  }
  chapters.push(...contentBeats(contentStart, contentEnd))
  if (contentEnd < total) {
    chapters.push({ startSec: contentEnd, endSec: total, title: '片尾' })
  }
  return chapters.slice(0, MAX_CHAPTERS)
}

/* ---------------- highlight curve ---------------- */

function hashSeed(seed: string): number {
  let hash = 2166136261
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function energyAmplitude(engagement: number): number {
  const amount = Math.max(0, Number(engagement) || 0)
  return 0.55 + Math.min(0.35, Math.log10(1 + amount) / 8)
}

function baselineCurve(
  pointCount: number,
  stepSec: number,
  durationSec: number,
  seed: string,
  engagement: number,
): number[] {
  const random = mulberry32(hashSeed(seed || `duration:${Math.round(durationSec)}`))
  const peakCount = Math.max(2, Math.min(4, Math.round(pointCount / 8)))
  const peaks = Array.from({ length: peakCount }, (_, index) => ({
    center: (index + 0.3 + random() * 0.4) / peakCount,
    width: 0.07 + random() * 0.09,
    height: 0.45 + random() * 0.55,
  }))
  const phase = random() * Math.PI * 2
  const amplitude = energyAmplitude(engagement)
  const values: number[] = []
  for (let index = 0; index < pointCount; index += 1) {
    const time = index * stepSec
    const progress = durationSec > 0 ? time / durationSec : 0
    let envelope = 0
    for (const peak of peaks) {
      const distance = (progress - peak.center) / peak.width
      envelope = Math.max(envelope, peak.height * Math.exp(-0.5 * distance * distance))
    }
    const wave = 0.5 + 0.5 * Math.sin(progress * Math.PI * 2 * 2.4 + phase)
    const texture = 0.92 + random() * 0.16
    const raw = 0.1 + amplitude * (0.78 * envelope + 0.1 * wave)
    values.push(clamp01(raw * texture))
  }
  return values
}

/**
 * Build highlight points for one episode.
 * Danmaku offsets + digg counts are smoothed into a density curve and blended
 * with the deterministic baseline; without usable danmaku the baseline alone
 * is returned so older episodes still get a visible energy track.
 */
export function buildHighlightTrack(
  input: HighlightTrackInput,
): VBoxPlayerControlHighlightPoint[] {
  const duration = sanitizeDuration(input.durationSec)
  if (duration <= 0) return []
  const pointCount = Math.max(
    MIN_HIGHLIGHT_POINTS,
    Math.min(MAX_HIGHLIGHT_POINTS, Math.round(duration / 4) + 1),
  )
  const stepSec = duration / (pointCount - 1)
  const seed = typeof input.seed === 'string' ? input.seed.trim() : ''
  const baseline = baselineCurve(pointCount, stepSec, duration, seed, input.engagement || 0)

  const density = new Array<number>(pointCount).fill(0)
  let validItems = 0
  for (const item of input.items || []) {
    if (!item) continue
    const offsetMs = Number(item.offsetMs)
    if (!Number.isFinite(offsetMs) || offsetMs < 0) continue
    const seconds = offsetMs / 1000
    if (seconds > duration) continue
    const index = Math.max(0, Math.min(pointCount - 1, Math.round(seconds / stepSec)))
    const digg = Math.max(0, Number(item.diggCount) || 0)
    density[index] += 1 + Math.min(2, Math.log10(1 + digg))
    validItems += 1
  }

  let values = baseline
  if (validItems > 0) {
    const smoothed = density.map((value, index) => {
      const near = (density[index - 1] || 0) + (density[index + 1] || 0)
      const far = (density[index - 2] || 0) + (density[index + 2] || 0)
      return value + near * 0.55 + far * 0.25
    })
    const maxDensity = Math.max(...smoothed)
    if (maxDensity > 0) {
      const mixed = smoothed.map((value, index) => baseline[index] * 0.28 + (value / maxDensity) * 0.72)
      const maxMixed = Math.max(...mixed)
      if (maxMixed > 0) {
        values = mixed.map((value) => clamp01(value / maxMixed))
      }
    }
  }

  const points: VBoxPlayerControlHighlightPoint[] = []
  for (let index = 0; index < pointCount; index += 1) {
    const timeSec =
      index === pointCount - 1 ? roundTime(duration) : roundTime(index * stepSec)
    if (points.length && timeSec <= points[points.length - 1].timeSec) continue
    points.push({ timeSec, value: roundValue(values[index]) })
  }
  return points
}
