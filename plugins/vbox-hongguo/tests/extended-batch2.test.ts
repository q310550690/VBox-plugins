// Offline tests for the second feature batch: official hot search/cues,
// selected_items search filters, date calendar, actor pages, cloud
// reservations, creator follow, owner-scoped following with auto watched
// progress, recent watch records and series review interactions.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Buffer } from 'node:buffer'
import { gunzipSync } from 'node:zlib'
import { installNodeHostCrypto } from './node-host-crypto'
import { resetRecommendIdentity } from '../src/services/recommend'
import { parseHotSearch, parseSearchCues } from '../src/api/search-extras'
import {
  hotSearchRequest,
  newReleasesRequest,
  searchCuesRequest,
  searchRequest,
  cloudReservationAddRequest,
  cloudReservationCancelRequest,
  cloudReservationsRequest,
  followCreatorRequest,
  personProfileRequest,
  personWorksPageRequest,
  personWorksTabsRequest,
  seriesReviewAddRequest,
  seriesReviewDeleteRequest,
  seriesReviewDiggRequest,
  seriesReviewRepliesRequest,
  seriesReviewReplyAddRequest,
} from '../src/api/endpoints'
import { parseNewReleases } from '../src/api/releases'
import { parsePersonProfile, parsePersonWorksPage, parsePersonWorksTab } from '../src/api/person'
import { parseCloudReservationPage } from '../src/api/cloud-reservations'
import { parseSeriesReviews, parseSeriesReviewReplies } from '../src/api/reviews'
import { loadSearchPage, createSearchState } from '../src/services/search'
import { loadHotSearch, loadSearchCues } from '../src/services/search-extras'
import { loadNewReleases } from '../src/services/releases'
import { loadPersonProfile, loadPersonWorksPage } from '../src/services/person'
import {
  addCloudReservation,
  cancelCloudReservation,
  loadCloudReservations,
} from '../src/services/cloud-reservations'
import {
  FOLLOWED_USERS_STORAGE_KEY,
  loadFollowedUserIds,
  setUserFollowed,
} from '../src/services/follow'
import {
  FOLLOWING_STORAGE_KEY,
  applyFollowingWatched,
  followSeries,
  loadFollowing,
  refreshFollowing,
} from '../src/services/following'
import {
  WATCH_STORAGE_KEY,
  getRecentWatchRecords,
  resetWatchCaches,
  saveWatchRecord,
} from '../src/services/watch-history'
import {
  deleteSeriesReview,
  loadSeriesReviewReplies,
  publishSeriesReview,
  replyToSeriesReview,
  setSeriesReviewLike,
} from '../src/services/reviews'
import { isAuthExpiredError } from '../src/services/account'
import type { HttpFn, HttpResult } from '../src/protocol/types'

installNodeHostCrypto()

const here = path.dirname(fileURLToPath(import.meta.url))
function fixture(name: string): string {
  return fs.readFileSync(path.join(here, 'fixtures', 'api', `${name}.json`), 'utf8')
}
const detailText = fixture('detail')
const searchText = fixture('search')

const identity = {
  deviceID: '1234567890123456789',
  installID: '2234567890123456789',
  cdid: '11111111-2222-4333-8444-555555555555',
  egdi: 'egdi-test',
}

