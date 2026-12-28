<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared centered buffering pill for VBox video plugins (matches the
// Hongguo loading style: glass pill with inline spinner + label).
import AppIcon from './AppIcon.vue'

withDefaults(
  defineProps<{
    show?: boolean
    label?: string
  }>(),
  { show: false, label: '正在打开视频…' },
)
</script>

<template>
  <div v-if="show" class="vbox-video-buffering" role="status">
    <AppIcon name="loader" :size="20" class="vbox-video-spin" />
    <span>{{ label }}</span>
  </div>
</template>
