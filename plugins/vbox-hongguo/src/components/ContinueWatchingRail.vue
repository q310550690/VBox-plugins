<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Horizontal continue-watching rail: several recent watch nodes, not just one.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { WatchRecord } from '../services/watch-history'
import { formatDuration } from '../format'

const props = defineProps<{
  records: WatchRecord[]
}>()

const emit = defineEmits<{
  (e: 'resume', record: WatchRecord): void
}>()

function progressPercent(record: WatchRecord): number {
  if (!record.durationMs || record.durationMs <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((record.positionMs / record.durationMs) * 100)))
}

function formatLastWatchedTime(timestamp: number): string {
  if (!timestamp || timestamp <= 0) return ''
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const sameYear = date.getFullYear() === now.getFullYear()
  const sameMonth = sameYear && date.getMonth() === now.getMonth()
  const sameDay = sameMonth && date.getDate() === now.getDate()
  if (sameDay) return `今天 ${time}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return `昨天 ${time}`
  }
  const monthDay = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return sameYear ? `${monthDay} ${time}` : `${date.getFullYear()}-${monthDay} ${time}`
}

const lastWatchedLabel = computed(() => {
  let latest = 0
  for (const record of props.records) {
    if (record.updatedAt > latest) latest = record.updatedAt
  }
  return formatLastWatchedTime(latest)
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

/**
 * 用 transform 平移代替原生 scrollLeft：宿主 SDK 会把 iframe 内任何 scroll
 * 当成页面滚动并触发视频冻结帧降级，横向滚轮滚动会导致背景视频反复隐藏/恢复而闪烁。
 */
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
    class="hg-continue-rail"
    data-vbox-controls-hover
    data-vbox-scroll-ignore
    role="region"
    aria-label="继续观看"
  >
    <div class="hg-continue-rail-head">
      <span class="hg-continue-rail-title">
        <AppIcon name="history" :size="13" />
        <span>继续观看</span>
      </span>
      <span v-if="lastWatchedLabel" class="hg-continue-rail-time">
        最后观看 {{ lastWatchedLabel }}
      </span>
    </div>
    <div ref="viewportRef" class="hg-continue-rail-list" @wheel="onRailWheel">
      <div
        ref="trackRef"
        class="hg-continue-rail-track"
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
          :key="record.seriesId"
          type="button"
          class="hg-continue-card"
          :aria-label="`继续观看 ${record.seriesTitle || '红果短剧'}`"
          :title="`继续观看《${record.seriesTitle || '红果短剧'}》`"
          @click="emit('resume', record)"
        >
          <span class="hg-continue-card-cover">
            <MediaCover :src="record.cover" :alt="`${record.seriesTitle || '红果短剧'} 封面`" fill icon="clapperboard" />
            <span
              v-if="progressPercent(record) > 0"
              class="hg-continue-card-progress"
              :style="{ width: `${progressPercent(record)}%` }"
            ></span>
          </span>
          <span class="hg-continue-card-body">
            <span class="hg-continue-card-title">{{ record.seriesTitle || '红果短剧' }}</span>
            <span class="hg-continue-card-sub">
              第 {{ record.episodeIndex + 1 }} 集 ·
              {{ formatDuration(Math.max(0, Math.floor(record.positionMs / 1000))) }}
            </span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hg-continue-rail {
  position: absolute;
  top: calc(var(--space-4) * 4);
  right: var(--space-4);
  left: var(--space-4);
  z-index: 35;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-xl);
  /* 不用 backdrop-filter：横向滚动时半透明背景模糊会反复重算合成层，导致底层宿主播放画面闪烁 */
  background: rgba(10, 14, 20, 0.82);
  color: rgba(255, 255, 255, 0.86);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
}

.hg-continue-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}

.hg-continue-rail-title {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: rgba(255, 255, 255, 0.72);
  font-size: var(--fs-meta);
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

.hg-continue-rail-time {
  color: rgba(255, 255, 255, 0.52);
  font-size: calc(var(--fs-meta) * 0.95);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.hg-continue-rail-list {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  overflow: hidden;
}

.hg-continue-rail-track {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--space-2);
  width: max-content;
  min-width: 100%;
  will-change: transform;
  transition: transform 0.18s cubic-bezier(0.22, 0.61, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .hg-continue-rail-track {
    transition: none;
  }
}

.hg-continue-card {
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  width: clamp(
    176px,
    calc((100vw - var(--space-4) * 2 - var(--space-3) * 2 - var(--space-2) * 5) / 6),
    320px
  );
  max-width: 320px;
  padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.07);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.hg-continue-card:hover {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.14);
}

.hg-continue-card-cover {
  position: relative;
  display: block;
  flex: none;
  width: 32px;
  height: 44px;
  overflow: hidden;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.08);
}

.hg-continue-card-progress {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 2px;
  background: var(--accent, #ffcf5c);
}

.hg-continue-card-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.hg-continue-card-title {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.92);
  font-size: var(--fs-body);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-continue-card-sub {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta) * 0.85);
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 760px) {
  .hg-continue-rail {
    top: calc(var(--space-4) * 3 + var(--space-2));
    right: var(--space-3);
    left: var(--space-3);
    padding: var(--space-3);
  }
}
</style>
