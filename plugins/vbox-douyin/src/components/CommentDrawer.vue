<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Douyin comments/drawer wrapper around the shared VBox UI Kit component.
import { ref, watch } from 'vue'
import { VideoCommentDrawer } from '@vbox/ui-kit'
import type { VideoComment, VideoCommentPage, VideoDanmakuPage } from '@vbox/ui-kit'
import type { DouyinComment } from '../api/types'
import { loadComments } from '../services/comments'
import { loadDanmaku } from '../services/danmaku'
import {
  loadCommentReplies,
  publishAwemeComment,
  setAuthorFollow,
  setCommentDigg,
} from '../services/interactions'
import { DouyinError, friendlyError, type DouyinRequest } from '../services/http'
import { formatDate } from '../format'

const props = withDefaults(
  defineProps<{
    open: boolean
    awemeId: string
    commentCount?: number
    loggedIn?: boolean
    request: DouyinRequest | null
    context?: string
    durationSec?: number
  }>(),
  { commentCount: 0, loggedIn: false, context: '', durationSec: 0 },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'login'): void
  (event: 'open-author', comment: DouyinComment): void
}>()

const restricted = ref(false)
const emptyText = ref('还没有评论，来抢一个沙发吧')
const followTargets = new Map<string, { uid?: string; secUid?: string }>()

watch(
  () => props.open,
  (open) => {
    if (open) {
      restricted.value = false
      emptyText.value = '还没有评论，来抢一个沙发吧'
    }
  },
)

function toVideoComment(item: DouyinComment): VideoComment {
  const authorId = item.authorSecUid || item.authorUid || ''
  if (authorId) {
    followTargets.set(authorId, {
      uid: item.authorUid || undefined,
      secUid: item.authorSecUid || undefined,
    })
  }
  return {
    id: item.id,
    author: item.authorName || '抖音用户',
    authorId,
    avatarUrl: item.avatar,
    text: item.text,
    createdAt: item.createdAt ? item.createdAt * 1000 : null,
    createdAtText: item.createdAt ? formatDate(item.createdAt) : '',
    likes: item.likes,
    replyCount: item.replyCount,
  }
}

async function loadKitDanmaku(_cursor: string | null): Promise<VideoDanmakuPage> {
  const request = props.request
  if (!request || !props.awemeId) return { items: [], nextCursor: null }
  const page = await loadDanmaku(request, props.awemeId, props.durationSec || 0)
  return {
    items: page.items.map((item) => ({
      id: item.id,
      offsetMs: item.offsetMs,
      text: item.text,
      diggCount: item.diggCount,
    })),
    nextCursor: null,
  }
}

async function loadKitComments(cursor: string | null): Promise<VideoCommentPage> {
  const request = props.request
  if (!request || !props.awemeId) {
    throw new Error('当前缺少网络请求上下文，无法加载评论')
  }
  try {
    const result = await loadComments(request, props.awemeId, cursor || '0')
    if (result.restricted) {
      restricted.value = true
      emptyText.value = '评论接口未返回内容，可能需要在登录或稍后再试'
    } else {
      restricted.value = false
    }
    return {
      items: result.page.items.map(toVideoComment),
      nextCursor: result.page.hasMore ? result.page.cursor || null : null,
    }
  } catch (error) {
    if (error instanceof DouyinError && error.code === 'EMPTY_RESPONSE') {
      restricted.value = true
      emptyText.value = '评论接口未返回内容，可能需要在登录或稍后再试'
      return { items: [], nextCursor: null }
    }
    throw error
  }
}

async function submitKitComment(text: string): Promise<VideoComment | null> {
  const request = props.request
  if (!request) throw new Error('当前缺少网络请求上下文，无法发表评论')
  const posted = await publishAwemeComment(request, props.awemeId, text)
  return posted ? toVideoComment(posted) : null
}

async function loadKitReplies(
  comment: VideoComment,
  cursor: string | null,
): Promise<VideoCommentPage> {
  const request = props.request
  if (!request) throw new Error('当前缺少网络请求上下文，无法加载回复')
  const page = await loadCommentReplies(
    request,
    props.awemeId,
    comment.id,
    cursor || '0',
    20,
  )
  return {
    items: page.items.map(toVideoComment),
    nextCursor: page.hasMore ? page.cursor || null : null,
  }
}

async function submitKitReply(
  comment: VideoComment,
  text: string,
  replyTo?: VideoComment,
): Promise<VideoComment | null> {
  const request = props.request
  if (!request) throw new Error('当前缺少网络请求上下文，无法回复评论')
  const posted = await publishAwemeComment(
    request,
    props.awemeId,
    text,
    comment.id,
    replyTo?.id || '',
  )
  return posted ? toVideoComment(posted) : null
}

async function toggleKitLike(comment: VideoComment, nextLiked: boolean): Promise<void> {
  const request = props.request
  if (!request) throw new Error('当前缺少网络请求上下文，无法点赞评论')
  await setCommentDigg(request, props.awemeId, comment.id, nextLiked)
}

async function toggleKitFollow(userId: string, nextFollowed: boolean): Promise<void> {
  const request = props.request
  if (!request) throw new Error('当前缺少网络请求上下文，无法关注作者')
  const target = followTargets.get(userId) || { secUid: userId }
  await setAuthorFollow(request, target, nextFollowed)
}

function formatError(error: unknown, fallback: string): string {
  return friendlyError(error, fallback)
}
</script>

<template>
  <VideoCommentDrawer
    :open="open"
    :context="context"
    :logged-in="loggedIn"
    :comments-require-login="false"
    :reset-key="awemeId"
    :load-comments="loadKitComments"
    :load-danmaku="loadKitDanmaku"
    :submit-comment="submitKitComment"
    :load-replies="loadKitReplies"
    :submit-reply="submitKitReply"
    :toggle-comment-like="toggleKitLike"
    :toggle-follow="toggleKitFollow"
    :format-error="formatError"
    :empty-text="emptyText"
    @close="emit('close')"
    @need-login="emit('login')"
  />
</template>
