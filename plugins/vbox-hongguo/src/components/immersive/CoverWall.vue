<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Category cover wall shown for 真人剧 / 漫剧 tabs.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../AppIcon.vue'
import PosterCard from '../PosterCard.vue'
import type { FeedCard } from '../../api/types'

const props = defineProps<{
  items: FeedCard[]
  loading: boolean
  loadingMore: boolean
  loaded: boolean
  error: string
  moreError: string
  hasMore: boolean
}>()

const emit = defineEmits<{
  (e: 'play', item: FeedCard): void
  (e: 'retry'): void
  (e: 'load-more', retry?: boolean): void
}>()

const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

function cardSubtitle(item: FeedCard): string {
  return (item.tags ?? [])
    .map((tag) => String(tag || '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ')
}

function setupObserver(): void {
  observer?.disconnect()
  observer = null
  if (!sentinel.value || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) maybeAutoLoadMore()
    },
    { rootMargin: '240px 0px' },
  )
  observer.observe(sentinel.value)
}

function maybeAutoLoadMore(): void {
  if (!props.hasMore || props.loading || props.loadingMore || props.moreError) return
  const el = sentinel.value
  if (!el || typeof window === 'undefined') return
  const limit = (window.innerHeight || document.documentElement.clientHeight) + 240
  if (el.getBoundingClientRect().top <= limit) emit('load-more')
}

watch(
  sentinel,
  () => setupObserver(),
  { flush: 'post' },
)

watch(
  () => [props.loadingMore, props.loading, props.items.length, props.hasMore] as const,
  () => {
    void nextTick(() => maybeAutoLoadMore())
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <section class="hg-cover-view">
    <ElScrollbar class="hg-cover-scroll">
      <div class="hg-cover-content">
        <div
          v-if="loading && !items.length"
          class="vbox-poster-grid hg-cover-grid hg-cover-loading"
          aria-busy="true"
        >
          <div v-for="n in 8" :key="n" class="vbox-poster-skeleton">
            <div class="vbox-poster-skeleton__cover"></div>
            <div class="vbox-poster-skeleton__line"></div>
            <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
          </div>
        </div>

        <div v-else-if="error && !items.length" class="hg-cover-state" role="alert">
          <AppIcon name="alert" :size="28" />
          <p>{{ error }}</p>
          <button type="button" class="hg-primary-btn" @click="emit('retry')">重试</button>
        </div>

        <div v-else-if="!items.length" class="hg-cover-state">
          <AppIcon name="play" :size="28" />
          <p>该分类暂时没有可展示的短剧</p>
        </div>

        <template v-else>
          <div class="vbox-poster-grid hg-cover-grid">
            <PosterCard
              v-for="item in items"
              :key="item.id"
              :title="item.title || '短剧'"
              :cover="item.cover"
              :badge="item.badge || null"
              :subtitle="cardSubtitle(item)"
              :description="item.description || undefined"
              :aria-label="`播放 ${item.title || '短剧'}`"
              @open="emit('play', item)"
            >
              <template #actions>
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`播放 ${item.title || '短剧'}`"
                  @click.stop="emit('play', item)"
                >
                  <AppIcon name="play" :size="15" filled />
                </button>
              </template>
            </PosterCard>
          </div>

          <div v-if="loadingMore" class="hg-cover-more">加载更多中…</div>
          <div v-else-if="moreError" class="hg-cover-more">
            <span>{{ moreError }}</span>
            <button type="button" class="hg-text-btn" @click="emit('load-more', true)">重试</button>
          </div>
          <div v-else-if="hasMore" class="hg-cover-footer">
            <div ref="sentinel" class="hg-cover-sentinel" aria-hidden="true"></div>
            <button type="button" class="hg-text-btn" @click="emit('load-more')">加载更多</button>
          </div>
          <p v-else class="hg-cover-end">已展示全部分类短剧</p>
        </template>
      </div>
    </ElScrollbar>
  </section>
</template>
