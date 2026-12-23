<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Search page (M2): official App search with signed requests, unsigned web
// fallback, skeleton/empty/error states and incremental result pages.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../components/AppIcon.vue'
import PosterCard from '../components/PosterCard.vue'
import type { HotSearchData, SearchItem } from '../api/types'
import { formatCount } from '../format'
import { friendlyServiceError } from '../services/app-response'
import { loadRankPage } from '../services/rank'
import { loadSearchPage, loadSearchSuggestions, SEARCH_TAB_SHORT, type SearchState } from '../services/search'
import { loadHotSearch, loadSearchCues } from '../services/search-extras'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

const props = withDefaults(
  defineProps<{
    initialQuery?: string
    requestKey?: string
  }>(),
  { initialQuery: '', requestKey: '' },
)

const DEFAULT_HOT_KEYWORDS = [
  '重生',
  '逆袭',
  '都市',
  '甜宠',
  '战神',
  '复仇',
  '穿越',
  '豪门',
  '萌宝',
  '神医',
]
const MAX_QUERY_LENGTH = 200
const SEARCH_HISTORY_KEY = 'hongguo.search-history.v1'
const MAX_SEARCH_HISTORY = 20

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
const searchHistory = ref<string[]>([])
const fallbackHotKeywords = ref<string[]>([...DEFAULT_HOT_KEYWORDS])
const hotSearch = ref<HotSearchData | null>(null)
const searchCues = ref<string[]>([])
const suggestions = ref<string[]>([])
const activeFilter = ref('')

const FILTER_OPTIONS = [
  { id: '', label: '全部' },
  { id: 'content_type_short_play', label: '真人剧' },
  { id: 'content_type_dynamic_comic', label: '漫剧' },
  { id: 'content_type_ai_dynamic_comic', label: 'AI剧' },
  { id: 'content_type_long_video', label: '影视剧' },
  { id: 'search_range_unread', label: '未看过' },
]

const hotEntries = computed<Array<{ title: string; heat: string }>>(() => {
  const data = hotSearch.value
  if (!data) return []
  const out: Array<{ title: string; heat: string }> = []
  const seen = new Set<string>()
  const push = (title: string, heat: string): void => {
    const text = title.trim()
    if (!text || seen.has(text)) return
    seen.add(text)
    out.push({ title: text, heat: heat.trim() })
  }
  for (const guess of data.guesses) push(guess.title, guess.heat || guess.searchScore)
  const mainBoard = data.boards.find((board) => board.name.includes('热搜榜')) || data.boards.find((board) => board.items.length)
  for (const item of mainBoard?.items || []) push(item.title, item.searchScore || item.heat)
  for (const board of data.boards) {
    for (const item of board.items) push(item.title, item.searchScore || item.heat)
  }
  return out.slice(0, 10)
})
const hotDisplayEntries = computed<Array<{ title: string; heat: string }>>(() =>
  hotEntries.value.length
    ? hotEntries.value
    : fallbackHotKeywords.value.map((title) => ({ title, heat: '' })),
)
const hotKeywords = computed(() => hotDisplayEntries.value.map((entry) => entry.title))
const hotTopics = computed(() =>
  (hotSearch.value?.boards || [])
    .flatMap((board) => board.topics.map((topic) => ({ board: board.name, ...topic })))
    .slice(0, 8),
)
const searchPlaceholder = computed(() => {
  if (!searchCues.value.length) return '输入片名 / 演员 / 关键词'
  const hints = searchCues.value.slice(0, 4).join(' / ')
  return `搜索提示：${hints}`
})

const canRefresh = computed(() => ready.value && !loading.value && !!activeQuery.value.trim())
const resultStatusText = computed(() => {
  if (!ready.value) return '缺少网络或加密能力'
  if (loading.value) return '正在搜索…'
  if (error.value) return '搜索失败'
  if (!activeQuery.value) return '红果短剧'
  if (loadingMore.value) return `已加载 ${items.value.length} 条 · 正在加载更多`
  return `已加载 ${items.value.length} 条 · ${hasMore.value ? '还有更多' : '已全部加载'}`
})

