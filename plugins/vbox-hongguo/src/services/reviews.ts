// SPDX-License-Identifier: GPL-3.0-only
// Series-level reviews orchestration: signed read/write actions and replies.
import {
  seriesReviewAddRequest,
  seriesReviewDeleteRequest,
  seriesReviewDiggRequest,
  seriesReviewRepliesRequest,
  seriesReviewsRequest,
  seriesReviewReplyAddRequest,
} from '../api/endpoints'
import { parseSeriesReviews, parseSeriesReviewReplies } from '../api/reviews'
import type { SeriesReviewPage, SeriesReviewReply } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { assertActionAccepted } from './app-response'
import { signedAppJson, signedAppSpec } from './app-request'

export async function loadSeriesReviews(
  http: HttpFn,
  seriesId: string,
  offset = 0,
  now = Date.now(),
): Promise<SeriesReviewPage> {
  const root = await signedAppSpec(http, seriesReviewsRequest(seriesId, offset), now, '剧评接口')
  return parseSeriesReviews(root, seriesId, offset)
}

export async function loadSeriesReviewReplies(
  http: HttpFn,
  seriesId: string,
  commentId: string,
  cursor = '',
  now = Date.now(),
): Promise<{ items: SeriesReviewReply[]; nextCursor: string; hasMore: boolean }> {
  const root = await signedAppSpec(
    http,
    seriesReviewRepliesRequest(seriesId, commentId, cursor),
    now,
    '剧评回复接口',
  )
  return parseSeriesReviewReplies(root)
}

export async function publishSeriesReview(
  http: HttpFn,
  seriesId: string,
  text: string,
  score?: number,
  now = Date.now(),
): Promise<void> {
  const root = await signedAppJson(
    http,
    seriesReviewAddRequest(seriesId, text, score),
    now,
    '发表剧评',
  )
  assertActionAccepted(root, '发表剧评')
}

export async function setSeriesReviewLike(
  http: HttpFn,
  seriesId: string,
  commentId: string,
  liked: boolean,
  now = Date.now(),
): Promise<void> {
  const root = await signedAppJson(
    http,
    seriesReviewDiggRequest(seriesId, commentId, liked),
    now,
    liked ? '点赞剧评' : '取消点赞剧评',
  )
  assertActionAccepted(root, liked ? '点赞剧评' : '取消点赞剧评')
}

export async function deleteSeriesReview(
  http: HttpFn,
  commentId: string,
  now = Date.now(),
): Promise<void> {
  const root = await signedAppJson(
    http,
    seriesReviewDeleteRequest(commentId),
    now,
    '删除剧评',
  )
  assertActionAccepted(root, '删除剧评')
}

export async function replyToSeriesReview(
  http: HttpFn,
  seriesId: string,
  commentId: string,
  text: string,
  now = Date.now(),
): Promise<void> {
  const root = await signedAppJson(
    http,
    seriesReviewReplyAddRequest(seriesId, commentId, text),
    now,
    '回复剧评',
  )
  assertActionAccepted(root, '回复剧评')
}
