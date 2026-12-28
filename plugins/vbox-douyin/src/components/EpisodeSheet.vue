<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Bottom episode picker aligned with Hongguo's EpisodeSheet: fixed-height
// glass sheet, 112px cards with cover/title/progress and a translate3d virtual
// window (no native scrollbar / scroll event freeze).
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinAweme } from '../api/types'
import { formatDuration } from '../format'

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

const SHEET_CARD_HEIGHT = 112
const SHEET_CARD_GAP = 8
const SHEET_STRIDE = SHEET_CARD_HEIGHT + SHEET_CARD_GAP
const SHEET_OVERSCAN = 5

const viewportRef = ref<HTMLElement | null>(null)
const sheetOffset = ref(0)
const sheetAnimate = ref(false)
const sheetViewportHeight = ref(420)
let resizeObserver: ResizeObserver | null = null

const totalHeight = computed(() => {
  const count = props.episodes.length
  if (count <= 0) return 0
  return count * SHEET_CARD_HEIGHT + Math.max(0, count - 1) * SHEET_CARD_GAP
})

const maxOffset = computed(() =>
  Math.max(0, totalHeight.value - Math.max(0, sheetViewportHeight.value)),
)

function clampOffset(value: number): number {
  return Math.max(0, Math.min(maxOffset.value, value))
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
  const total = Math.max(1, totalHeight.value)
  return Math.min(viewportHeight, Math.max(28, (viewportHeight * viewportHeight) / total))
})

const thumbTop = computed(() => {
  if (maxOffset.value <= 0) return 0
  const range = Math.max(1, sheetViewportHeight.value - thumbHeight.value)
  return (sheetOffset.value / maxOffset.value) * range
})

function episodeNumber(episode: DouyinAweme, index: number): number {
  return episode.episodeInMix > 0 ? episode.episodeInMix : index + 1
}

function episodeHeading(episode: DouyinAweme, index: number): string {
  const number = episodeNumber(episode, index)
  const base = `第 ${number} 集`
  const raw = (episode.desc || '').trim().replace(/\s+/g, ' ')
  if (!raw) return base
  const compact = raw.replace(/\s+/g, '')
  if (
    compact === `${number}` ||
    compact === `${number}集` ||
    compact === `第${number}集` ||
    compact === `第${number}话`
  ) {
    return base
  }
  return `${base} · ${raw}`
}

function episodeDescription(episode: DouyinAweme): string {
  const own = (episode.desc || '').trim()
  if (own) return own
  const series = (props.mixDesc || '').trim()
  return series || '暂无简介'
}

function episodeDuration(episode: DouyinAweme): string {
  return episode.durationSec > 0 ? formatDuration(episode.durationSec) : ''
}

function progressPercent(episode: DouyinAweme, _index: number): number {
  const record = props.progress[episode.id]
  if (!record) return 0
  if (record.positionSec <= 0) return 0
  const total = record.durationSec > 0 ? record.durationSec : episode.durationSec
  if (total <= 0) return 1
  const percent = Math.min(100, Math.max(0, (record.positionSec / total) * 100))
  return percent >= 98 ? 100 : percent
}

function progressLabel(episode: DouyinAweme, index: number): string {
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
  const clamped = clampOffset(next)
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
  if (maxOffset.value <= 1) return
  let delta = event.deltaY
  if (!delta) delta = event.deltaX
  if (!delta) return
  if (event.deltaMode === 1) delta *= 16
  else if (event.deltaMode === 2) delta *= Math.max(1, sheetViewportHeight.value)
  setSheetOffset(sheetOffset.value + delta, true)
}

function observeViewport(): void {
  const viewport = viewportRef.value
  if (!viewport) return
  sheetViewportHeight.value = viewport.clientHeight || 420
  if (typeof ResizeObserver === 'undefined') return
  resizeObserver?.disconnect()
  resizeObserver = new ResizeObserver(() => {
    const current = viewportRef.value
    if (!current) return
    sheetViewportHeight.value = current.clientHeight || 420
    sheetOffset.value = clampOffset(sheetOffset.value)
  })
  resizeObserver.observe(viewport)
}

