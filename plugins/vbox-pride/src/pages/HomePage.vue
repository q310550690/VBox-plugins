<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Home page: floating header with channel tabs + toolbar, and a single clean
// poster cover wall backed by aggregated GagaOOLala / Viki catalogues.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { HomeCatalog, MediaItem } from '../api/types'
import {
  HOME_CHANNELS,
  loadGagaCatalog,
  loadVikiCurated,
  loadYouTubeOfficial,
  selectHomeChannel,
} from '../services/catalog'
import type { HomeChannelId } from '../services/catalog'
import { describeHostError, getHttpClient, getVbox } from '../vbox-client'
import { openDetail, openRoute, toPosters } from '../poster'

const PAGE_SIZE = 36

const client = getHttpClient()
const viki = getVbox()
const channels = HOME_CHANNELS
const activeChannel = ref<HomeChannelId>('recommend')
const activeLabel = computed(
  () => channels.find((channel) => channel.id === activeChannel.value)?.label || '',
)
const catalog = ref<HomeCatalog | null>(null)
const vikiItems = ref<MediaItem[]>([])
const vikiLoaded = ref(false)
const youtubeItems = ref<MediaItem[]>([])
const youtubeLoaded = ref(false)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const visibleCount = ref(PAGE_SIZE)
const scrollRef = ref<{ setScrollTop?: (value: number) => void } | null>(null)

let requestSeq = 0

const fullItems = computed<MediaItem[]>(() => {
  if (activeChannel.value === 'viki') return vikiItems.value
  if (activeChannel.value === 'youtube') return youtubeItems.value
  return catalog.value ? selectHomeChannel(catalog.value, activeChannel.value) : []
})

const visibleItems = computed(() => fullItems.value.slice(0, visibleCount.value))
const posters = computed<VideoPosterItem[]>(() => toPosters(visibleItems.value))
const hasMore = computed(() => visibleCount.value < fullItems.value.length)
const itemByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const item of fullItems.value) map.set(item.key, item)
  return map
})

async function ensureGaga(fresh = false): Promise<void> {
  if (!client) throw new Error('未检测到 VBox 宿主')
  catalog.value = await loadGagaCatalog(client, { fresh })
}

async function ensureViki(fresh = false): Promise<void> {
  if (!client) throw new Error('未检测到 VBox 宿主')
  vikiItems.value = await loadVikiCurated(client, { fresh })
  vikiLoaded.value = true
}

async function ensureYouTube(fresh = false): Promise<void> {
  if (!client) throw new Error('未检测到 VBox 宿主')
  youtubeItems.value = await loadYouTubeOfficial(client, { fresh })
  youtubeLoaded.value = true
}

