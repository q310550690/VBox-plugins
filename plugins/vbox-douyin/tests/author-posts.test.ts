// Offline tests for signed author posts (web post list + websign helper).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { installNodeHostCrypto } from './node-host-crypto'

installNodeHostCrypto()

const { parseAuthorPostsResponse, parseMusicAwemeResponse } = await import('../src/api/normalize')
const { loadUserPosts } = await import('../src/services/users')
const { loadMusicAwemes } = await import('../src/services/music')
const {
  WEBSIGN_SALT,
  resetWebTraceHostCache,
  signWebsignQuery,
  websignEncode,
} = await import('../src/services/websign')
type DouyinRequest = import('../src/services/http').DouyinRequest
type DouyinHttpRequest = import('../src/services/http').DouyinHttpRequest
type DouyinHttpResponse = import('../src/services/http').DouyinHttpResponse

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function rawPost(id: string) {
  return {
    aweme_id: id,
    desc: `post-${id}`,
    create_time: 1798316919,
    author: {
      sec_uid: 'MS4wLjABAAAA-author',
      uid: '7',
      nickname: 'Author',
      unique_id: 'author',
      avatar_thumb: { url_list: ['https://p3.douyinpic.com/a.jpeg'] },
    },
    video: {
      duration: 15000,
      width: 1080,
      height: 1920,
      cover: { url_list: [`https://p3.douyinpic.com/cover-${id}.webp`] },
      bit_rate: [
        {
          is_h265: 0,
          bit_rate: 900000,
          play_addr: {
            width: 1080,
            height: 1920,
            url_list: [`https://aweme.snssdk.com/aweme/v1/playwm/?video_id=uri-${id}`],
          },
        },
      ],
      play_addr: {
        uri: `uri-${id}`,
        url_list: [`https://aweme.snssdk.com/aweme/v1/playwm/?video_id=uri-${id}`],
      },
    },
    statistics: { digg_count: 12, comment_count: 3, share_count: 1, collect_count: 4 },
  }
}

function jsonResponse(body: unknown, headers: Record<string, string> = {}): DouyinHttpResponse {
  return {
    status: 200,
    text: typeof body === 'string' ? body : JSON.stringify(body),
    headers,
    url: 'https://www.douyin.com/',
  }
}

