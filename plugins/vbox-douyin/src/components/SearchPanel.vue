<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Search + hot board overlay. Search requires a logged-in Douyin session;
// the hot board works as a guest and doubles as suggested keywords.
import { nextTick, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinAweme, DouyinHotBoard } from '../api/types'
import { DouyinError, friendlyError, type DouyinRequest } from '../services/http'
import { searchAwemes } from '../services/search'
import type { SearchFilterOptions } from '../api/endpoints'
import {
  pushSearchHistory,
  readSearchHistory,
  writeSearchHistory,
} from '../services/local-state'
import { formatCount, formatDuration } from '../format'

const props = withDefaults(
  defineProps<{
    open: boolean
    request: DouyinRequest | null
    loggedIn?: boolean
    hotBoard: DouyinHotBoard | null
    hotLoading?: boolean
  }>(),
  { loggedIn: false, hotLoading: false },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select-aweme', aweme: DouyinAweme): void
  (event: 'login'): void
  (event: 'refresh-hot'): void
}>()

const keyword = ref('')
const results = ref<DouyinAweme[]>([])
const cursor = ref(0)
const searchId = ref('')
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const searched = ref(false)
const errorText = ref('')
const needLogin = ref(false)
const searchHistory = ref<string[]>([])
const inputEl = ref<HTMLInputElement | null>(null)
const sortType = ref('0')
const publishTime = ref('0')
const durationFilter = ref('0')
let epoch = 0

function currentFilters(): SearchFilterOptions {
  return {
    sortType: sortType.value,
    publishTime: publishTime.value,
    duration: durationFilter.value,
  }
}

function onFilterChange(): void {
  if (!keyword.value.trim() || !searched.value) return
  void runSearch(true)
}

async function loadSearchHistory(): Promise<void> {
  searchHistory.value = await readSearchHistory()
}

function rememberKeyword(keyword: string): void {
  const next = pushSearchHistory(searchHistory.value, keyword)
  if (next.length === searchHistory.value.length && next.every((item, index) => item === searchHistory.value[index])) {
    return
  }
  searchHistory.value = next
  void writeSearchHistory(next)
}

function useHistoryWord(word: string): void {
  keyword.value = word
  void runSearch(true)
}

function clearSearchHistory(): void {
  searchHistory.value = []
  void writeSearchHistory([])
}

function resetSearchState(): void {
  epoch += 1
  keyword.value = ''
  results.value = []
  cursor.value = 0
  searchId.value = ''
  hasMore.value = false
  loading.value = false
  loadingMore.value = false
  searched.value = false
  errorText.value = ''
  needLogin.value = false
}

