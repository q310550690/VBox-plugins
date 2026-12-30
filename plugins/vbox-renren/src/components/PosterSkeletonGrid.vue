<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Poster grid skeleton built purely on VBox UI Kit .vbox-poster-grid / .vbox-poster-skeleton classes.
withDefaults(
  defineProps<{
    count?: number
    label?: string
  }>(),
  {
    count: 12,
    label: '正在加载',
  },
)
</script>

<template>
  <div class="vbox-poster-grid" aria-busy="true" :aria-label="label">
    <div v-for="n in count" :key="n" class="vbox-poster-skeleton">
      <div class="vbox-poster-skeleton__cover"></div>
      <div class="vbox-poster-skeleton__line"></div>
      <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
    </div>
  </div>
</template>
