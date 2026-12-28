// SPDX-License-Identifier: GPL-3.0-only
import { PATHS, QUERY_DEFAULTS } from '../api/endpoints'
import { parseComments } from '../api/normalize'
import type { DouyinCommentPage } from '../api/types'
import { DouyinError, signedGet, standardWebParams, type DouyinRequest } from './http'

export interface CommentLoadResult {
  page: DouyinCommentPage
  /** True when Douyin answered with an empty body (login/risk gated). */
  restricted: boolean
}

export async function loadComments(
  request: DouyinRequest,
  awemeId: string,
  cursor = '0',
  count = QUERY_DEFAULTS.commentCount,
): Promise<CommentLoadResult> {
  const params = standardWebParams({
    aweme_id: awemeId,
    cursor: cursor || '0',
    count: String(Math.min(50, Math.max(1, Math.floor(count)))),
    item_type: '0',
    whale_cut_token: '',
    cut_version: '1',
    rcFT: '',
  })
  try {
    const result = await signedGet(request, PATHS.commentList, params, {
      referer: `https://www.douyin.com/video/${awemeId}`,
    })
    const root = result.json
    const code = Number(root?.status_code)
    if (Number.isFinite(code) && code !== 0) {
      const message = typeof root?.status_msg === 'string' ? root.status_msg : ''
      throw new DouyinError(message || `评论接口业务错误（${code}）`, 'BUSINESS_ERROR')
    }
    return { page: parseComments(root), restricted: false }
  } catch (error) {
    if (error instanceof DouyinError && error.code === 'EMPTY_RESPONSE') {
      return { page: { items: [], cursor: '0', hasMore: false }, restricted: true }
    }
    throw error
  }
}