const resultScrollRef = ref<{
  wrapRef?: HTMLElement
  setScrollTop?: (value: number) => void
} | null>(null)
let disposed = false
let requestToken = 0
let lastAutoKey = ''
let suggestionToken = 0
let suggestionTimer: ReturnType<typeof setTimeout> | null = null

function clearSuggestions(): void {
  suggestionToken += 1
  if (suggestionTimer) {
    clearTimeout(suggestionTimer)
    suggestionTimer = null
  }
  suggestions.value = []
}

function scheduleSuggestions(value: string): void {
  const keyword = value.trim()
  if (!ready.value || !http || !keyword || keyword === activeQuery.value) {
    clearSuggestions()
    return
  }
  if (suggestionTimer) clearTimeout(suggestionTimer)
  suggestionTimer = setTimeout(() => {
    suggestionTimer = null
    void fetchSuggestions(keyword)
  }, 220)
}

async function fetchSuggestions(keyword: string): Promise<void> {
  const client = http
  if (!client || disposed) return
  const token = ++suggestionToken
  try {
    const rows = await loadSearchSuggestions(client, keyword, Date.now())
    if (disposed || token !== suggestionToken || query.value.trim() !== keyword) return
    const merged: string[] = []
    const seen = new Set<string>()
    const push = (value: string): void => {
      const text = value.trim()
      if (!text || seen.has(text)) return
      seen.add(text)
      merged.push(text)
    }
    for (const row of rows) push(row)
    for (const word of searchCues.value) {
      if (word.includes(keyword) || keyword.includes(word)) push(word)
    }
    suggestions.value = merged.slice(0, 8)
  } catch {
    if (!disposed && token === suggestionToken && query.value.trim() === keyword) {
      suggestions.value = []
    }
  }
}

async function loadHotKeywords(): Promise<void> {
  const client = http
  if (!client) return
  try {
    const data = await loadHotSearch(client, Date.now())
    if (!disposed) hotSearch.value = data
  } catch {
    try {
      const page = await loadRankPage(client, 'all', 1)
      if (disposed) return
      const titles = page.items
        .map((item) => item.title.trim())
        .filter(Boolean)
        .slice(0, 10)
      if (titles.length) fallbackHotKeywords.value = titles
    } catch {
      // Keep the bundled fallback keywords when both official feeds are unavailable.
    }
  }
}

async function loadCues(): Promise<void> {
  const client = http
  if (!client) return
  try {
    const cues = await loadSearchCues(client, 20, Date.now())
    if (!disposed && cues.length) searchCues.value = cues
  } catch {
    // Search cues are optional hints; failures keep the default placeholder.
  }
}

function scrollResultTop(): void {
  void nextTick(() => resultScrollRef.value?.setScrollTop?.(0))
}

function onResultScroll(): void {
  if (loading.value || loadingMore.value || !loaded.value || !hasMore.value || error.value) return
  if (moreError.value) return
  const wrap = resultScrollRef.value?.wrapRef
  if (!wrap) return
  if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 120) {
    void loadMore()
  }
}

function resetResults(): void {
  requestToken += 1
  clearSuggestions()
  scrollResultTop()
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

function heatColor(index: number): string {
  if (index < 3) return 'var(--danger)'
  if (index < 8) return 'var(--warning)'
  return 'var(--accent)'
}

function normalizeSearchHistory(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (!text || out.includes(text)) continue
    out.push(text)
    if (out.length >= MAX_SEARCH_HISTORY) break
  }
  return out
}

async function loadSearchHistory(): Promise<void> {
  const storage = vbox?.storage
  if (!storage || typeof storage.get !== 'function') return
  try {
    const raw = await storage.get<string[]>(SEARCH_HISTORY_KEY)
    if (disposed) return
    const stored = normalizeSearchHistory(raw)
    if (!stored.length) return
    searchHistory.value = normalizeSearchHistory([...searchHistory.value, ...stored])
  } catch {
    // 读取历史失败不影响搜索
  }
}

