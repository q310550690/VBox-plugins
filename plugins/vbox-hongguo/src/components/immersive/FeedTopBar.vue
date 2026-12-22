<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Top overlay for the immersive home: icon-only search / mine and plain-text tabs.
import AppIcon from '../AppIcon.vue'
import type { FeedTab } from '../../api/types'

defineProps<{
  activeTab: FeedTab
  tabs: Array<{ key: FeedTab; label: string }>
}>()

const emit = defineEmits<{
  (e: 'select', tab: FeedTab): void
  (e: 'search'): void
  (e: 'mine'): void
}>()
</script>

<template>
  <header class="hg-topbar">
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
        class="hg-top-icon-btn hg-mine-btn vbox-icon-btn"
        aria-label="我的"
        title="我的"
        @click="emit('mine')"
      >
        <AppIcon name="user" :size="20" />
      </button>
    </div>
  </header>
</template>
