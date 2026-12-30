<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared subpage header built on VBox UI Kit .vbox-page-header / .vbox-page-head:
// floating back capsule with title, optional tabs/search slot and right toolbar.
import { AppIcon } from '@vbox/ui-kit'

withDefaults(defineProps<{ title: string }>(), { title: '' })

defineEmits<{
  (e: 'back'): void
}>()
</script>

<template>
  <header class="rr-page-head vbox-page-header vbox-page-head is-sticky">
    <button
      v-if="title"
      type="button"
      class="rr-page-back vbox-icon-btn vbox-page-header__back vbox-page-header__back--titled"
      :aria-label="`返回 ${title}`"
      title="返回"
      @click="$emit('back')"
    >
      <AppIcon name="arrowLeft" :size="16" />
      <span class="vbox-page-header__back-sep" aria-hidden="true"></span>
      <span class="vbox-page-header__name">{{ title }}</span>
    </button>
    <button
      v-else
      type="button"
      class="rr-page-back vbox-icon-btn vbox-page-header__back"
      aria-label="返回"
      title="返回"
      @click="$emit('back')"
    >
      <AppIcon name="arrowLeft" :size="16" />
    </button>

    <slot name="tabs" />
    <slot name="search" />
    <span v-if="!$slots.search" class="vbox-page-header__spacer" />

    <div v-if="$slots.actions" class="vbox-page-header__tools" role="group" aria-label="页面工具">
      <slot name="actions" />
    </div>
  </header>
</template>