function saveSearchHistory(): void {
  const storage = vbox?.storage
  if (!storage || typeof storage.set !== 'function') return
  try {
    void storage.set(SEARCH_HISTORY_KEY, searchHistory.value.slice()).catch(() => {})
  } catch {
    // 写入历史失败不影响搜索
  }
}

function rememberSearch(keyword: string): void {
  const text = keyword.trim()
  if (!text) return
  searchHistory.value = [text, ...searchHistory.value.filter((item) => item !== text)].slice(
    0,
    MAX_SEARCH_HISTORY,
  )
  saveSearchHistory()
}

function removeSearchHistory(keyword: string): void {
  searchHistory.value = searchHistory.value.filter((item) => item !== keyword)
  saveSearchHistory()
}

function clearSearchHistory(): void {
  searchHistory.value = []
  saveSearchHistory()
}

async function runSearch(keyword: string): Promise<void> {
  const client = http
  if (!client || !caps.crypto) return
  const text = keyword.trim()
  if (!text) return
  rememberSearch(text)
  clearSuggestions()
  const token = ++requestToken
  scrollResultTop()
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
    const result = await loadSearchPage(
      client,
      text,
      undefined,
      Date.now(),
      SEARCH_TAB_SHORT,
      activeFilter.value,
    )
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
  clearSuggestions()
  const target = `#/search?q=${encodeURIComponent(keyword)}`
  if (typeof location !== 'undefined' && location.hash !== target) {
    location.hash = target
    return
  }
  void runSearch(keyword)
}

function pickKeyword(keyword: string): void {
  query.value = keyword
  submitSearch()
}

function fillKeyword(keyword: string): void {
  query.value = keyword
  formError.value = ''
  clearSuggestions()
}

function changeSearchFilter(filter: string): void {
  if (activeFilter.value === filter) return
  activeFilter.value = filter
  clearSuggestions()
  if (activeQuery.value.trim()) {
    void runSearch(activeQuery.value.trim())
  }
}