async function main(): Promise<void> {
  console.log('author posts / websign')

  await test('websignEncode matches encodeURIComponent plus webSign escapes', () => {
    assert.equal(websignEncode('hello world'), 'hello%20world')
    assert.equal(websignEncode("a!b'c(d)e*f"), 'a%21b%27c%28d%29e%2Af')
    assert.equal(websignEncode('a+b/c='), 'a%2Bb%2Fc%3D')
  })

  await test('signWebsignQuery appends uifid/timestamp and computes md5', () => {
    const pairs: Array<[string, string]> = [
      ['a', '1'],
      ['a_bogus', 'g+/='],
    ]
    const result = signWebsignQuery(pairs, 'visitor-1', { timestampSec: 1700000000 })
    const expectedSigned = `a=1&a_bogus=g%2B%2F%3D&uifid=visitor-1&timestamp=1700000000`
    const expectedSig = createHash('md5')
      .update(`visitor-1_1700000000_${WEBSIGN_SALT}_${expectedSigned}`)
      .digest('hex')
    assert.equal(result.timestamp, '1700000000')
    assert.equal(result.signature, expectedSig)
    assert.equal(
      result.query,
      `${expectedSigned}&x-secsdk-web-signature=${expectedSig}`,
    )
  })

  await test('parseAuthorPostsResponse normalizes posts and cursor', () => {
    const parsed = parseAuthorPostsResponse({
      status_code: 0,
      has_more: true,
      max_cursor: 1782122640000,
      aweme_list: [rawPost('7000000000000000001'), rawPost('7000000000000000001')],
    })
    assert.equal(parsed.statusCode, 0)
    assert.equal(parsed.page.items.length, 1)
    assert.equal(parsed.page.items[0].id, '7000000000000000001')
    assert.equal(parsed.page.items[0].source, 'post')
    assert.equal(parsed.page.items[0].streams[0].url.includes('uri-7000000000000000001'), true)
    assert.equal(parsed.page.cursor, 1782122640000)
    assert.equal(parsed.page.hasMore, true)
    assert.equal(parsed.page.restricted, false)
  })

  await test('parseAuthorPostsResponse treats bare status 0 as restricted end', () => {
    const parsed = parseAuthorPostsResponse({ status_code: 0 })
    assert.equal(parsed.statusCode, 0)
    assert.equal(parsed.page.items.length, 0)
    assert.equal(parsed.page.hasMore, false)
    assert.equal(parsed.page.restricted, true)
  })

  await test('loadUserPosts bootstraps ttwid and signs web post request', async () => {
    resetWebTraceHostCache()
    const calls: DouyinHttpRequest[] = []
    const request: DouyinRequest = async (req) => {
      calls.push(req)
      if (req.url.endsWith('/ttwid/register')) {
        return jsonResponse({ status_code: 0 }, { 'x-tt-trace-host': 'trace-abc' })
      }
      if (req.url.includes('/aweme/v1/web/aweme/post/')) {
        return jsonResponse(
          {
            status_code: 0,
            has_more: 1,
            max_cursor: 1782122640000,
            aweme_list: [rawPost('7000000000000000001')],
          },
          { 'x-tt-trace-host': 'trace-next' },
        )
      }
      throw new Error(`unexpected ${req.url}`)
    }
    const page = await loadUserPosts(request, 'MS4wLjABAAAA-author', 0, 20)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].method, 'POST')
    assert.equal(calls[0].url, 'https://www.douyin.com/ttwid/register')
    assert.equal(calls[0].body, JSON.stringify({ aid: 6383, service: 'www.douyin.com' }))
    const post = calls[1]
    assert.equal(post.method, 'GET')
    assert.ok(post.url.startsWith('https://www.douyin.com/aweme/v1/web/aweme/post/?'))
    const headerNames = Object.keys(post.headers || {}).map((name) => name.toLowerCase())
    assert.equal(headerNames.includes('cookie'), false)
    assert.equal(post.headers?.uifid, 'trace-abc')
    const ts = post.headers?.['x-secsdk-web-expire'] || ''
    const sig = post.headers?.['x-secsdk-web-signature'] || ''
    assert.match(ts, /^\d{10}$/)
    assert.match(sig, /^[0-9a-f]{32}$/)
    const urlQuery = String(post.url.split('?')[1] || '')
    const marker = `&x-secsdk-web-signature=${sig}`
    assert.equal(urlQuery.endsWith(marker), true)
    const signedQuery = urlQuery.slice(0, -marker.length)
    assert.equal(signedQuery.endsWith(`&timestamp=${ts}`), true)
    assert.equal(
      sig,
      createHash('md5').update(`trace-abc_${ts}_${WEBSIGN_SALT}_${signedQuery}`).digest('hex'),
    )
    assert.equal(page.items.length, 1)
    assert.equal(page.items[0].id, '7000000000000000001')
    assert.equal(page.cursor, 1782122640000)
    assert.equal(page.hasMore, true)
    assert.equal(page.restricted, false)
  })

  await test('loadUserPosts surfaces restricted later pages honestly', async () => {
    resetWebTraceHostCache()
    const request: DouyinRequest = async (req) => {
      if (req.url.endsWith('/ttwid/register')) {
        return jsonResponse({ status_code: 0 }, { 'x-tt-trace-host': 'trace-abc' })
      }
      return jsonResponse({ status_code: 0 })
    }
    const page = await loadUserPosts(request, 'MS4wLjABAAAA-author', 1782122640000, 20)
    assert.equal(page.items.length, 0)
    assert.equal(page.hasMore, false)
    assert.equal(page.restricted, true)
  })

  await test('parseMusicAwemeResponse parses offset cursor pages and restricted bodies', () => {
    const parsed = parseMusicAwemeResponse({
      status_code: 0,
      has_more: 1,
      cursor: 13,
      aweme_list: [rawPost('7000000000000000001'), rawPost('7000000000000000002')],
    })
    assert.equal(parsed.statusCode, 0)
    assert.equal(parsed.page.items.length, 2)
    assert.equal(parsed.page.cursor, 13)
    assert.equal(parsed.page.hasMore, true)
    assert.equal(parsed.page.restricted, false)
    const restricted = parseMusicAwemeResponse({ status_code: 0 })
    assert.equal(restricted.page.items.length, 0)
    assert.equal(restricted.page.hasMore, false)
    assert.equal(restricted.page.restricted, true)
  })

  await test('loadMusicAwemes signs music/aweme request with trace token', async () => {
    resetWebTraceHostCache()
    const calls: DouyinHttpRequest[] = []
    const request: DouyinRequest = async (req) => {
      calls.push(req)
      if (req.url.endsWith('/ttwid/register')) {
        return jsonResponse({ status_code: 0 }, { 'x-tt-trace-host': 'trace-music' })
      }
      if (req.url.includes('/aweme/v1/web/music/aweme/')) {
        return jsonResponse({
          status_code: 0,
          has_more: 1,
          cursor: 13,
          aweme_list: [rawPost('7000000000000000001')],
        })
      }
      throw new Error(`unexpected ${req.url}`)
    }
    const page = await loadMusicAwemes(request, '7400000000000000001', 0, 20)
    assert.equal(calls.length, 2)
    const music = calls[1]
    assert.equal(music.headers?.uifid, 'trace-music')
    assert.match(String(music.url), /music_id=7400000000000000001/)
    assert.match(String(music.url), /cursor=0/)
    assert.match(String(music.url), /x-secsdk-web-signature=[0-9a-f]{32}/)
    assert.equal(page.items.length, 1)
    assert.equal(page.cursor, 13)
    assert.equal(page.hasMore, true)
    assert.equal(page.restricted, false)
  })

  await test('loadUserPosts retries once with a fresh trace token on 403', async () => {
    resetWebTraceHostCache()
    let registerCount = 0
    let postCount = 0
    const request: DouyinRequest = async (req) => {
      if (req.url.endsWith('/ttwid/register')) {
        registerCount += 1
        return jsonResponse(
          { status_code: 0 },
          { 'x-tt-trace-host': registerCount === 1 ? 'trace-1' : 'trace-2' },
        )
      }
      postCount += 1
      if (postCount === 1) {
        return {
          status: 403,
          text: 'Blocked by ArgusSecurityPlugin Uifid Not Found',
          headers: {},
          url: req.url,
        }
      }
      assert.equal(req.headers?.uifid, 'trace-2')
      return jsonResponse({
        status_code: 0,
        has_more: 0,
        max_cursor: 0,
        aweme_list: [rawPost('7000000000000000001')],
      })
    }
    const page = await loadUserPosts(request, 'MS4wLjABAAAA-author', 0, 20)
    assert.equal(registerCount, 2)
    assert.equal(postCount, 2)
    assert.equal(page.items.length, 1)
  })
}

await main()
