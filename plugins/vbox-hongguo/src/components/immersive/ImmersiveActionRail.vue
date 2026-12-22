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
  likeCount: number
  favoriteCount: number
  commentCount: number
  danmakuCount: number
}>()

const emit = defineEmits<{
  (e: 'like'): void
  (e: 'favorite'): void
  (e: 'comment'): void
  (e: 'danmaku'): void
}>()
</script>

<template>
  <aside class="hg-action-rail" aria-label="互动操作">
    <button
      type="button"
      class="hg-rail-btn"
      :class="{ 'is-active': liked }"
      :disabled="likeBusy"
      :aria-label="`${liked ? '取消点赞' : '点赞'} ${formatCount(likeCount)}`"
      :title="`点赞 ${likeCount}`"
      @click="emit('like')"
    >
      <span class="hg-rail-icon"><AppIcon name="heart" :size="20" /></span>
      <span class="hg-rail-label">{{ formatCount(likeCount) }}</span>
    </button>

    <button
      type="button"
      class="hg-rail-btn"
      :class="{ 'is-active': favorited }"
      :disabled="favoriteBusy"
      :aria-label="`${favorited ? '取消收藏' : '收藏'} ${formatCount(favoriteCount)}`"
      :title="`收藏 ${favoriteCount}`"
      @click="emit('favorite')"
    >
      <span class="hg-rail-icon"><AppIcon name="bookmark" :size="19" /></span>
      <span class="hg-rail-label">{{ formatCount(favoriteCount) }}</span>
    </button>

    <button
      type="button"
      class="hg-rail-btn"
      :aria-label="`评论 ${formatCount(commentCount)}`"
      :title="`评论 ${commentCount}`"
      @click="emit('comment')"
    >
      <span class="hg-rail-icon"><AppIcon name="message" :size="19" /></span>
      <span class="hg-rail-label">{{ formatCount(commentCount) }}</span>
    </button>

    <button
      type="button"
      class="hg-rail-btn"
      :class="{ 'is-active': danmakuEnabled }"
      :aria-pressed="danmakuEnabled"
      :aria-label="`${danmakuEnabled ? '关闭弹幕' : '开启弹幕'} ${formatCount(danmakuCount)}`"
      :title="`弹幕 ${danmakuCount}`"
      @click="emit('danmaku')"
    >
      <span class="hg-rail-icon"><AppIcon name="danmaku" :size="19" /></span>
      <span class="hg-rail-label">{{ formatCount(danmakuCount) }}</span>
    </button>

  </aside>
</template>
