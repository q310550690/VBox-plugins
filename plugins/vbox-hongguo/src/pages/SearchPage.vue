<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Search page (M2): official App search with signed requests, unsigned web
// fallback, skeleton/empty/error states and incremental result pages.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import PosterCard from '../components/PosterCard.vue'
import type { SearchItem } from '../api/types'
import { formatCount } from '../format'
import { friendlyServiceError } from '../services/app-response'
import { loadSearchPage, type SearchState } from '../services/search'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

const props = withDefaults(
  defineProps<{
    initialQuery?: string
    requestKey?: string
  }>(),
  { initialQuery: '', requestKey: '' },
)

const EXAMPLE_KEYWORDS = ['重生', '逆袭', '都市']
const MAX_QUERY_LENGTH = 200

const vbox = getVbox()

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const caps = {
  net: !!vbox && supports('net'),
  crypto: !!vbox && !!vbox.crypto && supports('crypto'),
}
const http: HttpFn | null = vbox && caps.net ? createVboxHttp(vbox) : null
const ready = computed(() => !!http && caps.crypto)

const query = ref(props.initialQuery.trim())
const activeQuery = ref('')
const items = ref<SearchItem[]>([])
const state = ref<SearchState | null>(null)
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const loaded = ref(false)
const error = ref('')
const moreError = ref('')
const formError = ref('')

const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
let disposed = false
let requestToken = 0
let lastAutoKey = ''

function resetResults(): void {
  requestToken += 1
  items.value = []
  state.value = null
  hasMore.value = false
  loading.value = false
  loadingMore.value = false
  loaded.value = false
  error.value = ''
  moreError.value = ''
  activeQuery.value = ''
}

async function runSearch(keyword: string): Promise<void> {
  const client = http
  if (!client || !caps.crypto) return
  const text = keyword.trim()
  if (!text) return
  const token = ++requestToken
  activeQuery.value = text
  query.value = text
  items.value = []
  state.value = null
  hasMore.value = false
  loading.value = true
  loadingMore.value = false
  loaded.value = false
  error.value = ''
  moreError.value = ''
  formError.value = ''
  try {
    const result = await loadSearchPage(client, text, undefined, Date.now())
    if (disposed || token !== requestToken) return
    items.value = result.page.items
    state.value = result.state
    hasMore.value = result.page.hasMore
    loaded.value = true
  } catch (failure) {
    if (disposed || token !== requestToken) return
    error.value = friendlyServiceError(failure, '搜索失败，请稍后重试。')
    loaded.value = true
  } finally {
    if (!disposed && token === requestToken) loading.value = false
  }
}

async function loadMore(retry = false): Promise<void> {
  const client = http
  if (
    !client ||
    !caps.crypto ||
    loading.value ||
    loadingMore.value ||
    !loaded.value ||
    !state.value ||
    !hasMore.value ||
    error.value ||
    (moreError.value && !retry)
  ) {
    return
  }
  const token = requestToken
  loadingMore.value = true
  moreError.value = ''
  try {
    const result = await loadSearchPage(client, activeQuery.value, state.value, Date.now())
    if (disposed || token !== requestToken) return
    const seen = new Set(items.value.map((item) => item.id))
    for (const item of result.page.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      items.value.push(item)
    }
    state.value = result.state
    hasMore.value = result.page.hasMore
  } catch (failure) {
    if (!disposed && token === requestToken) {
      moreError.value = friendlyServiceError(failure, '加载更多失败，请稍后重试。')
    }
  } finally {
    if (!disposed && token === requestToken) loadingMore.value = false
  }
}

function submitSearch(): void {
  const keyword = query.value.trim()
  formError.value = ''
  if (!keyword) {
    formError.value = '请输入搜索关键词。'
    return
  }
  if (keyword.length > MAX_QUERY_LENGTH) {
    formError.value = `搜索关键词过长（最多 ${MAX_QUERY_LENGTH} 字）。`
    return
  }
  if (!ready.value) {
    formError.value = '当前 VBox 缺少网络或加密能力，无法搜索。'
    return
  }
  if (loading.value) return
  const target = `#/search?q=${encodeURIComponent(keyword)}`
  if (typeof location !== 'undefined' && location.hash !== target) {
    location.hash = target
    return
  }
  void runSearch(keyword)
}

function useExample(keyword: string): void {
  query.value = keyword
  submitSearch()
}

function onClear(): void {
  formError.value = ''
  resetResults()
  if (typeof location !== 'undefined' && location.hash.startsWith('#/search?')) {
    location.hash = '#/search'
  }
}

function clearKeyword(): void {
  query.value = ''
  onClear()
}

function clearFormError(): void {
  if (formError.value) formError.value = ''
}

function goBack(): void {
  if (typeof location !== 'undefined') location.hash = '#/home'
}

