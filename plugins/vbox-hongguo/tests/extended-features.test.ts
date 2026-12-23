// Offline tests for actor rankings, series reviews, related works, reservations
// and local "追更" following store.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Buffer } from 'node:buffer'
import { installNodeHostCrypto } from './node-host-crypto'
import { resetRecommendIdentity } from '../src/services/recommend'
import {
  ACTOR_RANK_BOARDS,
  parseActorRankPage,
} from '../src/api/actors'
import {
  formatReviewAuthor,
  formatReviewTime,
  parseSeriesReviews,
} from '../src/api/reviews'
import { parseRelatedWorks, parseSeasonNumber } from '../src/api/related'
import {
  actorRankRequest,
  recommendStatRequest,
  relatedWorksRequest,
  seriesReviewsRequest,
} from '../src/api/endpoints'
import { loadActorRankPage } from '../src/services/actors'
import { loadSeriesReviews } from '../src/services/reviews'
import { loadRelatedWorks } from '../src/services/related'
import {
  addReservation,
  checkReservations,
  loadReservations,
  makeReservation,
  normalizeReservations,
  removeReservation,
  reservationFromRankItem,
} from '../src/services/reservations'
import {
  followSeries,
  followingNewCount,
  loadFollowing,
  markFollowingSeen,
  normalizeFollowing,
  refreshFollowing,
  unfollowSeries,
} from '../src/services/following'
import type { HttpFn, HttpResult } from '../src/protocol/types'

installNodeHostCrypto()

const here = path.dirname(fileURLToPath(import.meta.url))
const detailText = fs.readFileSync(path.join(here, 'fixtures', 'api', 'detail.json'), 'utf8')

const identity = {
  deviceID: '1234567890123456789',
  installID: '2234567890123456789',
  cdid: '11111111-2222-4333-8444-555555555555',
  egdi: 'egdi-test',
}

function result(status: number, body: string): HttpResult {
  return { status, body: Buffer.from(body), headers: {}, cookies: {}, location: '' }
}

function queryOf(url: string): Record<string, string> {
  const out: Record<string, string> = {}
  const index = url.indexOf('?')
  if (index < 0) return out
  for (const part of url.slice(index + 1).split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const key = eq < 0 ? part : part.slice(0, eq)
    const value = eq < 0 ? '' : part.slice(eq + 1)
    out[decodeURIComponent(key)] = decodeURIComponent(value)
  }
  return out
}

function withIdentity(handler: HttpFn): HttpFn {
  return async (method, url, headers = {}, body, timeoutMs) => {
    if (url.includes('/service/2/device_register/')) {
      return result(
        200,
        JSON.stringify({
          device_id_str: identity.deviceID,
          install_id_str: identity.installID,
          klink_egdi: identity.egdi,
        }),
      )
    }
    if (url.includes('/service/2/app_alert_check/')) return result(200, '{}')
    return handler(method, url, headers, body, timeoutMs)
  }
}

function installStorage(): Map<string, unknown> {
  const store = new Map<string, unknown>()
  ;(globalThis as any).window = {
    vbox: {
      storage: {
        async get(key: string) {
          return JSON.parse(JSON.stringify(store.get(key)))
        },
        async set(key: string, value: unknown) {
          store.set(key, JSON.parse(JSON.stringify(value)))
        },
        async remove(key: string) {
          store.delete(key)
        },
      },
    },
  }
  return store
}

const actorRoot = {
  code: 0,
  data: {
    has_more: true,
    next_offset: 20,
    session_id: 'actor-sess',
    cell_view: {
      cell_selector: {
        outer_row: {
          items: [{ selector_item_id: 'ranklist_celebrity', is_selected: true }],
        },
      },
      cell_data: [
        {
          ugc_user_data: [
            {
              user_info: {
                user_id: '2109297057857897',
                base_info: {
                  user_id: '2109297057857897',
                  user_name: '沉思',
                  user_avatar:
                    'http://p3-reading-sign.fqnovelpic.com/novel-pic/abc~tplv-jpeg.jpeg?x=1',
                },
              },
              rec_text_item: { RecommendText: '1060万人气' },
              intro: '《与君朝朝赴明月》《不过尔尔》',
            },
            { user_info: { base_info: { user_name: '' } } },
            {
              user_info: {
                user_id: '2109297057857898',
                base_info: { user_id: '2109297057857898', user_name: '第二位', user_avatar: '' },
              },
            },
          ],
        },
      ],
    },
  },
}

