<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Horizontal continue-watching rail (aligned with hongguo ContinueWatchingRail):
// compact cards with cover progress bar, title and watched time; wheel-scrolls
// via transform to avoid host scroll handling.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { WatchRecord } from '../services/watch'
import { formatClock, formatRelativeTime } from '../format'

const props = defineProps<{
  records: WatchRecord[]
}>()

const emit = defineEmits<{
  (e: 'resume', record: WatchRecord): void
}>()

function progressPercent(record: WatchRecord): number {
  if (!record.durationSec || record.durationSec <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((record.positionSec / record.durationSec) * 100)))
}

function progressLabel(record: WatchRecord): string {
  if (record.durationSec > 0) {
    return `已看 ${formatClock(record.positionSec)} / ${formatClock(record.durationSec)}`
  }
  return `已看 ${formatClock(record.positionSec)}`
}

const lastWatchedLabel = computed(() => {
  let latest = 0
  for (const record of props.records) {
    if (record.updatedAt > latest) latest = record.updatedAt
  }
  return formatRelativeTime(latest)
})

const viewportRef = ref<HTMLElement | null>(null)
const trackRef = ref<HTMLElement | null>(null)
const offset = ref(0)
let resizeObserver: ResizeObserver | null = null

function maxOffset(): number {
  const viewport = viewportRef.value
  const track = trackRef.value
  if (!viewport || !track) return 0
  return Math.max(0, track.scrollWidth - viewport.clientWidth)
}

function clampOffset(value: number): number {
  return Math.max(0, Math.min(maxOffset(), value))
}

function onRailWheel(event: WheelEvent): void {
  const viewport = viewportRef.value
  if (!viewport) return
  if (maxOffset() <= 1) return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (!delta) return
  const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? viewport.clientWidth : 1
  offset.value = clampOffset(offset.value + delta * unit)
  event.preventDefault()
}

watch(
  () => props.records,
  () => {
    offset.value = clampOffset(offset.value)
  },
)

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && viewportRef.value) {
    resizeObserver = new ResizeObserver(() => {
      offset.value = clampOffset(offset.value)
    })
    resizeObserver.observe(viewportRef.value)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div
    v-if="records.length"
    class="dy-continue-rail"
    data-vbox-controls-hover
    role="region"
    aria-label="继续观看"
  >
    <div class="dy-continue-rail-head">
      <span class="dy-continue-rail-title">
        <AppIcon name="history" :size="13" />
        <span>继续观看</span>
      </span>
      <span v-if="lastWatchedLabel" class="dy-continue-rail-time">
        最后观看 {{ lastWatchedLabel }}
      </span>
    </div>
    <div ref="viewportRef" class="dy-continue-rail-list" @wheel="onRailWheel">
      <div
        ref="trackRef"
        class="dy-continue-rail-track"
        :style="{
          display: 'flex',
          flexWrap: 'nowrap',
          alignItems: 'center',
          gap: 'var(--space-2)',
          width: 'max-content',
          minWidth: '100%',
          willChange: 'transform',
          transform: `translate3d(${-offset}px, 0, 0)`,
        }"
      >
        <button
          v-for="record in records"
          :key="record.id"
          type="button"
          class="dy-continue-card"
          :aria-label="`继续观看 ${record.desc || '抖音作品'}`"
          :title="record.desc || '继续观看'"
          @click="emit('resume', record)"
        >
          <span class="dy-continue-card-cover">
            <MediaCover :src="record.cover" :alt="record.desc || '抖音作品'" fill icon="clapperboard" />
            <span
              v-if="progressPercent(record) > 0"
              class="dy-continue-card-progress"
              :style="{ width: `${progressPercent(record)}%` }"
            ></span>
          </span>
          <span class="dy-continue-card-body">
            <span class="dy-continue-card-title">{{ record.desc || '无标题作品' }}</span>
            <span class="dy-continue-card-sub">
              {{ progressLabel(record) }}
            </span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dy-continue-rail {
  position: absolute;
  top: calc(var(--space-4, 16px) * 4);
  right: var(--space-4, 16px);
  left: var(--space-4, 16px);
  z-index: 35;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-xl, 16px);
  /* 不用 backdrop-filter：横向滚动时半透明背景模糊会反复重算合成层，导致底层宿主播放画面闪烁 */
  background: rgba(10, 14, 20, 0.82);
  color: rgba(255, 255, 255, 0.86);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
  pointer-events: auto;
}

.dy-continue-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2, 8px);
  min-width: 0;
}

.dy-continue-rail-title {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1, 4px);
  color: rgba(255, 255, 255, 0.72);
  font-size: var(--fs-meta, 12px);
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

.dy-continue-rail-time {
  color: rgba(255, 255, 255, 0.52);
  font-size: calc(var(--fs-meta, 12px) * 0.95);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dy-continue-rail-list {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  overflow: hidden;
}

.dy-continue-rail-track {
  transition: transform 0.18s cubic-bezier(0.22, 0.61, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .dy-continue-rail-track {
    transition: none;
  }
}

.dy-continue-card {
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2, 8px);
  width: clamp(
    176px,
    calc((100vw - var(--space-4, 16px) * 2 - var(--space-3, 12px) * 2 - var(--space-2, 8px) * 5) / 6),
    320px
  );
  max-width: 320px;
  padding: var(--space-1, 4px) var(--space-2, 8px) var(--space-1, 4px) var(--space-1, 4px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg, 12px);
  background: rgba(255, 255, 255, 0.07);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.dy-continue-card:hover {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.14);
}

.dy-continue-card-cover {
  position: relative;
  display: block;
  flex: none;
  width: 32px;
  height: 44px;
  overflow: hidden;
  border-radius: var(--radius-md, 8px);
  background: rgba(255, 255, 255, 0.08);
}

.dy-continue-card-cover .media-cover {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: var(--radius-md, 8px);
}

.dy-continue-card-progress {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 2px;
  background: var(--accent, #ffcf5c);
}

.dy-continue-card-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-1, 4px);
  min-width: 0;
}

.dy-continue-card-title {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.92);
  font-size: var(--fs-body, 13px);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-continue-card-sub {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta, 12px) * 0.85);
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 760px) {
  .dy-continue-rail {
    top: calc(var(--space-4, 16px) * 3 + var(--space-2, 8px));
    right: var(--space-3, 12px);
    left: var(--space-3, 12px);
    padding: var(--space-3, 12px);
  }
}
</style>
