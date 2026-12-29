<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared bottom episode picker for VBox video plugins. Surface, radius,
// typography, 112px virtualized cards and overlay scrollbar come from the
// VBox UI Kit (.vbox-video-* classes), so every plugin renders identically.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { VideoEpisode, VideoEpisodeProgress } from './types'

const props = withDefaults(
  defineProps<{
    open: boolean
    episodes: VideoEpisode[]
    activeIndex: number
    seriesTitle?: string
    seriesCover?: string
    seriesDescription?: string
    episodeCount?: number
    progress?: Record<string, VideoEpisodeProgress>
    hasMore?: boolean
    loadingMore?: boolean
    emptyText?: string
    ariaLabel?: string
    /** 分集封面防盗链图床的请求头 */
    coverReferer?: string
    coverUserAgent?: string
  }>(),
  {
    seriesTitle: '',
    seriesCover: '',
    seriesDescription: '',
    episodeCount: 0,
    progress: () => ({}),
    hasMore: false,
    loadingMore: false,
    emptyText: '该剧集暂无分集信息',
    ariaLabel: '选集',
    coverReferer: '',
    coverUserAgent: '',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', index: number): void
  (e: 'load-more'): void
}>()

const viewportRef = ref<HTMLElement | null>(null)

const SHEET_CARD_HEIGHT = 112
const SHEET_CARD_GAP = 8
const SHEET_STRIDE = SHEET_CARD_HEIGHT + SHEET_CARD_GAP
const SHEET_OVERSCAN = 5

const sheetOffset = ref(0)
const sheetAnimate = ref(false)
const sheetViewportHeight = ref(420)
let sheetResizeObserver: ResizeObserver | null = null

const sheetTotalHeight = computed(() => {
  const count = props.episodes.length
  if (count <= 0) return 0
  return count * SHEET_CARD_HEIGHT + Math.max(0, count - 1) * SHEET_CARD_GAP
})

const sheetMaxOffset = computed(() =>
  Math.max(0, sheetTotalHeight.value - Math.max(0, sheetViewportHeight.value)),
)

function clampSheetOffset(value: number): number {
  return Math.max(0, Math.min(sheetMaxOffset.value, value))
}

const sheetWindow = computed(() => {
  const count = props.episodes.length
  if (count <= 0) return { start: 0, end: 0 }
  const viewportHeight = Math.max(1, sheetViewportHeight.value || 420)
  const first = Math.floor(sheetOffset.value / SHEET_STRIDE)
  const last = Math.min(count, Math.ceil((sheetOffset.value + viewportHeight) / SHEET_STRIDE))
  const start = Math.max(0, first - SHEET_OVERSCAN)
  const end = Math.min(count, last + SHEET_OVERSCAN)
  return { start, end }
})

const visibleEpisodes = computed(() => {
  const { start, end } = sheetWindow.value
  return props.episodes.slice(start, end).map((episode, offset) => ({
    episode,
    index: start + offset,
  }))
})

const leadingSpacerHeight = computed(() => {
  const start = sheetWindow.value.start
  return start > 0 ? start * SHEET_STRIDE - SHEET_CARD_GAP : 0
})

const trailingSpacerHeight = computed(() => {
  const remaining = Math.max(0, props.episodes.length - sheetWindow.value.end)
  return remaining > 0 ? remaining * SHEET_STRIDE - SHEET_CARD_GAP : 0
})

const thumbHeight = computed(() => {
  const viewportHeight = Math.max(1, sheetViewportHeight.value)
  const totalHeight = Math.max(1, sheetTotalHeight.value)
  return Math.min(viewportHeight, Math.max(28, (viewportHeight * viewportHeight) / totalHeight))
})

const thumbTop = computed(() => {
  const maxOffset = sheetMaxOffset.value
  if (maxOffset <= 0) return 0
  const range = Math.max(1, sheetViewportHeight.value - thumbHeight.value)
  return (sheetOffset.value / maxOffset) * range
})

function formatDuration(seconds: number): string {
  const total = Math.floor(Number(seconds) || 0)
  if (!Number.isFinite(total) || total <= 0) return ''
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (value: number): string => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`
}

function episodeNumber(episode: VideoEpisode, index: number): number {
  return episode.number && episode.number > 0 ? episode.number : index + 1
}

function episodeHeading(episode: VideoEpisode, index: number): string {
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

function episodeDescription(episode: VideoEpisode): string {
  const own = (episode.description || '').trim()
  if (own) return own
  const series = (props.seriesDescription || '').trim()
  return series || '暂无简介'
}

function episodeDuration(episode: VideoEpisode): string {
  return formatDuration(episode.durationSec || 0)
}

function progressPercent(episode: VideoEpisode, _index: number): number {
  const record = props.progress[episode.id]
  if (!record || record.positionSec <= 0) return 0
  const total = record.durationSec > 0 ? record.durationSec : episode.durationSec || 0
  if (total <= 0) return 1
  const percent = Math.min(100, Math.max(0, (record.positionSec / total) * 100))
  // 与「追完」阈值保持一致：达到 98% 视为看完，进度条直接显示 100%
  return percent >= 98 ? 100 : percent
}

function progressLabel(episode: VideoEpisode, index: number): string {
  const percent = progressPercent(episode, index)
  if (percent <= 0) return '未观看'
  if (percent >= 98) return '已看完'
  const record = props.progress[episode.id]
  const positionSec = record ? Math.max(0, Math.floor(record.positionSec)) : 0
  return positionSec > 0
    ? `已看 ${Math.round(percent)}% · ${formatDuration(positionSec)}`
    : `已看 ${Math.round(percent)}%`
}

function activeHeading(): string {
  if (props.activeIndex < 0 || !props.episodes.length) return ''
  const episode = props.episodes[props.activeIndex] || props.episodes[0]
  return `第 ${episodeNumber(episode, props.activeIndex)} 集`
}

function setSheetOffset(next: number, animate: boolean): void {
  const clamped = clampSheetOffset(next)
  if (animate) {
    sheetAnimate.value = true
    sheetOffset.value = clamped
    return
  }
  sheetAnimate.value = false
  sheetOffset.value = clamped
  requestAnimationFrame(() => {
    if (props.open) sheetAnimate.value = true
  })
}

function onSheetWheel(event: WheelEvent): void {
  if (sheetMaxOffset.value <= 1) return
  let delta = event.deltaY
  if (!delta) delta = event.deltaX
  if (!delta) return
  if (event.deltaMode === 1) delta *= 16
  else if (event.deltaMode === 2) delta *= Math.max(1, sheetViewportHeight.value)
  setSheetOffset(sheetOffset.value + delta, true)
}

function observeSheetViewport(): void {
  const viewport = viewportRef.value
  if (!viewport) return
  sheetViewportHeight.value = viewport.clientHeight || 420
  if (typeof ResizeObserver === 'undefined') return
  sheetResizeObserver?.disconnect()
  sheetResizeObserver = new ResizeObserver(() => {
    const current = viewportRef.value
    if (!current) return
    sheetViewportHeight.value = current.clientHeight || 420
    sheetOffset.value = clampSheetOffset(sheetOffset.value)
  })
  sheetResizeObserver.observe(viewport)
}

function unbindSheetViewport(): void {
  sheetResizeObserver?.disconnect()
  sheetResizeObserver = null
}

function alignActiveEpisodeToFirst(): void {
  const targetIndex = props.activeIndex >= 0 ? props.activeIndex : 0
  setSheetOffset(targetIndex * SHEET_STRIDE, false)
}

let thumbDrag: { pointerId: number; startY: number; startOffset: number } | null = null

function onThumbPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  if (sheetMaxOffset.value <= 1) return
  event.preventDefault()
  event.stopPropagation()
  const thumb = event.currentTarget as HTMLElement
  thumbDrag = { pointerId: event.pointerId, startY: event.clientY, startOffset: sheetOffset.value }
  sheetAnimate.value = false
  try {
    thumb.setPointerCapture(event.pointerId)
  } catch {
    // Pointer capture unavailable.
  }
}

function onThumbPointerMove(event: PointerEvent): void {
  if (!thumbDrag || event.pointerId !== thumbDrag.pointerId) return
  const range = Math.max(1, sheetViewportHeight.value - thumbHeight.value)
  const delta = ((event.clientY - thumbDrag.startY) / range) * sheetMaxOffset.value
  sheetAnimate.value = false
  sheetOffset.value = clampSheetOffset(thumbDrag.startOffset + delta)
}

function onThumbPointerUp(event: PointerEvent): void {
  if (!thumbDrag || event.pointerId !== thumbDrag.pointerId) return
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
  } catch {
    // Pointer capture already released.
  }
  thumbDrag = null
}

watch(
  () => [props.open, props.activeIndex, props.episodes.length] as const,
  ([open, activeIndex], previous) => {
    if (!open) {
      unbindSheetViewport()
      sheetAnimate.value = false
      return
    }
    const justOpened = !previous || !previous[0]
    const activeChanged = !!previous && previous[1] !== activeIndex
    void nextTick(() => {
      observeSheetViewport()
      if (justOpened || activeChanged) {
        // 打开/切换当前集时把当前集对齐到第一张卡片位置，而不是居中或留空位。
        alignActiveEpisodeToFirst()
      } else {
        sheetOffset.value = clampSheetOffset(sheetOffset.value)
      }
    })
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (!props.open) return
  const viewportHeight = Math.max(1, sheetViewportHeight.value || 420)
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    setSheetOffset(sheetOffset.value + SHEET_STRIDE, true)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    setSheetOffset(sheetOffset.value - SHEET_STRIDE, true)
  } else if (event.key === 'PageDown') {
    event.preventDefault()
    setSheetOffset(sheetOffset.value + viewportHeight * 0.85, true)
  } else if (event.key === 'PageUp') {
    event.preventDefault()
    setSheetOffset(sheetOffset.value - viewportHeight * 0.85, true)
  } else if (event.key === 'Home') {
    event.preventDefault()
    setSheetOffset(0, false)
  } else if (event.key === 'End') {
    event.preventDefault()
    setSheetOffset(sheetMaxOffset.value, false)
  }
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
  unbindSheetViewport()
})
</script>

<template>
  <Transition name="vbox-video-episode-layer">
    <div v-if="open" class="vbox-video-episode-layer">
      <div class="vbox-video-episode-backdrop" @click="emit('close')"></div>
      <section
        class="vbox-video-episode-sheet"
        data-vbox-scroll-ignore
        role="dialog"
        aria-modal="true"
        :aria-label="ariaLabel"
        @click.stop
        @wheel.prevent.stop="onSheetWheel"
      >
        <header class="vbox-video-episode-head">
          <div class="vbox-video-episode-head-main">
            <div class="vbox-video-sheet-title">
              <AppIcon name="list" :size="16" />
              <span>选集</span>
              <small v-if="episodes.length">
                {{ activeHeading() }} / 共 {{ episodeCount || episodes.length }} 集
              </small>
            </div>
            <p v-if="seriesTitle" class="vbox-video-sheet-sub">{{ seriesTitle }}</p>
          </div>
          <div v-if="hasMore" class="vbox-video-sheet-actions">
            <button
              type="button"
              class="vbox-video-sheet-more"
              :disabled="loadingMore"
              @click="emit('load-more')"
            >
              {{ loadingMore ? '加载中…' : '加载更多' }}
            </button>
          </div>
          <button
            type="button"
            class="vbox-video-icon-btn"
            aria-label="关闭选集"
            @click="emit('close')"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </header>

        <div v-if="episodes.length" class="vbox-video-episode-scroll-shell">
          <div ref="viewportRef" class="vbox-video-episode-scroll">
            <div
              class="vbox-video-episode-list"
              :class="{ 'is-animating': sheetAnimate }"
              :style="{ transform: `translate3d(0, ${-sheetOffset}px, 0)` }"
              role="list"
            >
              <div
                v-if="leadingSpacerHeight > 0"
                class="vbox-video-episode-spacer"
                :style="{ height: `${leadingSpacerHeight}px` }"
                aria-hidden="true"
              ></div>
              <button
                v-for="entry in visibleEpisodes"
                :key="entry.episode.id || entry.index"
                type="button"
                class="vbox-video-episode-card"
                :class="{ 'is-active': entry.index === activeIndex }"
                role="listitem"
                :aria-current="entry.index === activeIndex ? 'true' : undefined"
                :aria-label="`${episodeHeading(entry.episode, entry.index)}，${progressLabel(entry.episode, entry.index)}`"
                @click="emit('select', entry.index)"
              >
                <span class="vbox-video-episode-cover">
                  <MediaCover
                    :src="entry.episode.cover || seriesCover"
                    :alt="`${episodeHeading(entry.episode, entry.index)} 封面`"
                    :referer="coverReferer"
                    :user-agent="coverUserAgent"
                    fill
                    icon="clapperboard"
                  />
                  <span v-if="entry.index === activeIndex" class="vbox-video-episode-playing">
                    <AppIcon name="play" :size="11" weight="line-duotone" />
                    正在播放
                  </span>
                </span>
                <span class="vbox-video-episode-body">
                  <span class="vbox-video-episode-title-row">
                    <span class="vbox-video-episode-title">
                      {{ episodeHeading(entry.episode, entry.index) }}
                    </span>
                    <span v-if="episodeDuration(entry.episode)" class="vbox-video-episode-duration">
                      {{ episodeDuration(entry.episode) }}
                    </span>
                  </span>
                  <span class="vbox-video-episode-desc">{{ episodeDescription(entry.episode) }}</span>
                  <span class="vbox-video-episode-progress-row">
                    <span class="vbox-video-episode-progress-track" aria-hidden="true">
                      <span
                        class="vbox-video-episode-progress-fill"
                        :class="{ 'is-done': progressPercent(entry.episode, entry.index) >= 98 }"
                        :style="{ width: `${progressPercent(entry.episode, entry.index)}%` }"
                      />
                    </span>
                    <span
                      class="vbox-video-episode-progress-text"
                      :class="{ 'is-unwatched': progressPercent(entry.episode, entry.index) <= 0 }"
                    >
                      {{ progressLabel(entry.episode, entry.index) }}
                    </span>
                  </span>
                </span>
              </button>
              <div
                v-if="trailingSpacerHeight > 0"
                class="vbox-video-episode-spacer"
                :style="{ height: `${trailingSpacerHeight}px` }"
                aria-hidden="true"
              ></div>
            </div>
          </div>
          <div
            v-if="sheetMaxOffset > 1"
            class="vbox-video-episode-thumb"
            :style="{
              height: `${thumbHeight}px`,
              transform: `translate3d(0, ${thumbTop}px, 0)`,
            }"
            aria-hidden="true"
            @pointerdown="onThumbPointerDown"
            @pointermove="onThumbPointerMove"
            @pointerup="onThumbPointerUp"
            @pointercancel="onThumbPointerUp"
          ></div>
        </div>
        <div v-else class="vbox-video-panel-empty">{{ emptyText }}</div>
      </section>
    </div>
  </Transition>
</template>
