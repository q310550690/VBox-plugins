<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// GagaOOLala catalogue filters built on host .vbox-panel / .vbox-segmented classes.
import { computed, onMounted, ref, watch } from 'vue'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { HomeCatalog, MediaItem } from '../api/types'
import {
  DEFAULT_FILTERS,
  FILTER_COUNTRY_OPTIONS,
  FILTER_KIND_OPTIONS,
  FILTER_TAG_OPTIONS,
  FILTER_YEAR_OPTIONS,
  countActiveFilters,
  filterCatalog,
  loadGagaCatalog,
} from '../services/catalog'
import type { CatalogFilters } from '../services/catalog'
import { describeHostError, getHttpClient } from '../vbox-client'
import { openDetail, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'

const PAGE_SIZE = 36
const client = getHttpClient()
const catalog = ref<HomeCatalog | null>(null)
const filters = ref<CatalogFilters>({ ...DEFAULT_FILTERS })
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const visibleCount = ref(PAGE_SIZE)
const scrollRef = ref<{ setScrollTop?: (value: number) => void } | null>(null)

let seq = 0

const filtered = computed<MediaItem[]>(() =>
  catalog.value ? filterCatalog(catalog.value.all, filters.value) : [],
)
const visibleItems = computed(() => filtered.value.slice(0, visibleCount.value))
const posters = computed<VideoPosterItem[]>(() => toPosters(visibleItems.value))
const hasMore = computed(() => visibleCount.value < filtered.value.length)
const activeCount = computed(() => countActiveFilters(filters.value))
const totalCount = computed(() => catalog.value?.all.length ?? 0)
const itemByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const item of visibleItems.value) map.set(item.key, item)
  return map
})

async function load(fresh = false): Promise<void> {
  const current = ++seq
  loading.value = true
  error.value = ''
  try {
    if (!client) throw new Error('未检测到 VBox 宿主')
    const result = await loadGagaCatalog(client, { fresh })
    if (current !== seq) return
    catalog.value = result
    visibleCount.value = PAGE_SIZE
  } catch (err) {
    if (current === seq) error.value = describeHostError(err)
  } finally {
    if (current === seq) loading.value = false
  }
}

function setFilter<K extends keyof CatalogFilters>(key: K, value: CatalogFilters[K]): void {
  filters.value = { ...filters.value, [key]: value }
}

function resetFilters(): void {
  filters.value = { ...DEFAULT_FILTERS }
}

function loadMore(): void {
  if (loading.value || loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  visibleCount.value = Math.min(filtered.value.length, visibleCount.value + PAGE_SIZE)
  loadingMore.value = false
}

function goHome(): void {
  location.hash = '#/home'
}

function onOpen(item: VideoPosterItem): void {
  const media = itemByKey.value.get(item.id)
  if (media) openDetail(media)
}

watch(
  filters,
  () => {
    visibleCount.value = PAGE_SIZE
    scrollRef.value?.setScrollTop?.(0)
  },
  { deep: true },
)

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="pride-subpage">
    <PageScroll ref="scrollRef">
      <div class="vbox-page-content">
        <PageHeader title="片库筛选" @back="goHome">
          <template #actions>
            <button
              type="button"
              class="vbox-icon-btn"
              :disabled="activeCount === 0"
              title="重置筛选"
              aria-label="重置筛选"
              @click="resetFilters"
            >
              <AppIcon name="refresh" :size="16" />
            </button>
          </template>
        </PageHeader>

        <div class="vbox-page-body pride-filter-body">
          <section class="vbox-panel pride-filter-panel" aria-label="筛选条件">
            <div class="pride-filter-stats">
              <span class="vbox-section-title">GagaOOLala 片库</span>
              <span class="vbox-hint">
                {{ loading ? '正在加载片库…' : `共 ${totalCount} 部 · 符合 ${filtered.length} 部` }}
                <template v-if="activeCount"> · 已启用 {{ activeCount }} 项筛选</template>
              </span>
            </div>

            <div class="pride-filter-group">
              <span class="vbox-field-label">类型</span>
              <div class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset" role="group" aria-label="类型">
                <button
                  v-for="option in FILTER_TAG_OPTIONS"
                  :key="option.value"
                  type="button"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': filters.tag === option.value }"
                  :aria-pressed="filters.tag === option.value"
                  @click="setFilter('tag', option.value)"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>

            <div class="pride-filter-group">
              <span class="vbox-field-label">形式</span>
              <div class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset" role="group" aria-label="形式">
                <button
                  v-for="option in FILTER_KIND_OPTIONS"
                  :key="option.value"
                  type="button"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': filters.kind === option.value }"
                  :aria-pressed="filters.kind === option.value"
                  @click="setFilter('kind', option.value)"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>

            <div class="pride-filter-group">
              <span class="vbox-field-label">地区</span>
              <div class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset" role="group" aria-label="地区">
                <button
                  v-for="option in FILTER_COUNTRY_OPTIONS"
                  :key="option.value"
                  type="button"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': filters.country === option.value }"
                  :aria-pressed="filters.country === option.value"
                  @click="setFilter('country', option.value)"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>

            <div class="pride-filter-group">
              <span class="vbox-field-label">年份</span>
              <div class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset" role="group" aria-label="年份">
                <button
                  v-for="option in FILTER_YEAR_OPTIONS"
                  :key="option.value"
                  type="button"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': filters.year === option.value }"
                  :aria-pressed="filters.year === option.value"
                  @click="setFilter('year', option.value)"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>

            <div class="pride-filter-group">
              <span class="vbox-field-label">观看</span>
              <div class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset" role="group" aria-label="观看">
                <button
                  type="button"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': !filters.freeOnly }"
                  :aria-pressed="!filters.freeOnly"
                  @click="setFilter('freeOnly', false)"
                >
                  全部
                </button>
                <button
                  type="button"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': filters.freeOnly }"
                  :aria-pressed="filters.freeOnly"
                  @click="setFilter('freeOnly', true)"
                >
                  免费 / 限免
                </button>
              </div>
            </div>
          </section>

          <div
            v-if="!loading && (error || !posters.length)"
            class="vbox-stack vbox-stack--fill pride-page-empty"
          >
            <div
              class="vbox-empty vbox-empty--plain vbox-empty--fill"
              :role="error ? 'alert' : 'status'"
            >
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon :name="error ? 'alert' : 'filter'" :size="26" />
              </span>
              <h2 class="vbox-empty__title">
                {{ error ? '片库加载失败' : '没有符合条件的剧集' }}
              </h2>
              <p class="vbox-empty__desc">
                {{ error || '试试减少筛选条件，或点击右上角重置。' }}
              </p>
              <div class="vbox-empty__actions">
                <button
                  type="button"
                  class="vbox-btn vbox-btn--primary"
                  @click="error ? load(true) : resetFilters()"
                >
                  {{ error ? '重试' : '重置筛选' }}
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
            empty-title="没有符合条件的剧集"
            empty-desc="试试减少筛选条件，或点击右上角重置。"
            @open="onOpen"
            @load-more="loadMore"
            @retry="load(true)"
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
      </div>
    </PageScroll>
  </div>
</template>