function refreshSearch(): void {
  if (!ready.value || loading.value) return
  const keyword = activeQuery.value.trim()
  if (!keyword) return
  formError.value = ''
  void runSearch(keyword)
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

watch(query, (value) => {
  if (value.trim() === activeQuery.value) {
    clearSuggestions()
    return
  }
  scheduleSuggestions(value)
})

onMounted(() => {
  void loadSearchHistory()
  void loadHotKeywords()
  void loadCues()
  void nextTick(() => {
    if (disposed) return
    applyInitialQuery()
  })
})

onBeforeUnmount(() => {
  disposed = true
  requestToken += 1
  clearSuggestions()
})
</script>

<template>
  <section class="vbox-search-page hg-search-page" aria-label="搜索短剧">
    <h1 class="vbox-sr-only">搜索短剧</h1>

    <div class="vbox-search-top">
      <div class="vbox-search-left">
        <section class="vbox-search-bar" aria-label="搜索短剧">
          <button
            type="button"
            class="vbox-icon-btn vbox-icon-btn--soft"
            aria-label="返回首页"
            title="返回"
            @click="goBack"
          >
            <AppIcon name="arrowLeft" :size="15" />
          </button>
          <form class="vbox-search-form" role="search" novalidate @submit.prevent="submitSearch">
            <label class="vbox-sr-only" for="hg-search-keyword">搜索关键词</label>
            <div class="vbox-input-wrap vbox-search-input">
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
                :placeholder="searchPlaceholder"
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
              class="vbox-btn vbox-btn--primary vbox-btn--circle vbox-search-submit"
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

        <div class="hg-search-filters" role="tablist" aria-label="搜索内容类型与范围">
          <button
            v-for="option in FILTER_OPTIONS"
            :key="`filter-${option.id || 'all'}`"
            type="button"
            role="tab"
            class="hg-search-filter"
            :class="{ 'is-active': activeFilter === option.id }"
            :aria-selected="activeFilter === option.id"
            @click="changeSearchFilter(option.id)"
          >
            {{ option.label }}
          </button>
        </div>

        <div v-if="searchCues.length" class="hg-search-cues" aria-label="搜索提示">
          <span class="hg-search-cues-label">你可以搜</span>
          <button
            v-for="word in searchCues.slice(0, 6)"
            :key="`cue-${word}`"
            type="button"
            class="hg-search-cue"
            :title="word"
            @click="fillKeyword(word)"
          >
            {{ word }}
          </button>
        </div>

        <section v-if="suggestions.length" class="hg-search-suggestions" aria-label="搜索联想">
          <button
            v-for="word in suggestions"
            :key="word"
            type="button"
            class="hg-search-suggestion"
            :title="word"
            @click="pickKeyword(word)"
          >
            <AppIcon name="search" :size="13" />
            <span class="hg-search-suggestion-text">{{ word }}</span>
          </button>
        </section>

        <section class="vbox-search-history" aria-labelledby="hg-search-history-title">
          <div class="vbox-search-panel-head">
            <h2 id="hg-search-history-title" class="vbox-search-panel-title">搜索历史</h2>
            <button
              v-if="searchHistory.length"
              type="button"
              class="vbox-search-clear"
              @click="clearSearchHistory"
            >
              清空
            </button>
          </div>
          <div v-if="searchHistory.length" class="vbox-search-history-chips">
            <span v-for="keyword in searchHistory" :key="keyword" class="vbox-search-chip">
              <button
                type="button"
                class="vbox-search-chip__pick"
                :title="keyword"
                @click="pickKeyword(keyword)"
              >
                {{ keyword }}
              </button>
              <button
                type="button"
                class="vbox-search-chip__remove"
                :aria-label="`删除搜索历史 ${keyword}`"
                title="删除"
                @click="removeSearchHistory(keyword)"
              >
                <AppIcon name="close" :size="10" />
              </button>
            </span>
          </div>
          <p v-else class="vbox-hint vbox-search-history-empty">暂无搜索历史，搜索后会记录在这里</p>
        </section>
      </div>

      <section class="vbox-search-hot" aria-labelledby="hg-search-hot-title">
        <div class="vbox-search-panel-head">
          <h2 id="hg-search-hot-title" class="vbox-search-panel-title">
            {{ hotSearch ? '官方热搜' : '热门短剧' }}
          </h2>
        </div>
        <div class="vbox-search-hot-tags">
          <button
            v-for="(entry, index) in hotDisplayEntries"
            :key="entry.title"
            type="button"
            class="vbox-search-hot-tag"
            :class="{ 'is-top': index < 3 }"
            :style="{ '--vbox-search-heat': heatColor(index) }"
            @click="pickKeyword(entry.title)"
          >
            <span class="vbox-search-hot-rank">{{ index + 1 }}</span>
            <span class="hg-search-hot-word">{{ entry.title }}</span>
            <small v-if="entry.heat" class="hg-search-hot-heat">{{ entry.heat }}</small>
          </button>
        </div>
        <div v-if="hotTopics.length" class="hg-search-topics" aria-label="热点话题">
          <button
            v-for="topic in hotTopics"
            :key="`topic-${topic.id || topic.title}`"
            type="button"
            class="hg-search-topic"
            :title="`${topic.board} · ${topic.title}`"
            @click="pickKeyword(topic.query || topic.title)"
          >
            <span class="hg-search-topic-tag">#</span>
            <span class="hg-search-topic-text">{{ topic.title }}</span>
            <small v-if="topic.heat">{{ topic.heat }}</small>
          </button>
        </div>
      </section>
    </div>

    <div v-if="formError" class="vbox-notice vbox-notice--danger" role="alert">
      <span class="vbox-notice__icon" aria-hidden="true">
        <AppIcon name="alert" :size="16" />
      </span>
      <span>{{ formError }}</span>
    </div>

    <section class="vbox-search-results" aria-live="polite">
      <div class="vbox-search-result-head">
        <div class="vbox-search-result-title">
          <span class="vbox-search-result-keyword">搜索「{{ activeQuery || '—' }}」</span>
          <span class="vbox-search-result-meta">
            {{ loading ? '正在搜索…' : `${items.length} 条` }}
          </span>
        </div>
        <div class="vbox-search-result-tools">
          <span class="vbox-search-result-status">{{ resultStatusText }}</span>
          <button
            type="button"
            class="vbox-icon-btn vbox-icon-btn--soft"
            :disabled="!canRefresh"
            aria-label="刷新搜索结果"
            title="刷新搜索结果"
            @click="refreshSearch"
          >
            <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': loading }" />
          </button>
        </div>
      </div>

      <ElScrollbar ref="resultScrollRef" class="vbox-search-result-scroll" @scroll="onResultScroll">
        <div class="vbox-search-result-body">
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
            v-for="word in hotKeywords.slice(0, 3)"
            :key="word"
            type="button"
            class="vbox-btn vbox-btn--sm"
            @click="pickKeyword(word)"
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

        <div class="vbox-search-footer">
          <div
            v-if="moreError"
            class="vbox-notice vbox-notice--danger vbox-search-more-error"
            role="alert"
          >
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span class="vbox-search-more-error-text">{{ moreError }}</span>
            <button type="button" class="vbox-btn vbox-btn--sm" @click="loadMore(true)">
              重试加载
            </button>
          </div>
          <p v-else-if="loadingMore" class="vbox-hint">正在加载下一页…</p>
          <p v-else-if="hasMore" class="vbox-hint">继续下滑加载更多</p>
          <p v-else class="vbox-hint">已经到底了</p>
        </div>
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
        </div>
      </ElScrollbar>
    </section>
  </section>
</template>

<style scoped>
.hg-search-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: var(--space-2);
}