function openPlay(item: SearchItem): void {
  if (typeof location === 'undefined') return
  location.hash = `#/home?play=${encodeURIComponent(item.id)}`
}

function tagsOf(item: SearchItem): string[] {
  const tags: string[] = []
  const push = (value: string): void => {
    const text = value.trim()
    if (text && !tags.includes(text)) tags.push(text)
  }
  for (const tag of item.tags.slice(0, 3)) push(tag)
  if (item.hot) push(item.hot)
  if (item.copyright) push(item.copyright)
  if (item.score) push(`评分 ${item.score}`)
  return tags.slice(0, 5)
}

function searchSubtitle(item: SearchItem): string {
  const bits: string[] = []
  if (item.episodeCount > 0) bits.push(`全 ${item.episodeCount} 集`)
  if (item.playCount > 0) bits.push(`播放 ${formatCount(item.playCount)}`)
  const tags = tagsOf(item).slice(0, 2)
  if (tags.length) bits.push(tags.join(' · '))
  return bits.join(' · ') || '短剧'
}

function setupObserver(): void {
  if (typeof IntersectionObserver === 'undefined' || !sentinel.value) return
  observer?.disconnect()
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore()
    },
    { rootMargin: '320px 0px' },
  )
  observer.observe(sentinel.value)
}

function applyInitialQuery(): void {
  const next = props.initialQuery.trim()
  const key = `${props.requestKey}|${next}`
  if (key === lastAutoKey) return
  lastAutoKey = key
  query.value = next
  formError.value = ''
  if (!next) {
    resetResults()
    return
  }
  if (ready.value) void runSearch(next)
}

watch(
  () => [props.initialQuery, props.requestKey] as const,
  () => {
    applyInitialQuery()
  },
)

onMounted(() => {
  void nextTick(() => {
    if (disposed) return
    setupObserver()
    applyInitialQuery()
  })
})

