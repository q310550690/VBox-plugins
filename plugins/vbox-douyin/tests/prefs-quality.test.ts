// Offline tests for local prefs normalization and stream selection.
import assert from 'node:assert/strict'
import { defaultPrefs, normalizeDanmakuStyle, normalizePrefs } from '../src/services/prefs'
import { selectFallbackStream, selectPlaybackStream, selectStream, streamFallbackScore } from '../src/services/quality'
import { buildSearchFilter } from '../src/api/endpoints'
import type { DouyinAweme, DouyinStream, DouyinAuthor } from '../src/api/types'

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function stream(id: string, height: number, codec: string, bitrate = 0): DouyinStream {
  return {
    id,
    label: `${height}P`,
    url: `https://cdn.example/${id}.mp4`,
    width: Math.round((height * 9) / 16),
    height,
    bitrate,
    codec,
  }
}

async function main(): Promise<void> {
  console.log('prefs / quality')

  await test('同一 CDN 主机全部不可用时回退到 playUri 线路', () => {
    const author: DouyinAuthor = {
      secUid: '',
      uid: '',
      nickname: '',
      uniqueId: '',
      signature: '',
      avatar: '',
      followerCount: 0,
      awemeCount: 0,
      followingCount: 0,
      totalFavorited: 0,
      verify: '',
    }
    const aweme: DouyinAweme = {
      id: '7721326986383422907',
      desc: '',
      createTime: 0,
      author,
      durationSec: 10,
      width: 1080,
      height: 1920,
      cover: '',
      playUri: 'v0300fg10000dbpf167og65qmcas8890',
      streams: [
        { ...stream('br-1920:H.264', 1920, 'H.264', 1000), url: 'https://v11-web-prime.douyinvod.com/a.mp4' },
        { ...stream('br-1280:H.264', 1280, 'H.264', 800), url: 'https://v11-web-prime.douyinvod.com/b.mp4' },
      ],
      images: [],
      music: null,
      stats: { diggCount: 0, commentCount: 0, shareCount: 0, collectCount: 0 },
      hashtags: [],
      chapters: [],
      mix: null,
      episodeInMix: 0,
      shareUrl: '',
      isImage: false,
      userDigged: false,
      userCollected: false,
      source: 'related',
    }
    const next = selectFallbackStream(aweme, aweme.streams[0].id, [])
    assert.equal(next?.id, 'uri-fallback')
    assert.match(next?.url || '', /iesdouyin\.com\/aweme\/v1\/play\/\?video_id=v0300fg10000dbpf167og65qmcas8890/)
    assert.equal(selectFallbackStream(aweme, 'uri-fallback', [aweme.streams[0].id]), null)
    // web-prime CDN 直接走 playUri 线路，避免先触发一次 403 播放失败
    const preferred = selectPlaybackStream(aweme)
    assert.equal(preferred?.id, 'uri-fallback')
    assert.match(preferred?.url || '', /iesdouyin\.com\/aweme\/v1\/play\//)
  })

  await test('非法偏好输入回退默认值', () => {
    const normalized = normalizePrefs(null)
    assert.deepEqual(normalized, defaultPrefs())
    const bad = normalizePrefs({
      volume: 999,
      rate: 99,
      danmaku: 'yes',
      qualityId: 123,
      danmakuStyle: { speed: 10, fontSize: 99, opacity: 5, area: 'huge', fontFamily: 'x', fontWeight: 9999, color: 'red' },
    })
    assert.equal(bad.volume, 100)
    assert.equal(bad.rate, 4)
    assert.equal(bad.danmaku, true)
    const low = normalizePrefs({ rate: 0.1 })
    assert.equal(low.rate, 0.25)
    const valid = normalizePrefs({ rate: 1.505 })
    assert.equal(valid.rate, 1.51)
    assert.equal(bad.qualityId, '')
    assert.equal(bad.danmakuStyle.speed, 60)
    assert.equal(bad.danmakuStyle.fontSize, 30)
    assert.equal(bad.danmakuStyle.opacity, 1)
    assert.equal(bad.danmakuStyle.area, 'quarter')
    assert.equal(bad.danmakuStyle.fontFamily, 'default')
    assert.equal(bad.danmakuStyle.fontWeight, 900)
    assert.equal(bad.danmakuStyle.color, '#ffffff')
  })

  await test('弹幕样式保留合法自定义值', () => {
    const style = normalizeDanmakuStyle({
      speed: 220,
      fontSize: 22,
      opacity: 0.55,
      area: 'full',
      fontFamily: 'kai',
      fontWeight: 700,
      color: 'rgb(255, 0, 0)',
    })
    assert.deepEqual(style, {
      speed: 220,
      fontSize: 22,
      opacity: 0.55,
      area: 'full',
      fontFamily: 'kai',
      fontWeight: 700,
      color: 'rgb(255, 0, 0)',
    })
  })

  await test('默认优先最高分辨率 H.264', () => {
    const streams = [
      stream('h265-1080', 1080, 'H.265', 5000),
      stream('h264-1080', 1080, 'H.264', 3000),
      stream('h264-720', 720, 'H.264', 2000),
    ]
    assert.equal(selectStream(streams)?.id, 'h264-1080')
    assert.ok(streamFallbackScore(streams[1]) > streamFallbackScore(streams[0]))
  })

  await test('偏好清晰度存在时优先使用', () => {
    const streams = [stream('h264-1080', 1080, 'H.264'), stream('h265-4k', 2160, 'H.265')]
    assert.equal(selectStream(streams, { preferredId: 'h265-4k' })?.id, 'h265-4k')
    assert.equal(selectStream(streams, { preferredId: 'missing' })?.id, 'h264-1080')
  })

  await test('失败清晰度被排除并按备选顺序回退', () => {
    const streams = [
      stream('h264-1080', 1080, 'H.264', 3000),
      stream('h265-1080', 1080, 'H.265', 5000),
      stream('h264-720', 720, 'H.264', 2000),
    ]
    assert.equal(selectStream(streams, { exclude: ['h264-1080'] })?.id, 'h264-720')
    assert.equal(
      selectStream(streams, { exclude: ['h264-1080', 'h264-720'] })?.id,
      'h265-1080',
    )
    assert.equal(selectStream(streams, { exclude: streams.map((item) => item.id) }), null)
  })

  await test('忽略无地址的流', () => {
    const broken = { ...stream('broken', 1080, 'H.264'), url: '' }
    const ok = stream('ok', 720, 'H.264')
    assert.equal(selectStream([broken, ok])?.id, 'ok')
    assert.equal(selectStream([broken]), null)
  })

  await test('频道 tab 顺序偏好过滤非法值并补全缺失项', () => {
    const normalized = normalizePrefs({ feedTabOrder: ['live', 'bad', 'live', 'recommend'] })
    assert.deepEqual(normalized.feedTabOrder, ['live', 'recommend', 'featured', 'follow', 'friend'])
    assert.deepEqual(defaultPrefs().feedTabOrder, ['recommend', 'featured', 'follow', 'friend', 'live'])
  })

  await test('搜索筛选参数校验并序列化', () => {
    assert.deepEqual(JSON.parse(buildSearchFilter()), {
      sort_type: '0',
      publish_time: '0',
      filter_duration: '',
      search_range: '',
      content_type: '',
    })
    assert.deepEqual(JSON.parse(buildSearchFilter({ sortType: 2, publishTime: '3', duration: 1 })), {
      sort_type: '2',
      publish_time: '3',
      filter_duration: '1',
      search_range: '',
      content_type: '',
    })
    assert.deepEqual(JSON.parse(buildSearchFilter({ sortType: 9, publishTime: -1, duration: 8 })), {
      sort_type: '0',
      publish_time: '0',
      filter_duration: '',
      search_range: '',
      content_type: '',
    })
  })
}

await main()