.hg-search-filter {
  height: 26px;
  padding: 0 11px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-pill, 999px);
  background: var(--surface-2, rgba(255, 255, 255, 0.04));
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.hg-search-filter.is-active {
  border-color: transparent;
  background: var(--accent, #fff);
  color: var(--text-on-accent, #0b0f17);
}

.hg-search-cues {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: var(--space-2);
}

.hg-search-cues-label {
  color: var(--text-muted);
  font-size: 11px;
}

.hg-search-cue {
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border-light);
  border-radius: 999px;
  background: transparent;
  color: var(--text-regular, var(--text));
  font-size: 11px;
  cursor: pointer;
}

.hg-search-cue:hover {
  background: var(--surface-2, rgba(255, 255, 255, 0.06));
}

.hg-search-hot-word {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hg-search-hot-heat {
  flex: none;
  color: var(--text-faint, var(--text-muted));
  font-size: 10px;
  opacity: 0.82;
}

.hg-search-topics {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.hg-search-topic {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  min-height: 26px;
  padding: 3px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.hg-search-topic:hover {
  background: var(--surface-2, rgba(255, 255, 255, 0.06));
  color: var(--text);
}

.hg-search-topic-tag {
  flex: none;
  color: var(--danger, #ff6b6b);
  font-weight: 700;
}

.hg-search-topic-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-search-topic small {
  flex: none;
  margin-left: auto;
  color: var(--text-faint, var(--text-muted));
  font-size: 10px;
}

.hg-search-suggestions {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-md, 8px);
  background: var(--surface-card, var(--surface-2));
}

.hg-search-suggestion {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 30px;
  padding: 4px 8px;
  border: 0;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--text-regular, var(--text));
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.hg-search-suggestion:hover {
  background: var(--surface-2, rgba(255, 255, 255, 0.06));
  color: var(--text);
}

.hg-search-suggestion-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-search-suggestion .app-icon {
  flex: none;
  color: var(--text-faint, var(--text-muted));
}
</style>
