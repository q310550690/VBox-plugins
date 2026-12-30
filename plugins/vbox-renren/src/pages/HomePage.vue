<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Home page: floating header with channel tabs + toolbar, and a clean
// poster cover wall identical to the Hongguo category cover wall.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { Banner, Channel, InfoFlow, Section } from '../protocol/types'
import { getService } from '../services/singleton'
import { cachedLoad } from '../services/cache'
import { getVbox } from '../vbox-client'
import { WEB_REFERER, USER_AGENT } from '../protocol/crypto'
import { openDrama, toPosters } from '../poster'
import HomeCarousel from '../components/HomeCarousel.vue'

const service = getService()
const vbox = getVbox()
const channels = ref<Channel[]>([])
const activePosition = ref('CHANNEL_INDEX')
const banners = ref<Banner[]>([])
const sections = ref<Section[]>([])
const flow = ref<InfoFlow | null>(null)
const flowPosition = ref(0)
const homePageNum = ref(1)
const hasMore = ref(false)
const flowHasMore = ref(false)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const scrollRef = ref<{ setScrollTop?: (value: number) => void } | null>(null)

let requestSeq = 0

const allPosters = computed(() => {
  const items = sections.value.flatMap((section) => section.items)
  return toPosters(items)
})

const hasMoreContent = computed(() => flowHasMore.value || hasMore.value)

function go(route: string): void {
  location.hash = `#/${route}`
}

function prefetchFirstScreen(items: VideoPosterItem[]): void {
  const media = vbox?.media
  if (!media || typeof media.prefetch !== 'function') return
  try {
    if (!vbox?.supports('media.prefetch')) return
  } catch {
    return
  }
  const sources = items
    .slice(0, 24)
    .map((item) => (item.cover ? { url: item.cover, referer: WEB_REFERER, userAgent: USER_AGENT } : null))
    .filter((item): item is { url: string; referer: string; userAgent: string } => !!item)
  if (!sources.length) return
  void media.prefetch(sources, { concurrency: 6 }).catch(() => {})
}

async function loadChannels(): Promise<void> {
  try {
    channels.value = await cachedLoad('categories', 60 * 60 * 1000, () => service.categories())
  } catch {
    channels.value = []
  }
}

async function loadHome(position = activePosition.value, fresh = false): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  banners.value = []
  sections.value = []
  flow.value = null
  flowPosition.value = 0
  homePageNum.value = 1
  hasMore.value = false
  flowHasMore.value = false
  try {
    const result = await cachedLoad(
      `home:${position}:1`,
      5 * 60 * 1000,
      () => service.homePage(position, 1),
      { fresh },
    )
    if (seq !== requestSeq) return
    banners.value = result.banners
    sections.value = result.sections
    flow.value = result.flow
    homePageNum.value = result.page
    hasMore.value = result.hasMore
    flowHasMore.value = !!result.flow
    prefetchFirstScreen(allPosters.value)
  } catch (err) {
    if (seq !== requestSeq) return
    error.value = err instanceof Error ? err.message : '加载失败'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

async function switchChannel(position: string): Promise<void> {
  if (activePosition.value === position && !error.value) return
  activePosition.value = position
  scrollRef.value?.setScrollTop?.(0)
  await loadHome(position)
}

async function loadMore(): Promise<void> {
  if (loading.value || loadingMore.value) return
  loadingMore.value = true
  const seq = requestSeq
  error.value = ''
  try {
    if (flow.value && flowHasMore.value) {
      const next = await service.recommendFlow(flow.value, flowPosition.value)
      if (seq !== requestSeq) return
      flowPosition.value = next.next
      flowHasMore.value = next.hasMore
      if (next.items.length) {
        sections.value = [
          ...sections.value,
          { id: `flow-${flowPosition.value}`, name: '猜你喜欢', items: next.items },
        ]
      }
      if (!next.hasMore && hasMore.value) {
        const page = await service.homePage(activePosition.value, homePageNum.value + 1)
        if (seq !== requestSeq) return
        homePageNum.value = page.page
        hasMore.value = page.hasMore
        sections.value = [...sections.value, ...page.sections]
        if (page.flow) flow.value = page.flow
      }
    } else if (hasMore.value) {
      const page = await service.homePage(activePosition.value, homePageNum.value + 1)
      if (seq !== requestSeq) return
      homePageNum.value = page.page
      hasMore.value = page.hasMore
      sections.value = [...sections.value, ...page.sections]
      if (page.flow) {
        flow.value = page.flow
        flowHasMore.value = true
      }
    }
  } catch (err) {
    if (seq === requestSeq) error.value = err instanceof Error ? err.message : '加载更多失败'
  } finally {
    if (seq === requestSeq) loadingMore.value = false
  }
}

function onOpen(item: VideoPosterItem): void {
  openDrama(item.id)
}

function onBannerSelect(banner: Banner): void {
  if (banner.dramaId) openDrama(banner.dramaId)
}

onMounted(async () => {
  await Promise.all([loadChannels(), loadHome()])
})

onBeforeUnmount(() => {
  requestSeq++
})
</script>

<template>
  <section class="rr-home" aria-label="人人视频首页">
    <PageScroll ref="scrollRef" class="rr-home-scroll">
      <div class="vbox-page-content rr-home-content">
        <header class="rr-home-bar vbox-page-header vbox-page-head is-sticky">
      <nav
        v-if="channels.length"
        class="rr-channel-tabs vbox-segmented is-scrollable"
        role="tablist"
        aria-label="频道"
      >
        <div class="vbox-segmented__viewport">
          <button
            v-for="channel in channels"
            :key="channel.position"
            type="button"
            role="tab"
            class="vbox-segmented__item"
            :class="{ 'is-active': activePosition === channel.position }"
            :aria-selected="activePosition === channel.position"
            :title="channel.name"
            @click="switchChannel(channel.position)"
          >
            {{ channel.name }}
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
          @click="go('search')"
        >
          <AppIcon name="search" :size="17" />
        </button>
        <button
          type="button"
          class="vbox-icon-btn"
          title="片库筛选"
          aria-label="片库筛选"
          @click="go('filter')"
        >
          <AppIcon name="filter" :size="17" />
        </button>
        <button
          type="button"
          class="vbox-icon-btn"
          title="榜单"
          aria-label="榜单"
          @click="go('rank')"
        >
          <AppIcon name="ranking" :size="17" />
        </button>
        <button
          type="button"
          class="vbox-icon-btn"
          title="我的"
          aria-label="我的"
          @click="go('mine')"
        >
          <AppIcon name="user" :size="17" />
        </button>
      </div>
    </header>
        <HomeCarousel
          v-if="banners.length"
          :items="banners"
          @select="onBannerSelect"
        />
        <VideoPosterGrid
          :items="allPosters"
          :loading="loading"
          :loading-more="loadingMore"
          :has-more="hasMoreContent"
          :error="error"
          empty-title="该频道暂无内容"
          empty-desc="可以切换到其他频道，或稍后刷新重试。"
          @open="onOpen"
          @load-more="loadMore()"
          @retry="loadHome(activePosition, true)"
        >
          <template #actions="{ item }">
            <button
              type="button"
              class="vbox-poster-card__action"
              :aria-label="`播放 ${item.title}`"
              title="播放"
              @click.stop="onOpen(item)"
            >
              <AppIcon name="play" :size="15" filled />
            </button>
          </template>
        </VideoPosterGrid>
      </div>
    </PageScroll>
  </section>
</template>
