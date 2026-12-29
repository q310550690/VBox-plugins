<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared horizontal poster shelf built on host-injected .vbox-video-shelf-*
// and .vbox-poster-card classes.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import VideoPosterCard from './VideoPosterCard.vue'
import type { VideoPosterItem } from './types'

const props = withDefaults(
  defineProps<{
    title?: string
    items: VideoPosterItem[]
    loading?: boolean
    moreLabel?: string
    showMore?: boolean
    showNav?: boolean
    /** 封面防盗链图床的默认请求头（item 上的同名字段优先） */
    coverReferer?: string
    coverUserAgent?: string
  }>(),
  {
    title: '',
    loading: false,
    moreLabel: '更多',
    showMore: false,
    showNav: true,
    coverReferer: '',
    coverUserAgent: '',
  },
)

const emit = defineEmits<{
  (e: 'open', item: VideoPosterItem, index: number): void
  (e: 'more'): void
}>()

const viewportRef = ref<HTMLElement | null>(null)
const canPrev = ref(false)
const canNext = ref(false)

function syncNav(): void {
  const el = viewportRef.value
  if (!el) return
  canPrev.value = el.scrollLeft > 4
  canNext.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
}

function scroll(direction: -1 | 1): void {
  const el = viewportRef.value
  if (!el) return
  el.scrollBy({ left: direction * Math.max(240, el.clientWidth * 0.8), behavior: 'smooth' })
}

function onWheel(event: WheelEvent): void {
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
  const el = viewportRef.value
  if (!el) return
  if (el.scrollWidth <= el.clientWidth) return
  event.preventDefault()
  el.scrollLeft += event.deltaY
}

onMounted(() => {
  syncNav()
  const el = viewportRef.value
  el?.addEventListener('scroll', syncNav, { passive: true })
})

watch(
  () => props.items.length,
  () => queueMicrotask(syncNav),
)

onBeforeUnmount(() => {
  viewportRef.value?.removeEventListener('scroll', syncNav)
})
</script>

<template>
  <section class="vbox-video-shelf" :aria-label="title || '海报货架'">
    <header v-if="title || $slots.head || $slots.more" class="vbox-video-shelf__head">
      <h2 v-if="title" class="vbox-video-shelf__title">{{ title }}</h2>
      <slot name="head" />
      <div class="vbox-video-shelf__head-right">
        <slot name="more" />
        <button
          v-if="showMore && moreLabel"
          type="button"
          class="vbox-video-shelf__more"
          @click="emit('more')"
        >
          {{ moreLabel }}
          <AppIcon name="arrowRight" :size="14" />
        </button>
      </div>
    </header>

    <div class="vbox-video-shelf__body">
      <button
        v-if="showNav && canPrev"
        type="button"
        class="vbox-video-shelf__nav vbox-video-shelf__nav--prev vbox-icon-btn"
        aria-label="向左滚动"
        @click="scroll(-1)"
      >
        <AppIcon name="arrowLeft" :size="18" />
      </button>

      <div
        ref="viewportRef"
        class="vbox-video-shelf__viewport"
        @wheel="onWheel"
      >
        <div v-if="loading && items.length === 0" class="vbox-video-shelf__track">
          <div v-for="n in 6" :key="n" class="vbox-video-shelf__item">
            <div class="vbox-poster-skeleton">
              <div class="vbox-poster-skeleton__cover"></div>
              <div class="vbox-poster-skeleton__line"></div>
              <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
            </div>
          </div>
        </div>
        <div v-else class="vbox-video-shelf__track">
          <div v-for="(item, index) in items" :key="item.id || index" class="vbox-video-shelf__item">
            <VideoPosterCard
              :title="item.title"
              :cover="item.cover"
              :cover-referer="item.coverReferer || coverReferer"
              :cover-user-agent="item.coverUserAgent || coverUserAgent"
              :badge="item.badge"
              :progress="item.progress"
              :subtitle="item.subtitle"
              :description="item.description"
              :hint="item.hint"
              :disabled="item.disabled"
              :aria-label="item.ariaLabel"
              @open="emit('open', item, index)"
            >
              <template v-if="$slots.actions" #actions>
                <slot name="actions" :item="item" :index="index" />
              </template>
            </VideoPosterCard>
          </div>
        </div>
      </div>

      <button
        v-if="showNav && canNext"
        type="button"
        class="vbox-video-shelf__nav vbox-video-shelf__nav--next vbox-icon-btn"
        aria-label="向右滚动"
        @click="scroll(1)"
      >
        <AppIcon name="arrowRight" :size="18" />
      </button>
    </div>
  </section>
</template>