async function runSearch(reset: boolean): Promise<void> {
  const request = props.request
  const query = keyword.value.trim()
  if (!request || !query) return
  const token = reset ? ++epoch : epoch
  if (reset) {
    loading.value = true
    searched.value = true
    errorText.value = ''
    needLogin.value = false
    results.value = []
    cursor.value = 0
    searchId.value = ''
    hasMore.value = false
    rememberKeyword(query)
  } else {
    loadingMore.value = true
  }
  try {
    const page = await searchAwemes(
      request,
      query,
      reset ? 0 : cursor.value,
      reset ? '' : searchId.value,
      currentFilters(),
    )
    if (token !== epoch) return
    if (reset) {
      results.value = page.items
    } else {
      const seen = new Set(results.value.map((item) => item.id))
      const merged = results.value.slice()
      for (const item of page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        merged.push(item)
      }
      results.value = merged
    }
    cursor.value = page.cursor
    searchId.value = page.searchId
    hasMore.value = page.hasMore && page.cursor > 0
  } catch (error) {
    if (token !== epoch) return
    const loginNeeded = error instanceof DouyinError && error.code === 'LOGIN_REQUIRED'
    needLogin.value = loginNeeded
    errorText.value = loginNeeded ? '抖音搜索需要登录后使用，请先完成登录。' : friendlyError(error, '搜索失败')
  } finally {
    if (token === epoch) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function onSubmit(): void {
  if (!keyword.value.trim()) return
  void runSearch(true)
}

function useHotWord(word: string): void {
  keyword.value = word
  void runSearch(true)
}

function loadMore(): void {
  if (loading.value || loadingMore.value || !hasMore.value) return
  void runSearch(false)
}

function selectResult(aweme: DouyinAweme): void {
  emit('select-aweme', aweme)
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    void loadSearchHistory()
    if (!searched.value && keyword.value.trim()) void runSearch(true)
    void nextTick(() => inputEl.value?.focus())
  },
)
</script>

<template>
  <div v-if="open" class="dy-panel-backdrop" @click.self="emit('close')">
    <section class="dy-search-panel" role="dialog" aria-label="搜索与热榜">
      <header class="dy-panel-header">
        <form class="dy-search-form" @submit.prevent="onSubmit">
          <AppIcon name="search" :size="18" />
          <input
            ref="inputEl"
            v-model="keyword"
            class="dy-search-input"
            type="search"
            maxlength="100"
            placeholder="搜索抖音视频、作者（需要登录）"
            enterkeyhint="search"
            @keydown.enter.prevent="onSubmit"
          />
          <button
            class="dy-search-submit vbox-btn vbox-btn--primary"
            type="button"
            :disabled="loading || !keyword.trim()"
            @click="onSubmit"
          >
            {{ loading ? '搜索中…' : '搜索' }}
          </button>
        </form>
        <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="关闭搜索" @click="emit('close')">
          <AppIcon name="close" :size="18" />
        </button>
      </header>

      <ElScrollbar class="dy-panel-body">
        <div class="dy-panel-body-inner">
          <div v-if="!searched" class="dy-hot-section">
            <div v-if="searchHistory.length" class="dy-search-history">
              <div class="dy-section-head">
                <strong>搜索历史</strong>
                <button
                  class="dy-inline-btn vbox-btn vbox-btn--sm"
                  type="button"
                  @click="clearSearchHistory"
                >
                  清空历史
                </button>
              </div>
              <div class="dy-search-history-list">
                <button
                  v-for="word in searchHistory"
                  :key="word"
                  class="dy-search-chip"
                  type="button"
                  @click="useHistoryWord(word)"
                >
                  {{ word }}
                </button>
              </div>
            </div>
            <div class="dy-section-head">
              <strong>抖音热榜</strong>
              <button
                class="dy-inline-btn vbox-btn vbox-btn--sm"
                type="button"
                :disabled="hotLoading"
                @click="emit('refresh-hot')"
              >
                <AppIcon name="refresh" :size="14" /> {{ hotLoading ? '刷新中…' : '刷新' }}
              </button>
            </div>
            <div v-if="hotLoading && !hotBoard?.items?.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
              <AppIcon name="loader" :size="16" class="dy-spin" />
              <span>正在获取热榜…</span>
            </div>
            <ol v-else-if="hotBoard?.items?.length" class="dy-hot-list">
              <li v-for="item in hotBoard.items.slice(0, 30)" :key="item.sentenceId || `${item.rank}:${item.word}`">
                <button class="dy-hot-item" type="button" @click="useHotWord(item.word)">
                  <span class="dy-hot-rank" :class="{ 'is-top': item.rank <= 3 }">{{ item.rank }}</span>
                  <span class="dy-hot-word">{{ item.word }}</span>
                  <span v-if="item.hotValue > 0" class="dy-hot-value">{{ formatCount(item.hotValue) }}</span>
                </button>
              </li>
            </ol>
            <div v-else class="dy-drawer-state vbox-empty vbox-empty--plain">
              <AppIcon name="flame" :size="22" />
              <span>热榜暂时不可用，稍后重试。</span>
            </div>
          </div>

          <template v-else>
            <div class="dy-search-result-head">
              <span>搜索「{{ keyword.trim() }}」</span>
              <button
                class="dy-inline-btn vbox-btn vbox-btn--sm"
                type="button"
                @click="resetSearchState"
              >
                返回热榜
              </button>
            </div>
            <div class="dy-search-filters" role="group" aria-label="搜索筛选">
              <label class="dy-search-filter">
                <span>排序</span>
                <select v-model="sortType" @change="onFilterChange">
                  <option value="0">综合</option>
                  <option value="1">最多点赞</option>
                  <option value="2">最新发布</option>
                </select>
              </label>
              <label class="dy-search-filter">
                <span>时间</span>
                <select v-model="publishTime" @change="onFilterChange">
                  <option value="0">不限</option>
                  <option value="1">一天内</option>
                  <option value="2">一周内</option>
                  <option value="3">半年内</option>
                </select>
              </label>
              <label class="dy-search-filter">
                <span>时长</span>
                <select v-model="durationFilter" @change="onFilterChange">
                  <option value="0">不限</option>
                  <option value="1">1 分钟内</option>
                  <option value="2">1-5 分钟</option>
                  <option value="3">5 分钟以上</option>
                </select>
              </label>
            </div>
            <div v-if="errorText" class="dy-search-error">
              <AppIcon name="alert" :size="18" />
              <span>{{ errorText }}</span>
              <button
                v-if="needLogin && !loggedIn"
                class="dy-inline-btn vbox-btn vbox-btn--sm"
                type="button"
                @click="emit('login')"
              >
                去登录
              </button>
              <button
                class="dy-inline-btn vbox-btn vbox-btn--sm"
                type="button"
                @click="runSearch(true)"
              >
                重试
              </button>
            </div>
            <div v-if="loading && !results.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
              <AppIcon name="loader" :size="16" class="dy-spin" />
              <span>正在搜索「{{ keyword.trim() }}」…</span>
            </div>
            <div
              v-else-if="searched && !loading && !results.length && !errorText"
              class="dy-drawer-state vbox-empty vbox-empty--plain"
            >
              <AppIcon name="search" :size="22" />
              <span>没有找到相关视频</span>
            </div>
            <ul v-if="results.length" class="dy-search-results">
              <li v-for="item in results" :key="item.id">
                <button class="dy-result-card vbox-card" type="button" @click="selectResult(item)">
                  <div class="dy-result-cover">
                    <MediaCover :src="item.cover" :alt="item.desc || '视频'" ratio="3 / 4" fill />
                    <span v-if="item.durationSec > 0" class="dy-result-duration">
                      {{ formatDuration(item.durationSec) }}
                    </span>
                    <span v-if="item.isImage" class="dy-result-badge">图文</span>
                  </div>
                  <div class="dy-result-info">
                    <p class="dy-result-desc">{{ item.desc || '无标题作品' }}</p>
                    <div class="dy-result-author">
                      <span>@{{ item.author.nickname || '抖音用户' }}</span>
                      <span v-if="item.author.uniqueId"> · {{ item.author.uniqueId }}</span>
                    </div>
                    <div class="dy-result-stats">
                      <span><AppIcon name="heart" :size="12" /> {{ formatCount(item.stats.diggCount) }}</span>
                      <span><AppIcon name="message" :size="12" /> {{ formatCount(item.stats.commentCount) }}</span>
                      <span><AppIcon name="star" :size="12" /> {{ formatCount(item.stats.collectCount) }}</span>
                    </div>
                  </div>
                </button>
              </li>
            </ul>
            <button
              v-if="results.length && hasMore"
              class="dy-more-btn vbox-btn vbox-btn--sm"
              type="button"
              :disabled="loadingMore"
              @click="loadMore"
            >
              {{ loadingMore ? '加载中…' : '加载更多结果' }}
            </button>
          </template>
        </div>
      </ElScrollbar>
    </section>
  </div>
</template>
