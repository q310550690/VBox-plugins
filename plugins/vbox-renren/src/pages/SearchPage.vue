<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Search page built on VBox UI Kit .vbox-search-* layout: search header with
// suggestions, official hot search, local search history and poster results.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { HotSearchItem } from '../protocol/types'
import { getService } from '../services/singleton'
import { getVbox, describeHostError } from '../vbox-client'
import { openDrama, toPoster } from '../poster'
import PageHeader from '../components/PageHeader.vue'

const props = withDefaults(defineProps<{ initialQuery?: string }>(), { initialQuery: '' })
const service = getService()
const vbox = getVbox()

const SEARCH_HISTORY_KEY = 'renren.search.v1'
const MAX_SEARCH_HISTORY = 20
const MAX_QUERY_LENGTH = 200
const HOT_DISPLAY_LIMIT = 16

const keyword = ref(props.initialQuery)
const submitted = ref('')
const hot = ref<HotSearchItem[]>([])
const suggestions = ref<string[]>([])
const searchHistory = ref<string[]>([])
const items = ref<VideoPosterItem[]>([])
const cursor = ref('')
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const formError = ref('')

let seq = 0
let suggestTimer: ReturnType<typeof setTimeout> | null = null

const resultStatusText = computed(() => {
  if (loading.value) return '正在搜索…'
  if (error.value) return '搜索失败'
  if (!submitted.value) return '输入关键词开始搜索'
  if (loadingMore.value) return `已加载 ${items.value.length} 条 · 正在加载更多`
  return `已加载 ${items.value.length} 条 · ${hasMore.value ? '继续下滑加载更多' : '已全部加载'}`
})

const hotDisplay = computed(() => hot.value.slice(0, HOT_DISPLAY_LIMIT))

function backHome(): void {
  location.hash = '#/home'
}

function heatColor(index: number): string {
  if (index < 3) return 'var(--danger)'
  if (index < 8) return 'var(--warning)'
  return 'var(--accent)'
}

function normalizeHistory(raw: unknown): string[] {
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
    const stored = normalizeHistory(raw)
    if (stored.length) searchHistory.value = stored
  } catch {
    // Reading history failure must not affect search.
  }
}

function saveSearchHistory(): void {
  const storage = vbox?.storage
  if (!storage || typeof storage.set !== 'function') return
  try {
    void storage.set(SEARCH_HISTORY_KEY, searchHistory.value.slice()).catch(() => {})
  } catch {
    // Ignore storage failures.
  }
}

function rememberSearch(text: string): void {
  const word = text.trim()
  if (!word) return
  searchHistory.value = [
    word,
    ...searchHistory.value.filter((item) => item !== word),
  ].slice(0, MAX_SEARCH_HISTORY)
  saveSearchHistory()
}

function removeSearchHistory(word: string): void {
  searchHistory.value = searchHistory.value.filter((item) => item !== word)
  saveSearchHistory()
}

function clearSearchHistory(): void {
  searchHistory.value = []
  saveSearchHistory()
}

function clearSuggestions(): void {
  if (suggestTimer) {
    clearTimeout(suggestTimer)
    suggestTimer = null
  }
  suggestions.value = []
}

function onInput(): void {
  formError.value = ''
  if (suggestTimer) clearTimeout(suggestTimer)
  const kw = keyword.value.trim()
  if (!kw || kw === submitted.value) {
    suggestions.value = []
    return
  }
  suggestTimer = setTimeout(async () => {
    try {
      const next = await service.suggest(kw)
      if (keyword.value.trim() === kw) suggestions.value = next.slice(0, 8)
    } catch {
      suggestions.value = []
    }
  }, 240)
}

