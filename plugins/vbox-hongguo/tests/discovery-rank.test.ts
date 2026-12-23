// Offline tests for discovery/rank/search-assist helpers and services.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { installNodeHostCrypto } from './node-host-crypto'
import { resetRecommendIdentity } from '../src/services/recommend'
import { loadDiscoveryPage } from '../src/services/discover'
import { loadRankPage } from '../src/services/rank'
import {
  SEARCH_TAB_COMIC,
  SEARCH_TAB_SHORT,
  loadSearchPage,
  loadSearchSuggestions,
  searchTabType,
} from '../src/services/search'
import {
  DISCOVERY_FALLBACK_GENRES,
  buildDiscoveryRequestBody,
  parseDiscoveryPage,
} from '../src/api/discovery'
import { RANK_BOARDS, extractRouterData, parseRankPage } from '../src/api/rank'
import { parseSearchPage, parseSearchSuggestions } from '../src/api/normalize'
import type { HttpFn, HttpResult } from '../src/protocol/types'

installNodeHostCrypto()

const identity = {
  deviceID: '1234567890123456789',
  installID: '2234567890123456789',
  cdid: '11111111-2222-4333-8444-555555555555',
  egdi: 'egdi-test',
}

function result(status: number, body: string | Uint8Array, location = ''): HttpResult {
  return {
    status,
    body: Buffer.from(body),
    headers: location ? { location } : {},
    cookies: {},
    location,
  }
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

function mockIdentity(http: HttpFn): HttpFn {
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
    return http(method, url, headers, body, timeoutMs)
  }
}

const discoveryRoot = {
  code: 0,
  data: {
    has_more: true,
    next_offset: 18,
    session_id: 'sess-1',
    selector_rows: [
      {
        type: 'genre',
        row_name: '全部体裁',
        items: [
          { selector_item_id: 'short_play', show_name: '真人剧' },
          { selector_item_id: 'comic_series', show_name: '漫剧' },
          { selector_item_id: 'ai_series', show_name: 'AI剧' },
        ],
      },
      {
        type: 'category_dim_theme',
        row_name: '全部主题',
        items: [
          { selector_item_id: 'cate_36', show_name: '重生' },
          { selector_item_id: 'all', show_name: '全部' },
        ],
      },
      {
        type: 'sort',
        row_name: '全部推荐',
        items: [{ selector_item_id: 'hot_score', show_name: '最高热度' }],
      },
      {
        type: 'update_status',
        row_name: '全部状态',
        items: [{ selector_item_id: 'update_status_3', show_name: '连载中' }],
      },
      {
        type: 'content_type',
        row_name: '全部类型',
        items: [{ selector_item_id: 'content_type_1', show_name: '系列剧' }],
      },
    ],
    video_data: [
      {
        series_id: '7554359965050211353',
        title: '测试短剧',
        cover: 'https://p6-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image',
        video_desc: '一段简介',
        episode_cnt: 60,
        category_schema: JSON.stringify([{ name: '年代' }, { name: '重生' }, { name: '' }]),
        score: '8.2',
        play_cnt: 12345,
        vid: '7554370674790255641',
      },
      { series_id: 'bad', title: '无效条目' },
    ],
  },
}

const rankRouteContent = {
  isSuccess: true,
  pagination: { pageNum: 1, totalPages: 5 },
  rankList: [
    {
      seriesId: '7719756167643155480',
      rank: 1,
      title: '万妖图录传第十六季',
      cover: 'https://p6-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image',
      description: '简介 {带括号}',
      episodeCount: 210,
      tags: ['漫剧', '玄幻', '姜月初 · 乾坤妖王'],
      heatText: '8884万热度',
      scoreText: '9.5分',
      favoriteText: '146.4万收藏',
      likeText: '430.7万点赞',
      reservationOnly: false,
    },
    {
      id: '7720663010133412888',
      rank: 2,
      title: '待播剧',
      cover: '',
      description: '待播简介',
      episodeCount: 0,
      tags: ['AI剧', '古代'],
      primaryMetricText: '3455.2万期待',
      reservationOnly: true,
      expectedPublishText: '预计1月15日上线',
      subscribeText: '423.6万人预约',
    },
  ],
}

