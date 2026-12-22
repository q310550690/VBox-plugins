<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared poster card aligned with VBox's home/search/favorites PosterCard.
// Uses VBox design tokens injected by the SDK; all plugin pages reuse this shell.
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'

interface PosterBadge {
  text: string
  /** progress = 播放进度胶囊（白字）；rating = 评分（金色） */
  tone?: 'progress' | 'rating'
}

const props = withDefaults(
  defineProps<{
    title: string
    cover?: string | null
    alt?: string
    badge?: PosterBadge | string | null
    /** 封面底部进度条百分比 0-100（缺省/0 不显示） */
    progress?: number
    /** 次要信息一行（集数 / 播放量 / 来源等） */
    subtitle?: string
    /** 弱化信息一行（简介 / 时间等） */
    description?: string
    hint?: string
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    cover: null,
    alt: undefined,
    badge: null,
    progress: 0,
    subtitle: undefined,
    description: undefined,
    hint: undefined,
    disabled: false,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  (e: 'open'): void
}>()

const badgeInfo = computed<PosterBadge | null>(() => {
  const raw = props.badge
  if (!raw) return null
  if (typeof raw === 'string') {
    const text = raw.trim()
    return text ? { text, tone: 'progress' } : null
  }
  const text = raw.text.trim()
  return text ? { text, tone: raw.tone ?? 'progress' } : null
})

const initial = computed(() => Array.from(props.title.trim())[0] || '影')
const progressPercent = computed(() => {
  const value = Number.isFinite(props.progress) ? props.progress : 0
  return Math.max(0, Math.min(100, Math.round(value)))
})
const computedAriaLabel = computed(() => {
  if (props.ariaLabel) return props.ariaLabel
  return [props.title, props.subtitle, props.description]
    .filter((value): value is string => Boolean(value && value.trim()))
    .join('，')
})

function open(): void {
  if (props.disabled) return
  emit('open')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    open()
  }
}
</script>

<template>
  <div
    class="poster-card"
    :class="{ 'is-disabled': disabled }"
    role="button"
    :tabindex="disabled ? -1 : 0"
    :aria-disabled="disabled || undefined"
    :aria-label="computedAriaLabel"
    :title="hint"
    @click="open"
    @keydown="onKeydown"
  >
    <span class="cover">
      <MediaCover
        :src="cover || ''"
        :alt="alt ?? title"
        fill
        :fallback-text="initial"
        icon="clapperboard"
      />
      <span v-if="badgeInfo" class="badge" :class="`badge--${badgeInfo.tone}`">
        <AppIcon v-if="badgeInfo.tone === 'rating'" name="sparkles" :size="11" />
        {{ badgeInfo.text }}
      </span>
      <span v-if="$slots.actions" class="cover-actions">
        <slot name="actions" />
      </span>
      <span v-if="progressPercent > 0" class="cover-progress" aria-hidden="true">
        <span class="cover-progress-fill" :style="{ width: `${progressPercent}%` }" />
      </span>
    </span>

    <span class="meta">
      <span class="name">{{ title }}</span>
      <span v-if="subtitle !== undefined" class="line">{{ subtitle }}</span>
      <span v-if="description !== undefined" class="line line--desc">{{ description }}</span>
    </span>
  </div>
</template>

<style scoped>
.poster-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: var(--space-2);
  border: 0;
  border-radius: var(--radius-lg);
  background: var(--surface-card);
  box-shadow: var(--shadow-1);
  color: inherit;
  font: inherit;
  text-align: left;
  overflow: hidden;
  cursor: pointer;
  transition:
    border-color var(--dur-base) var(--ease),
    box-shadow var(--dur-base) var(--ease),
    transform var(--dur-base) var(--ease);
}

.poster-card:hover,
.poster-card:focus-visible {
  box-shadow: var(--shadow-2);
  transform: translateY(-2px);
  outline: none;
}

.poster-card:active {
  box-shadow: var(--shadow-1);
  transform: translateY(0);
}

.poster-card.is-disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.cover {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: var(--radius-md);
  background: var(--surface-2);
}

.cover :deep(.media-cover) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.cover :deep(.media-cover-fallback) {
  background: transparent;
}

.badge {
  position: absolute;
  top: 6px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, #000 58%, transparent);
  color: #fff;
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 18px;
  text-shadow: 0 1px 2px rgb(0 0 0 / 45%);
  backdrop-filter: blur(4px);
}

.badge--rating {
  color: #ffd66b;
}

.cover-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: color-mix(in srgb, #000 35%, transparent);
}

.cover-progress-fill {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 0.2s ease;
}

.cover-actions {
  position: absolute;
  left: 50%;
  top: 50%;
  display: inline-flex;
  gap: 6px;
  transform: translate(-50%, -50%) scale(0.94);
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.poster-card:hover .cover-actions,
.poster-card:focus-visible .cover-actions,
.poster-card:focus-within .cover-actions {
  opacity: 1;
  transform: translate(-50%, -50%) scale(1);
  pointer-events: auto;
}

.cover-actions :deep(.action-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: color-mix(in srgb, #000 62%, transparent);
  color: #fff;
  cursor: pointer;
  backdrop-filter: blur(4px);
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.cover-actions :deep(.action-btn:hover) {
  background: var(--accent);
  color: #fff;
}

.cover-actions :deep(.action-btn:disabled) {
  opacity: 0.55;
  cursor: default;
}

.meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  min-width: 0;
  padding: var(--space-2) 2px 2px;
}

.name {
  display: -webkit-box;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.line {
  display: block;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.line--desc {
  color: var(--text-faint);
}

@media (prefers-reduced-motion: reduce) {
  .poster-card,
  .cover-actions,
  .cover-progress-fill {
    transition: none;
  }
}
</style>