const reviewRoot = {
  code: 0,
  data: {
    comment_cnt: 115,
    next_offset: 20,
    has_more: true,
    book_info: { book_name: '万妖图录传第十六季', score: 8.2 },
    comment: [
      {
        comment_id: 'c1',
        group_id: '7719756167643155480',
        status: 1,
        user_info: { user_name: '用户19303975' },
        text: '超级好看',
        create_timestamp: 1797682328,
        digg_count: 24,
        score: '10',
      },
      {
        comment_id: 'c2',
        group_id: '7719756167643155480',
        status: 0,
        text: '已隐藏',
      },
      {
        comment_id: 'c3',
        group_id: '999999999',
        status: 1,
        text: '其他剧评论',
      },
      {
        comment_id: 'c4',
        group_id: '7719756167643155480',
        status: 1,
        user_info: { user_name: '普通用户' },
        text: JSON.stringify([{ text: '富文本' }, { content: '评论' }]),
        create_timestamp: 1700000000,
        score: '5',
      },
    ],
  },
}

const relatedRoot = {
  code: 0,
  data: [
    { show_type: 506, cell_name: '猜你喜欢', video_data: [{ series_id: '1', title: '忽略' }] },
    {
      show_type: 547,
      cell_name: '相关作品',
      video_data: [
        {
          series_id: '7621200213801176126',
          title: '万妖图录传第一季',
          cover: 'https://p6-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image',
          video_desc: '简介',
          content_type: 1004,
          episode_cnt: 81,
          tag_info: { text: '第1季' },
          season_index: 1,
        },
        {
          series_id: '7720663010221493272',
          title: '万妖图录传第十七季',
          content_type: 1007,
          episode_cnt: 0,
          tag_info: { text: '同IP' },
          season_index: 17,
        },
        {
          series_id: '999999999999999999',
          title: '禁用作品',
          content_type: 1004,
          episode_cnt: 20,
          disable_play: true,
        },
        {
          series_id: '7719756167643155480',
          title: '当前作品',
          content_type: 1004,
          episode_cnt: 20,
        },
      ],
    },
  ],
}

let passed = 0
function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++
      console.log(`  ok  ${name}`)
    })
    .catch((error) => {
      console.error(`FAIL  ${name}`)
      throw error
    })
}

