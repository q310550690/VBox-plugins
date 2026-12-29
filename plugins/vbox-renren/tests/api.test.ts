// SPDX-License-Identifier: GPL-3.0-only
// Offline tests for JSON normalization and high-level service composition.
import assert from 'node:assert/strict'
import { createCipheriv } from 'node:crypto'
import { nodeHostCrypto } from './node-host-crypto.ts'
import { Buffer } from '../src/protocol/crypto.ts'
import { setHostCrypto } from '../src/protocol/host-crypto.ts'
import { RenrenClient } from '../src/protocol/client.ts'
import { RenrenService } from '../src/services/rr.ts'
import {
  normalizeCommentPage,
  normalizeDrama,
  normalizeDramaPage,
  normalizeFilterPanel,
  normalizeHomePage,
  normalizeHotSearch,
  normalizeRankHome,
  normalizeRecommendFlow,
  normalizeResolvePlay,
  normalizeSearch,
  normalizeSuggest,
  parseDanmakuJSON,
} from '../src/api/normalize.ts'
import type { HttpFn, HttpResult } from '../src/protocol/types.ts'

setHostCrypto(nodeHostCrypto)

const dramaA = {
  dramaId: '12345678901234567890',
  title: '<em>终极名单</em>',
  coverUrl: 'http://img.bwcgee.cn/a.jpg',
  dramaType: 'TV',
  year: 2025,
  score: '9.1',
  episodeTotal: '24',
  specialTagList: ['悬疑', '美剧'],
}

// 1. exact large IDs, HTML stripping and image normalization
{
  const d = normalizeDrama(dramaA)
  assert.equal(d.id, '12345678901234567890')
  assert.equal(d.title, '终极名单')
  assert.equal(d.coverUrl, 'https://img.bwcgee.cn/a.jpg')
  assert.equal(d.episodeTotal, 24)
  assert.deepEqual(d.tags, ['悬疑', '美剧'])
}

// 2. home page banners + shelves + info flow
{
  const home = normalizeHomePage({
    bannerTop: [
      {
        id: '1',
        name: '热播推荐',
        webImgUrl: 'http://img.bwcgee.cn/banner.jpg',
        redirectUrl: 'https://mh.yichengwlkj.com/detail?dramaId=888',
      },
    ],
    sections: [
      {
        id: 's1',
        name: '今日热播',
        sectionType: 'SECTION',
        sectionContents: [{ series: [dramaA] }, dramaA],
      },
      { id: 'flow1', name: '猜你喜欢', sectionType: 'INFO_FLOW' },
    ],
    isEnd: false,
  })
  assert.equal(home.banners.length, 1)
  assert.equal(home.banners[0].dramaId, '888')
  assert.equal(home.sections.length, 1)
  assert.equal(home.sections[0].items.length, 1)
  assert.equal(home.flow?.componentId, 'flow1')
  assert.equal(home.hasMore, true)
}

// 3. recommend flow
{
  const flow = normalizeRecommendFlow({
    content: [
      { recommendType: 'DRAMA', recommendContent: dramaA },
      { recommendType: 'BANNER', recommendContent: dramaA },
    ],
    nextPosition: 20,
    end: false,
  }, 0)
  assert.equal(flow.items.length, 1)
  assert.equal(flow.next, 20)
  assert.equal(flow.hasMore, true)
}

// 4. filter panel / rank / hot search / suggest / search
assert.equal(normalizeFilterPanel([{ filterType: 'area', dramaFilterItemList: [{ displayName: '美国', value: 'US' }] }])[0].name, '地区')
assert.equal(normalizeRankHome({ containerList: [{ id: 1, name: '热播榜', topList: [{ id: 7, name: '美剧', type: 'TV' }] }] })[0].boards[0].id, '7')
assert.equal(normalizeHotSearch({ content: [{ dramaId: '1', title: '<b>搜索热词</b>' }] })[0].title, '搜索热词')
assert.deepEqual(normalizeSuggest({ searchTips: [{ title: '终极名单' }, { title: '' }] }), ['终极名单'])
{
  const page = normalizeSearch({ searchDramaList: [{ ...dramaA, search_after: 'cur-1' }] }, 20)
  assert.equal(page.items.length, 1)
  assert.equal(page.nextCursor, 'cur-1')
  assert.equal(page.hasMore, false)
}

