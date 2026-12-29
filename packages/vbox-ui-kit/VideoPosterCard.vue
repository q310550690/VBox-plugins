<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared poster card built on the VBox host-injected .vbox-poster-card classes.
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { VideoPosterBadge } from './types'

const props = withDefaults(
  defineProps<{
    title: string
    cover?: string | null
    coverReferer?: string
    coverUserAgent?: string
    alt?: string
    badge?: VideoPosterBadge | string | null
    /** 封面底部进度条百分比 0-100（缺省/0 不显示） */
    progress?: number
    subtitle?: string
    description?: string
    hint?: string
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    cover: null,
    coverReferer: '',
    coverUserAgent: '',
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

const badgeInfo = computed<VideoPosterBadge | null>(() => {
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
    class="vbox-poster-card"
    :class="{ 'is-disabled': disabled }"
    role="button"
    :tabindex="disabled ? -1 : 0"
    :aria-disabled="disabled || undefined"
    :aria-label="computedAriaLabel"
    :title="hint"
    @click="open"
    @keydown="onKeydown"
  >
    <span class="vbox-poster-card__cover">
      <MediaCover
        :src="cover || ''"
        :alt="alt ?? title"
        :fallback-text="initial"
        :referer="coverReferer"
        :user-agent="coverUserAgent"
        icon="clapperboard"
        bare
      />
      <span
        v-if="badgeInfo"
        class="vbox-poster-card__badge"
        :class="{ 'vbox-poster-card__badge--rating': badgeInfo.tone === 'rating' }"
      >
        <AppIcon v-if="badgeInfo.tone === 'rating'" name="sparkles" :size="11" />
        {{ badgeInfo.text }}
      </span>
      <span v-if="$slots.actions" class="vbox-poster-card__actions">
        <slot name="actions" />
      </span>
      <span v-if="progressPercent > 0" class="vbox-poster-card__progress" aria-hidden="true">
        <span class="vbox-poster-card__progress-fill" :style="{ width: `${progressPercent}%` }" />
      </span>
    </span>

    <span class="vbox-poster-card__meta">
      <span class="vbox-poster-card__title">{{ title }}</span>
      <span v-if="subtitle !== undefined" class="vbox-poster-card__line">{{ subtitle }}</span>
      <span v-if="description !== undefined" class="vbox-poster-card__line vbox-poster-card__line--desc">
        {{ description }}
      </span>
    </span>
  </div>
</template>
