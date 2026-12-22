<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Compact bottom-left drama metadata without repeated counters.
defineProps<{
  title: string
  description: string
  tags: string[]
  episodeNumber: number
  episodeTotal?: number
}>()
</script>

<template>
  <div class="hg-meta-area">
    <div class="hg-meta-info">
      <div class="hg-title-row">
        <h1 class="hg-title">{{ title }}</h1>
        <span v-if="episodeNumber > 0" class="hg-title-episode">
          第{{ episodeNumber }}集<template v-if="(episodeTotal ?? 0) > 0"> / 共{{ episodeTotal }}集</template>
        </span>
      </div>
      <p class="hg-desc">{{ description }}</p>
      <div v-if="tags.length" class="hg-tags">
        <span v-for="tag in tags" :key="tag">{{ tag }}</span>
      </div>
    </div>
  </div>
</template>