onBeforeUnmount(() => {
  disposed = true
  requestToken += 1
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <section class="hg-search-page vbox-stack" aria-label="搜索短剧">
    <h1 class="vbox-sr-only">搜索短剧</h1>

    <section class="vbox-panel hg-search-bar">
      <button
        type="button"
        class="vbox-icon-btn vbox-icon-btn--soft hg-search-back"
        aria-label="返回首页"
        title="返回"
        @click="goBack"
      >
        <AppIcon name="arrowLeft" :size="15" />
      </button>
      <form class="hg-search-form" role="search" novalidate @submit.prevent="submitSearch">
        <label class="vbox-sr-only" for="hg-search-keyword">搜索关键词</label>
        <div class="vbox-input-wrap hg-search-input">
          <span class="vbox-input-wrap__icon" aria-hidden="true">
            <AppIcon name="search" :size="15" />
          </span>
          <input
            id="hg-search-keyword"
            v-model="query"
            class="vbox-input"
            type="text"
            inputmode="search"
            enterkeyhint="search"
            autocomplete="off"
            :maxlength="MAX_QUERY_LENGTH"
            :disabled="!ready"
            placeholder="输入片名 / 演员 / 关键词"
            @input="clearFormError"
            @keydown.escape.prevent="clearKeyword"
          />
          <button
            v-if="query"
            type="button"
            class="vbox-input-clear"
            aria-label="清空关键词"
            title="清空"
            @click="clearKeyword"
          >
            <AppIcon name="close" :size="14" />
          </button>
        </div>
        <button
          type="submit"
          class="vbox-btn vbox-btn--primary vbox-btn--circle hg-search-submit"
          :disabled="!ready || loading"
          aria-label="搜索"
          title="搜索"
        >
          <AppIcon
            :name="loading ? 'loader' : 'search'"
            :size="16"
            :class="{ 'hg-spin': loading }"
          />
        </button>
      </form>
    </section>

    <div v-if="formError" class="vbox-notice vbox-notice--danger" role="alert">
      <span class="vbox-notice__icon" aria-hidden="true">
        <AppIcon name="alert" :size="16" />
      </span>
      <span>{{ formError }}</span>
    </div>

    <section class="vbox-panel hg-search-suggestions" aria-label="热门示例">
      <span class="hg-search-suggestions-label">热门示例</span>
      <div class="vbox-row hg-search-example-list">
        <button
          v-for="word in EXAMPLE_KEYWORDS"
          :key="word"
          type="button"
          class="vbox-tag vbox-tag-button"
          :disabled="!ready || loading"
          @click="useExample(word)"
        >
          {{ word }}
        </button>
      </div>
    </section>

    <section class="vbox-panel hg-search-results" aria-live="polite">
      <div class="hg-search-result-head">
        <span class="hg-search-result-title">搜索结果</span>
        <span class="vbox-hint">
          <template v-if="loading">正在搜索…</template>
          <template v-else-if="items.length">
            「{{ activeQuery }}」共 {{ items.length }} 条{{ hasMore ? ' · 继续下滑加载更多' : '' }}
          </template>
          <template v-else-if="loaded && activeQuery">
            「{{ activeQuery }}」没有找到结果
          </template>
          <template v-else>输入关键词后开始搜索</template>
        </span>
      </div>

      <div v-if="!ready" class="vbox-empty vbox-empty--plain" role="alert">
        <span class="vbox-empty__icon" aria-hidden="true">
          <AppIcon name="alert" :size="24" />
        </span>
        <h2 class="vbox-empty__title">缺少网络或加密能力</h2>
        <p class="vbox-empty__desc">当前 VBox 缺少网络或加密原语能力，无法搜索短剧。</p>
      </div>

      <div v-else-if="loading" class="vbox-poster-grid" aria-busy="true" aria-label="正在搜索">
        <div v-for="n in 8" :key="n" class="vbox-poster-skeleton">
          <div class="vbox-poster-skeleton__cover"></div>
          <div class="vbox-poster-skeleton__line"></div>
          <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
        </div>
      </div>

      <div v-else-if="error" class="vbox-empty vbox-empty--plain" role="alert">
        <span class="vbox-empty__icon" aria-hidden="true">
          <AppIcon name="alert" :size="24" />
        </span>
        <h2 class="vbox-empty__title">搜索失败</h2>
        <p class="vbox-empty__desc">{{ error }}</p>
        <div class="vbox-empty__actions">
          <button
            type="button"
            class="vbox-btn vbox-btn--primary"
            @click="runSearch(activeQuery || query)"
          >
            重试
          </button>
        </div>
      </div>

      <div v-else-if="loaded && !items.length" class="vbox-empty vbox-empty--plain">
        <span class="vbox-empty__icon" aria-hidden="true">
          <AppIcon name="search" :size="24" />
        </span>
        <h2 class="vbox-empty__title">没有找到相关短剧</h2>
        <p class="vbox-empty__desc">
          没有找到「{{ activeQuery }}」相关结果，试试更短的关键词或换一个题材。
        </p>
        <div class="vbox-empty__actions">
          <button type="button" class="vbox-btn vbox-btn--primary" @click="clearKeyword">
            清空关键词
          </button>
          <button
            v-for="word in EXAMPLE_KEYWORDS"
            :key="word"
            type="button"
            class="vbox-btn vbox-btn--sm"
            @click="useExample(word)"
          >
            {{ word }}
          </button>
        </div>
      </div>

      <template v-else-if="items.length">
        <div class="vbox-poster-grid" aria-live="polite">
          <PosterCard
            v-for="item in items"
            :key="item.id"
            :title="item.title"
            :cover="item.cover"
            :badge="item.badge ? { text: item.badge } : null"
            :subtitle="searchSubtitle(item)"
            :description="item.description || '暂无简介，点击直接播放'"
            :aria-label="`播放 ${item.title}`"
            @open="openPlay(item)"
          >
            <template #actions>
              <button
                type="button"
                class="vbox-poster-card__action"
                :aria-label="`播放 ${item.title}`"
                @click.stop="openPlay(item)"
              >
                <AppIcon name="play" :size="15" filled />
              </button>
            </template>
          </PosterCard>
        </div>

        <div class="hg-search-footer">
          <div
            v-if="moreError"
            class="vbox-notice vbox-notice--danger hg-search-more-error"
            role="alert"
          >
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span class="hg-search-more-error-text">{{ moreError }}</span>
            <button type="button" class="vbox-btn vbox-btn--sm" @click="loadMore(true)">
              重试加载
            </button>
          </div>
          <button
            v-else-if="hasMore"
            type="button"
            class="vbox-btn hg-search-more-btn"
            :disabled="loadingMore"
            @click="loadMore()"
          >
            <AppIcon v-if="loadingMore" name="loader" :size="14" class="hg-spin" />
            <span>{{ loadingMore ? '加载中…' : '加载更多' }}</span>
          </button>
          <p v-else class="vbox-hint">已展示全部结果</p>
        </div>
        <div ref="sentinel" class="feed-sentinel" aria-hidden="true"></div>
      </template>

      <div v-else class="vbox-empty vbox-empty--plain">
        <span class="vbox-empty__icon" aria-hidden="true">
          <AppIcon name="search" :size="24" />
        </span>
        <h2 class="vbox-empty__title">输入关键词开始搜索</h2>
        <p class="vbox-empty__desc">
          输入片名 / 演员 / 关键词，按 Enter 直接搜索，点击结果即可进入全屏播放。
        </p>
      </div>
    </section>
  </section>
</template>
