<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Compact bottom-left drama metadata with episode-sheet trigger and the
// feed/detail mode toggle. In detail mode a dedicated episode strip takes its
// own row above the title so the mode switch is immediately visible.
import { nextTick, ref, watch } from 'vue'
import AppIcon from '../AppIcon.vue'
import type { Episode } from '../../api/types'

const props = withDefaults(
  defineProps<{
    title: string
    description: string
    tags: string[]
    metaLine?: string
    castLine?: string
    following?: boolean
    followAvailable?: boolean
    episodeNumber: number
    episodeTotal?: number
    episodesAvailable?: boolean
    detailMode?: boolean
    episodes?: Episode[]
    activeEpisodeIndex?: number
  }>(),
  {
    metaLine: '',
    castLine: '',
    following: false,
    followAvailable: false,
    episodeTotal: 0,
    episodesAvailable: false,
    detailMode: false,
    episodes: () => [],
    activeEpisodeIndex: -1,
  },
)

const emit = defineEmits<{
  (e: 'open-episodes'): void
  (e: 'detail-toggle'): void
  (e: 'select-episode', index: number): void
  (e: 'open-related'): void
  (e: 'open-reviews'): void
  (e: 'toggle-follow'): void
}>()

const stripRef = ref<HTMLElement | null>(null)

function episodeOrdinal(ep: Episode, index: number): number {
  return ep.index > 0 ? ep.index : index + 1
}

function episodeLabel(ep: Episode, index: number): string {
  const number = episodeOrdinal(ep, index)
  const base = `第${number}集`
  const raw = (ep.title || '').trim()
  if (!raw) return base
  const compact = raw.replace(/\s+/g, '')
  if (
    compact === String(number) ||
    compact === `${number}集` ||
    compact === `${number}话` ||
    compact === `第${number}集` ||
    compact === `第${number}话`
  ) {
    return base
  }
  return `${base} · ${raw}`
}

function onMetaInfoClick(event: MouseEvent): void {
  if (props.detailMode) return
  const target = event.target
  if (
    target instanceof Element &&
    target.closest('button, a, input, textarea, select, [role="button"]')
  ) {
    return
  }
  emit('detail-toggle')
}

function onEpisodeRowWheel(event: WheelEvent): void {
  const strip = stripRef.value
  if (!strip) return
  event.preventDefault()
  event.stopPropagation()
  const useX = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  let delta = useX ? event.deltaX : event.deltaY
  if (event.deltaMode === 1) delta *= 16
  else if (event.deltaMode === 2) delta *= Math.max(1, strip.clientWidth)
  strip.scrollLeft += delta
}

function centerActiveEpisode(): void {
  const strip = stripRef.value
  if (!strip) return
  const target = strip.querySelector<HTMLElement>('.hg-detail-episode-chip.is-active')
  if (!target) return
  const stripRect = strip.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  if (!stripRect.width) return
  const left =
    strip.scrollLeft +
    (targetRect.left - stripRect.left) -
    (stripRect.width - targetRect.width) / 2
  const next = Math.max(0, left)
  try {
    strip.scrollTo({ left: next, behavior: 'smooth' })
  } catch {
    strip.scrollLeft = next
  }
}

watch(
  () => [props.detailMode, props.activeEpisodeIndex, props.episodes.length] as const,
  ([detailMode]) => {
    if (!detailMode) return
    void nextTick(centerActiveEpisode)
  },
  { immediate: true },
)
</script>

<template>
  <div class="hg-meta-area">
    <div
      class="hg-meta-info"
      :class="{ 'is-detail-entry': !detailMode }"
      @click="onMetaInfoClick"
    >
      <div class="hg-title-row">
        <h1 class="hg-title">{{ title }}</h1>
        <button
          v-if="episodeNumber > 0 && !detailMode"
          type="button"
          class="hg-title-episode hg-episode-link"
          :disabled="!episodesAvailable"
          :aria-label="`打开选集，当前第 ${episodeNumber} 集`"
          title="打开选集"
          @click="emit('open-episodes')"
        >
          <span>
            第{{ episodeNumber }}集<template v-if="episodeTotal > 0">
              / 共{{ episodeTotal }}集</template
            >
          </span>
          <AppIcon name="list" :size="12" />
        </button>
        <button
          v-if="!detailMode"
          type="button"
          class="hg-detail-toggle"
          :disabled="!episodesAvailable"
          @click="emit('detail-toggle')"
        >
          剧集详情 ›
        </button>
      </div>
      <p class="hg-desc">{{ description }}</p>
      <div v-if="tags.length" class="hg-tags">
        <span v-for="tag in tags" :key="tag">{{ tag }}</span>
      </div>
      <p v-if="detailMode && metaLine" class="hg-detail-facts">{{ metaLine }}</p>
      <p v-if="detailMode && castLine" class="hg-detail-cast">{{ castLine }}</p>

      <div v-if="detailMode" class="hg-detail-actions" role="group" aria-label="剧集操作">
        <button type="button" class="hg-detail-action" @click="emit('open-related')">
          <AppIcon name="list" :size="12" />
          <span>相关作品</span>
        </button>
        <button type="button" class="hg-detail-action" @click="emit('open-reviews')">
          <AppIcon name="message" :size="12" />
          <span>剧评</span>
        </button>
        <button
          v-if="followAvailable"
          type="button"
          class="hg-detail-action"
          :class="{ 'is-active': following }"
          @click="emit('toggle-follow')"
        >
          <AppIcon :name="following ? 'check' : 'star'" :size="12" />
          <span>{{ following ? '已追更' : '追更' }}</span>
        </button>
      </div>

      <div
        v-if="detailMode && episodes.length"
        class="hg-detail-episode-row"
        role="group"
        aria-label="选集"
        @wheel="onEpisodeRowWheel"
      >
        <button
          v-if="episodeNumber > 0"
          type="button"
          class="hg-detail-episode-count"
          :disabled="!episodesAvailable"
          :aria-label="`打开选集，当前第 ${episodeNumber} 集`"
          title="打开选集"
          @click="emit('open-episodes')"
        >
          <span>
            第{{ episodeNumber }}集<template v-if="episodeTotal > 0">
              / 共{{ episodeTotal }}集</template
            >
          </span>
          <AppIcon name="list" :size="12" />
        </button>
        <div ref="stripRef" class="hg-detail-episode-strip">
          <button
            v-for="(episode, index) in episodes"
            :key="episode.vid || index"
            type="button"
            class="hg-detail-episode-chip"
            :class="{ 'is-active': index === activeEpisodeIndex }"
            :aria-current="index === activeEpisodeIndex ? 'true' : undefined"
            :aria-label="episodeLabel(episode, index)"
            :title="episodeLabel(episode, index)"
            @click="emit('select-episode', index)"
          >
            <span class="hg-detail-episode-chip-text">{{ episodeLabel(episode, index) }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
