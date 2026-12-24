<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Search page (M2): official App search with signed requests, unsigned web
// fallback, skeleton/empty/error states and incremental result pages.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../components/AppIcon.vue'
import PosterCard from '../components/PosterCard.vue'
import PosterGridSkeleton from '../components/PosterGridSkeleton.vue'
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
const headerReady = ref(false)
const searchFocused = ref(false)
const rollIndex = ref(0)

const FILTER_OPTIONS = [
  { id: '', label: '全部' },
  { id: 'content_type_short_play', label: '真人剧' },
  { id: 'content_type_dynamic_comic', label: '漫剧' },
  { id: 'content_type_ai_dynamic_comic', label: 'AI剧' },
  { id: 'content_type_long_video', label: '影视剧' },
  { id: 'search_range_unread', label: '未看过' },
]

type HotEntry = { title: string; heat: string; query: string }
const HOT_DISPLAY_LIMIT = 12
const hotEntries = computed<HotEntry[]>(() => {
  const data = hotSearch.value
  if (!data) return []
  const out: HotEntry[] = []
  const seen = new Set<string>()
  const push = (title: string, heat: string, query?: string): void => {
    const text = title.trim()
    if (!text || seen.has(text) || /(观看历史|观看记录|历史记录|搜索历史|搜索记录)/.test(text)) return
    seen.add(text)
    out.push({ title: text, heat: heat.trim(), query: (query || text).trim() || text })
  }
  for (const guess of data.guesses) push(guess.title, guess.heat || guess.searchScore)
  const mainBoard = data.boards.find((board) => board.name.includes('热搜榜')) || data.boards.find((board) => board.items.length)
  for (const item of mainBoard?.items || []) push(item.title, item.searchScore || item.heat)
  for (const board of data.boards) {
    for (const item of board.items) push(item.title, item.searchScore || item.heat)
    for (const topic of board.topics) push(topic.title, topic.heat, topic.query || topic.title)
  }
  return out.slice(0, HOT_DISPLAY_LIMIT)
})
const hotDisplayEntries = computed<HotEntry[]>(() =>
  hotEntries.value.length
    ? hotEntries.value
    : fallbackHotKeywords.value.map((title) => ({ title, heat: '', query: title })),
)
const hotKeywords = computed(() => hotDisplayEntries.value.map((entry) => entry.title))
const searchPlaceholder = computed(() => {
  if (!searchCues.value.length) return '输入片名 / 演员 / 关键词'
  const hints = searchCues.value.slice(0, 4).join(' / ')
  return `搜索提示：${hints}`
})
/** 搜索框未聚焦时滚动展示的热搜推荐词 */
const rollTerms = computed<string[]>(() => {
  const hot = hotKeywords.value.map((item) => item.trim()).filter(Boolean)
  if (hot.length) return hot.slice(0, 8)
  const cues = searchCues.value.map((item) => item.trim()).filter(Boolean)
  if (cues.length) return cues.slice(0, 8)
  return ['古装逆袭', '都市甜宠', '悬疑反转', '热血修仙']
})
const currentRollTerm = computed(() => {
  const list = rollTerms.value
  if (!list.length) return ''
  return list[rollIndex.value % list.length] || ''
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
let rollTimer: ReturnType<typeof setInterval> | null = null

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
  let keyword = query.value.trim()
  formError.value = ''
  if (!keyword) {
    keyword = currentRollTerm.value.trim()
    if (keyword) query.value = keyword
  }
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

function onSearchEnter(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  submitSearch()
}

function pickKeyword(keyword: string): void {
  query.value = keyword
  submitSearch()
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
  headerReady.value = true
  void loadSearchHistory()
  void loadHotKeywords()
  void loadCues()
  rollTimer = setInterval(() => {
    if (disposed) return
    const total = rollTerms.value.length
    if (total > 1) rollIndex.value = (rollIndex.value + 1) % total
  }, 3000)
  void nextTick(() => {
    if (disposed) return
    applyInitialQuery()
  })
})

onBeforeUnmount(() => {
  disposed = true
  requestToken += 1
  clearSuggestions()
  if (rollTimer !== null) {
    clearInterval(rollTimer)
    rollTimer = null
  }
})
</script>

<template>
  <section class="vbox-search-page hg-search-page" aria-label="搜索短剧">
    <h1 class="vbox-sr-only">搜索短剧</h1>

    <Teleport v-if="headerReady" to="#hg-subpage-tabs">
      <div class="hg-search-filters vbox-segmented" role="tablist" aria-label="搜索内容类型与范围">
        <button
          v-for="option in FILTER_OPTIONS"
          :key="`filter-${option.id || 'all'}`"
          type="button"
          role="tab"
          class="vbox-segmented__item"
          :class="{ 'is-active': activeFilter === option.id }"
          :aria-selected="activeFilter === option.id"
          @click="changeSearchFilter(option.id)"
        >
          {{ option.label }}
        </button>
      </div>
    </Teleport>

    <Teleport v-if="headerReady" to="#hg-subpage-search">
      <div class="hg-search-head-wrap">
        <div class="hg-search-head" role="search">
          <label class="vbox-sr-only" for="hg-search-keyword">搜索关键词</label>
          <div class="vbox-input-wrap vbox-search-input hg-search-head-input">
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
              :placeholder="searchFocused ? searchPlaceholder : ''"
              @focus="searchFocused = true"
              @blur="searchFocused = false"
              @input="clearFormError"
              @keydown.enter="onSearchEnter"
              @keydown.escape.prevent="clearKeyword"
            />
            <span
              v-if="!query && !searchFocused && currentRollTerm"
              class="hg-search-roll"
              aria-hidden="true"
            >
              <span class="hg-search-roll-tag">推荐</span>
              <span class="hg-search-roll-window">
                <Transition name="hg-search-roll-text" mode="out-in">
                  <span :key="currentRollTerm" class="hg-search-roll-text">{{ currentRollTerm }}</span>
                </Transition>
              </span>
            </span>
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
            type="button"
            class="vbox-btn vbox-btn--primary vbox-btn--circle hg-search-head-submit vbox-search-submit"
            :disabled="!ready || loading"
            aria-label="搜索"
            title="搜索"
            @click="submitSearch"
          >
            <AppIcon
              :name="loading ? 'loader' : 'search'"
              :size="16"
              :class="{ 'hg-spin': loading }"
            />
          </button>
        </div>

        <Transition name="hg-search-suggestions">
          <section
            v-if="suggestions.length"
            class="hg-search-suggestions"
            aria-label="搜索联想"
          >
            <ElScrollbar class="hg-search-suggestions-scroll" max-height="360px">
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
            </ElScrollbar>
          </section>
        </Transition>
      </div>
    </Teleport>

    <div class="vbox-search-top">
      <div class="vbox-search-left">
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
          <ElScrollbar v-if="searchHistory.length" class="vbox-search-history-scroll">
            <div class="vbox-search-history-chips">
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
          </ElScrollbar>
          <p v-else class="vbox-hint vbox-search-history-empty">暂无搜索历史，搜索后会记录在这里</p>
        </section>
      </div>

      <section class="vbox-search-hot" aria-labelledby="hg-search-hot-title">
        <div class="vbox-search-panel-head">
          <h2 id="hg-search-hot-title" class="vbox-search-panel-title">
            {{ hotSearch ? '官方热搜' : '热门短剧' }}
          </h2>
        </div>
        <ElScrollbar class="vbox-search-hot-scroll">
          <div class="vbox-search-hot-tags">
            <button
              v-for="(entry, index) in hotDisplayEntries"
              :key="entry.title"
              type="button"
              class="vbox-search-hot-tag"
              :class="{ 'is-top': index < 3 }"
              :style="{ '--vbox-search-heat': heatColor(index) }"
              :title="entry.title"
              @click="pickKeyword(entry.query || entry.title)"
            >
              <AppIcon name="flame" :size="12" class="hg-search-hot-icon" />
              <span class="vbox-search-hot-rank">{{ index + 1 }}</span>
              <span class="hg-search-hot-word">{{ entry.title }}</span>
              <small v-if="entry.heat" class="hg-search-hot-heat">{{ entry.heat }}</small>
            </button>
          </div>
        </ElScrollbar>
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
          <span class="vbox-search-result-keyword">
            {{ activeQuery ? `搜索「${activeQuery}」` : '搜索短剧' }}
          </span>
          <span v-if="activeQuery" class="vbox-search-result-meta">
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

      <PosterGridSkeleton v-else-if="loading" label="正在搜索" />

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
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}

