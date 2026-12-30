<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Home recommendation carousel built directly on Element Plus ElCarousel:
// autoplay / loop / arrows / indicators are all handled by the component.
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { ElCarousel, ElCarouselItem } from 'element-plus'
import { AppIcon, MediaCover } from '@vbox/ui-kit'
import type { Banner } from '../protocol/types'
import { WEB_REFERER, USER_AGENT } from '../protocol/crypto'
import { dramaTypeLabel } from '../api/normalize'

const props = defineProps<{
  items: Banner[]
}>()

const emit = defineEmits<{
  (e: 'select', item: Banner): void
}>()

interface CarouselExposed {
  prev: () => void
  next: () => void
  setActiveItem: (index: number | string) => void
}

/** 自动轮播间隔 */
const INTERVAL_MS = 6000

const carouselRef = ref<CarouselExposed | null>(null)
const index = ref(0)
const active = computed<Banner | undefined>(() => props.items[index.value])
const hasMultiple = computed(() => props.items.length > 1)
const activated = ref(true)
const dragging = ref(false)
const dragX = ref(0)
const autoplay = computed(() => hasMultiple.value && activated.value && !dragging.value)

function onChange(current: number): void {
  index.value = current
}

function select(item: Banner): void {
  if (!item.dramaId) return
  emit('select', item)
}

function slideKey(item: Banner, i: number): string {
  return item.id || item.dramaId || String(i)
}

function metaParts(item: Banner): string[] {
  const type = item.dramaType ? dramaTypeLabel(item.dramaType) : ''
  return [item.year, item.area, type, item.plotType, item.statusText].filter(
    (value): value is string => Boolean(value),
  )
}

function descriptionOf(item: Banner): string {
  return item.subtitle || item.brief || ''
}

/* ---------------- 鼠标 / 触摸左右拖动切换 ---------------- */

let dragPointerId: number | null = null
let dragStartX = 0
let dragStartY = 0
let suppressClick = false

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button')) return
  if (!hasMultiple.value) return
  dragPointerId = event.pointerId
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragX.value = 0
}

function onPointerMove(event: PointerEvent): void {
  if (dragPointerId === null || event.pointerId !== dragPointerId) return
  const dx = event.clientX - dragStartX
  const dy = event.clientY - dragStartY
  if (!dragging.value) {
    if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return
    dragging.value = true
    try {
      ;(event.currentTarget as HTMLElement).setPointerCapture(dragPointerId)
    } catch {
      // ignore unsupported pointer capture
    }
  }
  dragX.value = dx
}

function finishDrag(event: PointerEvent): void {
  if (dragPointerId === null || event.pointerId !== dragPointerId) return
  const dx = dragX.value
  const wasDragging = dragging.value
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(dragPointerId)
  } catch {
    // ignore
  }
  dragPointerId = null
  dragging.value = false
  dragX.value = 0
  if (wasDragging) {
    suppressClick = true
    window.setTimeout(() => {
      suppressClick = false
    }, 0)
    const width = (event.currentTarget as HTMLElement | null)?.clientWidth || 640
    const threshold = Math.max(60, Math.min(120, width * 0.1))
    if (dx <= -threshold) carouselRef.value?.next()
    else if (dx >= threshold) carouselRef.value?.prev()
  }
}

function onClickCapture(event: MouseEvent): void {
  if (!suppressClick) return
  suppressClick = false
  event.preventDefault()
  event.stopPropagation()
}

watch(
  () => props.items,
  () => {
    index.value = 0
    carouselRef.value?.setActiveItem?.(0)
  },
)

onActivated(() => {
  activated.value = true
})

onDeactivated(() => {
  activated.value = false
})

onBeforeUnmount(() => {
  dragPointerId = null
})
</script>

<template>
  <section
    v-if="active"
    class="rr-carousel"
    :class="{ 'is-dragging': dragging }"
    :style="{ '--rr-drag-x': `${dragX}px` }"
    aria-label="热门推荐轮播"
  >
    <ElCarousel
      ref="carouselRef"
      class="rr-carousel-el"
      :autoplay="autoplay"
      :interval="INTERVAL_MS"
      :pause-on-hover="true"
      arrow="hover"
      @change="onChange"
    >
      <ElCarouselItem
        v-for="(item, i) in props.items"
        :key="slideKey(item, i)"
        class="rr-carousel-item"
      >
        <div
          class="rr-carousel-slide"
          :class="{ 'is-active': i === index }"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="finishDrag"
          @pointercancel="finishDrag"
          @click.capture="onClickCapture"
        >
          <MediaCover
            fill
            class="rr-carousel-cover"
            :src="item.coverUrl"
            :alt="item.title"
            :referer="WEB_REFERER"
            :user-agent="USER_AGENT"
            fallback-text="影"
          />
          <div class="rr-carousel-scrim" aria-hidden="true" />
          <div class="rr-carousel-copy">
            <h2 class="rr-carousel-title">
              {{ item.title }}
            </h2>
            <div v-if="item.score || metaParts(item).length" class="rr-carousel-meta">
              <span v-if="item.score" class="rr-carousel-score">
                <AppIcon name="star" :size="12" filled />
                {{ item.score }}
              </span>
              <span v-if="metaParts(item).length" class="rr-carousel-meta-item">
                {{ metaParts(item).join(' · ') }}
              </span>
            </div>
            <p v-if="descriptionOf(item)" class="rr-carousel-sub">
              {{ descriptionOf(item) }}
            </p>
            <button
              v-if="item.dramaId"
              type="button"
              class="rr-carousel-cta"
              :tabindex="i === index ? 0 : -1"
              @click="select(item)"
            >
              <AppIcon name="play" :size="12" filled />
              立即观看
            </button>
          </div>
        </div>
      </ElCarouselItem>
    </ElCarousel>
  </section>
