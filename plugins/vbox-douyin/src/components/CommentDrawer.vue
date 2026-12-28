<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Douyin comments/drawer wrapper around the shared VBox UI Kit component.
import { ref, watch } from 'vue'
import { VideoCommentDrawer } from '@vbox/ui-kit'
import type { VideoComment, VideoCommentPage } from '@vbox/ui-kit'
import type { DouyinComment } from '../api/types'
import { loadComments } from '../services/comments'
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
  }>(),
  { commentCount: 0, loggedIn: false, context: '' },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'login'): void
  (event: 'open-author', comment: DouyinComment): void
}>()

const restricted = ref(false)
const emptyText = ref('还没有评论，来抢一个沙发吧')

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
  return {
    id: item.id,
    author: item.authorName || '抖音用户',
    authorId: item.authorSecUid || item.authorUid || '',
    avatarUrl: item.avatar,
    text: item.text,
    createdAtText: item.createdAt ? formatDate(item.createdAt) : '',
    likes: item.likes,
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

async function submitUnsupportedComment(): Promise<never> {
  throw new Error('当前接口暂不支持发表评论，请在抖音客户端发表')
}

async function toggleUnsupportedLike(): Promise<never> {
  throw new Error('当前接口暂不支持评论点赞，请在抖音客户端操作')
}

async function toggleUnsupportedFollow(): Promise<never> {
  throw new Error('当前接口暂不支持关注操作，请在抖音客户端操作')
}

async function submitUnsupportedDanmaku(): Promise<never> {
  throw new Error('当前接口暂不支持发送弹幕，请在抖音客户端发送')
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
    :submit-comment="submitUnsupportedComment"
    :toggle-comment-like="toggleUnsupportedLike"
    :toggle-follow="toggleUnsupportedFollow"
    :submit-danmaku="submitUnsupportedDanmaku"
    :format-error="formatError"
    :empty-text="emptyText"
    @close="emit('close')"
    @need-login="emit('login')"
  />
</template>