.hg-search-filters::-webkit-scrollbar {
  display: none;
}

.hg-search-head-wrap {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
}

.hg-search-head {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-1);
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--surface-card);
  box-shadow: var(--shadow-1);
}

.hg-search-head-input {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  height: 32px;
  padding: 0 var(--space-2) 0 var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--surface-inset);
}

.hg-search-roll {
  position: absolute;
  top: 0;
  right: var(--space-2);
  bottom: 0;
  left: var(--space-6);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  overflow: hidden;
  color: var(--text-faint);
  font-size: var(--fs-body);
  line-height: 1;
  white-space: nowrap;
  pointer-events: none;
}

.hg-search-roll-tag {
  display: inline-flex;
  flex: none;
  align-items: center;
  height: 18px;
  padding: 0 var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--accent-weak, color-mix(in srgb, var(--accent) 12%, transparent));
  color: var(--accent);
  font-size: calc(var(--fs-meta) * 0.85);
  font-weight: 600;
  line-height: 1;
}

.hg-search-roll-window {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  overflow: hidden;
}

.hg-search-roll-text {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-search-roll-text-enter-active,
.hg-search-roll-text-leave-active {
  transition:
    transform 0.26s var(--ease, ease),
    opacity 0.26s var(--ease, ease);
}

.hg-search-roll-text-enter-from {
  opacity: 0;
  transform: translateY(100%);
}

.hg-search-roll-text-leave-to {
  opacity: 0;
  transform: translateY(-100%);
}

.hg-search-head-submit {
  flex: none;
  width: 32px;
  min-width: 32px;
  height: 32px;
  min-height: 32px;
  padding: 0;
  border-radius: 50%;
}

.hg-search-hot-word {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-search-hot-icon {
  flex: none;
  color: var(--vbox-search-heat);
}

.hg-search-hot-heat {
  flex: none;
  margin-left: 0;
  color: var(--text-faint, var(--text-muted));
  font-size: calc(var(--fs-meta) * 0.85);
  opacity: 0.82;
}

/* 顶部区域：官方热搜在左、搜索历史在右；两张卡片统一固定高度，热搜只露出 3 行 */
.vbox-search-top {
  grid-template-columns: minmax(0, 1fr) minmax(260px, 34%);
  height: 158px;
}

.vbox-search-left {
  order: 2;
  height: 100%;
  min-height: 0;
}

.vbox-search-history {
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.vbox-search-history-scroll {
  flex: 1 1 0%;
  width: 100%;
  height: auto;
  min-height: 0;
}

.vbox-search-hot-scroll {
  flex: none;
  width: 100%;
  height: calc(30px * 3 + var(--space-1) * 2);
}

/* 统一由 ElScrollbar 接管滚动，明确隐藏内部 wrap 的原生滚动条 */
.vbox-search-hot-scroll :deep(.el-scrollbar__wrap),
.vbox-search-history-scroll :deep(.el-scrollbar__wrap),
.hg-search-suggestions-scroll :deep(.el-scrollbar__wrap) {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.vbox-search-hot-scroll :deep(.el-scrollbar__wrap)::-webkit-scrollbar,
.vbox-search-history-scroll :deep(.el-scrollbar__wrap)::-webkit-scrollbar,
.hg-search-suggestions-scroll :deep(.el-scrollbar__wrap)::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.vbox-search-history-chips {
  min-height: 0;
  overflow: visible;
}

.vbox-search-chip {
  height: auto;
  min-height: 26px;
  max-width: 100%;
}

.vbox-search-chip__pick {
  max-width: none;
  height: auto;
  min-height: 24px;
  padding: var(--space-1) var(--space-1) var(--space-1) var(--space-2);
  overflow: visible;
  line-height: 1.35;
  text-align: left;
  text-overflow: clip;
  white-space: normal;
  overflow-wrap: anywhere;
}

.vbox-search-chip__remove {
  flex: none;
}

.vbox-search-hot {
  order: 1;
  gap: var(--space-2);
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.vbox-search-hot-tags {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  align-items: center;
  gap: var(--space-1) var(--space-4);
  overflow: visible;
}

.vbox-search-hot-tag {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-1);
  width: auto;
  max-width: 100%;
  height: 30px;
  min-width: 0;
  padding: 0 var(--space-1);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-regular, var(--text));
  font-size: var(--fs-body);
  font-weight: 500;
  text-align: left;
}

.vbox-search-hot-tag.is-top {
  background: transparent;
  color: var(--text);
  font-weight: 600;
}

.vbox-search-hot-tag:hover,
.vbox-search-hot-tag.is-top:hover {
  background: var(--surface-2, rgba(255, 255, 255, 0.06));
  color: var(--text);
}

.vbox-search-hot-tags .vbox-search-hot-tag .vbox-search-hot-rank {
  flex: none;
  min-width: 0;
  color: var(--text-faint, var(--text-muted));
  font-size: calc(var(--fs-meta) * 0.95);
  opacity: 0.72;
}

.hg-search-suggestions {
  position: absolute;
  top: calc(100% + var(--space-1));
  right: 0;
  left: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg);
  background: var(--surface-card, var(--surface-2));
  box-shadow: var(--shadow-2, var(--shadow-1));
}

.hg-search-suggestions-scroll {
  width: 100%;
  height: auto;
}

.hg-search-suggestions-enter-active,
.hg-search-suggestions-leave-active {
  transition:
    opacity 0.16s var(--ease, ease),
    transform 0.16s var(--ease, ease);
}

.hg-search-suggestions-enter-from,
.hg-search-suggestions-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.hg-search-suggestion {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 30px;
  padding: var(--space-1) var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-regular, var(--text));
  font-size: var(--fs-body);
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

@media (max-width: 760px) {
  .vbox-search-top {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }

  .vbox-search-left,
  .vbox-search-hot {
    height: 158px;
  }
}
</style>
