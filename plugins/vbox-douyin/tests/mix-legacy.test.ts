// Offline tests for public legacy endpoints: comments, mixes and author info.
import assert from 'node:assert/strict'
import type {
  DouyinHttpRequest,
  DouyinHttpResponse,
  DouyinRequest,
} from '../src/services/http'
import {
  parseMixAwemeResponse,
  parseMixDetailResponse,
} from '../src/api/normalize'
import { loadComments } from '../src/services/comments'
import { loadMixAweme, loadMixDetail } from '../src/services/mix'
import { loadUserProfile } from '../src/services/users'

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function response(body: unknown): DouyinHttpResponse {
  return {
    status: 200,
    text: typeof body === 'string' ? body : JSON.stringify(body),
    headers: {},
    url: 'https://www.iesdouyin.com/',
  }
}

function rawAweme(id: string, mixId: string, mixName: string) {
  return {
    aweme_id: id,
    desc: `desc-${id}`,
    create_time: 1798316919,
    author: {
      sec_uid: 'MS4wLjABAAAA-author',
      uid: '7',
      nickname: 'Author',
      unique_id: 'author',
      avatar_thumb: { url_list: ['https://p3.douyinpic.com/a.jpeg'] },
    },
    video: {
      duration: 12000,
      width: 1080,
      height: 1920,
      cover: { url_list: [`https://p3.douyinpic.com/cover-${id}.webp`] },
      play_addr: {
        uri: `uri-${id}`,
        url_list: [`https://aweme.snssdk.com/aweme/v1/playwm/?video_id=uri-${id}`],
      },
    },
    statistics: { digg_count: 5, comment_count: 8, share_count: 1, collect_count: 2 },
    mix_info: {
      mix_id: mixId,
      mix_name: mixName,
      cover_url: { url_list: ['https://p3.douyinpic.com/mix.jpeg'] },
      statis: { updated_to_episode: 24 },
    },
    share_url: `https://www.iesdouyin.com/share/video/${id}/`,
  }
}

