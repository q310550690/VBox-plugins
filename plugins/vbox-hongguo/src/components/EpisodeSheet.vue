<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Bottom half-screen episode picker for the immersive player. Shows episode
// cover, title, intro, duration and local watch progress with the active item
// scrolled into view. Surface, radius and padding follow the host player
// control popovers.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { Episode } from '../api/types'
import type { EpisodeProgress } from '../services/watch-history'
import { formatDuration } from '../format'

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

const scrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)

function episodeNumber(episode: Episode, index: number): number {
  return episode.index > 0 ? episode.index : index + 1
}

function episodeHeading(episode: Episode, index: number): string {
  const number = episodeNumber(episode, index)
  const base = `第 ${number} 集`
  const raw = (episode.title || '').trim()
  if (!raw) return base
  const compact = raw.replace(/\s+/g, '')
  if (
    compact === `${number}` ||
    compact === `${number}集` ||
    compact === `${number}话` ||
    compact === `第${number}集` ||
    compact === `第${number}话`
  ) {
    return base
  }
  return `${base} · ${raw}`
}

function episodeDescription(episode: Episode): string {
  const own = (episode.description || '').trim()
  if (own) return own
  const series = (props.seriesDescription || '').trim()
  return series || '暂无简介'
}

function episodeDuration(episode: Episode): string {
  return episode.duration > 0 ? formatDuration(episode.duration) : ''
}

function progressPercent(episode: Episode, index: number): number {
  const record = props.progress[episode.vid]
  if (record) {
    if (record.positionMs <= 0) return 0
    const total = record.durationMs > 0 ? record.durationMs : Math.max(0, episode.duration) * 1000
    if (total <= 0) return 1
    return Math.min(100, Math.max(0, (record.positionMs / total) * 100))
  }
  if (index === props.activeIndex) return 0
  return 0
}

function progressLabel(episode: Episode, index: number): string {
  const percent = progressPercent(episode, index)
  if (percent <= 0) return '未观看'
  if (percent >= 98) return '已看完'
  const record = props.progress[episode.vid]
  const positionSec = record ? Math.max(0, Math.floor(record.positionMs / 1000)) : 0
  return positionSec > 0
    ? `已看 ${Math.round(percent)}% · ${formatDuration(positionSec)}`
    : `已看 ${Math.round(percent)}%`
}

function activeHeading(): string {
  if (props.activeIndex < 0 || !props.episodes.length) return ''
  const episode = props.episodes[props.activeIndex] || props.episodes[0]
  return `第 ${episodeNumber(episode, props.activeIndex)} 集`
}

function scrollActive(): void {
  const root = scrollRef.value?.wrapRef
  if (!root || props.activeIndex < 0) return
  const target = root.querySelector<HTMLElement>('.hg-episode-card.is-active')
  if (!target || typeof target.scrollIntoView !== 'function') return
  try {
    target.scrollIntoView({ block: 'center' })
  } catch {
    // jsdom / older engines may not implement scrollIntoView options.
  }
}

watch(
  () => [props.open, props.activeIndex, props.episodes.length] as const,
  () => {
    if (props.open) void nextTick(scrollActive)
  },
)

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (typeof window === 'undefined') return
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Transition name="hg-episode-layer">
    <div v-if="open" class="hg-episode-layer">
      <div class="hg-episode-backdrop" @click="emit('close')"></div>
      <section
        class="hg-episode-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="选集"
        @click.stop
        @wheel.stop
      >
        <header class="hg-episode-head">
          <div class="hg-episode-head-main">
            <div class="hg-sheet-title">
              <AppIcon name="list" :size="16" />
              <span>选集</span>
              <small v-if="episodes.length">
                {{ activeHeading() }} / 共 {{ episodeCount || episodes.length }} 集
              </small>
            </div>
            <p v-if="seriesTitle" class="hg-sheet-sub">{{ seriesTitle }}</p>
          </div>
          <button type="button" class="hg-icon-btn" aria-label="关闭选集" @click="emit('close')">
            <AppIcon name="close" :size="16" />
          </button>
        </header>

        <ElScrollbar v-if="episodes.length" ref="scrollRef" class="hg-episode-scroll">
          <div class="hg-episode-list" role="list">
            <button
              v-for="(episode, index) in episodes"
              :key="episode.vid || index"
              type="button"
              class="hg-episode-card"
              :class="{ 'is-active': index === activeIndex }"
              role="listitem"
              :aria-current="index === activeIndex ? 'true' : undefined"
              :aria-label="`${episodeHeading(episode, index)}，${progressLabel(episode, index)}`"
              @click="emit('select', index)"
            >
              <span class="hg-episode-cover">
                <MediaCover
                  :src="episode.cover || seriesCover"
                  :alt="`${episodeHeading(episode, index)} 封面`"
                  fill
                  icon="clapperboard"
                />
                <span v-if="index === activeIndex" class="hg-episode-playing">
                  <AppIcon name="play" :size="11" />
                  正在播放
                </span>
              </span>
              <span class="hg-episode-body">
                <span class="hg-episode-title-row">
                  <span class="hg-episode-title">{{ episodeHeading(episode, index) }}</span>
                  <span v-if="episodeDuration(episode)" class="hg-episode-duration">
                    {{ episodeDuration(episode) }}
                  </span>
                </span>
                <span class="hg-episode-desc">{{ episodeDescription(episode) }}</span>
                <span class="hg-episode-progress-row">
                  <span class="hg-episode-progress-track" aria-hidden="true">
                    <span
                      class="hg-episode-progress-fill"
                      :class="{ 'is-done': progressPercent(episode, index) >= 98 }"
                      :style="{ width: `${progressPercent(episode, index)}%` }"
                    />
                  </span>
                  <span
                    class="hg-episode-progress-text"
                    :class="{ 'is-unwatched': progressPercent(episode, index) <= 0 }"
                  >
                    {{ progressLabel(episode, index) }}
                  </span>
                </span>
              </span>
            </button>
          </div>
        </ElScrollbar>
        <div v-else class="hg-panel-empty">该短剧暂无分集信息</div>
      </section>
    </div>
  </Transition>
</template>
