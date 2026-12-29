// SPDX-License-Identifier: GPL-3.0-only
// Douyin Web write interactions (like/collect/follow/comment) and comment replies.
// All writes are signed POST requests; the host attaches the logged-in cookie jar
// (via auth.openLogin + manifest cookieBridge). No optimistic success: callers
// only update UI after the server accepts the request.
import { PATHS } from '../api/endpoints'
import { parseComments, parsePublishedComment } from '../api/normalize'
import type { DouyinComment, DouyinCommentPage } from '../api/types'
import { DouyinError, signedJson, signedPostJson, type DouyinRequest } from './http'

function requireId(value: string, label: string): string {
  const id = String(value || '').trim()
  if (!/^\d{5,30}$/.test(id)) throw new DouyinError(`${label}无效`, 'INVALID_INPUT')
  return id
}

function requireAwemeId(value: string): string {
  const id = String(value || '').trim()
  if (!/^\d{10,30}$/.test(id)) throw new DouyinError('作品 ID 无效', 'INVALID_INPUT')
  return id
}

export async function setAwemeDigg(
  request: DouyinRequest,
  awemeId: string,
  liked: boolean,
): Promise<void> {
  const id = requireAwemeId(awemeId)
  await signedPostJson(
    request,
    PATHS.digg,
    { aweme_id: id, item_type: '0', type: liked ? '1' : '0' },
    { referer: `https://www.douyin.com/video/${id}`, actionLabel: liked ? '点赞' : '取消点赞' },
  )
}

export async function setAwemeCollect(
  request: DouyinRequest,
  awemeId: string,
  collected: boolean,
): Promise<void> {
  const id = requireAwemeId(awemeId)
  await signedPostJson(
    request,
    PATHS.collect,
    { aweme_id: id, aweme_type: '0', action: collected ? '1' : '0' },
    { referer: `https://www.douyin.com/video/${id}`, actionLabel: collected ? '收藏' : '取消收藏' },
  )
}

export interface FollowTarget {
  uid?: string
  secUid?: string
}

export async function setAuthorFollow(
  request: DouyinRequest,
  target: FollowTarget,
  follow: boolean,
): Promise<void> {
  const uid = String(target.uid || '').trim()
  const secUid = String(target.secUid || '').trim()
  if (!uid && !secUid) throw new DouyinError('缺少作者标识', 'INVALID_INPUT')
  const body: Record<string, string> = {
    type: follow ? '1' : '0',
    action_time: String(Date.now()),
    channel_id: '0',
    from: '0',
    from_pre: '0',
  }
  if (uid) body.user_id = uid
  if (secUid) body.sec_user_id = secUid
  await signedPostJson(request, PATHS.followUser, body, {
    referer: secUid ? `https://www.douyin.com/user/${encodeURIComponent(secUid)}` : 'https://www.douyin.com/',
    actionLabel: follow ? '关注' : '取消关注',
  })
}

export async function publishAwemeComment(
  request: DouyinRequest,
  awemeId: string,
  text: string,
  replyId = '',
  replyToReplyId = '',
): Promise<DouyinComment | null> {
  const id = requireAwemeId(awemeId)
  const content = String(text || '').trim()
  if (!content) throw new DouyinError('评论内容不能为空', 'INVALID_INPUT')
  if (Array.from(content).length > 500) throw new DouyinError('评论最多 500 字', 'INVALID_INPUT')
  const body: Record<string, string> = {
    aweme_id: id,
    text: content,
    text_extra: '[]',
    comment_send_celltime: '0',
    comment_video_celltime: '0',
    one_level_comment_rank: '-1',
    paste_edit_method: 'non_paste',
  }
  if (replyId.trim()) {
    const rootId = requireId(replyId, '回复目标')
    body.reply_id = rootId
    if (replyToReplyId.trim()) {
      const targetId = requireId(replyToReplyId, '被回复评论')
      if (targetId !== rootId) body.reply_to_reply_id = targetId
    }
  }
  const root = await signedPostJson(request, PATHS.publishComment, body, {
    referer: `https://www.douyin.com/video/${id}`,
    actionLabel: '发表评论',
  })
  return parsePublishedComment(root)
}

export async function setCommentDigg(
  request: DouyinRequest,
  awemeId: string,
  commentId: string,
  liked: boolean,
): Promise<void> {
  const aweme = requireAwemeId(awemeId)
  const comment = requireId(commentId, '评论 ID')
  await signedPostJson(
    request,
    PATHS.commentDigg,
    { aweme_id: aweme, comment_id: comment, type: liked ? '1' : '0' },
    {
      referer: `https://www.douyin.com/video/${aweme}`,
      actionLabel: liked ? '点赞评论' : '取消点赞评论',
    },
  )
}

export async function loadCommentReplies(
  request: DouyinRequest,
  awemeId: string,
  commentId: string,
  cursor = '0',
  count = 20,
): Promise<DouyinCommentPage> {
  const aweme = requireAwemeId(awemeId)
  const comment = requireId(commentId, '评论 ID')
  const safeCount = Math.min(50, Math.max(1, Math.floor(Number(count) || 20)))
  const root = await signedJson(
    request,
    PATHS.commentReplies,
    {
      item_id: aweme,
      comment_id: comment,
      cursor: String(cursor || '0'),
      count: String(safeCount),
    },
    { referer: `https://www.douyin.com/video/${aweme}` },
  )
  return parseComments(root)
}