function unbindViewport(): void {
  resizeObserver?.disconnect()
  resizeObserver = null
}

function alignActiveToFirst(): void {
  const targetIndex = props.activeIndex >= 0 ? props.activeIndex : 0
  setSheetOffset(targetIndex * SHEET_STRIDE, false)
}

let thumbDrag: { pointerId: number; startY: number; startOffset: number } | null = null

function onThumbPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  if (maxOffset.value <= 1) return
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
  const delta = ((event.clientY - thumbDrag.startY) / range) * maxOffset.value
  sheetAnimate.value = false
  sheetOffset.value = clampOffset(thumbDrag.startOffset + delta)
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
      unbindViewport()
      sheetAnimate.value = false
      return
    }
    const justOpened = !previous || !previous[0]
    const activeChanged = !!previous && previous[1] !== activeIndex
    void nextTick(() => {
      observeViewport()
      if (justOpened || activeChanged) alignActiveToFirst()
      else sheetOffset.value = clampOffset(sheetOffset.value)
    })
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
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
    setSheetOffset(maxOffset.value, false)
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
  unbindViewport()
})
</script>

<template>
  <Transition name="dy-episode-layer">
    <div v-if="open" class="dy-episode-layer">
      <div class="dy-episode-backdrop" @click="emit('close')"></div>
      <section
        class="dy-episode-sheet"
        data-vbox-scroll-ignore
        role="dialog"
        aria-modal="true"
        aria-label="选集"
        @click.stop
        @wheel.prevent.stop="onSheetWheel"
      >
        <header class="dy-episode-head">
          <div class="dy-episode-head-main">
            <div class="dy-sheet-title">
              <AppIcon name="list" :size="16" />
              <span>选集</span>
              <small v-if="episodes.length">
                {{ activeHeading() }} / 共 {{ episodeCount || episodes.length }} 集
              </small>
            </div>
            <p v-if="mixTitle" class="dy-sheet-sub">{{ mixTitle }}</p>
          </div>
          <div class="dy-sheet-actions">
            <button
              v-if="hasMore"
              type="button"
              class="dy-sheet-more vbox-btn vbox-btn--sm"
              :disabled="loadingMore"
              @click="emit('load-more')"
            >
              {{ loadingMore ? '加载中…' : '加载更多' }}
            </button>
            <button
              type="button"
              class="dy-icon-btn vbox-icon-btn"
              aria-label="关闭选集"
              @click="emit('close')"
            >
              <AppIcon name="close" :size="16" />
            </button>
          </div>
        </header>

        <div v-if="episodes.length" class="dy-episode-scroll-shell">
          <div ref="viewportRef" class="dy-episode-scroll">
            <div
              class="dy-episode-list"
              :class="{ 'is-animating': sheetAnimate }"
              :style="{ transform: `translate3d(0, ${-sheetOffset}px, 0)` }"
              role="list"
            >
              <div
                v-if="leadingSpacerHeight > 0"
                class="dy-episode-spacer"
                :style="{ height: `${leadingSpacerHeight}px` }"
                aria-hidden="true"
              ></div>
              <button
                v-for="entry in visibleEpisodes"
                :key="entry.episode.id || entry.index"
                type="button"
                class="dy-episode-card"
                :class="{ 'is-active': entry.index === activeIndex }"
                role="listitem"
                :aria-current="entry.index === activeIndex ? 'true' : undefined"
                :aria-label="`${episodeHeading(entry.episode, entry.index)}，${progressLabel(entry.episode, entry.index)}`"
                @click="emit('select', entry.index)"
              >
                <span class="dy-episode-cover">
                  <MediaCover
                    :src="entry.episode.cover || mixCover"
                    :alt="episodeHeading(entry.episode, entry.index)"
                    fill
                    icon="clapperboard"
                  />
                  <span v-if="entry.index === activeIndex" class="dy-episode-playing">
                    <AppIcon name="play" :size="11" />
                    正在播放
                  </span>
                </span>
                <span class="dy-episode-body">
                  <span class="dy-episode-title-row">
                    <span class="dy-episode-title">{{ episodeHeading(entry.episode, entry.index) }}</span>
                    <span v-if="episodeDuration(entry.episode)" class="dy-episode-duration">
                      {{ episodeDuration(entry.episode) }}
                    </span>
                  </span>
                  <span class="dy-episode-desc">{{ episodeDescription(entry.episode) }}</span>
                  <span class="dy-episode-progress-row">
                    <span class="dy-episode-progress-track" aria-hidden="true">
                      <span
                        class="dy-episode-progress-fill"
                        :class="{ 'is-done': progressPercent(entry.episode, entry.index) >= 98 }"
                        :style="{ width: `${progressPercent(entry.episode, entry.index)}%` }"
                      />
                    </span>
                    <span
                      class="dy-episode-progress-text"
                      :class="{ 'is-unwatched': progressPercent(entry.episode, entry.index) <= 0 }"
                    >
                      {{ progressLabel(entry.episode, entry.index) }}
                    </span>
                  </span>
                </span>
              </button>
              <div
                v-if="trailingSpacerHeight > 0"
                class="dy-episode-spacer"
                :style="{ height: `${trailingSpacerHeight}px` }"
                aria-hidden="true"
              ></div>
            </div>
          </div>
          <div
            v-if="maxOffset > 1"
            class="dy-episode-thumb"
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
        <div v-else class="dy-drawer-state vbox-empty vbox-empty--plain">
          <AppIcon name="list" :size="24" />
          <strong>该合集暂无可播放视频</strong>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.dy-episode-layer {
  position: absolute;
  inset: 0;
  z-index: 90;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
}