// 5. drama page + initial play + guest 5-minute preview
{
  const newSign = 'XXXX0123456789abcdef0123456789abcdef'
  const key = Buffer.from(newSign.slice(4, 20), 'utf8')
  const iv = Buffer.from('b1da7878016e4e2b', 'utf8')
  const enc = (url: string): string => {
    const c = createCipheriv('aes-128-cbc', key, iv)
    return Buffer.concat([c.update(Buffer.from(url, 'utf8')), c.final()]).toString('base64')
  }
  const raw = {
    dramaInfo: dramaA,
    authorityInfo: { playRestricted: 0, commentRestricted: false },
    episodeList: [{ id: 'e1', sid: 's1', episodeNo: 1, title: '第1集' }],
    fiveMinutePlayInfo: {
      fiveMinutePlayUrl: enc('https://vod.example.com/preview.m3u8'),
      currentQuality: 'HD',
      startingLength: 5000,
      duration: 300,
    },
    sortedItems: [{ qualityCode: 'HD', qualityDescription: '高清', canPlay: true }],
    newSign,
  }
  const detail = normalizeDramaPage(raw, '12345678901234567890', 1_700_000_000_000, { Referer: 'https://mh.yichengwlkj.com/' })
  assert.equal(detail.episodes.length, 1)
  assert.equal(detail.initialPlay?.fiveMinutePreview, true)
  assert.equal(detail.initialPlay?.url, 'https://vod.example.com/preview.m3u8')
  assert.equal(detail.initialPlay?.qualityDesc, '高清')

  const resolved = normalizeResolvePlay(
    { m3u8: { url: enc('https://vod.example.com/ep2.m3u8'), currentQuality: 'AI4K', mainDuration: 2700, episodeSid: 's2' }, newSign },
    '12345678901234567890',
    's2',
    1_700_000_000_000,
    {},
  )
  assert.equal(resolved.url, 'https://vod.example.com/ep2.m3u8')
  assert.equal(resolved.episodeSid, 's2')
}

// 6. comments and danmaku
{
  const cp = normalizeCommentPage({
    content: [{ id: 'c1', authorName: '影迷', content: '好看', likeCount: '12', createTime: 1700000000, replies: [{ id: 'r1', content: '同意' }] }],
    total: 1,
    end: true,
  }, 1, 20)
  assert.equal(cp.items[0].likes, 12)
  assert.equal(cp.items[0].replies[0].content, '同意')
  assert.equal(cp.hasMore, false)

  const dm = parseDanmakuJSON(JSON.stringify([
    { d: '前方高能', p: '12.5,1,25,16777215,1700000000,0,author1,dm1,0,,3' },
    { d: '', p: '1,1,25' },
  ]))
  assert.equal(dm.length, 1)
  assert.equal(dm[0].offsetMs, 12500)
  assert.equal(dm[0].likes, 3)
  assert.equal(dm[0].color, 0xffffff)
}

// 7. service composition over injected transport
{
  const seen: string[] = []
  const http: HttpFn = async (_method, url): Promise<HttpResult> => {
    seen.push(url)
    if (url.includes('/m-station/app/category')) {
      return { status: 200, headers: {}, data: Buffer.from('{"code":"0000","data":[{"id":"1","name":"精选","target":"CHANNEL_INDEX"}]}') }
    }
    if (url.includes('/m-station/drama/drama_filter_search')) {
      return { status: 200, headers: {}, data: Buffer.from('{"code":"0000","recordsTotal":1,"data":[{"dramaId":"9","title":"片库剧"}]}') }
    }
    if (url.includes('/m-station/comment/list')) {
      return { status: 200, headers: {}, data: Buffer.from('{"code":"0000","data":{"content":[],"end":true}}') }
    }
    return { status: 200, headers: {}, data: Buffer.from('{"code":"0000","data":[]}') }
  }
  const service = new RenrenService(new RenrenClient(http, { deviceId: 'TEST-DEVICE' }))
  const channels = await service.categories()
  assert.equal(channels[0].name, '精选')
  const filtered = await service.filterSearch({ area: 'US', page: 1 })
  assert.equal(filtered.items[0].title, '片库剧')
  assert.equal(filtered.total, 1)
  const comments = await service.comments('9')
  assert.equal(comments.hasMore, false)
  assert.equal(seen.some((u) => u.includes('x-ca-sign')), false)
}

console.log('api tests passed')
