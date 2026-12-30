<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Aggregated search across GagaOOLala and Viki, built on the host .vbox-search-* layout.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { MediaItem } from '../api/types'
import { fetchGagaPopularKeywords, searchGaga } from '../api/gaga'
import { fetchVikiSearch } from '../api/viki'
import { describeHostError, getHttpClient, getVbox } from '../vbox-client'
import { openDetail, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'

const props = withDefaults(defineProps<{ initialQuery?: string }>(), { initialQuery: '' })

const client = getHttpClient()
const vbox = getVbox()
const PAGE_SIZE = 36
const VIKI_PAGE_SIZE = 24
const SEARCH_HISTORY_KEY = 'pride.search.v1'
const MAX_SEARCH_HISTORY = 20
const MAX_QUERY_LENGTH = 100
const FALLBACK_HOT = ['BL', 'Gay', 'Thai BL', 'HIStory', '2gether', '青春王室', '语义错误']

const keyword = ref(props.initialQuery)
const submitted = ref('')
const gagaResults = ref<MediaItem[]>([])
const vikiResults = ref<MediaItem[]>([])
const vikiPage = ref(1)
const vikiHasMore = ref(false)
const visibleCount = ref(PAGE_SIZE)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const partialNotice = ref('')
const formError = ref('')
const hot = ref<string[]>([])
const searchHistory = ref<string[]>([])

let seq = 0

function interleave(a: readonly MediaItem[], b: readonly MediaItem[]): MediaItem[] {
  const out: MediaItem[] = []
  const seen = new Set<string>()
  const push = (item: MediaItem): void => {
    if (seen.has(item.key)) return
    seen.add(item.key)
    out.push(item)
  }
  const max = Math.max(a.length, b.length)
  for (let index = 0; index < max; index++) {
    if (index < a.length) push(a[index])
    if (index < b.length) push(b[index])
  }
  return out
}

const merged = computed<MediaItem[]>(() => interleave(gagaResults.value, vikiResults.value))
const visibleItems = computed(() => merged.value.slice(0, visibleCount.value))
const posters = computed<VideoPosterItem[]>(() => toPosters(visibleItems.value))
const hasMore = computed(
  () => visibleCount.value < merged.value.length || vikiHasMore.value,
)
const itemByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const item of merged.value) map.set(item.key, item)
  return map
})

const resultStatusText = computed(() => {
  if (loading.value) return '正在搜索…'
  if (error.value) return '搜索失败'
  if (!submitted.value) return '输入关键词开始搜索'
  if (loadingMore.value) return `已加载 ${visibleItems.value.length} 条 · 正在加载更多`
  return `已加载 ${visibleItems.value.length} 条 · ${hasMore.value ? '继续下滑加载更多' : '已全部加载'}`
})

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
  if (!vbox || typeof vbox.storage?.get !== 'function') return
  try {
    const raw = await vbox.storage.get<string[]>(SEARCH_HISTORY_KEY)
    const stored = normalizeHistory(raw)
    if (stored.length) searchHistory.value = stored
  } catch {
    // Reading history failure must not affect search.
  }
}

function saveSearchHistory(): void {
  if (!vbox || typeof vbox.storage?.set !== 'function') return
  try {
    void vbox.storage.set(SEARCH_HISTORY_KEY, searchHistory.value.slice()).catch(() => {})
  } catch {
    // Ignore storage failures.
  }
}

