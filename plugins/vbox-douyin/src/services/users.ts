// SPDX-License-Identifier: GPL-3.0-only
// Public Douyin author profile (legacy share info endpoint) and author works
// (signed web /aweme/v1/web/aweme/post/ endpoint).
import { PATHS } from '../api/endpoints'
import {
  parseAuthorPostsResponse,
  parseUserProfile,
  responseMessage,
} from '../api/normalize'
import type { DouyinAuthor, DouyinAuthorPostPage } from '../api/types'
import { DouyinError, parseJson, type DouyinRequest } from './http'
import { legacyGetJson } from './legacy'
import { signedWebGet } from './websign'

/** 当前登录账号自己的主页资料（需要宿主 Cookie 容器里的登录态）。 */
export async function loadSelfProfile(request: DouyinRequest): Promise<DouyinAuthor> {
  const { response } = await signedWebGet(request, PATHS.selfProfile, {}, {
    referer: 'https://www.douyin.com/',
  })
  if (response.status === 401 || response.status === 403) {
    throw new DouyinError('登录状态已失效，请重新登录抖音账号', 'LOGIN_REQUIRED')
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DouyinError(`抖音接口返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const root = parseJson<Record<string, any>>(response.text, '账号资料')
  const status = responseMessage(root)
  if (status.statusCode && status.statusCode !== 0) {
    if (status.statusCode === 8 || status.statusCode === 2483 || /登录|login/i.test(status.message)) {
      throw new DouyinError('请先登录抖音账号', 'LOGIN_REQUIRED')
    }
    throw new DouyinError(status.message || `账号资料接口业务错误（${status.statusCode}）`, 'BUSINESS_ERROR')
  }
  const author = parseUserProfile(root)
  if (!author) throw new DouyinError('未获取到账号资料', 'NOT_FOUND')
  return author
}

export async function loadUserProfile(
  request: DouyinRequest,
  secUid: string,
): Promise<DouyinAuthor> {
  const sec = String(secUid || '').trim()
  if (!sec) throw new DouyinError('缺少作者标识', 'INVALID_INPUT')
  const root = await legacyGetJson(
    request,
    '/web/api/v2/user/info/',
    {
      sec_uid: sec,
      device_platform: 'webapp',
      aid: '1128',
    },
    { referer: `https://www.douyin.com/user/${sec}` },
  )
  const author = parseUserProfile(root)
  if (!author) {
    throw new DouyinError('未获取到作者资料', 'NOT_FOUND')
  }
  return author
}

/**
 * Load a page of an author's public works.
 *
 * The host cookie jar supplies the `ttwid` cookie bootstrapped by
 * `ensureWebTraceHost`; the plugin only signs with the visible
 * `x-tt-trace-host` token. Douyin may answer later pages with a bare
 * `{ status_code: 0 }` for guest sessions — that is reported as
 * `restricted: true` instead of throwing so the UI can stay honest.
 */
export async function loadUserPosts(
  request: DouyinRequest,
  secUid: string,
  cursor = 0,
  count = 20,
): Promise<DouyinAuthorPostPage> {
  const sec = String(secUid || '').trim()
  if (!sec) throw new DouyinError('缺少作者标识', 'INVALID_INPUT')
  const safeCursor = Math.max(0, Math.floor(Number(cursor) || 0))
  const safeCount = Math.min(30, Math.max(1, Math.floor(Number(count) || 20)))
  const { response } = await signedWebGet(
    request,
    PATHS.userPosts,
    {
      sec_user_id: sec,
      max_cursor: String(safeCursor),
      count: String(safeCount),
      publish_video_strategy_type: '2',
      from_user_page: '1',
      locate_query: 'false',
      need_time_list: safeCursor === 0 ? '1' : '0',
      show_live_replay_strategy: '1',
      time_list_query: '0',
      whale_cut_token: '',
      cut_version: '1',
    },
    { referer: `https://www.douyin.com/user/${encodeURIComponent(sec)}` },
  )
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 403 && /uifid|signature|validate/i.test(response.text)) {
      throw new DouyinError('抖音接口签名校验失败，请稍后重试', 'CAPTCHA')
    }
    throw new DouyinError(`抖音接口返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const root = parseJson<Record<string, any>>(response.text, '作者作品')
  const parsed = parseAuthorPostsResponse(root)
  if (parsed.statusCode !== 0) {
    throw new DouyinError(
      parsed.statusMessage || `作者作品接口业务错误（${parsed.statusCode}）`,
      'BUSINESS_ERROR',
    )
  }
  return parsed.page
}
