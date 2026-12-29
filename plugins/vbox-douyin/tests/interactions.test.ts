// Offline tests for signed write requests (digg/collect/follow/comment).
import assert from 'node:assert/strict'
import { installNodeHostCrypto } from './node-host-crypto'
import type { DouyinHttpRequest, DouyinHttpResponse, DouyinRequest } from '../src/services/http'

installNodeHostCrypto()

const { DouyinError } = await import('../src/services/http')
const {
  loadCommentReplies,
  publishAwemeComment,
  setAuthorFollow,
  setAwemeCollect,
  setAwemeDigg,
} = await import('../src/services/interactions')

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

function mockRequest(
  json: Record<string, unknown>,
  captured: DouyinHttpRequest[] = [],
  status = 200,
): DouyinRequest {
  return async (input) => {
    captured.push(input)
    const response: DouyinHttpResponse = {
      status,
      text: JSON.stringify(json),
      headers: {},
      url: input.url,
    }
    return response
  }
}

async function main(): Promise<void> {
  console.log('interactions')

  await test('点赞 / 收藏使用签名 POST 表单并携带业务参数', async () => {
    const captured: DouyinHttpRequest[] = []
    const request = mockRequest({ status_code: 0 }, captured)
    await setAwemeDigg(request, '7000000000000000001', true)
    await setAwemeCollect(request, '7000000000000000001', false)
    assert.equal(captured.length, 2)
    assert.equal(captured[0].method, 'POST')
    assert.match(captured[0].url, /a_bogus=/)
    assert.match(captured[0].url, /msToken=/)
    assert.equal(captured[0].headers?.['Content-Type'], 'application/x-www-form-urlencoded')
    assert.match(captured[0].body || '', /aweme_id=7000000000000000001/)
    assert.match(captured[0].body || '', /type=1/)
    assert.match(captured[1].body || '', /action=0/)
  })

  await test('关注 / 发布评论 / 评论点赞请求参数正确', async () => {
    const captured: DouyinHttpRequest[] = []
    const request = mockRequest(
      {
        status_code: 0,
        comment: {
          cid: '123456789',
          text: '测试评论',
          digg_count: 2,
          user: { nickname: '作者', uid: '99', sec_uid: 'MS4w' },
        },
      },
      captured,
    )
    await setAuthorFollow(request, { uid: '99', secUid: 'MS4w' }, true)
    assert.match(captured[0].body || '', /user_id=99/)
    assert.match(captured[0].body || '', /type=1/)
    const comment = await publishAwemeComment(request, '7000000000000000001', '测试评论')
    assert.equal(comment?.id, '123456789')
    assert.equal(comment?.text, '测试评论')
    assert.equal(comment?.authorUid, '99')
    assert.match(captured[1].body || '', /text=/)
    await publishAwemeComment(request, '7000000000000000001', '回复一级评论', '111111')
    const topReply = captured[2].body || ''
    assert.match(topReply, /reply_id=111111/)
    assert.doesNotMatch(topReply, /reply_to_reply_id=/)
    await publishAwemeComment(request, '7000000000000000001', '回复楼中楼', '111111', '222222')
    const nestedReply = captured[3].body || ''
    assert.match(nestedReply, /reply_id=111111/)
    assert.match(nestedReply, /reply_to_reply_id=222222/)
    const before = captured.length
    await import('../src/services/interactions').then((mod) =>
      mod.setCommentDigg(request, '7000000000000000001', '123456789', true),
    )
    assert.equal(captured.length, before + 1)
    assert.match(captured[before].body || '', /comment_id=123456789/)
    assert.match(captured[before].body || '', /type=1/)
  })

  await test('评论回复与业务错误识别', async () => {
    const request = mockRequest({
      status_code: 0,
      comments: [{ cid: '111111', text: '回复', user: { nickname: '甲' } }],
      cursor: '20',
      has_more: 1,
    })
    const page = await loadCommentReplies(request, '7000000000000000001', '123456789')
    assert.equal(page.items.length, 1)
    assert.equal(page.items[0].text, '回复')
    assert.equal(page.hasMore, true)
    assert.equal(page.cursor, '20')

    const loginGate = mockRequest({ status_code: 2483, status_msg: '请先登录' })
    await assert.rejects(
      () => setAwemeDigg(loginGate, '7000000000000000001', true),
      (error: unknown) => error instanceof DouyinError && error.code === 'LOGIN_REQUIRED',
    )
    const risky = mockRequest({ status_code: 2154, status_msg: '触发验证码' })
    await assert.rejects(
      () => setAwemeDigg(risky, '7000000000000000001', true),
      (error: unknown) => error instanceof DouyinError && error.code === 'CAPTCHA',
    )
    const empty = async (): Promise<DouyinHttpResponse> => ({
      status: 200,
      text: '',
      headers: {},
      url: 'https://www.douyin.com/',
    })
    await assert.rejects(
      () => setAwemeCollect(empty, '7000000000000000001', true),
      (error: unknown) => error instanceof DouyinError && error.code === 'EMPTY_RESPONSE',
    )
  })

  await test('非法作品/评论 ID 在发包前拒绝', async () => {
    const request = mockRequest({ status_code: 0 })
    await assert.rejects(
      () => setAwemeDigg(request, 'abc', true),
      (error: unknown) => error instanceof DouyinError && error.code === 'INVALID_INPUT',
    )
    await assert.rejects(
      () => publishAwemeComment(request, '7000000000000000001', '   '),
      (error: unknown) => error instanceof DouyinError && error.code === 'INVALID_INPUT',
    )
    await assert.rejects(
      () => setCommentDiggBadId(request),
      (error: unknown) => error instanceof DouyinError && error.code === 'INVALID_INPUT',
    )
  })
}

async function setCommentDiggBadId(request: DouyinRequest): Promise<void> {
  const mod = await import('../src/services/interactions')
  return mod.setCommentDigg(request, '7000000000000000001', 'x', true)
}

await main()