.dy-episode-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.46);
}

.dy-episode-sheet {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: 80%;
  max-width: none;
  height: min(calc(100vh - 24px), 424px);
  max-height: calc(100vh - 24px);
  padding: var(--space-2, 8px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-md, 8px);
  background: rgba(18, 18, 22, 0.72);
  color: rgba(255, 255, 255, 0.9);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(14px) saturate(140%);
  -webkit-backdrop-filter: blur(14px) saturate(140%);
}

.dy-episode-layer-enter-active,
.dy-episode-layer-leave-active {
  transition: opacity 0.2s ease;
}

.dy-episode-layer-enter-active .dy-episode-sheet,
.dy-episode-layer-leave-active .dy-episode-sheet {
  transition: transform 0.22s ease;
}

.dy-episode-layer-enter-from,
.dy-episode-layer-leave-to {
  opacity: 0;
}

.dy-episode-layer-enter-from .dy-episode-sheet,
.dy-episode-layer-leave-to .dy-episode-sheet {
  transform: translateY(100%);
}

.dy-episode-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 12px);
  height: 46px;
}

.dy-episode-head-main {
  flex: 1;
  min-width: 0;
}

.dy-sheet-title {
  display: flex;
  align-items: center;
  gap: var(--space-2, 8px);
  min-width: 0;
  color: rgba(255, 255, 255, 0.94);
  font-size: var(--fs-body, 13px);
  font-weight: 600;
}

.dy-sheet-title small {
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta, 12px) * 0.95);
  font-weight: 400;
  white-space: nowrap;
}

.dy-sheet-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2, 8px);
}

.dy-sheet-sub {
  margin: var(--space-1, 4px) 0 0;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta, 12px) * 0.95);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-sheet-more.vbox-btn {
  height: 30px;
  min-height: 30px;
  padding: 0 var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-pill, 999px);
  background: rgba(8, 12, 18, 0.32);
  color: rgba(255, 255, 255, 0.8);
  font-size: var(--fs-meta, 12px);
  box-shadow: none;
}

.dy-sheet-more.vbox-btn:hover:not(:disabled) {
  border-color: rgba(255, 255, 255, 0.3);
  background: rgba(8, 12, 18, 0.5);
  color: #fff;
}

