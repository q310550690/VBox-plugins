<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Douyin episode picker wrapper around the shared VBox UI Kit component.
import { computed } from 'vue'
import { VideoEpisodeSheet } from '@vbox/ui-kit'
import type { VideoEpisode, VideoEpisodeProgress } from '@vbox/ui-kit'
import type { DouyinAweme } from '../api/types'

export interface DouyinEpisodeProgress {
  positionSec: number
  durationSec: number
}

const props = withDefaults(
  defineProps<{
    open: boolean
    episodes: DouyinAweme[]
    activeIndex: number
    mixTitle?: string
    mixCover?: string
    mixDesc?: string
    episodeCount?: number
    progress?: Record<string, DouyinEpisodeProgress>
    hasMore?: boolean
    loadingMore?: boolean
  }>(),
  {
    mixTitle: '',
    mixCover: '',
    mixDesc: '',
    episodeCount: 0,
    progress: () => ({}),
    hasMore: false,
    loadingMore: false,
  },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select', index: number): void
  (event: 'load-more'): void
}>()

const kitEpisodes = computed<VideoEpisode[]>(() =>
  props.episodes.map((aweme, index) => ({
    id: aweme.id || String(index),
    number: aweme.episodeInMix > 0 ? aweme.episodeInMix : undefined,
    title: aweme.desc,
    description: aweme.desc,
    cover: aweme.cover,
    durationSec: aweme.durationSec,
  })),
)

const kitProgress = computed<Record<string, VideoEpisodeProgress>>(() => {
  const out: Record<string, VideoEpisodeProgress> = {}
  for (const [id, record] of Object.entries(props.progress)) {
    out[id] = {
      positionSec: Math.max(0, record.positionSec),
      durationSec: Math.max(0, record.durationSec),
    }
  }
  return out
})
</script>

<template>
  <VideoEpisodeSheet
    :open="open"
    :episodes="kitEpisodes"
    :active-index="activeIndex"
    :series-title="mixTitle"
    :series-cover="mixCover"
    :series-description="mixDesc"
    :episode-count="episodeCount"
    :progress="kitProgress"
    :has-more="hasMore"
    :loading-more="loadingMore"
    empty-text="该合集暂无可播放视频"
    @close="emit('close')"
    @select="emit('select', $event)"
    @load-more="emit('load-more')"
  />
</template>