async function runSearch(nextCursor = ''): Promise<void> {
  const isMore = Boolean(nextCursor)
  const kw = (isMore ? submitted.value : keyword.value).trim()
  if (!kw) {
    items.value = []
    hasMore.value = false
    submitted.value = ''
    return
  }
  if (!isMore) {
    seq++
    clearSuggestions()
    items.value = []
    loading.value = true
    loadingMore.value = false
    error.value = ''
    formError.value = ''
    submitted.value = kw
    rememberSearch(kw)
  } else {
    if (loadingMore.value) return
    loadingMore.value = true
    error.value = ''
  }
  const currentSeq = seq
  try {
    const page = await service.search(kw, nextCursor, 20)
    if (currentSeq !== seq) return
    cursor.value = page.nextCursor || ''
    hasMore.value = page.hasMore
    const posters = page.items.map((d) => toPoster(d))
    items.value = isMore ? [...items.value, ...posters] : posters
  } catch (err) {
    if (currentSeq === seq) error.value = describeHostError(err)
  } finally {
    if (currentSeq === seq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function submitSearch(): void {
  const kw = keyword.value.trim()
  formError.value = ''
  if (!kw) {
    formError.value = '请输入搜索关键词。'
    return
  }
  if (kw.length > MAX_QUERY_LENGTH) {
    formError.value = `搜索关键词过长（最多 ${MAX_QUERY_LENGTH} 字）。`
    return
  }
  if (loading.value) return
  clearSuggestions()
  keyword.value = kw
  const target = `#/search?q=${encodeURIComponent(kw)}`
  if (typeof location !== 'undefined' && location.hash !== target) {
    location.hash = target
    return
  }
  void runSearch()
}

function onSearchEnter(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  submitSearch()
}

function onOpen(item: VideoPosterItem): void {
  openDrama(item.id)
}

function selectKeyword(word: string): void {
  keyword.value = word
  clearSuggestions()
  submitSearch()
}

function clearKeyword(): void {
  keyword.value = ''
  submitted.value = ''
  items.value = []
  cursor.value = ''
  hasMore.value = false
  loading.value = false
  loadingMore.value = false
  error.value = ''
  formError.value = ''
  clearSuggestions()
  if (typeof location !== 'undefined' && location.hash.startsWith('#/search?')) {
    location.hash = '#/search'
  }
}

function retrySearch(): void {
  if (loading.value || !submitted.value) return
  void runSearch()
}

function onHotClick(item: HotSearchItem): void {
  keyword.value = item.title
  clearSuggestions()
  submitSearch()
}

function onMountedSearch(): void {
  const q = props.initialQuery.trim()
  if (q) {
    keyword.value = q
    void runSearch()
  }
}

onMounted(async () => {
  void loadSearchHistory()
  try {
    hot.value = await service.hotSearch()
  } catch {
    hot.value = []
  }
  onMountedSearch()
})

watch(
  () => props.initialQuery,
  (q) => {
    const next = q.trim()
    keyword.value = next
    if (!next) {
      submitted.value = ''
      items.value = []
      hasMore.value = false
      error.value = ''
      return
    }
    void runSearch()
  },
)

onBeforeUnmount(() => {
  seq++
  if (suggestTimer) clearTimeout(suggestTimer)
})
</script>

<template>
  <div class="rr-subpage vbox-page-fixed rr-search-subpage">
    <PageHeader title="搜索" @back="backHome">
      <template #search>
        <div class="rr-search-head-wrap">
          <div class="rr-search-head" role="search">
            <label class="vbox-sr-only" for="rr-search-keyword">搜索关键词</label>
            <div class="rr-search-input vbox-input-wrap vbox-search-input">
              <span class="vbox-input-wrap__icon" aria-hidden="true">
                <AppIcon name="search" :size="15" />
              </span>
              <input
                id="rr-search-keyword"
                v-model="keyword"
                class="vbox-input"
                type="text"
                inputmode="search"
                enterkeyhint="search"
                autocomplete="off"
                :maxlength="MAX_QUERY_LENGTH"
                placeholder="输入片名 / 演员 / 关键词"
                @input="onInput"
                @keydown.enter="onSearchEnter"
                @keydown.escape.prevent="clearKeyword"
              />
              <button
                v-if="keyword"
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
              class="rr-search-submit vbox-btn vbox-btn--primary vbox-btn--circle"
              :disabled="loading"
              aria-label="搜索"
              title="搜索"
              @click="submitSearch"
            >
              <AppIcon
                :name="loading ? 'loader' : 'search'"
                :size="16"
                :class="{ 'vbox-video-spin': loading }"
              />
            </button>
          </div>

          <Transition name="rr-pop">
            <section v-if="suggestions.length" class="rr-search-suggestions" aria-label="搜索联想">
              <ElScrollbar max-height="320px">
                <button
                  v-for="word in suggestions"
                  :key="word"
                  type="button"
                  class="rr-search-suggestion"
                  :title="word"
                  @click="selectKeyword(word)"
                >
                  <AppIcon name="search" :size="13" />
                  <span class="rr-search-suggestion-text">{{ word }}</span>
                </button>
              </ElScrollbar>
            </section>
          </Transition>
        </div>
      </template>
    </PageHeader>

    <div class="vbox-page-body">
      <section class="rr-search-page vbox-search-page" aria-label="搜索剧集">
        <div class="vbox-search-top">
          <section class="vbox-search-hot" aria-labelledby="rr-search-hot-title">
            <div class="vbox-search-panel-head">
              <h2 id="rr-search-hot-title" class="vbox-search-panel-title">热门搜索</h2>
            </div>
            <ElScrollbar v-if="hotDisplay.length" class="rr-search-hot-scroll">
              <div class="vbox-search-hot-tags">
                <button
                  v-for="(item, index) in hotDisplay"
                  :key="item.dramaId || item.title"
                  type="button"
                  class="vbox-search-hot-tag"
                  :class="{ 'is-top': index < 3 }"
                  :style="{ '--vbox-search-heat': heatColor(index) }"
                  :title="item.title"
                  @click="onHotClick(item)"
                >
                  <AppIcon name="flame" :size="12" class="vbox-search-hot-icon" />
                  <span class="vbox-search-hot-rank">{{ index + 1 }}</span>
                  <span class="rr-search-hot-word">{{ item.title }}</span>
                  <small v-if="item.heat" class="rr-search-hot-heat">{{ item.heat }}</small>
                </button>
              </div>
            </ElScrollbar>
            <p v-else class="vbox-hint">暂无热门搜索，直接输入关键词开始查找。</p>
          </section>

          <div class="vbox-search-left">
            <section class="vbox-search-history" aria-labelledby="rr-search-history-title">
              <div class="vbox-search-panel-head">
                <h2 id="rr-search-history-title" class="vbox-search-panel-title">搜索历史</h2>
                <button
                  v-if="searchHistory.length"
                  type="button"
                  class="vbox-search-clear"
                  @click="clearSearchHistory"
                >
                  清空
                </button>
              </div>
              <ElScrollbar v-if="searchHistory.length" class="rr-search-history-scroll">
                <div class="vbox-search-history-chips">
                  <span v-for="word in searchHistory" :key="word" class="vbox-search-chip">
                    <button
                      type="button"
                      class="vbox-search-chip__pick"
                      :title="word"
                      @click="selectKeyword(word)"
                    >
                      {{ word }}
                    </button>
                    <button
                      type="button"
                      class="vbox-search-chip__remove"
                      :aria-label="`删除搜索历史 ${word}`"
                      title="删除"
                      @click="removeSearchHistory(word)"
                    >
                      <AppIcon name="close" :size="10" />
                    </button>
                  </span>
                </div>
              </ElScrollbar>
              <p v-else class="vbox-hint vbox-search-history-empty">暂无搜索历史，搜索后会记录在这里</p>
            </section>
          </div>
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
                {{ submitted ? `搜索「${submitted}」` : '搜索剧集' }}
              </span>
              <span v-if="submitted" class="vbox-search-result-meta">
                {{ loading ? '正在搜索…' : `${items.length} 条` }}
              </span>
            </div>
            <div class="vbox-search-result-tools">
              <span class="vbox-search-result-status">{{ resultStatusText }}</span>
              <button
                type="button"
                class="vbox-icon-btn vbox-icon-btn--soft"
                :disabled="!submitted || loading"
                aria-label="刷新搜索结果"
                title="刷新搜索结果"
                @click="retrySearch"
              >
                <AppIcon name="refresh" :size="15" :class="{ 'vbox-video-spin': loading }" />
              </button>
            </div>
          </div>

          <PageScroll class="vbox-search-result-scroll rr-search-result-scroll">
            <div class="vbox-search-result-body rr-search-result-body">
              <template v-if="!submitted && !loading">
                <div class="vbox-empty vbox-empty--plain" role="status">
                  <span class="vbox-empty__icon" aria-hidden="true">
                    <AppIcon name="search" :size="24" />
                  </span>
                  <h2 class="vbox-empty__title">输入关键词开始搜索</h2>
                  <p class="vbox-empty__desc">
                    输入片名、演员或标签，按 Enter 直接搜索，点击结果即可进入播放页。
                  </p>
                </div>
              </template>

              <VideoPosterGrid
                v-else
                :items="items"
                :loading="loading"
                :loading-more="loadingMore"
                :has-more="hasMore"
                :error="error"
                empty-title="没有找到相关剧集"
                :empty-desc="submitted ? `没有找到「${submitted}」相关结果，试试更短的关键词或换一个标签。` : ''"
                @open="onOpen"
                @load-more="runSearch(cursor)"
                @retry="retrySearch"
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
      </section>
    </div>
  </div>
</template>