async function main(): Promise<void> {
  await test('actor rank request and parser build board pages', () => {
    const req = actorRankRequest('ranklist_series_actor')
    const q = queryOf(req.url)
    assert.equal(q.selected_items, 'ranklist_celebrity')
    assert.equal(q.sub_selected_items, 'ranklist_series_actor')
    assert.equal(q.tab_type, '26')
    assert.equal(q.limit, '20')
    const next = queryOf(actorRankRequest('ranklist_actor_fans', { offset: 20, sessionId: 's' }).url)
    assert.equal(next.tab_type, '18')
    assert.equal(next.session_id, 's')
    assert.equal(ACTOR_RANK_BOARDS.length, 2)

    const page = parseActorRankPage(actorRoot, 'drama_stars')
    assert.equal(page.items.length, 2)
    assert.equal(page.items[0].name, '沉思')
    assert.equal(page.items[0].rank, 1)
    assert.equal(page.items[0].heat, '1060万人气')
    assert.equal(page.items[0].avatar, 'https://p3-novel.byteimg.com/novel-pic/abc~tplv-shrink:640:0.image')
    assert.equal(page.items[1].rank, 3)
    assert.deepEqual(page.next, { offset: 20, sessionId: 'actor-sess' })
    const empty = parseActorRankPage(
      { code: 0, data: { has_more: false, cell_view: { cell_data: [] } } },
      'starlight',
    )
    assert.equal(empty.items.length, 0)
    assert.equal(empty.next, null)
  })

  await test('series review request/parser handles rich text, status and pagination', () => {
    const q = queryOf(seriesReviewsRequest('7719756167643155480', 0).url)
    assert.equal(q.book_id, '7719756167643155480')
    assert.equal(q.group_id, '7719756167643155480')
    assert.equal(q.count, '20')
    assert.equal(q.sort, '1')
    const page = parseSeriesReviews(reviewRoot, '7719756167643155480', 0)
    assert.equal(page.items.length, 2)
    assert.equal(page.items[0].author, '用户19303975')
    assert.equal(page.items[0].score, 10)
    assert.equal(page.items[0].likes, 24)
    assert.equal(page.items[1].text, '富文本评论')
    assert.equal(page.items[1].score, 5)
    assert.equal(page.total, 115)
    assert.equal(page.averageScore, 8.2)
    assert.equal(page.bookName, '万妖图录传第十六季')
    assert.equal(page.nextOffset, 20)
    assert.equal(page.hasMore, true)
    assert.equal(formatReviewAuthor('用户19303975'), '红果用户 3975')
    assert.equal(formatReviewTime(100, 159), '刚刚')
    assert.equal(formatReviewTime(100, 160), '1 分钟前')
    assert.throws(() => parseSeriesReviews(reviewRoot, 'bad', 0), /剧集编号无效/)
    assert.throws(() => parseSeriesReviews(reviewRoot, '76123456789', -1), /页码无效/)
  })

  await test('related works parser filters cells, disabled/current items and parses seasons', () => {
    const q = queryOf(relatedWorksRequest('7719756167643155480').url)
    assert.equal(q.scene, '10')
    assert.equal(q.from, 'detail_page_more_related')
    assert.equal(q.book_id, '7719756167643155480')
    const items = parseRelatedWorks(relatedRoot, '7719756167643155480')
    assert.equal(items.length, 2)
    assert.equal(items[0].title, '万妖图录传第一季')
    assert.equal(items[0].season, '第1季')
    assert.equal(items[0].badge, '全 81 集')
    assert.equal(items[0].upcoming, false)
    assert.equal(items[1].upcoming, true)
    assert.equal(items[1].badge, '待上线')
    assert.equal(items[1].seasonNumber, 0)
    assert.equal(parseSeasonNumber('第十二季'), 12)
    assert.equal(parseSeasonNumber('第3部'), 3)
    assert.equal(parseSeasonNumber('没有季'), 0)
  })

  await test('services request signed endpoints and fall back for related works', async () => {
    resetRecommendIdentity()
    const calls: string[] = []
    const http = withIdentity(async (method, url) => {
      calls.push(url)
      if (url.includes('/reading/bookapi/bookmall/cell/change/v')) {
        return result(200, JSON.stringify(actorRoot))
      }
      if (url.includes('/reading/ugc/novel_comment/book/v1/')) {
        return result(200, JSON.stringify(reviewRoot))
      }
      if (url.includes('api5-normal-sinfonlinec.fqnovel.com/reading/bookapi/plan/v:version/')) {
        return result(502, '')
      }
      if (url.includes('api5-normal-hl.fqnovel.com/reading/bookapi/plan/v:version/')) {
        return result(200, JSON.stringify(relatedRoot))
      }
      return result(404, '{}')
    })
    const actors = await loadActorRankPage(http, 'starlight')
    assert.equal(actors.items[0].name, '沉思')
    const reviews = await loadSeriesReviews(http, '7719756167643155480')
    assert.equal(reviews.items.length, 2)
    const related = await loadRelatedWorks(http, '7719756167643155480')
    assert.equal(related.length, 2)
    assert.ok(calls.some((url) => url.includes('api5-normal-sinfonlinec.fqnovel.com')))
    assert.ok(calls.some((url) => url.includes('api5-normal-hl.fqnovel.com')))
  })

  await test('reservation store normalizes, adds, removes and checks online state', async () => {
    installStorage()
    assert.deepEqual(normalizeReservations({ version: 1, entries: [{ id: 'bad' }] }), [])
    const first = await addReservation(
      { id: '7720663010133412888', title: '待播剧', releaseText: '预计1月15日上线' },
      1_766_000_000_000,
    )
    assert.equal(first.length, 1)
    const duplicate = await addReservation(
      { id: '7720663010133412888', title: '待播剧-更新', releaseText: '即将上线' },
      1_766_000_100_000,
    )
    assert.equal(duplicate.length, 1)
    assert.equal(duplicate[0].title, '待播剧-更新')
    assert.equal((await removeReservation('7720663010133412888')).length, 0)

    const detailId = '7719437243676363801'
    await addReservation({ id: detailId, title: '测试预约' }, 1_766_000_000_000)
    resetRecommendIdentity()
    const http = withIdentity(async (_method, url) => {
      if (url.includes('/novel/player/multi_video_detail/v1')) return result(200, detailText)
      return result(404, '{}')
    })
    const checked = await checkReservations(http, 1_766_000_200_000)
    assert.equal(checked.newlyOnline.length, 1)
    assert.equal(checked.entries[0].online, true)
    assert.equal(checked.entries[0].episodeCount > 0, true)
    assert.equal((await loadReservations())[0].online, true)
  })

  await test('following store tracks baseline changes and refreshes new episodes', async () => {
    installStorage()
    assert.deepEqual(normalizeFollowing({ version: 1, entries: [{ seriesId: 'bad' }] }), [])
    const detailId = '7719437243676363801'
    const list = await followSeries(
      { id: detailId, title: '测试追更', episodeCount: 2 },
      1_766_000_000_000,
    )
    assert.equal(list.length, 1)
    assert.equal(followingNewCount(list[0]), 0)
    assert.equal((await followSeries({ id: detailId, title: '测试追更改名' })).length, 1)

    resetRecommendIdentity()
    const http = withIdentity(async (_method, url) => {
      if (url.includes('/novel/player/multi_video_detail/v1')) return result(200, detailText)
      return result(404, '{}')
    })
    const refreshed = await refreshFollowing(http, 1_766_000_200_000)
    assert.equal(refreshed.entries.length, 1)
    assert.ok(refreshed.entries[0].latestCount >= 1)
    // Force a lower baseline to verify new-episode detection and "mark seen".
    const storage = (globalThis as any).window.vbox.storage
    await storage.set('hongguo.following.v1', {
      version: 1,
      entries: [{ ...refreshed.entries[0], baseline: 0, latestCount: 2 }],
    })
    const loaded = await loadFollowing()
    assert.equal(followingNewCount(loaded[0]), 2)
    const seen = await markFollowingSeen(detailId, 2)
    assert.equal(followingNewCount(seen[0]), 0)
    assert.equal((await unfollowSeries(detailId)).length, 0)
  })

  await test('reservation helper accepts a rank item', () => {
    const stat = recommendStatRequest(
      {
        id: '7720137581140118552',
        groupId: '7720137581140118552',
        recommendInfo: 'rec-info',
        contentType: 1004,
        showType: 1,
      },
      1_766_000_000_000,
    )
    assert.equal(stat.method, 'POST')
    assert.ok(stat.url.endsWith('/reading/distribution/recommend_stat/report/v1/'))
    const statBody = JSON.parse(stat.body || '{}')
    assert.equal(statBody.scene, 1)
    assert.equal(statBody.stat_data[0].group_id, '7720137581140118552')
    assert.equal(statBody.stat_data[0].candidate_data_type, 9)
    assert.equal(statBody.stat_data[0].client_time, 1_766_000_000_000)

    const entry = reservationFromRankItem({
      id: '7720137581140118552',
      title: '预约剧',
      cover: 'https://p6-novel.byteimg.com/a~tplv-shrink:640:0.image',
      description: '简介',
      episodeCount: 0,
      badge: '待播',
      tags: ['AI剧', '古代'],
      rank: 1,
      heat: '8407万热度',
      score: '9.4分',
      favorite: '',
      like: '',
      topics: ['古代'],
      statusTags: [],
      reservationOnly: true,
      expectedPublishText: '预计1月15日上线',
      subscribeText: '423.6万人预约',
    })
    assert.ok(entry)
    assert.equal(entry!.id, '7720137581140118552')
    assert.equal(entry!.releaseText, '预计1月15日上线')
    assert.equal(makeReservation({ id: 'bad', title: 'x' }), null)
  })

  console.log(`extended-features: ${passed} tests passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
