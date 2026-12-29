// Offline tests for Douyin response and SSR normalization.
import assert from 'node:assert/strict'
import {
  extractRouterData,
  normalizeAweme,
  parseChannelFeedResponse,
  parseComments,
  parseDanmakuPage,
  parseFlowFeedResponse,
  parseHotSearch,
  parseLiveFeedResponse,
  parseRelatedResponse,
  parseSearchResponse,
  parseShareHtml,
  parseUserProfile,
  responseMessage,
} from '../src/api/normalize'

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

const RAW = {
  aweme_id: '7723712230777696906',
  desc: '我的2026，是追着风认路的人呀 #抖音2026年度回忆 #测试',
  create_time: 1798316919,
  author: {
    sec_uid: 'MS4wLjABAAAA-yrpm',
    uid: '123456',
    nickname: '绿茵',
    unique_id: '392147337Z',
    signature: '骑车爱好者',
    avatar_thumb: { url_list: ['https://p3.douyinpic.com/avatar.jpeg'] },
    aweme_count: 726,
  },
  video: {
    duration: 39937,
    width: 1080,
    height: 1920,
    cover: { url_list: ['https://p3-sign.douyinpic.com/cover.webp'] },
    play_addr: {
      uri: 'v2700fgi0000dco24v7og65qcfg82pe0',
      width: 1080,
      height: 1920,
      url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v2700fgi0000dco24v7og65qcfg82pe0&ratio=720p&line=0'],
    },
    bit_rate: [
      {
        gear_name: 'adapt_lowest_4_1',
        quality_type: 72,
        bit_rate: 3558529,
        is_h265: 1,
        play_addr: { width: 3840, height: 2160, url_list: ['https://v26-web.douyinvod.com/h265-4k'] },
      },
      {
        gear_name: 'normal_1080_0',
        quality_type: 1,
        bit_rate: 1500000,
        is_h265: 0,
        play_addr: { width: 1920, height: 1080, url_list: ['https://v26-web.douyinvod.com/h264-1080'] },
      },
      {
        gear_name: 'normal_1080_1',
        quality_type: 1,
        bit_rate: 2000000,
        is_h265: 0,
        play_addr: { width: 1920, height: 1080, url_list: ['https://v26-web.douyinvod.com/h264-1080-hi'] },
      },
    ],
  },
  statistics: { digg_count: 194, comment_count: 19, share_count: 2, collect_count: 1, play_count: 0 },
  text_extra: [{ hashtag_name: '抖音2026年度回忆' }, { hashtag_name: '测试' }],
  chapter_list: [
    { chapter_title: '开场', chapter_time: 5000 },
    { chapter_title: '中段', chapter_time: 20 },
    { chapter_title: '结尾', chapter_time: 32000 },
  ],
  music: {
    id_str: 'music-1',
    title: '原声',
    author: '绿茵',
    play_url: { url_list: ['https://v26-web.douyinvod.com/audio.mp3'] },
    cover_medium: { url_list: ['https://p3.douyinpic.com/music.jpeg'] },
  },
  mix_info: { mix_id: 'mix-1', mix_name: '旅行合集' },
}

