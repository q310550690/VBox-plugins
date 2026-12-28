// Offline tests for the related-based guest feed queue.
import assert from 'node:assert/strict'
import { installNodeHostCrypto } from './node-host-crypto'
import type { DouyinHttpRequest, DouyinHttpResponse, DouyinRequest } from '../src/services/http'

installNodeHostCrypto()

const { DouyinFeedSource } = await import('../src/services/feed')

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function rawAweme(id: string, desc: string) {
  return {
    aweme_id: id,
    desc,
    author: { sec_uid: 'sec', nickname: '作者', avatar_thumb: { url_list: ['https://p3.douyinpic.com/a.jpg'] } },
    video: {
      duration: 10000,
      width: 1080,
      height: 1920,
      play_addr: { uri: `uri-${id}`, url_list: [`https://www.iesdouyin.com/aweme/v1/playwm/?video_id=uri-${id}`] },
      cover: { url_list: ['https://p3.douyinpic.com/c.webp'] },
    },
    statistics: { digg_count: 1, comment_count: 0, share_count: 0, collect_count: 0 },
  }
}

function response(text: string): DouyinHttpResponse {
  return { status: 200, text, headers: {}, url: 'https://www.douyin.com/' }
}

async function main(): Promise<void> {
  console.log('feed')

  await test('相关推荐按 seed 链式取流并去重', async () => {
    const idA = '7000000000000000001'
    const idB = '7000000000000000002'
    const idC = '7000000000000000003'
    const seeds: string[] = []
    const request: DouyinRequest = async (input: DouyinHttpRequest) => {
      const url = new URL(input.url)
      const seed = url.searchParams.get('aweme_id') || ''
      seeds.push(seed)
      assert.ok(url.searchParams.get('a_bogus'), 'request must be signed')
      assert.ok(url.searchParams.get('msToken'), 'request must carry msToken')
      const list = seed === idA ? [rawAweme(idB, 'B'), rawAweme(idC, 'C')] : [rawAweme(idA, 'A'), rawAweme(idB, 'B')]
      return response(JSON.stringify({ status_code: 0, has_more: 1, aweme_list: list }))
    }
    const feed = new DouyinFeedSource(request)
    const first = await feed.next()
    assert.deepEqual(first.map((item) => item.id), [idA, idB])
    assert.deepEqual(seeds, ['1'])
    const second = await feed.next()
    assert.deepEqual(second.map((item) => item.id), [idC])
    assert.deepEqual(seeds, ['1', idA])
  })

  await test('接口业务错误向上抛出', async () => {
    const request: DouyinRequest = async () =>
      response(JSON.stringify({ status_code: 2483, status_msg: '请先登录' }))
    const feed = new DouyinFeedSource(request)
    await assert.rejects(() => feed.next(), /请先登录/)
  })

  await test('无效返回内容会报错而不是静默成功', async () => {
    const request: DouyinRequest = async () => response('<html>blocked</html>')
    const feed = new DouyinFeedSource(request)
    await assert.rejects(() => feed.next(), /风控验证页面/)
  })
}

await main()
