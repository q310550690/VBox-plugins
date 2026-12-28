// SPDX-License-Identifier: GPL-3.0-only
// Pure derivation of the player.controls highlight curve from real danmaku.
// No fabricated baseline or chapters: empty data yields an empty track.
export interface HighlightDanmaku {
  offsetMs: number
  diggCount: number
}

export interface HighlightTrackInput {
  durationSec: number
  items?: ReadonlyArray<HighlightDanmaku>
}

const MIN_HIGHLIGHT_POINTS = 4
const MAX_HIGHLIGHT_POINTS = 60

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
  if (validItems === 0) return []
  const smoothed = density.map((value, index) => {
    const near = (density[index - 1] || 0) + (density[index + 1] || 0)
    const far = (density[index - 2] || 0) + (density[index + 2] || 0)
    return value + near * 0.55 + far * 0.25
  })
  const maxDensity = Math.max(...smoothed)
  if (!(maxDensity > 0)) return []
  const points: VBoxPlayerControlHighlightPoint[] = []
  for (let index = 0; index < pointCount; index += 1) {
    const timeSec = index === pointCount - 1 ? roundTime(duration) : roundTime(index * stepSec)
    if (points.length && timeSec <= points[points.length - 1].timeSec) continue
    points.push({ timeSec, value: roundValue(smoothed[index] / maxDensity) })
  }
  return points
}
