// SPDX-License-Identifier: GPL-3.0-only
// Public comment list via the legacy share endpoint (works without login).
import { parseComments } from '../api/normalize'
import type { DouyinCommentPage } from '../api/types'
import { DouyinError, type DouyinRequest } from './http'
import { legacyGetJson, legacyWebParams } from './legacy'

export interface CommentLoadResult {
  page: DouyinCommentPage
  /** True when Douyin answered with an empty body (login/risk gated). */
  restricted: boolean
}

export async function loadComments(
  request: DouyinRequest,
  awemeId: string,
  cursor = '0',
  count = 20,
): Promise<CommentLoadResult> {
  const id = String(awemeId || '').trim()
  if (!/^\d{15,25}$/.test(id)) throw new DouyinError('作品 ID 无效', 'INVALID_INPUT')
  const safeCount = Math.min(50, Math.max(1, Math.floor(Number(count) || 20)))
  try {
    const root = await legacyGetJson(
      request,
      '/web/api/v2/comment/list/',
      legacyWebParams({
        aweme_id: id,
        cursor: cursor || '0',
        count: String(safeCount),
      }),
      { referer: `https://www.douyin.com/video/${id}` },
    )
    return { page: parseComments(root), restricted: false }
  } catch (error) {
    if (error instanceof DouyinError && error.code === 'EMPTY_RESPONSE') {
      return { page: { items: [], cursor: '0', hasMore: false }, restricted: true }
    }
    throw error
  }
}
