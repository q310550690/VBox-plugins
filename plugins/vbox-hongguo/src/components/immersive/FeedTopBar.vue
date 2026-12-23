<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Top overlay for the immersive home: tabs/actions in feed mode, or a back
// action plus title crumb in episode-detail mode.
import AppIcon from '../AppIcon.vue'
import type { FeedTab } from '../../api/types'

withDefaults(
  defineProps<{
    activeTab: FeedTab
    tabs: Array<{ key: FeedTab; label: string }>
    detailMode?: boolean
    seriesTitle?: string
  }>(),
  { detailMode: false, seriesTitle: '' },
)

const emit = defineEmits<{
  (e: 'select', tab: FeedTab): void
  (e: 'ai'): void
  (e: 'search'): void
  (e: 'discover'): void
  (e: 'rank'): void
  (e: 'mine'): void
  (e: 'exitDetail'): void
}>()
</script>

<template>
  <header class="hg-topbar" :class="{ 'is-detail-mode': detailMode }">
    <template v-if="detailMode">
      <div class="hg-detail-topbar">
        <button
          type="button"
          class="hg-detail-back"
          aria-label="退出详情"
          title="退出详情"
          @click="emit('exitDetail')"
        >
          <AppIcon name="arrowLeft" :size="15" />
          <span>退出详情</span>
        </button>
        <span class="hg-detail-crumb" :title="`剧集详情 ·《${seriesTitle || '红果短剧'}》`">
          剧集详情 ·《{{ seriesTitle || '红果短剧' }}》
        </span>
        <slot name="hud" />
      </div>
    </template>
    <template v-else>
      <nav class="hg-tabs vbox-segmented" role="tablist" aria-label="视频分类">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          role="tab"
          class="hg-tab vbox-segmented__item"
          :class="{ 'is-active': activeTab === tab.key }"
          :aria-selected="activeTab === tab.key"
          @click="emit('select', tab.key)"
        >
          {{ tab.label }}
        </button>
        <button
          type="button"
          role="tab"
          class="hg-tab hg-tab--ai"
          aria-selected="false"
          aria-label="打开 AI 剧频道"
          title="AI 剧频道"
          @click="emit('ai')"
        >
          AI剧
        </button>
      </nav>

      <div class="hg-top-actions vbox-toolbar" role="group" aria-label="快捷操作">
        <button
          type="button"
          class="hg-top-icon-btn hg-search-btn vbox-icon-btn"
          aria-label="搜索短剧"
          title="搜索"
          @click="emit('search')"
        >
          <AppIcon name="search" :size="20" />
        </button>
        <button
          type="button"
          class="hg-top-icon-btn hg-discover-btn vbox-icon-btn"
          aria-label="找剧筛选"
          title="找剧"
          @click="emit('discover')"
        >
          <AppIcon name="compass" :size="20" />
        </button>
        <button
          type="button"
          class="hg-top-icon-btn hg-rank-btn vbox-icon-btn"
          aria-label="排行榜"
          title="榜单"
          @click="emit('rank')"
        >
          <AppIcon name="ranking" :size="20" />
        </button>
        <button
          type="button"
          class="hg-top-icon-btn hg-mine-btn vbox-icon-btn"
          aria-label="我的"
          title="我的"
          @click="emit('mine')"
        >
          <AppIcon name="user" :size="20" />
        </button>
        <slot name="hud" />
      </div>
    </template>
  </header>
</template>