function rankHtml(routeKey = 'rank_hot-drama/page', rankKey = 'hongguo'): string {
  const payload = {
    loaderData: {
      [routeKey]: {
        rankKey,
        pageNum: 1,
        updatedText: '12月23日已更新',
        content: rankRouteContent,
      },
    },
  }
  return `<html><head><script>_ROUTER_DATA = ${JSON.stringify(payload)};</script></head></html>`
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
  await test('discovery request body switches between selector and content pages', () => {
    const initial = buildDiscoveryRequestBody({ genre: 'short_play' })
    assert.equal(initial.need_selector_panel, true)
    assert.equal(initial.req_type, 'default')
    assert.equal(initial.req_scene, 'default')
    assert.equal(initial.limit, 18)
    assert.equal(initial.offset, 0)
    assert.equal(initial.session_id, '')
    assert.deepEqual((initial.select_items as Record<string, string[]>).genre, ['short_play'])
    assert.deepEqual((initial.select_items as Record<string, string[]>).category_dim_theme, [])

    const filtered = buildDiscoveryRequestBody(
      { genre: 'comic_series', category_dim_theme: 'cate_36', category_dim_art_style: 'style_1' },
      { offset: 18, sessionId: 'sess-1', page: 2 },
      ['genre', 'category_dim_theme', 'category_dim_art_style'],
    )
    assert.equal(filtered.need_selector_panel, false)
    assert.equal(filtered.req_type, 'only_content')
    assert.equal(filtered.req_scene, 'comic_series')
    assert.equal(filtered.offset, 18)
    assert.equal(filtered.session_id, 'sess-1')
    const select = filtered.select_items as Record<string, string[]>
    assert.deepEqual(select.genre, ['comic_series'])
    assert.deepEqual(select.category_dim_theme, ['cate_36'])
    assert.deepEqual(select.category_dim_art_style, ['style_1'])
  })

  await test('parseDiscoveryPage extracts filter groups, cards and cursor', () => {
    const page = parseDiscoveryPage(discoveryRoot)
    assert.equal(page.items.length, 1)
    const item = page.items[0]
    assert.equal(item.id, '7554359965050211353')
    assert.equal(item.title, '测试短剧')
    assert.equal(item.cover, 'https://p6-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image')
    assert.equal(item.episodeCount, 60)
    assert.equal(item.badge, '全 60 集')
    assert.deepEqual(item.tags, ['年代', '重生'])
    assert.equal(item.score, '8.2')
    assert.equal(item.playCount, 12345)
    assert.equal(item.vid, '7554370674790255641')
    assert.deepEqual(page.next, { offset: 18, sessionId: 'sess-1', page: 2 })

    assert.deepEqual(
      page.groups.map((group) => [group.type, group.label]),
      [
        ['genre', '类型'],
        ['category_dim_theme', '主题'],
        ['sort', '排序'],
        ['update_status', '状态'],
      ],
    )
    assert.deepEqual(page.groups[0].options, DISCOVERY_FALLBACK_GENRES.options)
    assert.deepEqual(page.groups[1].options, [{ id: 'cate_36', label: '重生' }])
    assert.throws(
      () => parseDiscoveryPage(discoveryRoot, { offset: 18, sessionId: 'sess-1', page: 2 }),
      /分类续页信息异常/,
    )
  })

  await test('loadDiscoveryPage signs POST requests on host B and parses results', async () => {
    resetRecommendIdentity()
    const calls: Array<{ method: string; url: string; headers: Record<string, string>; body: string }> = []
    const base: HttpFn = async (method, url, headers = {}, body) => {
      calls.push({
        method,
        url,
        headers: { ...headers },
        body: body ? Buffer.from(body).toString('utf8') : '',
      })
      if (url.includes('/reading/distribution/category/landpage/v/')) {
        return result(200, JSON.stringify(discoveryRoot))
      }
      return result(404, '{}')
    }
    const http = mockIdentity(base)
    const loaded = await loadDiscoveryPage(http, { genre: 'short_play' }, null, 1_766_000_000_000)
    assert.equal(loaded.page.items.length, 1)
    assert.deepEqual(loaded.next, { offset: 18, sessionId: 'sess-1', page: 2 })
    const landCall = calls.find((call) => call.url.includes('/reading/distribution/category/landpage/v/'))
    assert.ok(landCall)
    assert.equal(landCall!.method, 'POST')
    assert.equal(new URL(landCall!.url).origin, 'https://api5-normal-sinfonlineb.fqnovel.com')
    assert.ok(landCall!.headers['X-Medusa'])
    assert.ok(landCall!.headers['X-SS-STUB'])
    const body = JSON.parse(landCall!.body)
    assert.equal(body.need_selector_panel, true)
    assert.equal(body.req_type, 'default')
    assert.equal(body.client_req_type, 3)
  })

  await test('parseRankPage parses hot and upcoming boards from serialized page data', () => {
    assert.equal(RANK_BOARDS.length, 5)
    assert.equal(extractRouterData(rankHtml())?.loaderData?.['rank_hot-drama/page']?.rankKey, 'hongguo')
    assert.equal(extractRouterData('<html></html>'), null)

    const page = parseRankPage(rankHtml(), 'all', 1)
    assert.equal(page.board, 'all')
    assert.equal(page.page, 1)
    assert.equal(page.totalPages, 5)
    assert.equal(page.hasMore, true)
    assert.equal(page.updatedText, '12月23日已更新')
    assert.equal(page.items.length, 2)
    const first = page.items[0]
    assert.equal(first.id, '7719756167643155480')
    assert.equal(first.rank, 1)
    assert.equal(first.title, '万妖图录传第十六季')
    assert.equal(first.heat, '8884万热度')
    assert.equal(first.score, '9.5分')
    assert.equal(first.favorite, '146.4万收藏')
    assert.equal(first.like, '430.7万点赞')
    assert.deepEqual(first.topics, ['玄幻'])
    assert.deepEqual(first.tags, ['漫剧', '玄幻', '姜月初 · 乾坤妖王'])
    assert.equal(first.badge, '全 210 集')
    assert.equal(first.reservationOnly, false)

    const upcoming = page.items[1]
    assert.equal(upcoming.id, '7720663010133412888')
    assert.equal(upcoming.rank, 2)
    assert.equal(upcoming.badge, '待播')
    assert.equal(upcoming.heat, '3455.2万期待')
    assert.deepEqual(upcoming.topics, ['古代'])
    assert.equal(upcoming.reservationOnly, true)
    assert.equal(upcoming.expectedPublishText, '预计1月15日上线')
    assert.equal(upcoming.subscribeText, '423.6万人预约')

    const subscribe = parseRankPage(
      rankHtml('rank_subscribe-drama/page', 'hongguo-subscribe'),
      'subscribe',
      1,
    )
    assert.equal(subscribe.items[0].reservationOnly, true)
    assert.equal(subscribe.board, 'subscribe')
    assert.throws(() => parseRankPage('<html></html>', 'all', 1), /榜单数据缺失/)
    assert.throws(() => parseRankPage(rankHtml(), 'all', 2), /榜单分页信息异常/)
    assert.throws(
      () => parseRankPage(rankHtml('rank_hot-real-drama/page', 'hongguo'), 'real', 1),
      /榜单类型不匹配/,
    )
  })

  await test('loadRankPage requests public pages, follows same-site redirect and parses HTML', async () => {
    const calls: string[] = []
    const http: HttpFn = async (_method, url) => {
      calls.push(url)
      if (url === 'https://hongguoduanju.com/rank/hot-drama?page=2') {
        return result(302, '', '/rank/hot-drama?page=2&redirected=1')
      }
      if (url.includes('/rank/hot-drama')) return result(200, rankHtml())
      return result(404, '')
    }
    const first = await loadRankPage(http, 'all', 1)
    assert.equal(first.items.length, 2)
    assert.equal(calls[0], 'https://hongguoduanju.com/rank/hot-drama')
    const p2Html = rankHtml().replaceAll('"pageNum":1', '"pageNum":2')
    const http2: HttpFn = async (_method, url) => {
      calls.push(url)
      if (url === 'https://hongguoduanju.com/rank/hot-drama?page=2') {
        return result(302, '', 'https://hongguoduanju.com/rank/hot-drama?page=2&redirected=1')
      }
      if (url === 'https://hongguoduanju.com/rank/hot-drama?page=2&redirected=1') {
        return result(200, p2Html)
      }
      return result(404, '')
    }
    const second = await loadRankPage(http2, 'all', 2)
    assert.equal(second.page, 2)
    assert.ok(calls.includes('https://hongguoduanju.com/rank/hot-drama?page=2&redirected=1'))
    await assert.rejects(() => loadRankPage(async () => result(503, ''), 'all', 1), /HTTP 503/)
  })

  await test('parseSearchPage selects the requested content tab and suggestions are deduped', () => {
    const item = (id: string, title: string) => ({
      book_id: id,
      search_high_light: { title: { text: title } },
      video_data: { episode_cnt: 10, title, vid: id, cover: '' },
    })
    const root = {
      code: 0,
      search_tabs: [
        { tab_type: 11, data: [item('1000000000000000001', '短剧结果')], next_offset: 1, has_more: false },
        { tab_type: 19, data: [item('1000000000000000002', '漫剧结果')], next_offset: 1, has_more: false },
      ],
    }
    assert.equal(parseSearchPage(root).items[0].title, '短剧结果')
    assert.equal(parseSearchPage(root, '19').items[0].title, '漫剧结果')
    assert.equal(parseSearchPage(root, '99').items.length, 0)
    assert.equal(searchTabType('short'), SEARCH_TAB_SHORT)
    assert.equal(searchTabType('comic'), SEARCH_TAB_COMIC)

    const suggestions = parseSearchSuggestions({
      code: 0,
      data: {
        query_result: ['重生', '重生', ' 重生之绝世仙帝 ', ''],
        query_result_v2: [
          { name: '重生，他只做创一代', display_words: ['重生，他只做创一代'] },
          ...Array.from({ length: 10 }, (_, index) => ({ name: `补充词${index}` })),
        ],
      },
    })
    assert.deepEqual(suggestions.slice(0, 3), ['重生', '重生之绝世仙帝', '重生，他只做创一代'])
    assert.equal(suggestions.length, 8)
  })

  await test('loadSearchPage passes tab_type and loadSearchSuggestions calls signed suggest API', async () => {
    resetRecommendIdentity()
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const base: HttpFn = async (method, url, headers = {}) => {
      calls.push({ url, headers: { ...headers } })
      if (url.includes('/reading/bookapi/search/tab/v')) {
        return result(
          200,
          JSON.stringify({
            code: 0,
            search_tabs: [
              {
                tab_type: 19,
                data: [
                  {
                    book_id: '1000000000000000002',
                    search_high_light: { title: { text: '漫剧结果' } },
                    video_data: { episode_cnt: 12, title: '漫剧结果', vid: '1000000000000000002' },
                  },
                ],
                next_offset: 1,
                has_more: false,
              },
            ],
          }),
        )
      }
      if (url.includes('/reading/bookapi/search/suggest/v')) {
        return result(
          200,
          JSON.stringify({ code: 0, data: { query_result: ['重生', '重生之绝世仙帝'] } }),
        )
      }
      return result(404, '{}')
    }
    const http = mockIdentity(base)
    const loaded = await loadSearchPage(http, '重生', undefined, 1_766_000_000_000, SEARCH_TAB_COMIC)
    assert.equal(loaded.page.items[0].title, '漫剧结果')
    assert.equal(queryOf(calls[0].url).tab_type, SEARCH_TAB_COMIC)

    const suggestions = await loadSearchSuggestions(http, ' 重生 ', 1_766_000_000_000)
    assert.deepEqual(suggestions, ['重生', '重生之绝世仙帝'])
    const suggestCall = calls.find((call) => call.url.includes('/reading/bookapi/search/suggest/v'))
    assert.ok(suggestCall)
    assert.equal(new URL(suggestCall!.url).host, 'api5-normal-sinfonlinea.fqnovel.com')
    assert.equal(queryOf(suggestCall!.url).query, '重生')
    assert.ok(suggestCall!.headers['X-Medusa'])
  })

  console.log(`discovery-rank: ${passed} tests passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
