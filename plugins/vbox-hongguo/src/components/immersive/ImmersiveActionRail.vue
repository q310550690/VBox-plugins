<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Compact translucent interaction rail on the right edge of the feed.
import AppIcon from '../AppIcon.vue'
import { formatCount } from '../../format'

defineProps<{
  liked: boolean
  favorited: boolean
  danmakuEnabled: boolean
  likeBusy?: boolean
  favoriteBusy?: boolean
  likeCount?: number | null
  favoriteCount?: number | null
  commentCount?: number | null
  danmakuCount?: number | null
}>()

const emit = defineEmits<{
  (e: 'like'): void
  (e: 'favorite'): void
  (e: 'comment'): void
  (e: 'danmaku'): void
}>()

function hasCount(count: number | null | undefined): count is number {
  return typeof count === 'number' && Number.isFinite(count) && count > 0
}

function labelCount(count: number | null | undefined, fallback: string): string {
  return hasCount(count) ? formatCount(count) : fallback
}

function countSuffix(count: number | null | undefined): string {
  return hasCount(count) ? ` ${formatCount(count)}` : ''
}

function actionTitle(label: string, count: number | null | undefined): string {
  return hasCount(count) ? `${label} ${formatCount(count)}` : label
}
</script>

<template>
  <aside class="hg-action-rail vbox-video-rail" aria-label="互动操作">
    <button
      type="button"
      class="hg-rail-btn"
      :class="{ 'is-active': liked }"
      :disabled="likeBusy"
      :aria-label="`${liked ? '取消点赞' : '点赞'}${countSuffix(likeCount)}`"
      :title="actionTitle('点赞', likeCount)"
      @click="emit('like')"
    >
      <span class="hg-rail-icon"><AppIcon name="heart" :size="20" /></span>
      <span class="hg-rail-label">{{ labelCount(likeCount, '点赞') }}</span>
    </button>

    <button
      type="button"
      class="hg-rail-btn"
      :class="{ 'is-active': favorited }"
      :disabled="favoriteBusy"
      :aria-label="`${favorited ? '取消收藏' : '收藏'}${countSuffix(favoriteCount)}`"
      :title="actionTitle('收藏', favoriteCount)"
      @click="emit('favorite')"
    >
      <span class="hg-rail-icon"><AppIcon name="star" :size="19" /></span>
      <span class="hg-rail-label">{{ labelCount(favoriteCount, '收藏') }}</span>
    </button>

    <button
      type="button"
      class="hg-rail-btn"
      :aria-label="`评论${countSuffix(commentCount)}`"
      :title="actionTitle('评论', commentCount)"
      @click="emit('comment')"
    >
      <span class="hg-rail-icon"><AppIcon name="message" :size="19" /></span>
      <span class="hg-rail-label">{{ labelCount(commentCount, '评论') }}</span>
    </button>

    <button
      type="button"
      class="hg-rail-btn"
      :class="{ 'is-active': danmakuEnabled }"
      :aria-pressed="danmakuEnabled"
      :aria-label="`${danmakuEnabled ? '关闭弹幕' : '开启弹幕'}${countSuffix(danmakuCount)}`"
      :title="actionTitle('弹幕', danmakuCount)"
      @click="emit('danmaku')"
    >
      <span class="hg-rail-icon"><AppIcon name="danmaku" :size="19" /></span>
      <span class="hg-rail-label">{{ labelCount(danmakuCount, '弹幕') }}</span>
    </button>
  </aside>
</template>
