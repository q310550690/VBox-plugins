// Offline tests for the synthesized player.controls chapter/highlight tracks.
import assert from 'node:assert/strict'
import { buildChapterTrack, buildHighlightTrack } from '../src/controls-tracks'

type Chapter = ReturnType<typeof buildChapterTrack>[number]
type HighlightPoint = ReturnType<typeof buildHighlightTrack>[number]

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function assertValidChapters(chapters: Chapter[], durationSec: number, contiguous = true): void {
  assert.ok(chapters.length <= 200)
  let cursor = 0
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = chapters[index]
    assert.ok(Number.isFinite(chapter.startSec) && chapter.startSec >= 0)
    assert.equal(typeof chapter.endSec, 'number')
    assert.ok(chapter.endSec! > chapter.startSec)
    assert.ok(chapter.endSec! <= durationSec + 1e-6)
    assert.ok(typeof chapter.title === 'string' && chapter.title.length > 0)
    if (contiguous) {
      assert.ok(Math.abs(chapter.startSec - cursor) < 1e-3)
      assert.ok(chapter.endSec! > chapter.startSec)
    } else {
      assert.ok(chapter.startSec >= cursor - 1e-3)
    }
    cursor = chapter.endSec!
  }
  if (contiguous) assert.ok(Math.abs(cursor - durationSec) < 1e-3)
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
}

async function main(): Promise<void> {
  console.log('control tracks: chapters')
  await test('忽略无效时长', () => {
    assert.deepEqual(buildChapterTrack({ durationSec: 0 }), [])
    assert.deepEqual(buildChapterTrack({ durationSec: -12 }), [])
    assert.deepEqual(buildChapterTrack({ durationSec: Number.NaN }), [])
    assert.deepEqual(buildChapterTrack({ durationSec: Number.POSITIVE_INFINITY }), [])
  })

  await test('按内容时长生成连续的节奏章节', () => {
    const chapters = buildChapterTrack({ durationSec: 95 })
    assert.deepEqual(
      chapters.map((chapter) => chapter.title),
      ['开场', '剧情推进', '高能反转', '收尾'],
    )
    assert.equal(chapters[0].startSec, 0)
    assert.equal(chapters[chapters.length - 1].endSec, 95)
    assertValidChapters(chapters, 95)
  })

  await test('片头/片尾标记生成对应章节并切分正片', () => {
    const chapters = buildChapterTrack({ durationSec: 95, introSec: 10, outroSec: 85 })
    assert.deepEqual(
      chapters.map((chapter) => chapter.title),
      ['片头', '开场', '剧情推进', '高能反转', '收尾', '片尾'],
    )
    assert.deepEqual(chapters[0], { startSec: 0, endSec: 10, title: '片头' })
    assert.deepEqual(chapters[chapters.length - 1], { startSec: 85, endSec: 95, title: '片尾' })
    assertValidChapters(chapters, 95)
  })

  await test('越界或冲突的标记被忽略', () => {
    const defaultTrack = buildChapterTrack({ durationSec: 30 })
    assert.deepEqual(
      buildChapterTrack({ durationSec: 30, introSec: 999, outroSec: -3 }),
      defaultTrack,
    )
    assert.deepEqual(
      buildChapterTrack({ durationSec: 30, introSec: Number.NaN, outroSec: 0 }),
      defaultTrack,
    )
    // 片尾早于片头时忽略片尾，片头仍生效
    const conflict = buildChapterTrack({ durationSec: 30, introSec: 18, outroSec: 5 })
    assert.equal(conflict[0].title, '片头')
    assert.equal(conflict[0].endSec, 18)
    assert.ok(conflict.every((chapter) => chapter.title !== '片尾'))
    assertValidChapters(conflict, 30)
  })

  await test('极短与超长时长仍返回合法章节', () => {
    const tiny = buildChapterTrack({ durationSec: 0.5 })
    assert.deepEqual(tiny, [{ startSec: 0, endSec: 0.5, title: '正片' }])
    const short = buildChapterTrack({ durationSec: 3 })
    assert.deepEqual(short, [{ startSec: 0, endSec: 3, title: '正片' }])
    for (const duration of [4, 9, 15, 45, 60, 180, 600, 3600]) {
      assertValidChapters(buildChapterTrack({ durationSec: duration }), duration)
      assertValidChapters(
        buildChapterTrack({ durationSec: duration, introSec: 1, outroSec: duration - 1 }),
        duration,
      )
    }
  })

  console.log('control tracks: highlights')
  await test('无弹幕时返回稳定的确定性基线曲线', () => {
    const first = buildHighlightTrack({ durationSec: 95, seed: 'series-1:ep-1', engagement: 120 })
    const second = buildHighlightTrack({ durationSec: 95, seed: 'series-1:ep-1', engagement: 120 })
    assert.deepEqual(first, second)
    assertValidHighlights(first, 95)
    assert.ok(first.some((point) => point.value > 0.2))
    assert.ok(first.some((point) => point.value < 0.95))
    const other = buildHighlightTrack({ durationSec: 95, seed: 'series-1:ep-2', engagement: 120 })
    assert.notDeepEqual(first, other)
  })

  await test('互动量提升基线曲线幅度', () => {
    const low = buildHighlightTrack({ durationSec: 60, seed: 'engagement', engagement: 0 })
    const high = buildHighlightTrack({ durationSec: 60, seed: 'engagement', engagement: 500000 })
    const maxOf = (points: HighlightPoint[]) => Math.max(...points.map((point) => point.value))
    assert.ok(maxOf(high) > maxOf(low))
  })

  await test('弹幕集中在某一时段时形成高能峰值', () => {
    const points = buildHighlightTrack({
      durationSec: 100,
      seed: 'peak',
      items: [{ offsetMs: 50_000, diggCount: 10 }],
    })
    assertValidHighlights(points, 100)
    const peak = points.reduce((best, point) => (point.value > best.value ? point : best))
    assert.equal(peak.value, 1)
    assert.ok(Math.abs(peak.timeSec - 50) <= 4)
  })

  await test('越界/非法弹幕被忽略并回退基线', () => {
    const fallback = buildHighlightTrack({ durationSec: 100, seed: 'ignore' })
    const ignored = buildHighlightTrack({
      durationSec: 100,
      seed: 'ignore',
      items: [
        { offsetMs: -1000, diggCount: 5 },
        { offsetMs: Number.NaN, diggCount: 5 },
        { offsetMs: 150_000, diggCount: 5 },
        { offsetMs: 50_000, diggCount: Number.NaN },
      ],
    })
    // 最后一项 offset 合法，但点赞数 NaN 按 0 处理，仍应产生峰值
    assert.notDeepEqual(ignored, fallback)
    const onlyInvalid = buildHighlightTrack({
      durationSec: 100,
      seed: 'ignore',
      items: [
        { offsetMs: -1000, diggCount: 5 },
        { offsetMs: Number.NaN, diggCount: 5 },
        { offsetMs: 150_000, diggCount: 5 },
      ],
    })
    assert.deepEqual(onlyInvalid, fallback)
  })

  await test('长时间视频采样点数量仍受控', () => {
    const points = buildHighlightTrack({ durationSec: 36000, seed: 'long' })
    assertValidHighlights(points, 36000)
    assert.ok(points.length <= 60)
  })
}

await main()