async function main(): Promise<void> {
  console.log('mix / legacy')

  await test('mix detail parsing exposes cover/desc/stats/author', () => {
    const parsed = parseMixDetailResponse({
      status_code: 0,
      mix_info: {
        mix_id: '7165525999247951879',
        mix_name: 'Travel',
        desc: 'trip memories',
        cover_url: { url_list: ['https://p3.douyinpic.com/mix.jpeg'] },
        statis: { play_vv: 1000, collect_vv: 20, updated_to_episode: 24 },
        author: {
          sec_uid: 'MS4wLjABAAAA-author',
          uid: '7',
          nickname: 'Author',
          unique_id: 'author',
          avatar_thumb: { url_list: ['https://p3.douyinpic.com/a.jpeg'] },
          follower_count: 0,
          mplatform_followers_count: 58000,
          total_favorited: '843749',
          following_count: 20,
          aweme_count: 99,
          custom_verify: 'Verified',
        },
      },
    })
    assert.ok(parsed.detail)
    assert.equal(parsed.detail.mix.id, '7165525999247951879')
    assert.equal(parsed.detail.mix.name, 'Travel')
    assert.equal(parsed.detail.mix.desc, 'trip memories')
    assert.equal(parsed.detail.mix.cover, 'https://p3.douyinpic.com/mix.jpeg')
    assert.equal(parsed.detail.mix.episodeCount, 24)
    assert.equal(parsed.detail.playCount, 1000)
    assert.equal(parsed.detail.collectCount, 20)
    assert.equal(parsed.detail.updatedEpisode, 24)
    assert.equal(parsed.detail.author?.nickname, 'Author')
    assert.equal(parsed.detail.author?.followerCount, 58000)
    assert.equal(parsed.detail.author?.totalFavorited, 843749)
    assert.equal(parsed.detail.author?.followingCount, 20)
    assert.equal(parsed.detail.author?.verify, 'Verified')
    assert.equal(parseMixDetailResponse({ status_code: 0 }).detail, null)
  })

  await test('mix aweme page sorts by episode map and parses cursor', () => {
    const mixId = '7165525999247951879'
    const parsed = parseMixAwemeResponse({
      status_code: 0,
      cursor: 15,
      has_more: 1,
      item_id_to_episode: JSON.stringify({
        '7000000000000000002': 2,
        '7000000000000000001': 1,
      }),
      aweme_list: [
        rawAweme('7000000000000000002', mixId, 'Travel'),
        rawAweme('7000000000000000001', mixId, 'Travel'),
      ],
    })
    assert.equal(parsed.statusCode, 0)
    assert.equal(parsed.page.cursor, 15)
    assert.equal(parsed.page.hasMore, true)
    assert.deepEqual(
      parsed.page.items.map((item) => [item.id, item.episodeInMix]),
      [
        ['7000000000000000001', 1],
        ['7000000000000000002', 2],
      ],
    )
    assert.equal(parsed.page.items[0].mix?.id, mixId)
    assert.equal(parsed.page.items[0].mix?.cover, 'https://p3.douyinpic.com/mix.jpeg')
    assert.equal(parsed.page.items[0].shareUrl, 'https://www.iesdouyin.com/share/video/7000000000000000001/')
  })

  await test('loadMixDetail / loadMixAweme use public legacy endpoints', async () => {
    const mixId = '7165525999247951879'
    const urls: URL[] = []
    const request: DouyinRequest = async (input: DouyinHttpRequest) => {
      const url = new URL(input.url)
      urls.push(url)
      if (url.pathname === '/aweme/v1/mix/detail/') {
        return response({
          status_code: 0,
          mix_info: {
            mix_id: mixId,
            mix_name: 'Travel',
            cover_url: { url_list: ['https://p3.douyinpic.com/mix.jpeg'] },
            statis: { updated_to_episode: 24, play_vv: 9, collect_vv: 3 },
          },
        })
      }
      return response({
        status_code: 0,
        cursor: 15,
        has_more: 1,
        item_id_to_episode: JSON.stringify({ '7000000000000000001': 1 }),
        aweme_list: [rawAweme('7000000000000000001', mixId, 'Travel')],
      })
    }
    const detail = await loadMixDetail(request, mixId)
    assert.equal(detail.mix.name, 'Travel')
    const page = await loadMixAweme(request, mixId, 0)
    assert.equal(page.items.length, 1)
    assert.equal(page.items[0].episodeInMix, 1)
    assert.equal(urls.length, 2)
    assert.equal(urls[0].hostname, 'www.iesdouyin.com')
    assert.equal(urls[0].pathname, '/aweme/v1/mix/detail/')
    assert.equal(urls[0].searchParams.get('mix_id'), mixId)
    assert.equal(urls[0].searchParams.get('aid'), '1128')
    assert.equal(urls[1].pathname, '/aweme/v1/mix/aweme/')
    assert.equal(urls[1].searchParams.get('cursor'), '0')
    assert.equal(urls[1].searchParams.get('device_type'), '')
    assert.ok(urls[1].searchParams.get('device_platform'))
  })

  await test('legacy comment list works without login and keeps author identity', async () => {
    let requested: URL | null = null
    const request: DouyinRequest = async (input: DouyinHttpRequest) => {
      requested = new URL(input.url)
      return response({
        status_code: { StatusCode: 0, StatusMsg: '' },
        comments: [
          {
            cid: 'c1',
            text: 'nice video',
            createTime: 1798316919,
            digg_count: 12,
            reply_comment_total: 3,
            ip_label: 'CN',
            user: {
              sec_uid: 'MS4wLjABAAAA-user',
              uid: '42',
              unique_id: 'tester',
              nickname: 'User',
              avatar_thumb: { url_list: ['https://p3.douyinpic.com/avatar.jpeg'] },
            },
          },
        ],
      })
    }
    const result = await loadComments(request, '7403690001923329315')
    assert.equal(result.restricted, false)
    assert.equal(result.page.items.length, 1)
    const comment = result.page.items[0]
    assert.equal(comment.text, 'nice video')
    assert.equal(comment.createdAt, 1798316919)
    assert.equal(comment.authorName, 'User')
    assert.equal(comment.authorSecUid, 'MS4wLjABAAAA-user')
    assert.equal(comment.authorUid, '42')
    assert.equal(comment.authorUniqueId, 'tester')
    assert.equal(comment.likes, 12)
    assert.equal(comment.replyCount, 3)
    assert.equal(comment.ipLabel, 'CN')
    assert.equal(result.page.hasMore, false)
    assert.ok(requested)
    assert.equal(requested.pathname, '/web/api/v2/comment/list/')
    assert.equal(requested.searchParams.get('aweme_id'), '7403690001923329315')
    assert.equal(requested.searchParams.get('aid'), '1128')
  })

  await test('legacy comment status error is surfaced', async () => {
    const request: DouyinRequest = async () =>
      response({
        status_code: { StatusCode: 1, StatusMsg: 'Url does not match' },
        comments: [],
      })
    await assert.rejects(() => loadComments(request, '7403690001923329315'), /Url does not match/)
  })

  await test('legacy user info parses profile stats', async () => {
    let requested: URL | null = null
    const request: DouyinRequest = async (input: DouyinHttpRequest) => {
      requested = new URL(input.url)
      return response({
        status_code: 0,
        user_info: {
          sec_uid: 'MS4wLjABAAAA-author',
          uid: '7',
          nickname: 'Author',
          unique_id: 'author',
          signature: 'hello',
          avatar_thumb: { url_list: ['https://p3.douyinpic.com/a.jpeg'] },
          mplatform_followers_count: 58000,
          total_favorited: '843749',
          following_count: 20,
          aweme_count: 99,
          custom_verify: '',
          enterprise_verify_reason: '',
        },
      })
    }
    const profile = await loadUserProfile(request, 'MS4wLjABAAAA-author')
    assert.equal(profile.nickname, 'Author')
    assert.equal(profile.uniqueId, 'author')
    assert.equal(profile.followerCount, 58000)
    assert.equal(profile.totalFavorited, 843749)
    assert.equal(profile.followingCount, 20)
    assert.equal(profile.awemeCount, 99)
    assert.ok(requested)
    assert.equal(requested.pathname, '/web/api/v2/user/info/')
    assert.equal(requested.searchParams.get('sec_uid'), 'MS4wLjABAAAA-author')
    assert.equal(requested.searchParams.get('aid'), '1128')
  })
}

await main()
