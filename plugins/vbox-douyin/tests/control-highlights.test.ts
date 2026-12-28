// Offline tests for the danmaku-derived player.controls highlight curve.
import assert from 'node:assert/strict'
import { buildHighlightTrack } from '../src/services/highlights'

type HighlightPoint = ReturnType<typeof buildHighlightTrack>[number]

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function assertValidHighlights(points: HighlightPoint[], durationSec: number): void {
  assert.ok(points.length >= 1 && points.length <= 600)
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

async function main(): Promise<void> {
  console.log('control highlights')

  await test('忽略无效时长', () => {
    const items = [{ offsetMs: 1000, diggCount: 1 }]
    assert.deepEqual(buildHighlightTrack({ durationSec: 0, items }), [])
    assert.deepEqual(buildHighlightTrack({ durationSec: -12, items }), [])
    assert.deepEqual(buildHighlightTrack({ durationSec: Number.NaN, items }), [])
    assert.deepEqual(buildHighlightTrack({ durationSec: Number.POSITIVE_INFINITY, items }), [])
  })

  await test('无有效弹幕时不伪造曲线', () => {
    assert.deepEqual(buildHighlightTrack({ durationSec: 95 }), [])
    assert.deepEqual(buildHighlightTrack({ durationSec: 95, items: [] }), [])
    const onlyInvalid = buildHighlightTrack({
      durationSec: 100,
      items: [
        { offsetMs: -1000, diggCount: 5 },
        { offsetMs: Number.NaN, diggCount: 5 },
        { offsetMs: 150_000, diggCount: 5 },
      ],
    })
    assert.deepEqual(onlyInvalid, [])
  })

  await test('弹幕集中在某一时段时形成高能峰值', () => {
    const points = buildHighlightTrack({
      durationSec: 100,
      items: [{ offsetMs: 50_000, diggCount: 10 }],
    })
    assertValidHighlights(points, 100)
    const peak = points.reduce((best, point) => (point.value > best.value ? point : best))
    assert.equal(peak.value, 1)
    assert.ok(Math.abs(peak.timeSec - 50) <= 4)
    // 远离峰值的位置明显更低
    const tail = points[points.length - 1]
    assert.ok(tail.value < peak.value * 0.5)
  })

  await test('点赞与同时间弹幕数量提升对应时段强度', () => {
    const valueNear = (points: HighlightPoint[], timeSec: number) => {
      const point = points.find((item) => Math.abs(item.timeSec - timeSec) < 2.6)
      return point ? point.value : 0
    }
    const liked = buildHighlightTrack({
      durationSec: 100,
      items: [
        { offsetMs: 25_000, diggCount: 0 },
        { offsetMs: 75_000, diggCount: 500 },
      ],
    })
    assertValidHighlights(liked, 100)
    assert.ok(valueNear(liked, 76) > valueNear(liked, 24))
    assert.equal(Math.max(...liked.map((point) => point.value)), valueNear(liked, 76))

    const crowded = buildHighlightTrack({
      durationSec: 100,
      items: [
        { offsetMs: 20_000, diggCount: 0 },
        { offsetMs: 20_500, diggCount: 0 },
        { offsetMs: 80_000, diggCount: 0 },
      ],
    })
    assertValidHighlights(crowded, 100)
    assert.ok(valueNear(crowded, 20) > valueNear(crowded, 80))
  })

  await test('非法点赞数按 0 处理且结果稳定', () => {
    const first = buildHighlightTrack({
      durationSec: 100,
      items: [{ offsetMs: 50_000, diggCount: Number.NaN }],
    })
    const second = buildHighlightTrack({
      durationSec: 100,
      items: [{ offsetMs: 50_000, diggCount: -20 }],
    })
    assert.deepEqual(first, second)
    assertValidHighlights(first, 100)
  })

  await test('边界时间点的弹幕位于首尾采样点', () => {
    const start = buildHighlightTrack({
      durationSec: 60,
      items: [{ offsetMs: 0, diggCount: 0 }],
    })
    assertValidHighlights(start, 60)
    assert.equal(Math.max(...start.map((point) => point.value)), 1)
    const end = buildHighlightTrack({
      durationSec: 60,
      items: [{ offsetMs: 60_000, diggCount: 0 }],
    })
    assertValidHighlights(end, 60)
    assert.equal(end[end.length - 1].value, 1)
  })

  await test('长时间视频采样点数量仍受控', () => {
    const items = Array.from({ length: 200 }, (_, index) => ({
      offsetMs: index * 180_000,
      diggCount: index % 7,
    }))
    const points = buildHighlightTrack({ durationSec: 36000, items })
    assertValidHighlights(points, 36000)
    assert.ok(points.length <= 60)
  })
}

await main()