async function main(): Promise<void> {
  console.log('normalize')

  await test('规范化相关推荐作品与清晰度', () => {
    const aweme = normalizeAweme(RAW, 'related')
    assert.ok(aweme)
    assert.equal(aweme.id, '7723712230777696906')
    assert.equal(aweme.author.nickname, '绿茵')
    assert.equal(aweme.author.secUid, 'MS4wLjABAAAA-yrpm')
    assert.equal(aweme.author.avatar, 'https://p3.douyinpic.com/avatar.jpeg')
    assert.equal(aweme.durationSec, 39.937)
    assert.equal(aweme.playUri, 'v2700fgi0000dco24v7og65qcfg82pe0')
    assert.equal(aweme.isImage, false)
    assert.equal(aweme.stats.diggCount, 194)
    assert.equal(aweme.music?.title, '原声')
    assert.equal(aweme.mix?.name, '旅行合集')
    assert.deepEqual(aweme.hashtags, ['抖音2026年度回忆', '测试'])
    // 2160P H.265 first by height, then best H.264 1080P (higher bitrate wins).
    assert.equal(aweme.streams.length, 2)
    assert.equal(aweme.streams[0].height, 2160)
    assert.equal(aweme.streams[0].codec, 'H.265')
    assert.equal(aweme.streams[0].label, '2160P')
    assert.match(aweme.streams[0].detail || '', /H\.265/)
    assert.equal(aweme.streams[1].height, 1080)
    assert.equal(aweme.streams[1].codec, 'H.264')
    assert.equal(aweme.streams[1].label, '1080P')
    assert.equal(aweme.streams[1].url, 'https://v26-web.douyinvod.com/h264-1080-hi')
    assert.match(aweme.streams[1].detail || '', /2000 kbps/)
    // API chapters are kept and ms/seconds values normalized by duration.
    assert.deepEqual(
      aweme.chapters.map((item) => [item.startSec, item.endSec, item.title]),
      [
        [5, 20, '开场'],
        [20, 32, '中段'],
        [32, 39.937, '结尾'],
      ],
    )
    assert.equal(aweme.preview, null)
  })

  await test('Web 详情章节 timestamp（毫秒）与 big_thumbs 拼图预览', () => {
    const raw = {
      ...RAW,
      aweme_id: '7722067898705153321',
      video: {
        ...RAW.video,
        duration: 463936,
        big_thumbs: [
          {
            duration: 463.9,
            fext: 'jpg',
            img_num: 54,
            img_x_len: 5,
            img_y_len: 5,
            img_x_size: 240,
            img_y_size: 136,
            interval: 3.003,
            img_url: 'https://p3-sign.douyinpic.com/s0.jpg',
            img_urls: [
              'https://p3-sign.douyinpic.com/s0.jpg',
              'https://p3-sign.douyinpic.com/s1.jpg',
              'https://p3-sign.douyinpic.com/s2.jpg',
            ],
          },
        ],
      },
      chapter_list: [
        {
          desc: '开场',
          detail: '',
          timestamp: 4000,
          url: 'https://p3-pc-sign.douyinpic.com/c0.jpg',
        },
        {
          desc: '物业的违规行为',
          detail: '说明',
          timestamp: 140000,
          url: 'https://p3-pc-sign.douyinpic.com/c1.jpg',
        },
        {
          desc: '结尾',
          timestamp: 463000,
          url: 'https://p3-pc-sign.douyinpic.com/c2.jpg',
        },
      ],
    }
    const aweme = normalizeAweme(raw, 'share')
    assert.ok(aweme)
    assert.deepEqual(
      aweme.chapters.map((item) => [item.startSec, item.endSec, item.title, item.image]),
      [
        [4, 140, '开场', 'https://p3-pc-sign.douyinpic.com/c0.jpg'],
        [140, 463, '物业的违规行为', 'https://p3-pc-sign.douyinpic.com/c1.jpg'],
        [463, 463.936, '结尾', 'https://p3-pc-sign.douyinpic.com/c2.jpg'],
      ],
    )
    assert.ok(aweme.preview)
    assert.equal(aweme.preview.intervalSec, 3.003)
    assert.equal(aweme.preview.sheets.length, 3)
    assert.deepEqual(
      aweme.preview.sheets.map((sheet) => [sheet.frameCount, sheet.startSec]),
      [
        [25, undefined],
        [25, 75.075],
        [4, 150.15],
      ],
    )
    assert.deepEqual(
      aweme.preview.sheets.map((sheet) => [sheet.cols, sheet.rows, sheet.cellWidth, sheet.cellHeight]),
      [
        [5, 5, 240, 136],
        [5, 5, 240, 136],
        [5, 5, 240, 136],
      ],
    )
  })

  await test('分享页只有 play_addr 时转成无水印地址', () => {
    const raw = {
      ...RAW,
      video: { ...RAW.video, bit_rate: [] },
    }
    const aweme = normalizeAweme(raw, 'share')
    assert.ok(aweme)
    assert.equal(aweme.streams.length, 1)
    assert.equal(aweme.streams[0].label, '默认')
    assert.equal(
      aweme.streams[0].url,
      'https://aweme.snssdk.com/aweme/v1/play/?video_id=v2700fgi0000dco24v7og65qcfg82pe0&ratio=720p&line=0',
    )
  })

  await test('图文作品与空章节处理', () => {
    const raw = {
      ...RAW,
      aweme_id: '7723712230777696999',
      chapter_list: null,
      video: { ...RAW.video, bit_rate: [], play_addr: { uri: 'urix', url_list: [] } },
      images: [
        { width: 1080, height: 1440, url_list: ['https://p3.douyinpic.com/p1.jpeg'] },
        { width: 1080, height: 1440, url_list: ['https://p3.douyinpic.com/p2.jpeg'] },
      ],
    }
    const aweme = normalizeAweme(raw, 'share')
    assert.ok(aweme)
    assert.equal(aweme.isImage, true)
    assert.equal(aweme.images.length, 2)
    assert.equal(aweme.cover, 'https://p3.douyinpic.com/p1.jpeg')
    assert.deepEqual(aweme.chapters, [])
    // play_uri fallback produces a playable URI stream when no play_addr url exists.
    assert.equal(aweme.streams.length, 1)
    assert.match(aweme.streams[0].url, /video_id=urix/)
  })

  await test('share HTML 提取 _ROUTER_DATA 并定位 videoInfoRes', () => {
    const html = `<html><body><script>window._ROUTER_DATA = ${JSON.stringify({
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: { status_code: 0, filter_list: [], item_list: [RAW] },
        },
      },
    })} ;window.x=1</script></body></html>`
    const router = extractRouterData(html)
    assert.ok(router)
    const parsed = parseShareHtml(html)
    assert.equal(parsed.statusCode, 0)
    assert.equal(parsed.filterReason, '')
    assert.equal(parsed.aweme?.id, '7723712230777696906')
    assert.equal(extractRouterData('<html></html>'), null)
    const badJson = extractRouterData('<script>window._ROUTER_DATA = {bad}</script>')
    assert.equal(badJson, null)
  })

  await test('分享页过滤原因与缺失 router 情况', () => {
    const html = `<script>window._ROUTER_DATA = ${JSON.stringify({
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: {
            status_code: 0,
            item_list: [],
            filter_list: [{ aweme_id: '1', filter_reason: 'SYSTEM_ITEM_NOT_EXIST' }],
          },
        },
      },
    })}</script>`
    const parsed = parseShareHtml(html)
    assert.equal(parsed.aweme, null)
    assert.equal(parsed.filterReason, 'SYSTEM_ITEM_NOT_EXIST')
    const missing = parseShareHtml('<html>no data</html>')
    assert.equal(missing.statusCode, -1)
    assert.equal(missing.aweme, null)
  })

  await test('相关推荐响应解析与风控状态', () => {
    const parsed = parseRelatedResponse({ status_code: 0, has_more: 1, aweme_list: [RAW] })
    assert.equal(parsed.items.length, 1)
    assert.equal(parsed.hasMore, true)
    assert.equal(parsed.statusCode, 0)
    const empty = parseRelatedResponse({ status_code: 0, has_more: 0, aweme_list: null })
    assert.deepEqual(empty.items, [])
    assert.equal(empty.hasMore, false)
    const risk = parseRelatedResponse({ status_code: 2483, status_msg: '请先登录' })
    assert.equal(risk.statusCode, 2483)
    assert.equal(risk.items.length, 0)
  })

  await test('热榜响应解析', () => {
    const board = parseHotSearch({
      data: {
        active_time: 1798428329,
        word_list: [
          { word: '热词一', sentence_id: '2839835', hot_value: 0 },
          {
            word: '热词二',
            sentence_id: '2839836',
            hot_value: 1234567,
            position: 2,
            label: 1,
            word_cover: { url_list: ['https://p3.douyinpic.com/hot.webp'] },
          },
        ],
      },
    })
    assert.equal(board.updatedAt, 1798428329)
    assert.equal(board.items.length, 2)
    assert.equal(board.items[0].rank, 1)
    assert.equal(board.items[1].rank, 2)
    assert.equal(board.items[1].hotValue, 1234567)
    assert.equal(board.items[1].cover, 'https://p3.douyinpic.com/hot.webp')
  })

  await test('评论分页与空评论解析', () => {
    const page = parseComments({
      has_more: 1,
      cursor: '20',
      comments: [
        {
          cid: 'c1',
          text: '好看\n支持',
          create_time: 1798316919,
          digg_count: 12,
          reply_comment_total: 3,
          ip_label: '广东',
          user: {
            nickname: '观众甲',
            avatar_thumb: { url_list: ['https://p3.douyinpic.com/u1.jpeg'] },
          },
        },
      ],
    })
    assert.equal(page.items.length, 1)
    assert.equal(page.items[0].authorName, '观众甲')
    assert.equal(page.items[0].likes, 12)
    assert.equal(page.items[0].replyCount, 3)
    assert.equal(page.items[0].ipLabel, '广东')
    assert.equal(page.cursor, '20')
    assert.equal(page.hasMore, true)
    const empty = parseComments({ comments: null, has_more: 0, cursor: 0 })
    assert.deepEqual(empty.items, [])
    assert.equal(empty.hasMore, false)
    assert.equal(empty.cursor, '0')
  })

  await test('弹幕时间点按毫秒解析并排序', () => {
    const page = parseDanmakuPage({
      total: 2,
      danmaku_list: [
        { danmaku_id: 'd2', offset_time: 12200, text: '后面', digg_count: 1 },
        { danmaku_id: 'd1', offset_time: 4530, text: '前方高能', digg_count: 8 },
      ],
    })
    assert.equal(page.total, 2)
    assert.equal(page.items.length, 2)
    assert.equal(page.items[0].id, 'd1')
    assert.equal(page.items[0].offsetMs, 4530)
    assert.equal(page.items[0].text, '前方高能')
    assert.equal(page.items[1].offsetMs, 12200)
    const empty = parseDanmakuPage({ danmaku_list: null, total: 0 })
    assert.deepEqual(empty.items, [])
  })

  await test('搜索响应解析与去重', () => {
    const page = parseSearchResponse({
      status_code: 0,
      cursor: 15,
      has_more: 1,
      search_id: 'sid-1',
      data: [
        { type: 1, aweme_info: RAW },
        { type: 1, aweme_info: RAW },
        { type: 4, user_list: [] },
      ],
    })
    assert.equal(page.items.length, 1)
    assert.equal(page.items[0].id, '7723712230777696906')
    assert.equal(page.cursor, 15)
    assert.equal(page.hasMore, true)
    assert.equal(page.searchId, 'sid-1')
    const empty = parseSearchResponse({ status_code: 2483, status_msg: '请先登录' })
    assert.equal(empty.items.length, 0)
    assert.equal(responseMessage({ status_code: 2483, status_msg: '请先登录' }).statusCode, 2483)
  })

  await test('作者资料解析', () => {
    const author = parseUserProfile({ user: RAW.author })
    assert.equal(author?.nickname, '绿茵')
    assert.equal(author?.awemeCount, 726)
    assert.equal(parseUserProfile({}), null)
  })

  await test('精选 / 关注朋友 / 直播流解析', () => {
    const channel = parseChannelFeedResponse({
      status_code: 0,
      aweme_list: [RAW, RAW, { aweme_id: '' }],
    })
    assert.equal(channel.items.length, 1)
    assert.equal(channel.hasMore, true)

    const flow = parseFlowFeedResponse({
      status_code: 0,
      cursor: 1798549650137,
      has_more: 1,
      data: [
        { aweme: RAW, feed_type: 1 },
        { aweme: RAW },
        { aweme: null },
      ],
    })
    assert.equal(flow.items.length, 1)
    assert.equal(flow.cursor, 1798549650137)
    assert.equal(flow.hasMore, true)

    const live = parseLiveFeedResponse({
      status_code: 0,
      data: [
        {
          rid: 'rid-1',
          web_rid: '12345',
          data: {
            id_str: '9001',
            title: '测试直播间',
            status: 2,
            like_count: 12,
            cover: { url_list: ['https://p11-webcast-sign.douyinpic.com/cover.webp'] },
            owner: {
              nickname: '主播甲',
              sec_uid: 'MS4wLjABAAAA-live',
              avatar_thumb: { url_list: ['https://p3.douyinpic.com/avatar.jpeg'] },
              web_rid: '12345',
            },
            stream_url: {
              hls_pull_url: 'https://pull-hls-d11.douyincdn.com/live/index.m3u8',
              flv_pull_url: { HD1: 'https://pull-flv-d11.douyincdn.com/live/stream.flv' },
            },
          },
        },
        { rid: 'empty', data: null },
      ],
    })
    assert.equal(live.items.length, 1)
    const room = live.items[0]
    assert.equal(room.id, 'live-9001')
    assert.equal(room.isLive, true)
    assert.equal(room.desc, '测试直播间')
    assert.equal(room.author.nickname, '主播甲')
    assert.equal(room.author.secUid, 'MS4wLjABAAAA-live')
    assert.equal(room.cover, 'https://p11-webcast-sign.douyinpic.com/cover.webp')
    assert.equal(room.streams[0].url, 'https://pull-hls-d11.douyincdn.com/live/index.m3u8')
    assert.equal(room.shareUrl, 'https://live.douyin.com/12345')
  })
}

await main()
