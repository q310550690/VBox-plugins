<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// 二级页顶部导航：返回胶囊 + 分类/筛选插槽 + 右侧搜索或工具胶囊。
import AppIcon from './AppIcon.vue'

withDefaults(
  defineProps<{
    title?: string
    showTabs?: boolean
    isSearch?: boolean
  }>(),
  { title: '', showTabs: false, isSearch: false },
)

const emit = defineEmits<{
  (e: 'back'): void
}>()
</script>

<template>
  <header class="hg-subpage-bar vbox-page-header vbox-page-head is-sticky">
    <button
      v-if="title"
      type="button"
      class="hg-subpage-back vbox-icon-btn vbox-page-header__back vbox-page-header__back--titled"
      :aria-label="`返回 ${title}`"
      title="返回"
      @click="emit('back')"
    >
      <AppIcon name="arrowLeft" :size="16" />
      <span class="vbox-page-header__back-sep" aria-hidden="true"></span>
      <span class="vbox-page-header__name">{{ title }}</span>
    </button>
    <button
      v-else
      type="button"
      class="hg-subpage-back vbox-icon-btn vbox-page-header__back"
      aria-label="返回"
      title="返回"
      @click="emit('back')"
    >
      <AppIcon name="arrowLeft" :size="16" />
    </button>
    <div
      v-if="showTabs"
      id="hg-subpage-tabs"
      class="hg-subpage-tabs"
    ></div>
    <div
      v-if="isSearch"
      id="hg-subpage-search"
      class="hg-subpage-search"
    ></div>
    <template v-else>
      <span class="vbox-page-header__spacer" />
      <div
        id="hg-subpage-actions"
        class="hg-subpage-actions"
      ></div>
    </template>
  </header>
</template>