function rememberSearch(text: string): void {
  const word = text.trim()
  if (!word) return
  searchHistory.value = [word, ...searchHistory.value.filter((item) => item !== word)].slice(
    0,
    MAX_SEARCH_HISTORY,
  )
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

async function loadHot(): Promise<void> {
  const words: string[] = []
  if (client) {
    try {
      const remote = await fetchGagaPopularKeywords(client)
      for (const word of remote) {
        const text = word.trim()
        if (text && !words.includes(text)) words.push(text)
      }
    } catch {
      // Fallback list keeps the search page usable.
    }
  }
  for (const word of FALLBACK_HOT) {
    if (!words.includes(word)) words.push(word)
  }
  hot.value = words.slice(0, 16)
}

function resetResults(): void {
  gagaResults.value = []
  vikiResults.value = []
  vikiPage.value = 1
  vikiHasMore.value = false
  visibleCount.value = PAGE_SIZE
  partialNotice.value = ''
  error.value = ''
  loadingMore.value = false
}

async function runSearch(): Promise<void> {
  const kw = keyword.value.trim()
  formError.value = ''
  if (!kw) {
    resetResults()
    submitted.value = ''
    return
  }
  if (kw.length > MAX_QUERY_LENGTH) {
    formError.value = `搜索关键词过长（最多 ${MAX_QUERY_LENGTH} 字）。`
    return
  }
  if (!client) {
    error.value = '未检测到 VBox 宿主'
    return
  }
  const current = ++seq
  submitted.value = kw
  rememberSearch(kw)
  resetResults()
  loading.value = true
  try {
    const [gagaOutcome, vikiOutcome] = await Promise.allSettled([
      searchGaga(client, kw),
      fetchVikiSearch(client, kw, 1, VIKI_PAGE_SIZE),
    ])
    if (current !== seq) return
    if (gagaOutcome.status === 'fulfilled') gagaResults.value = gagaOutcome.value
    if (vikiOutcome.status === 'fulfilled') {
      vikiResults.value = vikiOutcome.value.items
      vikiHasMore.value = vikiOutcome.value.hasMore
      vikiPage.value = 1
    }
    if (gagaOutcome.status === 'rejected' && vikiOutcome.status === 'rejected') {
      error.value = describeHostError(gagaOutcome.reason)
    } else if (gagaOutcome.status === 'rejected' || vikiOutcome.status === 'rejected') {
      const failedSource = gagaOutcome.status === 'rejected' ? 'GagaOOLala' : 'Viki'
      partialNotice.value = `${failedSource} 搜索暂时不可用，已显示其他平台的结果。`
    }
  } finally {
    if (current === seq) loading.value = false
  }
}

async function loadMore(): Promise<void> {
  if (loading.value || loadingMore.value || !hasMore.value) return
  if (visibleCount.value < merged.value.length) {
    visibleCount.value = Math.min(merged.value.length, visibleCount.value + PAGE_SIZE)
    return
  }
  if (!vikiHasMore.value || !client || !submitted.value) return
  loadingMore.value = true
  const current = seq
  try {
    const nextPage = vikiPage.value + 1
    const page = await fetchVikiSearch(client, submitted.value, nextPage, VIKI_PAGE_SIZE)
    if (current !== seq) return
    const existing = new Set(vikiResults.value.map((item) => item.key))
    const additions = page.items.filter((item) => !existing.has(item.key))
    vikiResults.value = [...vikiResults.value, ...additions]
    vikiPage.value = nextPage
    vikiHasMore.value = page.hasMore
    visibleCount.value = Math.min(merged.value.length, visibleCount.value + PAGE_SIZE)
  } catch (err) {
    if (current === seq) partialNotice.value = `Viki 加载更多失败：${describeHostError(err)}`
  } finally {
    if (current === seq) loadingMore.value = false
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

function selectKeyword(word: string): void {
  keyword.value = word
  submitSearch()
}

function clearKeyword(): void {
  keyword.value = ''
  submitted.value = ''
  seq++
  resetResults()
  loading.value = false
  formError.value = ''
  if (typeof location !== 'undefined' && location.hash.startsWith('#/search?')) {
    location.hash = '#/search'
  }
}

function retrySearch(): void {
  if (loading.value || !submitted.value) return
  void runSearch()
}

function onOpen(item: VideoPosterItem): void {
  const media = itemByKey.value.get(item.id)
  if (media) openDetail(media)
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
  void loadHot()
  onMountedSearch()
})

watch(
  () => props.initialQuery,
  (q) => {
    const next = q.trim()
    keyword.value = next
    if (!next) {
      seq++
      submitted.value = ''
      resetResults()
      return
    }
    seq++
    // Defer to next tick so resetResults() clears any previous request.
    void runSearch()
  },
)

onBeforeUnmount(() => {
  seq++
})
</script>

<template>
  <div class="pride-subpage vbox-page-fixed pride-search-subpage">
    <PageHeader title="搜索" @back="backHome">
      <template #search>
        <div class="pride-search-head-wrap">
          <div class="pride-search-head" role="search">
            <label class="vbox-sr-only" for="pride-search-keyword">搜索关键词</label>
            <div class="pride-search-input vbox-input-wrap vbox-search-input">
              <span class="vbox-input-wrap__icon" aria-hidden="true">
                <AppIcon name="search" :size="15" />
              </span>
              <input
                id="pride-search-keyword"
                v-model="keyword"
                class="vbox-input"
                type="text"
                inputmode="search"
                enterkeyhint="search"
                autocomplete="off"
                :maxlength="MAX_QUERY_LENGTH"
                placeholder="搜索片名 / 演员 / 标签（聚合 Gaga + Viki）"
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
              class="pride-search-submit vbox-btn vbox-btn--primary vbox-btn--circle"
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
        </div>
      </template>
    </PageHeader>

    <div class="vbox-page-body">
      <section class="pride-search-page vbox-search-page" aria-label="搜索剧集">
        <div class="vbox-search-top">
          <section class="vbox-search-hot" aria-labelledby="pride-search-hot-title">
            <div class="vbox-search-panel-head">
              <h2 id="pride-search-hot-title" class="vbox-search-panel-title">热门搜索</h2>
            </div>
            <ElScrollbar v-if="hot.length" class="pride-search-hot-scroll">
              <div class="vbox-search-hot-tags">
                <button
                  v-for="(word, index) in hot"
                  :key="word"
                  type="button"
                  class="vbox-search-hot-tag"
                  :class="{ 'is-top': index < 3 }"
                  :style="{ '--vbox-search-heat': heatColor(index) }"
                  :title="word"
                  @click="selectKeyword(word)"
                >
                  <AppIcon name="flame" :size="12" class="vbox-search-hot-icon" />
                  <span class="vbox-search-hot-rank">{{ index + 1 }}</span>
                  <span class="pride-search-hot-word">{{ word }}</span>
                </button>
              </div>
            </ElScrollbar>
            <p v-else class="vbox-hint">暂无热门搜索，直接输入关键词开始查找。</p>
          </section>

          <div class="vbox-search-left">
            <section class="vbox-search-history" aria-labelledby="pride-search-history-title">
              <div class="vbox-search-panel-head">
                <h2 id="pride-search-history-title" class="vbox-search-panel-title">搜索历史</h2>
                <button
                  v-if="searchHistory.length"
                  type="button"
                  class="vbox-search-clear"
                  @click="clearSearchHistory"
                >
                  清空
                </button>
              </div>
              <ElScrollbar v-if="searchHistory.length" class="pride-search-history-scroll">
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
              <p v-else class="vbox-hint vbox-search-history-empty">
                暂无搜索历史，搜索后会记录在这里
              </p>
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
                {{ loading ? '正在搜索…' : `${visibleItems.length} 条` }}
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

          <div v-if="partialNotice" class="vbox-notice vbox-notice--warning pride-search-partial" role="status">
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="info" :size="16" />
            </span>
            <span>{{ partialNotice }}</span>
          </div>

          <PageScroll class="vbox-search-result-scroll pride-search-result-scroll">
            <div class="vbox-search-result-body pride-search-result-body">
              <template v-if="!submitted && !loading">
                <div class="vbox-empty vbox-empty--plain" role="status">
                  <span class="vbox-empty__icon" aria-hidden="true">
                    <AppIcon name="search" :size="24" />
                  </span>
                  <h2 class="vbox-empty__title">输入关键词开始搜索</h2>
                  <p class="vbox-empty__desc">
                    同时搜索 GagaOOLala 与 Viki，支持片名、演员或标签；点击结果查看详情与官方观看入口。
                  </p>
                </div>
              </template>

              <VideoPosterGrid
                v-else
                :items="posters"
                :loading="loading"
                :loading-more="loadingMore"
                :has-more="hasMore"
                :error="error"
                empty-title="没有找到相关剧集"
                :empty-desc="submitted ? `没有找到「${submitted}」相关结果，试试更短的关键词或换一个标签。` : ''"
                @open="onOpen"
                @load-more="loadMore"
                @retry="retrySearch"
              >
                <template #actions="{ item }">
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`查看 ${item.title}`"
                    title="查看详情"
                    @click.stop="onOpen(item)"
                  >
                    <AppIcon name="arrowRight" :size="15" />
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