interface Recorded {
  method: string
  url: string
  headers: Record<string, string>
  body: Uint8Array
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

function makeHttp(
  handler: (call: Recorded) => HttpResult | null,
): { http: HttpFn; calls: Recorded[] } {
  const calls: Recorded[] = []
  const http: HttpFn = async (method, url, headers = {}, body) => {
    const call: Recorded = {
      method,
      url,
      headers: { ...headers },
      body: body ? Buffer.from(body) : Buffer.alloc(0),
    }
    calls.push(call)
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
    return handler(call) ?? result(404, '{}')
  }
  return { http, calls }
}

function installStorage(): Map<string, unknown> {
  const store = new Map<string, unknown>()
  ;(globalThis as any).window = {
    vbox: {
      storage: {
        async get(key: string) {
          if (!store.has(key)) return undefined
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
  resetWatchCaches()
  return store
}

const hotRoot = {
  code: 0,
  message: 'SUCCESS',
  data: [
    { cell_id: 1, cell_name: '', lynx_data: 'null' },
    {
      cell_id: 2,
      lynx_data: JSON.stringify([
        {
          show_type: 620,
          cell_name: '猜你想搜',
          video_data: [
            { title: '猜你想搜短剧', series_id: '7717609648563440001' },
            { title: '没有编号的推荐' },
          ],
        },
        {
          show_type: 624,
          cell_data: [
            {
              cell_name: '热搜榜',
              video_data: [
                {
                  series_id: '7717609648563440664',
                  title: '热搜短剧',
                  cover: 'http://p3-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image',
                  episode_cnt: '57',
                  content_type: 1004,
                  card_tips: '712万热搜值',
                  rec_text: '4881万热度',
                  tag_info: { text: '新剧' },
                },
              ],
            },
            {
              cell_name: '热点话题榜',
              video_topic: [
                {
                  topic_id: '7720534948817715738',
                  title: '热门话题',
                  url: 'https://www.hongguoduanju.com/search?directQueryWord=%E7%83%AD%E9%97%A8%E8%AF%9D%E9%A2%98',
                  secondary_info_list: [{ content: '5.7万热度' }],
                },
              ],
            },
          ],
        },
      ]),
    },
  ],
}

const releasesRoot = {
  code: 0,
  data: {
    has_more: true,
    next_offset: 15,
    session_id: 'rel-session',
    calendar_schema: {
      default_date: '20261223',
      current_date: '20261223',
      date_list: ['20261222', '20261223', '20261224'],
    },
    subscribe_items: [
      {
        is_online: true,
        rec_tags: [{ content: '324万热度' }],
        schedule_publish_time: 1797991081000,
        subscribe_data: {
          series_id: '7717609648563440664',
          title: '乡野小子当自强',
          video_desc: '上线短剧简介',
          cover: 'http://p3-novel.byteimg.com/novel-pic/b~tplv-shrink:640:0.image',
          episode_cnt: 73,
        },
      },
      {
        is_online: false,
        item_id: '7720663010133412888',
        name: '待播新剧',
        item_desc: '待播简介',
        cover: 'http://p3-novel.byteimg.com/novel-pic/c~tplv-shrink:640:0.image',
        expected_publish_time: '1797993600',
        expected_rec_text: '预计12月25日上线',
        sub_info: '已预约 5000 人',
        categories: ['都市', '甜宠'],
      },
    ],
  },
}

const profileRoot = {
  code: 0,
  data: {
    ugc_user: {
      user_id: '2109297057857897',
      base_info: {
        user_name: '沉思',
        description: '演员简介',
        user_avatar: 'http://p3-novel.byteimg.com/novel-pic/u~tplv-shrink:640:0.image',
      },
      user_tag: { sub_title_list: [{ text: '男演员' }] },
      user_relation: { fans_num: 2207036, recv_digged_count: 179468972 },
      user_expand: { sub_title_list: [{ text: '双子座' }] },
    },
  },
}

const worksTabsRoot = {
  code: 0,
  data: {
    tabs: [
      {
        tab_type: 23,
        name: '作品',
        sub_tabs: [
          { tab_type: 21, name: '动态' },
          { tab_type: 22, name: '剧作' },
        ],
      },
    ],
  },
}

const worksPageRoot = {
  code: 0,
  data: {
    data_list: [
      {
        video: {
          video_id: '7714345386122431512',
          common: {
            title: '与君朝朝赴明月',
            intro: '参演作品简介',
            cover: 'http://p3-novel.byteimg.com/novel-pic/w~tplv-shrink:640:0.image',
          },
          expand: {
            episode_cnt: 79,
            sub_title_list: [{ text: '爱情' }, { text: '79集' }],
          },
          stat: { hot: 58198641, play_cnt: 45619143 },
        },
      },
    ],
    common_list_info: { cursor: 'next-cursor', has_more: true },
  },
}

const onlineCloudRoot = {
  code: 0,
  data: {
    has_more: true,
    next_offset: 20,
    session_id: 'cloud-session',
    subscribe_items: [
      {
        is_online: true,
        item_id: '7717609648563440664',
        item_id_str: '7717609648563440664',
        item_type: 3,
        schedule_publish_time: '1797991081000',
        subscribe_data: {
          series_id: '7717609648563440664',
          title: '云端已上线短剧',
          video_desc: '云端简介',
          cover: 'https://p6-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image',
          episode_cnt: 30,
        },
      },
    ],
  },
}

const offlineCloudRoot = {
  code: 0,
  data: {
    has_more: false,
    next_offset: 0,
    subscribe_items: [
      {
        is_online: false,
        item_id: '7720663010133412888',
        name: '云端待播短剧',
        item_desc: '待播简介',
        cover: 'http://p6-novel.byteimg.com/novel-pic/b~tplv-shrink:640:0.image',
        expected_publish_time: '1797993600',
        expected_rec_text: '预计12月25日上线',
        sub_info: '已预约 5000 人',
      },
    ],
  },
}

const repliesRoot = {
  code: 0,
  data: {
    reply_list: [
      {
        reply_id: 'r1',
        common: {
          content: { text: '回复内容' },
          create_timestamp: 1700000000,
          user_info: {
            base_info: { user_id: '123456789', user_name: '回复用户' },
          },
        },
        reply_to_user_info: { base_info: { user_name: '楼主' } },
        stat: { digg_count: 3 },
      },
    ],
    comment_list_info: { cursor: 'reply-next', has_more: true },
  },
}

let passed = 0
function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1
      console.log(`  ok  ${name}`)
    })
    .catch((error) => {
      console.error(`FAIL  ${name}`)
      throw error
    })
}

async function main(): Promise<void> {
  await test('official hot search request/parser and search clues', () => {
    const q = queryOf(hotSearchRequest().url)
    assert.equal(q.bookstore_tab, '16')
    assert.equal(q.scene, '10')
    assert.equal(q.search_middle_page_version, '4')
    const hot = parseHotSearch(hotRoot)
    assert.equal(hot.guesses.length, 2)
    assert.equal(hot.guesses[0].title, '猜你想搜短剧')
    assert.equal(hot.boards.length, 2)
    assert.equal(hot.boards[0].name, '热搜榜')
    assert.equal(hot.boards[0].items[0].seriesId, '7717609648563440664')
    assert.equal(hot.boards[0].items[0].searchScore, '712万热搜值')
    assert.equal(hot.boards[0].items[0].episodeCount, 57)
    assert.equal(hot.boards[0].items[0].tag, '新剧')
    assert.equal(hot.boards[1].name, '热点话题榜')
    assert.equal(hot.boards[1].topics[0].query, '热门话题')
    assert.equal(hot.boards[1].topics[0].heat, '5.7万热度')
    assert.throws(() => parseHotSearch({ code: 0, data: [] }), /热搜数据为空/)
    assert.throws(() => parseHotSearch({ code: 110, data: [] }), /热搜暂不可用/)
    assert.equal(queryOf(searchCuesRequest(10).url).cue_type, '1')
    assert.deepEqual(
      parseSearchCues({ code: 0, data_v1: [{ text: '书名' }, { text: '作者' }, { text: '书名' }], data: { text: '主角' } }),
      ['书名', '作者', '主角'],
    )
    assert.deepEqual(parseSearchCues({ code: 110, data_v1: [{ text: 'x' }] }), [])
  })

  await test('hot search and cue services call signed endpoints', async () => {
    resetRecommendIdentity()
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/bookapi/plan/v1/')) return result(200, JSON.stringify(hotRoot))
      if (call.url.includes('/reading/bookapi/search/cue/v1/')) {
        return result(200, JSON.stringify({ code: 0, data_v1: [{ text: '书名' }, { text: '作者' }] }))
      }
      return null
    })
    const hot = await loadHotSearch(http, 1_766_000_000_000)
    assert.equal(hot.boards[0].items[0].title, '热搜短剧')
    const cues = await loadSearchCues(http, 5, 1_766_000_000_000)
    assert.deepEqual(cues, ['书名', '作者'])
    const hotCall = calls.find((call) => call.url.includes('/reading/bookapi/plan/v1/'))
    assert.ok(hotCall)
    assert.ok(hotCall!.url.includes('api5-normal-sinfonlinea.fqnovel.com'))
    assert.ok(hotCall!.headers['X-Medusa'])
    const cueCall = calls.find((call) => call.url.includes('/reading/bookapi/search/cue/v1/'))
    assert.ok(cueCall)
    assert.equal(queryOf(cueCall!.url).limit, '5')
  })