async function loadActive(options: { fresh?: boolean } = {}): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  loadingMore.value = false
  error.value = ''
  try {
    if (activeChannel.value === 'viki') {
      if (options.fresh || !vikiLoaded.value) await ensureViki(Boolean(options.fresh))
    } else if (activeChannel.value === 'youtube') {
      if (options.fresh || !youtubeLoaded.value) await ensureYouTube(Boolean(options.fresh))
    } else if (options.fresh || !catalog.value) {
      await ensureGaga(Boolean(options.fresh))
    }
    if (seq !== requestSeq) return
    visibleCount.value = PAGE_SIZE
  } catch (err) {
    if (seq !== requestSeq) return
    error.value = describeHostError(err)
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function switchChannel(channel: HomeChannelId): void {
  if (activeChannel.value === channel && !error.value) return
  activeChannel.value = channel
  visibleCount.value = PAGE_SIZE
  scrollRef.value?.setScrollTop?.(0)
  const ready =
    channel === 'viki'
      ? vikiLoaded.value
      : channel === 'youtube'
        ? youtubeLoaded.value
        : catalog.value !== null
  if (ready && !error.value) {
    error.value = ''
    loading.value = false
    requestSeq++
    return
  }
  void loadActive()
}

function loadMore(): void {
  if (loading.value || loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  visibleCount.value = Math.min(fullItems.value.length, visibleCount.value + PAGE_SIZE)
  loadingMore.value = false
}

function reload(): void {
  void loadActive({ fresh: true })
}

function onOpen(poster: VideoPosterItem): void {
  const item = itemByKey.value.get(poster.id)
  if (item) openDetail(item)
}

function onPosterKey(item: VideoPosterItem): void {
  onOpen(item)
}

function prefetchFirstScreen(items: VideoPosterItem[]): void {
  if (!viki || !viki.media || typeof viki.media.prefetch !== 'function') return
  try {
    if (!viki.supports('media.prefetch')) return
  } catch {
    return
  }
  const sources = items
    .slice(0, 18)
    .map((item) => (item.cover ? { url: item.cover } : null))
    .filter((item): item is { url: string } => item !== null)
  if (!sources.length) return
  void viki.media.prefetch(sources, { concurrency: 6 }).catch(() => {})
}

onMounted(async () => {
  await loadActive()
  prefetchFirstScreen(posters.value)
})

onBeforeUnmount(() => {
  requestSeq++
})
</script>

<template>
  <section class="pride-home" aria-label="彩虹剧场首页">
    <PageScroll ref="scrollRef" class="pride-home-scroll">
      <div class="vbox-page-content pride-home-content">
        <header class="pride-home-bar vbox-page-header vbox-page-head is-sticky">
          <span class="vbox-page-header__title pride-brand">彩虹剧场</span>

          <nav
            class="pride-channel-tabs vbox-segmented is-scrollable"
            role="tablist"
            aria-label="频道"
          >
            <div class="vbox-segmented__viewport">
              <button
                v-for="channel in channels"
                :key="channel.id"
                type="button"
                role="tab"
                class="vbox-segmented__item"
                :class="{ 'is-active': activeChannel === channel.id }"
                :aria-selected="activeChannel === channel.id"
                :title="channel.label"
                @click="switchChannel(channel.id)"
              >
                {{ channel.label }}
              </button>
            </div>
          </nav>

          <span class="vbox-page-header__spacer" />

          <div class="vbox-toolbar" role="group" aria-label="快捷入口">
            <button
              type="button"
              class="vbox-icon-btn"
              title="搜索"
              aria-label="搜索"
              @click="openRoute('search')"
            >
              <AppIcon name="search" :size="17" />
            </button>
            <button
              type="button"
              class="vbox-icon-btn"
              title="片库筛选"
              aria-label="片库筛选"
              @click="openRoute('filter')"
            >
              <AppIcon name="filter" :size="17" />
            </button>
            <button
              type="button"
              class="vbox-icon-btn"
              title="媒体库（Jellyfin / 直链）"
              aria-label="媒体库"
              @click="openRoute('library')"
            >
              <AppIcon name="list" :size="17" />
            </button>
            <button
              type="button"
              class="vbox-icon-btn"
              title="我的"
              aria-label="我的"
              @click="openRoute('mine')"
            >
              <AppIcon name="user" :size="17" />
            </button>
          </div>
        </header>

        <p class="pride-home-caption vbox-hint">
          {{ activeLabel }} · {{ fullItems.length }} 部 · 点击海报查看详情，前往官方平台观看
        </p>

        <div
          v-if="!loading && (error || !posters.length)"
          class="vbox-stack vbox-stack--fill pride-page-empty"
        >
          <div
            class="vbox-empty vbox-empty--plain vbox-empty--fill"
            :role="error ? 'alert' : 'status'"
          >
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon :name="error ? 'alert' : 'clapperboard'" :size="26" />
            </span>
            <h2 class="vbox-empty__title">
              {{ error ? '加载失败' : activeChannel === 'viki' ? 'Viki 精选暂无可展示剧集' : activeChannel === 'youtube' ? '官方免费频道暂时不可用' : '该频道暂无内容' }}
            </h2>
            <p class="vbox-empty__desc">
              {{ error || '可以切换到其他频道，或稍后点击重试。' }}
            </p>
            <div class="vbox-empty__actions">
              <button
                type="button"
                class="vbox-btn vbox-btn--primary"
                @click="error ? reload() : loadActive()"
              >
                {{ error ? '重试' : '刷新' }}
              </button>
            </div>
          </div>
        </div>

        <VideoPosterGrid
          v-else
          :items="posters"
          :loading="loading"
          :loading-more="loadingMore"
          :has-more="hasMore"
          :error="''"
          :empty-title="activeChannel === 'viki' ? 'Viki 精选暂无可展示剧集' : activeChannel === 'youtube' ? '官方免费频道暂无内容' : '该频道暂无内容'"
          empty-desc="可以切换到其他频道，或稍后点击重试。"
          @open="onOpen"
          @load-more="loadMore"
          @retry="reload"
        >
          <template #actions="{ item }">
            <button
              type="button"
              class="vbox-poster-card__action"
              :aria-label="`查看 ${item.title}`"
              title="查看详情"
              @click.stop="onPosterKey(item)"
            >
              <AppIcon name="arrowRight" :size="15" />
            </button>
          </template>
        </VideoPosterGrid>

        <p class="pride-home-footnote vbox-hint">
          GagaOOLala / Viki 提供公开目录索引；YouTube 频道为官方公开免费视频；Jellyfin 与直链媒体在「媒体库」中配置。
        </p>
      </div>
    </PageScroll>
  </section>
</template>