</template>

<style scoped>
.rr-carousel {
  position: relative;
  width: 100%;
  min-width: 0;
}

.rr-carousel-el :deep(.el-carousel__container) {
  height: clamp(250px, 27vw, 348px);
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: var(--surface-2);
  box-shadow: var(--shadow-1);
}

.rr-carousel-item {
  overflow: hidden;
}

.rr-carousel-slide {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  cursor: grab;
  touch-action: pan-y;
  user-select: none;
  transform: translate3d(var(--rr-drag-x, 0px), 0, 0);
  transition: transform 0.4s ease-in-out;
  will-change: transform;
}

.rr-carousel.is-dragging .rr-carousel-slide {
  cursor: grabbing;
  transition: none;
}

.rr-carousel-cover {
  transform: scale(1.02);
  transition: transform 6.5s ease-out;
  will-change: transform;
}

.rr-carousel-slide.is-active .rr-carousel-cover {
  transform: scale(1.08);
}

.rr-carousel-scrim {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgb(0 0 0 / 72%) 0%, rgb(0 0 0 / 38%) 44%, rgb(0 0 0 / 4%) 76%),
    linear-gradient(0deg, rgb(0 0 0 / 46%) 0%, transparent 46%);
  pointer-events: none;
}

.rr-carousel-copy {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: var(--space-2);
  max-width: min(660px, 66%);
  padding: var(--space-5) clamp(24px, 3.2vw, 48px);
  color: #fff;
}

.rr-carousel-title {
  margin: 0;
  overflow: hidden;
  color: #fff;
  font-size: clamp(22px, 2.2vw, 32px);
  font-weight: 700;
  line-height: 1.25;
  text-overflow: ellipsis;
  text-shadow: 0 2px 12px rgb(0 0 0 / 35%);
  white-space: nowrap;
}

.rr-carousel-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  color: rgb(255 255 255 / 86%);
  font-size: 12.5px;
  line-height: 1.5;
}

.rr-carousel-score {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: rgb(0 0 0 / 38%);
  color: #ffd66b;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 18px;
  backdrop-filter: blur(8px);
}

.rr-carousel-meta-item {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rr-carousel-sub {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: rgb(255 255 255 / 84%);
  font-size: 13.5px;
  line-height: 1.65;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.rr-carousel-cta {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  height: 34px;
  margin-top: var(--space-1);
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--accent-on, #fff);
  font-size: var(--fs-meta);
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 18px rgb(0 0 0 / 28%);
}

.rr-carousel-cta:hover {
  background: var(--accent-hover);
  transform: translateY(-1px);
}

/* 轮播箭头：沿用玻璃圆钮样式 */
.rr-carousel-el :deep(.el-carousel__arrow) {
  width: 34px;
  height: 34px;
  background: rgb(0 0 0 / 34%);
  color: #fff;
  font-size: 14px;
  backdrop-filter: blur(8px);
  transition: background-color 0.2s ease;
}

.rr-carousel-el :deep(.el-carousel__arrow:hover) {
  background: rgb(0 0 0 / 58%);
}

/* 轮播指示点：右下角玻璃胶囊 */
.rr-carousel-el :deep(.el-carousel__indicators--horizontal) {
  right: var(--space-4);
  bottom: var(--space-3);
  left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--radius-pill);
  background: rgb(0 0 0 / 26%);
  transform: none;
  backdrop-filter: blur(8px);
}

.rr-carousel-el :deep(.el-carousel__indicators--horizontal li) {
  padding: 0;
  line-height: 1;
}

.rr-carousel-el :deep(.el-carousel__indicator .el-carousel__button) {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgb(255 255 255 / 46%);
  opacity: 1;
  transition:
    width 0.2s ease,
    background-color 0.2s ease;
}

.rr-carousel-el :deep(.el-carousel__indicator.is-active .el-carousel__button) {
  width: 18px;
  border-radius: var(--radius-pill);
  background: #fff;
}

@media (max-width: 760px) {
  .rr-carousel-el :deep(.el-carousel__container) {
    height: 230px;
  }

  .rr-carousel-copy {
    max-width: 88%;
    padding: var(--space-3) var(--space-4);
  }

  .rr-carousel-el :deep(.el-carousel__arrow) {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rr-carousel-cover,
  .rr-carousel-el :deep(.el-carousel__indicator .el-carousel__button) {
    transition: none;
  }
}
</style>
