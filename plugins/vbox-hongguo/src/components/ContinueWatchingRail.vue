<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Horizontal continue-watching rail: several recent watch nodes, not just one.
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { WatchRecord } from '../services/watch-history'
import { formatDuration } from '../format'

defineProps<{
  records: WatchRecord[]
}>()

const emit = defineEmits<{
  (e: 'resume', record: WatchRecord): void
}>()

function progressPercent(record: WatchRecord): number {
  if (!record.durationMs || record.durationMs <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((record.positionMs / record.durationMs) * 100)))
}
</script>

<template>
  <div
    v-if="records.length"
    class="hg-continue-rail"
    data-vbox-controls-hover
    role="region"
    aria-label="继续观看"
  >
    <span class="hg-continue-rail-label">
      <AppIcon name="history" :size="13" />
      <span>继续观看</span>
    </span>
    <div class="hg-continue-rail-list">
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
</template>

<style scoped>
.hg-continue-rail {
  position: absolute;
  top: 64px;
  left: 18px;
  z-index: 35;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(78vw, 780px);
  padding: 5px 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 14px;
  background: rgba(8, 12, 18, 0.46);
  color: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
  transition: opacity 0.2s ease;
}

.hg-continue-rail-label {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding-left: 4px;
  color: rgba(255, 255, 255, 0.58);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.hg-continue-rail-list {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.hg-continue-rail-list::-webkit-scrollbar {
  display: none;
}

.hg-continue-card {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 7px;
  max-width: 210px;
  padding: 4px 10px 4px 4px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.hg-continue-card:hover {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.12);
}

.hg-continue-card-cover {
  position: relative;
  display: block;
  flex: none;
  width: 30px;
  height: 40px;
  overflow: hidden;
  border-radius: 5px;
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
  gap: 1px;
  min-width: 0;
}

.hg-continue-card-title {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.9);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-continue-card-sub {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.52);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:global(.hg-home.is-ui-hidden) .hg-continue-rail {
  opacity: 0;
  pointer-events: none;
}

@media (max-width: 760px) {
  .hg-continue-rail {
    top: 56px;
    left: 12px;
    max-width: calc(100vw - 24px);
  }

  .hg-continue-rail-label {
    display: none;
  }
}
</style>