  await test('new-release calendar request/parser handles dates and cursor', () => {
    const q = queryOf(newReleasesRequest('20261223', { offset: 15, sessionId: 'sess' }).url)
    assert.equal(q.target_date, '20261223')
    assert.equal(q.offset, '15')
    assert.equal(q.tab_type, '5')
    assert.equal(q.session_id, 'sess')
    assert.equal(q.order_experiment, 'descend')
    assert.throws(() => newReleasesRequest('2026-12-23'), /上新日历日期无效/)
    const page = parseNewReleases(releasesRoot, { date: '20261223', offset: 0 })
    assert.equal(page.date, '20261223')
    assert.equal(page.currentDate, '20261223')
    assert.deepEqual(page.dates, ['20261222', '20261223', '20261224'])
    assert.equal(page.items.length, 2)
    assert.equal(page.items[0].seriesId, '7717609648563440664')
    assert.equal(page.items[0].online, true)
    assert.equal(page.items[0].episodeCount, 73)
    assert.equal(page.items[0].heat, '324万热度')
    assert.equal(page.items[0].publishAt, 1797991081000)
    assert.equal(page.items[1].online, false)
    assert.equal(page.items[1].seriesId, '7720663010133412888')
    assert.equal(page.items[1].publishAt, 1797993600000)
    assert.equal(page.items[1].note, '已预约 5000 人')
    assert.deepEqual(page.items[1].categories, ['都市', '甜宠'])
    assert.deepEqual(page.next, { offset: 15, sessionId: 'rel-session', date: '20261223' })
  })

