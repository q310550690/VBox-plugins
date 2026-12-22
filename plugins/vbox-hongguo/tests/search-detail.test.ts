// Offline tests for signed App search/detail requests, unsigned fallbacks and
// cursor handling. Uses the Node host-crypto provider and mock HttpFn.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Buffer } from 'node:buffer'

import { installNodeHostCrypto } from './node-host-crypto'
import { loadSearchPage, createSearchState, MAX_SEARCH_PAGES } from '../src/services/search'
import { loadVideoDetail } from '../src/services/detail'
import { friendlyServiceError } from '../src/services/app-response'
import { resetRecommendIdentity } from '../src/services/recommend'
import {
  RECOMMEND_UA,
  RECOMMEND_UNSIGNED_UA,
  signAppRequest,
  signRecommendation,
} from '../src/protocol/recommend-sign'
import type { HttpFn, HttpResult } from '../src/protocol/types'

installNodeHostCrypto()

const here = path.dirname(fileURLToPath(import.meta.url))
const searchText = fs.readFileSync(path.join(here, 'fixtures', 'api', 'search.json'), 'utf8')
const detailText = fs.readFileSync(path.join(here, 'fixtures', 'api', 'detail.json'), 'utf8')

const identity = {
  deviceID: '1234567890123456789',
  installID: '2234567890123456789',
  cdid: '11111111-2222-4333-8444-555555555555',
  egdi: 'egdi-test',
}

function result(status: number, body: string | Uint8Array): HttpResult {
  return {
    status,
    body: Buffer.from(body),
    headers: {},
    cookies: {},
    location: '',
  }
}

interface Recorded {
  method: string
  url: string
  headers: Record<string, string>
  body: string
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

let passed = 0
function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++
      console.log('  ok  ' + name)
    })
    .catch((error) => {
      console.error('FAIL  ' + name)
      throw error
    })
}

