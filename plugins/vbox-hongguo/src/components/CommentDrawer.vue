<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Hongguo comments/danmaku drawer wrapper around the shared VBox UI Kit component.
import { computed } from 'vue'
import { VideoCommentDrawer } from '@vbox/ui-kit'
import type { VideoComment, VideoCommentPage, VideoDanmakuPage } from '@vbox/ui-kit'
import type { CommentItem } from '../api/types'
import { formatDanmakuText } from '../danmaku-emoji'
import { formatTime } from '../format'
import { isAuthExpiredError } from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { likeComment, loadComments, publishComment } from '../services/comments'
import { loadDanmakuWindow, sendDanmaku } from '../services/danmaku'
import { loadFollowedUserIds, setUserFollowed } from '../services/follow'
import type { HttpFn } from '../protocol/types'

const props = defineProps<{
  open: boolean
  http: HttpFn | null
  loggedIn: boolean
  seriesId: string
  episodeId: string
  episodeTitle?: string
  episodeNumber?: number
  currentTimeSec: number
  durationMs: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'need-login'): void
  (e: 'danmaku-sent', payload: { text: string; offsetMs: number }): void
  (e: 'comment-sent'): void
}>()

const context = computed(() => {
  const number = props.episodeNumber || 0
  const base = number > 0 ? `第 ${number} 集` : '当前分集'
  return props.episodeTitle ? `${base} · ${props.episodeTitle}` : base
})

function toVideoComment(item: CommentItem): VideoComment {
  return {
    id: item.id,
    author: item.author,
    authorId: item.authorId,
    avatarUrl: item.avatarUrl,
    text: item.text,
    createdAt: item.createdAt,
    likes: item.likes,
  }
}

async function loadKitComments(cursor: string | null): Promise<VideoCommentPage> {
  const client = props.http
  if (!client || !props.seriesId || !props.episodeId) return { items: [], nextCursor: null }
  const page = await loadComments(client, props.seriesId, props.episodeId, cursor || '', Date.now())
  return { items: page.comments.map(toVideoComment), nextCursor: page.nextCursor }
}

async function submitKitComment(text: string): Promise<VideoComment | null> {
  const client = props.http
  if (!client) return null
  const posted = await publishComment(
    client,
    { kind: 'comments', seriesId: props.seriesId, videoId: props.episodeId, text },
    Date.now(),
  )
  return posted ? toVideoComment(posted) : null
}

async function toggleKitLike(comment: VideoComment, nextLiked: boolean): Promise<void> {
  const client = props.http
  if (!client) throw new Error('网络未就绪')
  await likeComment(
    client,
    { kind: 'comments', commentId: comment.id, videoId: props.episodeId, liked: nextLiked },
    Date.now(),
  )
}

async function toggleKitFollow(userId: string, nextFollowed: boolean): Promise<void> {
  const client = props.http
  if (!client) throw new Error('网络未就绪')
  await setUserFollowed(client, userId, nextFollowed, Date.now())
}

const DANMAKU_PAGE_LIMIT = 60
let danmakuPageCount = 0

async function loadKitDanmaku(cursor: string | null): Promise<VideoDanmakuPage> {
  const client = props.http
  if (!client || !props.seriesId || !props.episodeId) return { items: [], nextCursor: null }
  let startMs = 0
  let apiCursor = ''
  if (cursor === null) {
    danmakuPageCount = 0
  } else {
    const split = cursor.indexOf(':')
    if (split >= 0) {
      startMs = Math.max(0, Math.floor(Number(cursor.slice(0, split)) || 0))
      apiCursor = cursor.slice(split + 1)
    }
  }
  const durationMs = Math.max(0, Math.floor(props.durationMs || 0))
  const page = await loadDanmakuWindow(
    client,
    props.seriesId,
    props.episodeId,
    durationMs,
    startMs,
    apiCursor,
    Date.now(),
  )
  danmakuPageCount += 1
  const nextStart = Math.max(0, Math.floor(page.nextStartMs || 0))
  const nextHasMore =
    nextStart > startMs &&
    danmakuPageCount < DANMAKU_PAGE_LIMIT &&
    (durationMs <= 0 ? page.hasMore : nextStart < durationMs)
  return {
    items: page.items.map((item) => ({
      id: item.id,
      offsetMs: item.offsetMs,
      text: formatDanmakuText(item.text),
      diggCount: item.diggCount,
    })),
    nextCursor: nextHasMore ? `${nextStart}:${page.cursor || ''}` : null,
  }
}

async function submitKitDanmaku(text: string, offsetMs: number): Promise<void> {
  const client = props.http
  if (!client) throw new Error('网络未就绪')
  await sendDanmaku(
    client,
    {
      kind: 'danmaku',
      seriesId: props.seriesId,
      videoId: props.episodeId,
      text,
      offsetMs,
      durationMs: Math.max(0, Math.floor(props.durationMs || 0)),
    },
    Date.now(),
  )
}

async function loadFollowedIdList(): Promise<string[]> {
  const ids = await loadFollowedUserIds()
  return Array.from(ids)
}

function formatCreatedAt(comment: VideoComment): string {
  return comment.createdAt ? formatTime(comment.createdAt) : '刚刚'
}

function formatError(failure: unknown, fallback: string): string {
  return isAuthExpiredError(failure)
    ? '登录状态已失效，请重新登录'
    : friendlyServiceError(failure, fallback)
}
</script>

<template>
  <VideoCommentDrawer
    :open="open"
    :context="context"
    :logged-in="loggedIn"
    :comments-require-login="true"
    :reset-key="episodeId"
    :current-time-sec="currentTimeSec"
    :load-comments="loadKitComments"
    :load-danmaku="loadKitDanmaku"
    :submit-comment="submitKitComment"
    :toggle-comment-like="toggleKitLike"
    :toggle-follow="toggleKitFollow"
    :load-followed-ids="loadFollowedIdList"
    :submit-danmaku="submitKitDanmaku"
    :format-created-at="formatCreatedAt"
    :format-error="formatError"
    @close="emit('close')"
    @need-login="emit('need-login')"
    @comment-sent="emit('comment-sent')"
    @danmaku-sent="emit('danmaku-sent', $event)"
  />
</template>