  await test('new-release service signs date cursor requests', async () => {
    resetRecommendIdentity()
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/user/subscribe/list/v1/')) return result(200, JSON.stringify(releasesRoot))
      return null
    })
    const page = await loadNewReleases(http, '20261223', null, 1_766_000_000_000)
    assert.equal(page.items.length, 2)
    const more = await loadNewReleases(http, '', page.next, 1_766_000_100_000)
    assert.equal(more.items.length, 2)
    const listCalls = calls.filter((call) => call.url.includes('/reading/user/subscribe/list/v1/'))
    assert.equal(listCalls.length, 2)
    assert.equal(queryOf(listCalls[0].url).target_date, '20261223')
    assert.equal(queryOf(listCalls[1].url).offset, '15')
    assert.equal(queryOf(listCalls[1].url).session_id, 'rel-session')
    assert.equal(queryOf(listCalls[1].url).target_date, '20261223')
  })

  await test('search selected_items filter is signed and preserved in cursor state', async () => {
    resetRecommendIdentity()
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/bookapi/search/tab/v')) return result(200, searchText)
      return null
    })
    const first = await loadSearchPage(
      http,
      '重生',
      undefined,
      1_766_000_000_000,
      '11',
      'content_type_ai_dynamic_comic',
    )
    assert.equal(first.page.items.length, 2)
    assert.equal(first.state.selectedItems, 'content_type_ai_dynamic_comic')
    const signedCall = calls.find((call) => call.url.includes('api5-normal-sinfonlinea.fqnovel.com/reading/bookapi/search/tab/v'))
    assert.ok(signedCall)
    const q = queryOf(signedCall!.url)
    assert.equal(q.selected_items, 'content_type_ai_dynamic_comic')
    assert.equal(q.tab_type, '11')
    const state = createSearchState('重生', '11', 'search_range_unread')
    const spec = searchRequest('重生', { offset: 10 }, '11', state.selectedItems)
    assert.equal(queryOf(spec.url).selected_items, 'search_range_unread')
    assert.match(spec.url, /^https:\/\/reading\.snssdk\.com\//)
  })

  await test('person profile/works parsers and service two-step tab discovery', async () => {
    const profile = parsePersonProfile(profileRoot, '2109297057857897')
    assert.equal(profile.name, '沉思')
    assert.equal(profile.followers, 2207036)
    assert.equal(profile.likes, 179468972)
    assert.deepEqual(profile.tags, ['男演员'])
    assert.deepEqual(profile.labels, ['双子座'])
    assert.equal(profile.avatarUrl, 'https://p3-novel.byteimg.com/novel-pic/u~tplv-shrink:640:0.image')
    assert.deepEqual(parsePersonWorksTab(worksTabsRoot), { tab: 23, sub: 22 })
    assert.equal(parsePersonWorksTab({ code: 0, data: { tabs: [] } }), null)
    const works = parsePersonWorksPage(worksPageRoot, 23, 22, '')
    assert.equal(works.items.length, 1)
    assert.equal(works.items[0].seriesId, '7714345386122431512')
    assert.equal(works.items[0].episodeCount, 79)
    assert.equal(works.items[0].plays, 45619143)
    assert.deepEqual(works.items[0].tags, ['爱情', '79集'])
    assert.deepEqual(works.next, { cursor: 'next-cursor', tab: 23, sub: 22 })
    const noProgress = parsePersonWorksPage(worksPageRoot, 23, 22, 'next-cursor')
    assert.equal(noProgress.next, null)
    assert.equal(noProgress.hasMore, false)

    resetRecommendIdentity()
    const uid = '2109297057857897'
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/user/profile/get/v1/')) return result(200, JSON.stringify(profileRoot))
      if (call.url.includes(`/novel/commentapi/user/profile/${uid}/v1`)) {
        const body = JSON.parse(Buffer.from(call.body).toString('utf8'))
        return body.count
          ? result(200, JSON.stringify(worksPageRoot))
          : result(200, JSON.stringify(worksTabsRoot))
      }
      return null
    })
    const loadedProfile = await loadPersonProfile(http, uid, 1_766_000_000_000)
    assert.equal(loadedProfile.name, '沉思')
    const loadedWorks = await loadPersonWorksPage(http, uid, null, 1_766_000_000_000)
    assert.equal(loadedWorks.items.length, 1)
    assert.equal(queryOf(personProfileRequest(uid).url).user_id, uid)
    assert.ok(personWorksTabsRequest(uid).url.includes(`/novel/commentapi/user/profile/${uid}/v1`))
    assert.ok(personWorksPageRequest(uid, 23, 22, 'next-cursor').url.includes(`/novel/commentapi/user/profile/${uid}/v1`))
    const workCalls = calls.filter((call) => call.url.includes(`/novel/commentapi/user/profile/${uid}/v1`))
    assert.equal(workCalls.length, 2)
    const pageBody = JSON.parse(Buffer.from(workCalls[1].body).toString('utf8'))
    assert.equal(pageBody.tab_type, 23)
    assert.equal(pageBody.sub_tab_type, 22)
    assert.equal(pageBody.cursor, '')
  })

  await test('cloud reservation parser handles playable, flat upcoming and null lists', () => {
    const online = parseCloudReservationPage(onlineCloudRoot, true, 0)
    assert.equal(online.items.length, 1)
    assert.equal(online.items[0].key, '7717609648563440664')
    assert.equal(online.items[0].online, true)
    assert.equal(online.items[0].publishAt, 1797991081000)
    assert.equal(online.items[0].episodeCount, 30)
    assert.equal(online.hasMore, true)
    assert.equal(online.nextOffset, 20)
    assert.equal(online.sessionId, 'cloud-session')
    const offline = parseCloudReservationPage(offlineCloudRoot, false, 0)
    assert.equal(offline.items.length, 1)
    assert.equal(offline.items[0].key, 'reservation:7720663010133412888')
    assert.equal(offline.items[0].seriesId, '')
    assert.equal(offline.items[0].title, '云端待播短剧')
    assert.equal(offline.items[0].publishText, '预计12月25日上线')
    const empty = parseCloudReservationPage(
      { code: 0, data: { subscribe_items: null, has_more: false } },
      true,
    )
    assert.equal(empty.items.length, 0)
    assert.throws(
      () => parseCloudReservationPage({ code: 0, data: {} }, true),
      /账号预约列表格式已变化/,
    )
    assert.equal(queryOf(cloudReservationsRequest(true, 20, 20, 'sess').url).is_online, 'true')
  })

  await test('cloud reservation add/cancel sign gzip JSON and validate del_fail_list', async () => {
    const addSpec = cloudReservationAddRequest('7720663010133412888')
    assert.equal(addSpec.method, 'POST')
    assert.equal(addSpec.bodyGzip, true)
    assert.equal(addSpec.body, '{"item_id":7720663010133412888,"item_type":3,"op_type":1,"subscribe_source":0}')
    const cancelSpec = cloudReservationCancelRequest('7720663010133412888', false)
    const cancelBody = JSON.parse(cancelSpec.body || '{}')
    assert.deepEqual(cancelBody.item_id, ['7720663010133412888'])
    assert.equal(cancelBody.is_online, false)
    assert.equal(cancelBody.tab_type, 13)

    resetRecommendIdentity()
    let failCancel = false
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/bookapi/search/uncover_subscribe/v1/')) {
        return result(200, JSON.stringify({ code: 0 }))
      }
      if (call.url.includes('/reading/user/subscribe/delete/v0/')) {
        return result(200, JSON.stringify({ code: 0, data: { del_fail_list: failCancel ? ['x'] : [] } }))
      }
      return null
    })
    await addCloudReservation(http, '7720663010133412888', 1_766_000_000_000)
    const addCall = calls.find((call) => call.url.includes('/reading/bookapi/search/uncover_subscribe/v1/'))
    assert.ok(addCall)
    assert.equal(addCall!.headers['Content-Encoding'], 'gzip')
    const bodyText = gunzipSync(Buffer.from(addCall!.body)).toString('utf8')
    assert.equal(bodyText, '{"item_id":7720663010133412888,"item_type":3,"op_type":1,"subscribe_source":0}')
    await cancelCloudReservation(http, '7720663010133412888', false, 1_766_000_000_000)
    failCancel = true
    await assert.rejects(
      () => cancelCloudReservation(http, '7720663010133412888', false, 1_766_000_000_000),
      /云端未取消该项预约/,
    )
  })

  await test('cloud reservation service paginates online and offline lists', async () => {
    resetRecommendIdentity()
    let onlinePage = 0
    const { http, calls } = makeHttp((call) => {
      if (!call.url.includes('/reading/user/subscribe/list/v0/')) return null
      const q = queryOf(call.url)
      if (q.is_online === 'true') {
        onlinePage += 1
        if (onlinePage === 1) return result(200, JSON.stringify(onlineCloudRoot))
        return result(200, JSON.stringify({ code: 0, data: { subscribe_items: null, has_more: false } }))
      }
      return result(200, JSON.stringify(offlineCloudRoot))
    })
    const list = await loadCloudReservations(http, 1_766_000_000_000)
    assert.equal(list.length, 2)
    assert.equal(list[0].key, '7717609648563440664')
    assert.equal(list[1].key, 'reservation:7720663010133412888')
    const listCalls = calls.filter((call) => call.url.includes('/reading/user/subscribe/list/v0/'))
    assert.equal(listCalls.length, 3)
    assert.equal(queryOf(listCalls[1].url).offset, '20')
    assert.equal(queryOf(listCalls[1].url).session_id, 'cloud-session')
    assert.equal(queryOf(listCalls[2].url).is_online, 'false')
  })

  await test('follow creator request, service cache and action fallback', async () => {
    installStorage()
    const spec = followCreatorRequest('2109297057857897', true, 3)
    assert.ok(spec.url.endsWith('/reading/ugc/general/follow/v1/'))
    const specBody = JSON.parse(spec.body || '{}')
    assert.equal(specBody.user_id, '2109297057857897')
    assert.equal(specBody.action_type, 1)
    assert.equal(specBody.relative_type, 3)
    assert.equal(specBody.follow_source, 'user_profile')

    resetRecommendIdentity()
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/ugc/general/follow/v1/')) return result(200, JSON.stringify({ code: 0 }))
      return null
    })
    await setUserFollowed(http, '2109297057857897', true, 1_766_000_000_000)
    assert.equal(calls.filter((call) => call.url.includes('/reading/ugc/general/follow/v1/')).length, 1)
    assert.equal((await loadFollowedUserIds()).has('2109297057857897'), true)
    await setUserFollowed(http, '2109297057857897', false, 1_766_000_000_000)
    assert.equal((await loadFollowedUserIds()).has('2109297057857897'), false)
    const store = (globalThis as any).window.vbox.storage
    await store.set(FOLLOWED_USERS_STORAGE_KEY, { version: 1, userIds: ['2109297057857897'] })
    assert.equal((await loadFollowedUserIds()).has('2109297057857897'), true)

    resetRecommendIdentity()
    const fallback = makeHttp((call) => {
      if (call.url.includes('/reading/ugc/general/follow/v1/')) {
        return result(200, JSON.stringify({ code: 500, message: 'failed' }))
      }
      if (call.url.includes('/novel/commentapi/comment/do_action/v1/')) {
        return result(200, JSON.stringify({ code: 0 }))
      }
      return null
    })
    await setUserFollowed(fallback.http, '2109297057857897', true, 1_766_000_000_000)
    const fallbackCall = fallback.calls.find((call) => call.url.includes('/novel/commentapi/comment/do_action/v1/'))
    assert.ok(fallbackCall)
    const fallbackBody = JSON.parse(Buffer.from(fallbackCall!.body).toString('utf8'))
    assert.equal(fallbackBody.object_type, 1)
    assert.equal(fallbackBody.action_type, 25)
  })

  await test('following list is owner-scoped and auto-advances watched baseline', async () => {
    const store = installStorage()
    const detailId = '7719437243676363801'
    await followSeries({ id: detailId, title: '账号追更测试', episodeCount: 2 }, 1_766_000_000_000, 'acct42')
    assert.equal((await loadFollowing()).length, 0)
    assert.equal((await loadFollowing('acct42')).length, 1)
    assert.ok(store.has(`${FOLLOWING_STORAGE_KEY}.acct42`))
    assert.equal(store.has(FOLLOWING_STORAGE_KEY), false)

    const pure = applyFollowingWatched(
      [
        {
          seriesId: detailId,
          title: '账号追更测试',
          cover: '',
          description: '',
          baseline: 1,
          latestCount: 5,
          updatedAt: 1,
        },
      ],
      [{ seriesId: detailId, episodeIndex: 2 }],
      999,
    )
    assert.equal(pure[0].baseline, 3)
    assert.equal(pure[0].updatedAt, 999)

    await saveWatchRecord({
      seriesId: detailId,
      seriesTitle: '账号追更测试',
      cover: '',
      episodeId: '7698308076092279833',
      episodeIndex: 1,
      episodeCount: 2,
      positionMs: 5000,
      durationMs: 10000,
      updatedAt: 1_766_000_050_000,
    })
    assert.ok(store.has(WATCH_STORAGE_KEY))
    resetRecommendIdentity()
    const { http } = makeHttp((call) => {
      if (call.url.includes('/novel/player/multi_video_detail/v1')) return result(200, detailText)
      return null
    })
    const refreshed = await refreshFollowing(http, 1_766_000_100_000, {
      owner: 'acct42',
      loggedIn: false,
    })
    assert.equal(refreshed.entries.length, 1)
    assert.equal(refreshed.entries[0].latestCount, 2)
    // Watch record episodeIndex=1 -> watched count 2 -> automatic baseline 2.
    assert.equal(refreshed.entries[0].baseline, 2)
    assert.equal((await loadFollowing()).length, 0)
  })

  await test('recent watch records are sorted newest first and limited', async () => {
    installStorage()
    const make = (id: string, index: number, updatedAt: number) => ({
      seriesId: id,
      seriesTitle: `剧${id}`,
      cover: '',
      episodeId: `76983080760922798${id}`,
      episodeIndex: index,
      episodeCount: 10,
      positionMs: 1000,
      durationMs: 2000,
      updatedAt,
    })
    await saveWatchRecord(make('1', 0, 100))
    await saveWatchRecord(make('2', 1, 300))
    await saveWatchRecord(make('3', 2, 200))
    const recent = await getRecentWatchRecords(2)
    assert.deepEqual(recent.map((item) => item.seriesId), ['2', '3'])
    assert.equal((await getRecentWatchRecords(10)).length, 3)
  })

  await test('series review parser keeps author/avatar/interactions and parses replies', () => {
    const reviewRoot = {
      code: 0,
      data: {
        comment_cnt: 1,
        has_more: false,
        book_info: { book_name: '测试剧', score: 8.5 },
        comment: [
          {
            comment_id: 'c1',
            group_id: '7719756167643155480',
            status: 1,
            user_info: {
              base_info: {
                user_id: '2109297057857897',
                user_name: '剧评作者',
                user_avatar: 'http://p3-novel.byteimg.com/novel-pic/av~tplv-shrink:640:0.image',
              },
            },
            text: '好看',
            create_timestamp: 1700000000,
            common_stat: { digg_count: 12, reply_count: 4 },
            user_action: { digg: true },
            score: '9',
          },
        ],
      },
    }
    const page = parseSeriesReviews(reviewRoot, '7719756167643155480', 0)
    assert.equal(page.items[0].authorId, '2109297057857897')
    assert.equal(page.items[0].avatarUrl, 'https://p3-novel.byteimg.com/novel-pic/av~tplv-shrink:640:0.image')
    assert.equal(page.items[0].likes, 12)
    assert.equal(page.items[0].replyCount, 4)
    assert.equal(page.items[0].liked, true)
    assert.equal(page.items[0].score, 9)
    const replies = parseSeriesReviewReplies(repliesRoot)
    assert.equal(replies.items.length, 1)
    assert.equal(replies.items[0].author, '回复用户')
    assert.equal(replies.items[0].replyTo, '楼主')
    assert.equal(replies.items[0].text, '回复内容')
    assert.equal(replies.items[0].likes, 3)
    assert.equal(replies.nextCursor, 'reply-next')
    assert.equal(replies.hasMore, true)
    const nestedReplies = parseSeriesReviewReplies({
      code: 0,
      data: {
        comment: { reply_list: repliesRoot.data.reply_list },
        comment_list_info: { cursor: 'nested-next', has_more: false },
      },
    })
    assert.equal(nestedReplies.items.length, 1)
    assert.equal(nestedReplies.nextCursor, 'nested-next')
  })

  await test('series review write/reply requests and services validate and sign actions', async () => {
    const seriesId = '7719756167643155480'
    assert.equal(JSON.parse(seriesReviewAddRequest(seriesId, ' 好看 ', 9).body || '{}').score, 9)
    assert.equal(JSON.parse(seriesReviewDiggRequest(seriesId, '123456789', false).body || '{}').digg_type, 3)
    assert.deepEqual(JSON.parse(seriesReviewDeleteRequest('123456789').body || '{}'), { comment_id: '123456789' })
    const replyAdd = JSON.parse(seriesReviewReplyAddRequest(seriesId, '123456789', '回复').body || '{}')
    assert.equal(replyAdd.reply_to_comment_id, '123456789')
    assert.equal(replyAdd.business_param.book_id, seriesId)
    assert.ok(seriesReviewRepliesRequest(seriesId, '123456789').url.includes('/novel/commentapi/reply/list/123456789/v1/'))
    assert.throws(() => seriesReviewAddRequest(seriesId, ' '), /剧评内容需为/)

    resetRecommendIdentity()
    const { http, calls } = makeHttp((call) => {
      if (call.url.includes('/reading/ugc/novel_comment/add/v1/')) return result(200, JSON.stringify({ code: 0 }))
      if (call.url.includes('/reading/ugc/novel_comment/digg/v1/')) return result(200, JSON.stringify({ code: 0 }))
      if (call.url.includes('/reading/ugc/novel_comment/del/v1/')) return result(200, JSON.stringify({ code: 0 }))
      if (call.url.includes('/novel/commentapi/reply/add/v1/')) return result(200, JSON.stringify({ code: 0 }))
      if (call.url.includes('/novel/commentapi/reply/list/')) return result(200, JSON.stringify(repliesRoot))
      return null
    })
    await publishSeriesReview(http, seriesId, '很精彩', 8, 1_766_000_000_000)
    await setSeriesReviewLike(http, seriesId, '123456789', true, 1_766_000_000_000)
    await deleteSeriesReview(http, '123456789', 1_766_000_000_000)
    await replyToSeriesReview(http, seriesId, '123456789', '同意', 1_766_000_000_000)
    const replies = await loadSeriesReviewReplies(http, seriesId, '123456789', '', 1_766_000_000_000)
    assert.equal(replies.items[0].text, '回复内容')
    const addCall = calls.find((call) => call.url.includes('/reading/ugc/novel_comment/add/v1/'))
    assert.ok(addCall)
    const addBody = JSON.parse(Buffer.from(addCall!.body).toString('utf8'))
    assert.equal(addBody.text, '很精彩')
    assert.equal(addBody.score, 8)
    assert.equal(addBody.from_book_comment, true)

    resetRecommendIdentity()
    const expired = makeHttp((call) => {
      if (call.url.includes('/reading/ugc/novel_comment/add/v1/')) {
        return result(200, JSON.stringify({ code: 1003, message: 'login expired' }))
      }
      return null
    })
    await assert.rejects(
      () => publishSeriesReview(expired.http, seriesId, '测试', undefined, 1_766_000_000_000),
      (error: unknown) => isAuthExpiredError(error),
    )
  })

  console.log(`extended-batch2: ${passed} tests passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
