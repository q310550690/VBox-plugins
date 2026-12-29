// SPDX-License-Identifier: GPL-3.0-only
// Offline tests for the danmaku-derived player.controls highlight curve.
import assert from 'node:assert/strict'
import { buildHighlightTrack } from '../src/control-highlights.ts'

function assertValid(points: ReturnType<typeof buildHighlightTrack>, durationSec: number): void {
  assert.ok(points.length >= 4 && points.length <= 60)
  assert.equal(points[0].timeSec, 0)
  assert.ok(Math.abs(points[points.length - 1].timeSec - durationSec) < 1e-3)
  let previous = -1
  for (const point of points) {
    assert.ok(Number.isFinite(point.timeSec) && point.timeSec > previous)
    assert.ok(point.timeSec >= 0 && point.timeSec <= durationSec + 1e-6)
    assert.ok(Number.isFinite(point.value) && point.value >= 0 && point.value <= 1)
    previous = point.timeSec
  }
  assert.equal(Math.max(...points.map((point) => point.value)), 1)
}

// invalid duration / empty danmaku returns no fabricated curve
assert.deepEqual(buildHighlightTrack({ durationSec: 0, items: [{ offsetMs: 1000 }] }), [])
assert.deepEqual(buildHighlightTrack({ durationSec: 95 }), [])
assert.deepEqual(
  buildHighlightTrack({
    durationSec: 100,
    items: [
      { offsetMs: -1000, diggCount: 5 },
      { offsetMs: Number.NaN, diggCount: 5 },
      { offsetMs: 150_000, diggCount: 5 },
    ],
  }),
  [],
)

// a single burst creates a valid normalized peak at the right time
{
  const points = buildHighlightTrack({
    durationSec: 100,
    items: [{ offsetMs: 50_000, diggCount: 10 }],
  })
  assertValid(points, 100)
  const peak = points.reduce((best, point) => (point.value > best.value ? point : best))
  assert.equal(peak.value, 1)
  assert.ok(Math.abs(peak.timeSec - 50) <= 4)
  assert.ok(points[points.length - 1].value < peak.value * 0.5)
}

// likes increase weight and dense clusters are stronger than sparse outliers
{
  const liked = buildHighlightTrack({
    durationSec: 100,
    items: [
      { offsetMs: 25_000, diggCount: 0 },
      { offsetMs: 75_000, diggCount: 500 },
    ],
  })
  assertValid(liked, 100)
  const near = (timeSec: number): number => {
    const point = liked.find((item) => Math.abs(item.timeSec - timeSec) < 2.6)
    return point ? point.value : 0
  }
  assert.ok(near(76) > near(24))
}

console.log('control-highlights tests passed')
