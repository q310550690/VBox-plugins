<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Hongguo episode picker wrapper around the shared VBox UI Kit component.
import { computed } from 'vue'
import { VideoEpisodeSheet } from '@vbox/ui-kit'
import type { VideoEpisode, VideoEpisodeProgress } from '@vbox/ui-kit'
import type { Episode } from '../api/types'
import type { EpisodeProgress } from '../services/watch-history'

const props = withDefaults(
  defineProps<{
    open: boolean
    episodes: Episode[]
    activeIndex: number
    seriesTitle?: string
    seriesCover?: string
    seriesDescription?: string
    episodeCount?: number
    progress?: Record<string, EpisodeProgress>
  }>(),
  {
    seriesTitle: '',
    seriesCover: '',
    seriesDescription: '',
    episodeCount: 0,
    progress: () => ({}),
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', index: number): void
}>()

const kitEpisodes = computed<VideoEpisode[]>(() =>
  props.episodes.map((episode, index) => ({
    id: episode.vid || String(index),
    number: episode.index > 0 ? episode.index : undefined,
    title: episode.title,
    description: episode.description,
    cover: episode.cover,
    durationSec: episode.duration,
  })),
)

const kitProgress = computed<Record<string, VideoEpisodeProgress>>(() => {
  const out: Record<string, VideoEpisodeProgress> = {}
  for (const [id, record] of Object.entries(props.progress)) {
    out[id] = {
      positionSec: Math.max(0, record.positionMs / 1000),
      durationSec: Math.max(0, record.durationMs / 1000),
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
    :series-title="seriesTitle"
    :series-cover="seriesCover"
    :series-description="seriesDescription"
    :episode-count="episodeCount"
    :progress="kitProgress"
    @close="emit('close')"
    @select="emit('select', $event)"
  />
</template>
