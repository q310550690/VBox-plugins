<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared responsive poster grid built on host-injected .vbox-poster-grid /
// .vbox-poster-skeleton / .vbox-empty / .vbox-btn classes.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import VideoPosterCard from './VideoPosterCard.vue'
import type { VideoPosterItem } from './types'

const props = withDefaults(
  defineProps<{
    items: VideoPosterItem[]
    loading?: boolean
    loadingMore?: boolean
    hasMore?: boolean
    error?: string
    emptyTitle?: string
    emptyDesc?: string
    skeletonRows?: number
    /** 自动触底加载下一页（需 hasMore 且非 loading） */
    autoLoadMore?: boolean
    /** 封面防盗链图床的默认请求头（item 上的同名字段优先） */
    coverReferer?: string
    coverUserAgent?: string
  }>(),
  {
    loading: false,
    loadingMore: false,
    hasMore: false,
    error: '',
    emptyTitle: '暂无内容',
    emptyDesc: '',
    skeletonRows: 2,
    autoLoadMore: true,
    coverReferer: '',
    coverUserAgent: '',
  },
)

const emit = defineEmits<{
  (e: 'open', item: VideoPosterItem, index: number): void
  (e: 'load-more'): void
  (e: 'retry'): void
}>()

const gridRef = ref<HTMLElement | null>(null)
const sentinelRef = ref<HTMLElement | null>(null)
const skeletonCount = ref(12)
let observer: IntersectionObserver | null = null

function measureSkeleton(): void {
  const grid = gridRef.value
  if (!grid) return
  const columns = getComputedStyle(grid).gridTemplateColumns
  const cols = columns && columns !== 'none' ? columns.split(' ').filter(Boolean).length : 0
  const next = Math.max(1, (cols || 6) * Math.max(1, props.skeletonRows))
  if (next !== skeletonCount.value) skeletonCount.value = next
}

function requestMore(): void {
  if (props.loading || props.loadingMore || !props.hasMore || props.error) return
  emit('load-more')
}

function connectObserver(): void {
  observer?.disconnect()
  observer = null
  if (!props.autoLoadMore) return
  const target = sentinelRef.value
  if (!target || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) requestMore()
    },
    { rootMargin: '240px 0px' },
  )
  observer.observe(target)
}

const showSkeleton = computed(() => props.loading && props.items.length === 0)
const showEmpty = computed(() => !props.loading && !props.error && props.items.length === 0)

watch(
  () => [props.loading, props.loadingMore, props.hasMore, props.error, props.items.length],
  () => void nextTick(connectObserver),
)
watch(
  () => props.skeletonRows,
  () => void nextTick(measureSkeleton),
)

onMounted(() => {
  void nextTick(() => {
    measureSkeleton()
    connectObserver()
  })
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div class="vbox-video-poster-grid-wrap">
    <div
      v-if="showSkeleton"
      ref="gridRef"
      class="vbox-poster-grid"
      aria-busy="true"
      :aria-label="emptyTitle"
    >
      <div v-for="n in skeletonCount" :key="n" class="vbox-poster-skeleton">
        <div class="vbox-poster-skeleton__cover"></div>
        <div class="vbox-poster-skeleton__line"></div>
        <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
      </div>
    </div>

    <div v-else-if="showEmpty" class="vbox-empty">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="clapperboard" :size="28" />
      </span>
      <div class="vbox-empty__title">{{ emptyTitle }}</div>
      <div v-if="emptyDesc" class="vbox-empty__desc">{{ emptyDesc }}</div>
      <div v-if="$slots.empty" class="vbox-empty__actions">
        <slot name="empty" />
      </div>
    </div>

    <template v-else>
      <div v-if="items.length" ref="gridRef" class="vbox-poster-grid">
        <VideoPosterCard
          v-for="(item, index) in items"
          :key="item.id || index"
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

      <div v-if="error" class="vbox-video-poster-grid-status" role="alert">
        <span>{{ error }}</span>
        <button type="button" class="vbox-btn vbox-btn--sm" @click="emit('retry')">重试</button>
      </div>
      <div v-else-if="loadingMore" class="vbox-video-poster-grid-status" aria-busy="true">
        正在加载更多…
      </div>
      <div v-else-if="hasMore" ref="sentinelRef" class="vbox-video-poster-grid-sentinel">
        <button
          v-if="!autoLoadMore"
          type="button"
          class="vbox-btn vbox-btn--sm"
          @click="requestMore"
        >
          加载更多
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.vbox-video-poster-grid-wrap {
  width: 100%;
  min-width: 0;
}

.vbox-video-poster-grid-status,
.vbox-video-poster-grid-sentinel {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 44px;
  padding: var(--space-3);
  color: var(--text-muted);
  font-size: var(--fs-meta);
}
</style>