.dy-episode-scroll-shell {
  position: relative;
  flex: 1;
  min-height: 0;
  margin-top: var(--space-2, 8px);
}

.dy-episode-scroll {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.dy-episode-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
  padding: 0;
  will-change: transform;
  transition: none;
}

.dy-episode-list.is-animating {
  transition: transform 0.18s cubic-bezier(0.22, 0.61, 0.36, 1);
}

.dy-episode-thumb {
  position: absolute;
  top: 0;
  right: -6px;
  width: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.28);
  cursor: pointer;
  touch-action: none;
  transition: background-color 0.16s ease;
}

.dy-episode-thumb:hover {
  background: rgba(255, 255, 255, 0.46);
}

.dy-episode-spacer {
  flex: none;
  width: 100%;
  pointer-events: none;
}

.dy-episode-card {
  box-sizing: border-box;
  display: flex;
  flex: none;
  align-items: stretch;
  gap: var(--space-3, 12px);
  width: 100%;
  height: 112px;
  padding: var(--space-2, 8px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg, 12px);
  background: rgba(255, 255, 255, 0.05);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease;
}

.dy-episode-card:hover {
  border-color: rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.1);
}

.dy-episode-card.is-active {
  border-color: color-mix(in srgb, var(--accent, #8ab4ff) 55%, transparent);
  background: color-mix(in srgb, var(--accent, #8ab4ff) 16%, rgba(255, 255, 255, 0.06));
}

.dy-episode-cover {
  position: relative;
  flex: none;
  width: 64px;
  height: 94px;
  overflow: hidden;
  border-radius: var(--radius-md, 8px);
  background: rgba(255, 255, 255, 0.08);
}

.dy-episode-cover :deep(.media-cover) {
  width: 100%;
  height: 100%;
  aspect-ratio: auto !important;
  border: 0;
  border-radius: var(--radius-md, 8px);
}

.dy-episode-playing {
  position: absolute;
  left: var(--space-1, 4px);
  bottom: var(--space-1, 4px);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1, 4px);
  padding: calc(var(--space-1, 4px) / 2) var(--space-1, 4px);
  border-radius: var(--radius-pill, 999px);
  background: rgba(8, 12, 18, 0.72);
  color: #fff;
  font-size: calc(var(--fs-meta, 12px) * 0.75);
  font-weight: 600;
  line-height: 1.2;
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.dy-episode-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1, 4px);
  min-width: 0;
}

.dy-episode-title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2, 8px);
}

.dy-episode-title {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.92);
  font-size: var(--fs-body, 13px);
  font-weight: 650;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-episode-card.is-active .dy-episode-title {
  color: color-mix(in srgb, var(--accent, #8ab4ff) 55%, #fff);
}

.dy-episode-duration {
  flex: none;
  color: rgba(255, 255, 255, 0.42);
  font-size: calc(var(--fs-meta, 12px) * 0.85);
  font-variant-numeric: tabular-nums;
}

.dy-episode-desc {
  display: -webkit-box;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta, 12px) * 0.95);
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.dy-episode-progress-row {
  display: flex;
  align-items: center;
  gap: var(--space-2, 8px);
  margin-top: auto;
}

.dy-episode-progress-track {
  position: relative;
  flex: 1;
  height: 3px;
  overflow: hidden;
  border-radius: var(--radius-pill, 999px);
  background: rgba(255, 255, 255, 0.12);
}

.dy-episode-progress-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: color-mix(in srgb, var(--accent, #8ab4ff) 82%, #fff);
}

.dy-episode-progress-fill.is-done {
  background: rgba(255, 255, 255, 0.55);
}

.dy-episode-progress-text {
  flex: none;
  color: rgba(255, 255, 255, 0.62);
  font-size: calc(var(--fs-meta, 12px) * 0.85);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dy-episode-progress-text.is-unwatched {
  color: rgba(255, 255, 255, 0.34);
}

@media (prefers-reduced-motion: reduce) {
  .dy-episode-list.is-animating {
    transition: none;
  }
}
</style>
