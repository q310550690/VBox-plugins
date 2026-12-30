<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Flat text tabs with horizontal scrolling and overlay edge arrows.
// Classes come from VBox host UI Kit (.vbox-text-tabs*).
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

export interface TextTabItem {
  key: string
  label: string
}

const props = withDefaults(
  defineProps<{
    items: TextTabItem[]
    activeKey?: string
    ariaLabel?: string
    role?: 'tablist' | 'group'
  }>(),
  {
    activeKey: '',
    ariaLabel: '',
    role: 'tablist',
  },
)

const emit = defineEmits<{
  (e: 'select', key: string): void
}>()

const viewport = ref<HTMLElement | null>(null)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)
let resizeObserver: ResizeObserver | null = null

function updateArrows(): void {
  const el = viewport.value
  if (!el) {
    canScrollLeft.value = false
    canScrollRight.value = false
    return
  }
  canScrollLeft.value = el.scrollLeft > 1
  canScrollRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}

/** 箭头一次滚 70% 视口（至少 160px），平滑滚动 */
function scrollByStep(direction: -1 | 1): void {
  const el = viewport.value
  if (!el) return
  const step = Math.max(160, Math.round(el.clientWidth * 0.7))
  el.scrollBy({ left: direction * step, behavior: 'smooth' })
}

/** 纵向滚轮 → 横向滚动；未溢出时不拦截，滚轮照常滚页面 */
function onWheel(event: WheelEvent): void {
  const el = viewport.value
  if (!el || el.scrollWidth <= el.clientWidth + 1) return
  event.preventDefault()
  el.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
}

function ensureActiveVisible(): void {
  const el = viewport.value
  const active = el?.querySelector<HTMLElement>('.vbox-text-tabs__item.is-active')
  if (!el || !active) return
  const left = active.offsetLeft
  const right = left + active.offsetWidth
  if (left < el.scrollLeft) el.scrollLeft = left
  else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth
}

watch(
  () => props.items,
  () => {
    void nextTick(() => {
      updateArrows()
      ensureActiveVisible()
    })
  },
)

watch(
  () => props.activeKey,
  () => {
    void nextTick(() => {
      ensureActiveVisible()
      updateArrows()
    })
  },
)

onMounted(() => {
  const el = viewport.value
  if (el) {
    resizeObserver = new ResizeObserver(() => {
      window.requestAnimationFrame(updateArrows)
    })
    resizeObserver.observe(el)
  }
  void nextTick(() => {
    updateArrows()
    ensureActiveVisible()
  })
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div class="vbox-text-tabs" @wheel="onWheel">
    <button
      type="button"
      class="vbox-icon-btn vbox-text-tabs__arrow is-left"
      :class="{ 'is-hidden': !canScrollLeft }"
      :aria-hidden="!canScrollLeft"
      :tabindex="canScrollLeft ? 0 : -1"
      aria-label="向前滚动"
      @click="scrollByStep(-1)"
    >
      <AppIcon name="alt-arrow-left" :size="16" />
    </button>

    <div
      ref="viewport"
      class="vbox-text-tabs__viewport"
      :role="role"
      :aria-label="ariaLabel"
      @scroll.passive="updateArrows"
    >
      <button
        v-for="item in items"
        :key="item.key"
        type="button"
        class="vbox-text-tabs__item"
        :class="{ 'is-active': item.key === activeKey }"
        :role="role === 'tablist' ? 'tab' : undefined"
        :aria-selected="role === 'tablist' ? item.key === activeKey : undefined"
        :aria-pressed="role === 'group' ? item.key === activeKey : undefined"
        @click="emit('select', item.key)"
      >
        {{ item.label }}
      </button>
    </div>

    <button
      type="button"
      class="vbox-icon-btn vbox-text-tabs__arrow is-right"
      :class="{ 'is-hidden': !canScrollRight }"
      :aria-hidden="!canScrollRight"
      :tabindex="canScrollRight ? 0 : -1"
      aria-label="向后滚动"
      @click="scrollByStep(1)"
    >
      <AppIcon name="alt-arrow-right" :size="16" />
    </button>
  </div>
</template>