async function main(): Promise<void> {
  await test('signAppRequest signs GET and POST bodies with PureSign headers', () => {
    const stamp = 1_766_000_000_123
    const get = signAppRequest(
      'https://api5-normal-sinfonlinea.fqnovel.com/reading/bookapi/search/tab/v',
      identity,
      { query: '重生', tab_name: 'feed', offset: '0', passback: '', search_id: '' },
      '',
      stamp,
    )
    const q = queryOf(get.url)
    assert.equal(q.query, '重生')
    assert.equal(q.tab_name, 'feed')
    assert.equal(q.offset, '0')
    assert.equal(q.passback, undefined)
    assert.equal(q.search_id, undefined)
    assert.equal(q.device_id, identity.deviceID)
    assert.equal(q.iid, identity.installID)
    assert.equal(q.cdid, identity.cdid)
    assert.equal(q.klink_egdi, identity.egdi)
    assert.equal(q.version_code, '74332')
    assert.equal(q.version_name, '7.4.3.32')
    assert.equal(q.pv_player, '74332')
    assert.equal(get.headers['User-Agent'], RECOMMEND_UA)
    assert.equal(get.headers['Accept'], 'application/json; charset=utf-8,application/x-protobuf')
    assert.equal(get.headers['sdk-version'], '2')
    assert.equal(get.headers['x-xs-from-web'], '0')
    assert.equal(get.headers['Content-Type'], undefined)
    assert.equal(get.headers['X-SS-STUB'], undefined)
    for (const name of ['X-Gorgon', 'X-Khronos', 'X-Ladon', 'X-Argus', 'X-Helios', 'X-Medusa', 'X-SS-Req-Ticket']) {
      assert.ok(get.headers[name], `missing header ${name}`)
    }
    assert.equal(get.headers['X-Khronos'], String(Math.floor(stamp / 1000)))

    const body = JSON.stringify({ biz_param: { detail_page_version: 0 }, series_id: '123' })
    const post = signAppRequest(
      'https://api5-normal-sinfonlinea.fqnovel.com/novel/player/multi_video_detail/v1',
      identity,
      {},
      body,
      stamp,
    )
    assert.equal(post.headers['Content-Type'], 'application/json; charset=utf-8')
    assert.match(post.headers['X-SS-STUB'], /^[0-9A-F]{32}$/)
    assert.ok(post.headers['X-Gorgon'])
    assert.notEqual(post.headers['X-Medusa'], get.headers['X-Medusa'])
    // signRecommendation shares the same builder for GET requests with no body.
    const rec = signRecommendation(
      'https://api5-normal-sinfonlinea.fqnovel.com/reading/bookapi/bookmall/tab/v',
      identity,
      { tab_type: '16' },
      stamp,
    )
    assert.equal(rec.headers['Accept'], 'application/json; charset=utf-8,application/x-protobuf')
    assert.equal(queryOf(rec.url).tab_type, '16')
  })

  await test('loadSearchPage requests signed App search and stops on repeated cursor', async () => {
    resetRecommendIdentity()
    const calls: Recorded[] = []
    const http: HttpFn = async (method, url, headers = {}, body) => {
      calls.push({ method, url, headers: { ...headers }, body: body ? Buffer.from(body).toString('utf8') : '' })
      if (url.includes('/service/2/device_register/')) {
        return result(200, JSON.stringify({ device_id_str: identity.deviceID, install_id_str: identity.installID, klink_egdi: identity.egdi }))
      }
      if (url.includes('/service/2/app_alert_check/')) return result(200, '{}')
      if (url.includes('/reading/bookapi/search/tab/v')) return result(200, searchText)
      return result(404, '{}')
    }
    const first = await loadSearchPage(http, '  重生  ', undefined, 1_766_000_000_000)
    assert.equal(first.page.items.length, 2)
    assert.equal(first.page.items[0].id, '7719437243676363801')
    assert.equal(first.page.items[0].title, '重生后我成了首富')
    assert.equal(first.page.items[0].vid, '7698308076092279832')
    // The fixture repeats next_offset=10, so accumulation stops instead of looping.
    assert.equal(first.page.hasMore, false)
    assert.equal(first.page.nextOffset, 10)
    assert.equal(first.page.passback, 'pb-001')
    assert.equal(first.page.searchId, 'sid-001')
    assert.equal(first.state.unsigned, false)
    assert.equal(first.state.pageCount, 2)
    assert.equal(first.state.offset, 10)
    assert.equal(first.state.passback, 'pb-001')
    assert.equal(first.state.searchId, 'sid-001')

    const searchCalls = calls.filter((c) => c.url.includes('/reading/bookapi/search/tab/v'))
    assert.equal(searchCalls.length, 2)
    assert.equal(new URL(searchCalls[0].url).host, 'api5-normal-sinfonlinea.fqnovel.com')
    assert.ok(searchCalls[0].headers['X-Medusa'])
    assert.equal(searchCalls[0].headers['X-Gorgon'] !== undefined, true)
    const q1 = queryOf(searchCalls[0].url)
    assert.equal(q1.query, '重生')
    assert.equal(q1.tab_name, 'feed')
    assert.equal(q1.search_source, '1')
    assert.equal(q1.offset, '0')
    assert.equal(q1.count, '30')
    assert.equal(q1.use_correct, 'true')
    assert.equal(q1.search_id, undefined)
    const q2 = queryOf(searchCalls[1].url)
    assert.equal(q2.offset, '10')
    assert.equal(q2.count, '30')
    assert.equal(q2.passback, 'pb-001')
    assert.equal(q2.search_id, 'sid-001')

    const second = await loadSearchPage(http, '重生', first.state, 1_766_000_100_000)
    assert.equal(second.page.items.length, 0)
    assert.equal(second.page.hasMore, false)
    assert.equal(second.state.pageCount, 2)
    assert.equal(calls.filter((c) => c.url.includes('/reading/bookapi/search/tab/v')).length, 2)
  })

  await test('loadSearchPage falls back to unsigned web search on refusal or register failure', async () => {
    resetRecommendIdentity()
    const calls: Recorded[] = []
    const http: HttpFn = async (method, url, headers = {}) => {
      calls.push({ method, url, headers: { ...headers }, body: '' })
      if (url.includes('/service/2/device_register/')) {
        return result(200, JSON.stringify({ device_id_str: identity.deviceID, install_id_str: identity.installID }))
      }
      if (url.includes('/service/2/app_alert_check/')) return result(200, '{}')
      if (url.includes('api5-normal-sinfonlinea.fqnovel.com/reading/bookapi/search/tab/v')) {
        return result(200, JSON.stringify({ code: 110, message: 'refused' }))
      }
      if (url.includes('reading.snssdk.com/reading/bookapi/search/tab/v')) {
        return result(200, searchText)
      }
      return result(404, '{}')
    }
    const loaded = await loadSearchPage(http, '重生', undefined, 1_766_000_000_000)
    assert.equal(loaded.state.unsigned, true)
    assert.equal(loaded.page.items.length, 2)
    const unsignedCall = calls.find((c) => c.url.includes('reading.snssdk.com/reading/bookapi/search/tab/v'))
    assert.ok(unsignedCall)
    assert.equal(unsignedCall!.headers['User-Agent'], RECOMMEND_UNSIGNED_UA)
    assert.equal(unsignedCall!.headers['X-Medusa'], undefined)
    assert.equal(queryOf(unsignedCall!.url).query, '重生')
    // Next page keeps using the unsigned endpoint.
    await loadSearchPage(http, '重生', loaded.state, 1_766_000_100_000)
    const signedCalls = calls.filter((c) => c.url.includes('api5-normal-sinfonlinea.fqnovel.com/reading/bookapi/search/tab/v'))
    assert.equal(signedCalls.length, 1)

    resetRecommendIdentity()
    const calls2: Recorded[] = []
    const http2: HttpFn = async (method, url, headers = {}) => {
      calls2.push({ method, url, headers: { ...headers }, body: '' })
      if (url.includes('/service/2/device_register/')) throw new Error('register failed')
      if (url.includes('reading.snssdk.com/reading/bookapi/search/tab/v')) return result(200, searchText)
      return result(404, '{}')
    }
    const loaded2 = await loadSearchPage(http2, '重生')
    assert.equal(loaded2.state.unsigned, true)
    assert.equal(loaded2.page.items.length, 2)
    assert.ok(calls2.some((c) => c.url.includes('reading.snssdk.com')))
  })

  await test('loadSearchPage batches 30 unique items per page and carries overflow', async () => {
    resetRecommendIdentity()
    const calls: Recorded[] = []
    const makeBody = (start: number, count: number, nextOffset: number, hasMore: boolean) => {
      const data = Array.from({ length: count }, (_, index) => {
        const n = start + index
        const id = (9000000000000000000n + BigInt(n)).toString()
        return {
          book_id: id,
          search_high_light: { title: { text: `短剧${n}` } },
          video_detail: { series_title: `短剧${n}`, episode_cnt: 10 },
          video_data: { episode_cnt: 10, title: `短剧${n}`, vid: id, cover: '' },
        }
      })
      return JSON.stringify({
        code: 0,
        search_tabs: [
          {
            tab_name: 'feed',
            data,
            next_offset: nextOffset,
            passback: `pb-${nextOffset}`,
            search_id: 'sid-batch',
            has_more: hasMore,
          },
        ],
      })
    }
    const http: HttpFn = async (method, url, headers = {}, body) => {
      calls.push({
        method,
        url,
        headers: { ...headers },
        body: body ? Buffer.from(body).toString('utf8') : '',
      })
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
      if (url.includes('/reading/bookapi/search/tab/v')) {
        const offset = Number(queryOf(url).offset || '0')
        if (offset === 0) return result(200, makeBody(0, 6, 6, true))
        if (offset === 6) return result(200, makeBody(6, 29, 36, true))
        if (offset === 36) return result(200, makeBody(35, 30, 66, true))
        if (offset === 66) return result(200, makeBody(65, 5, 71, false))
      }
      return result(404, '{}')
    }

    const first = await loadSearchPage(http, '批量', undefined, 1_766_000_000_000)
    assert.equal(first.page.items.length, 30)
    assert.equal(first.page.items[0].title, '短剧0')
    assert.equal(first.page.items[29].title, '短剧29')
    assert.equal(first.page.hasMore, true)
    assert.equal(first.page.nextOffset, 36)
    assert.equal(first.state.pageCount, 2)
    assert.equal(first.state.offset, 36)
    assert.equal(first.state.pending.length, 5)
    assert.equal(first.state.pending[0].title, '短剧30')
    assert.equal(first.state.pending[4].title, '短剧34')
    const offsets1 = calls
      .filter((c) => c.url.includes('/reading/bookapi/search/tab/v'))
      .map((c) => queryOf(c.url).offset)
    assert.deepEqual(offsets1, ['0', '6'])

    calls.length = 0
    const second = await loadSearchPage(http, '批量', first.state, 1_766_000_100_000)
    assert.equal(second.page.items.length, 30)
    assert.equal(second.page.items[0].title, '短剧30')
    assert.equal(second.page.items[4].title, '短剧34')
    assert.equal(second.page.items[5].title, '短剧35')
    assert.equal(second.page.items[29].title, '短剧59')
    assert.equal(second.page.hasMore, true)
    assert.equal(second.page.nextOffset, 66)
    assert.equal(second.state.pageCount, 3)
    assert.equal(second.state.pending.length, 5)
    assert.equal(second.state.pending[0].title, '短剧60')
    const offsets2 = calls
      .filter((c) => c.url.includes('/reading/bookapi/search/tab/v'))
      .map((c) => queryOf(c.url).offset)
    assert.deepEqual(offsets2, ['36'])

    const third = await loadSearchPage(http, '批量', second.state, 1_766_000_200_000)
    assert.equal(third.page.items.length, 10)
    assert.equal(third.page.items[0].title, '短剧60')
    assert.equal(third.page.items[9].title, '短剧69')
    assert.equal(third.page.hasMore, false)
    assert.equal(third.state.pending.length, 0)
    assert.equal(third.state.apiHasMore, false)
  })

  await test('loadSearchPage validates queries and enforces page cap', async () => {
    const http: HttpFn = async () => result(200, searchText)
    await assert.rejects(() => loadSearchPage(http, '   '), /搜索关键词不能为空/)
    await assert.rejects(() => loadSearchPage(http, 'a'.repeat(201)), /搜索关键词过长/)
    const state = { ...createSearchState('x'), pageCount: MAX_SEARCH_PAGES }
    await assert.rejects(() => loadSearchPage(http, 'x', state), /已展示全部搜索结果/)
  })

  await test('loadVideoDetail posts a signed detail request and parses episodes', async () => {
    resetRecommendIdentity()
    const calls: Recorded[] = []
    const http: HttpFn = async (method, url, headers = {}, body) => {
      calls.push({
        method,
        url,
        headers: { ...headers },
        body: body ? Buffer.from(body).toString('utf8') : '',
      })
      if (url.includes('/service/2/device_register/')) {
        return result(200, JSON.stringify({ device_id_str: identity.deviceID, install_id_str: identity.installID, klink_egdi: identity.egdi }))
      }
      if (url.includes('/service/2/app_alert_check/')) return result(200, '{}')
      if (url.includes('/novel/player/multi_video_detail/v1')) return result(200, detailText)
      return result(404, '{}')
    }
    const loaded = await loadVideoDetail(http, '7719437243676363801', 1_766_000_000_000)
    assert.equal(loaded.unsigned, false)
    assert.equal(loaded.detail.series.id, '7719437243676363801')
    assert.equal(loaded.detail.series.title, '重生后我成了首富')
    assert.equal(loaded.detail.episodes.length, 2)
    assert.deepEqual(loaded.detail.episodes.map((e) => e.index), [1, 2])
    assert.equal(loaded.detail.episodes[0].vid, '7698308076092279832')
    assert.equal(loaded.detail.episodes[1].vid, '7698308076092279833')
    const call = calls.find((c) => c.url.includes('/novel/player/multi_video_detail/v1'))
    assert.ok(call)
    assert.equal(call!.method, 'POST')
    assert.equal(new URL(call!.url).host, 'api5-normal-sinfonlinea.fqnovel.com')
    assert.ok(call!.headers['X-Medusa'])
    assert.equal(call!.headers['X-SS-STUB'] !== undefined, true)
    assert.equal(call!.headers['Content-Type'], 'application/json; charset=utf-8')
    const body = JSON.parse(call!.body)
    assert.equal(body.series_id, '7719437243676363801')
    assert.equal(body.dr_scene, 'preload')
    assert.equal(body.biz_param.detail_page_version, 0)
    assert.equal(queryOf(call!.url).version_code, '74332')
    assert.equal(queryOf(call!.url).device_id, identity.deviceID)
  })

  await test('loadVideoDetail falls back to unsigned POST and validates ids', async () => {
    resetRecommendIdentity()
    const calls: Recorded[] = []
    const http: HttpFn = async (method, url, headers = {}, body) => {
      calls.push({ method, url, headers: { ...headers }, body: body ? Buffer.from(body).toString('utf8') : '' })
      if (url.includes('/service/2/device_register/')) {
        return result(200, JSON.stringify({ device_id_str: identity.deviceID, install_id_str: identity.installID }))
      }
      if (url.includes('/service/2/app_alert_check/')) return result(200, '{}')
      if (url.includes('/novel/player/multi_video_detail/v1')) {
        if (headers['X-Medusa']) return result(200, '')
        return result(200, detailText)
      }
      return result(404, '{}')
    }
    const loaded = await loadVideoDetail(http, '7719437243676363801')
    assert.equal(loaded.unsigned, true)
    assert.equal(loaded.detail.episodes.length, 2)
    const detailCalls = calls.filter((c) => c.url.includes('/novel/player/multi_video_detail/v1'))
    assert.equal(detailCalls.length, 2)
    const unsigned = detailCalls[1]
    assert.equal(unsigned.method, 'POST')
    assert.equal(unsigned.headers['X-Medusa'], undefined)
    assert.equal(unsigned.headers['User-Agent'], RECOMMEND_UNSIGNED_UA)
    assert.equal(unsigned.headers['Content-Type'], 'application/json; charset=utf-8')
    assert.ok(JSON.parse(unsigned.body).series_id)

    await assert.rejects(() => loadVideoDetail(http, 'not-a-number'), /剧集编号无效/)
  })

  await test('friendlyServiceError maps host, empty and HTTP failures', () => {
    assert.match(friendlyServiceError({ code: 'E_PERMISSION_DENIED' }, 'x'), /权限/)
    assert.match(friendlyServiceError({ code: 'E_NOT_ALLOWED' }, 'x'), /白名单/)
    assert.match(friendlyServiceError({ code: 'UPSTREAM_TIMEOUT' }, 'x'), /超时/)
    assert.match(friendlyServiceError({ empty: true }, 'x'), /空响应/)
    assert.match(friendlyServiceError({ httpStatus: 502 }, 'x'), /HTTP 502/)
    assert.match(friendlyServiceError(new Error('other'), '默认失败'), /other/)
  })

  console.log(`search-detail: ${passed} tests passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
