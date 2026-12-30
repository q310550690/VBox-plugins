<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Library filter page using host UI Kit page / panel / segmented / poster grid.
import { computed, onMounted, reactive, ref } from 'vue'
import { AppIcon, PageScroll, TextTabs, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { FilterQuery, FilterRow } from '../protocol/types'
import { getService } from '../services/singleton'
import { cachedLoad } from '../services/cache'
import { getVbox, describeHostError } from '../vbox-client'
import { openDrama, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'
import PosterSkeletonGrid from '../components/PosterSkeletonGrid.vue'

const service = getService()
const vbox = getVbox()
const FILTER_KEY = 'renren.filter.v1'
const rows = ref<FilterRow[]>([])
const activeRowType = ref('')
const query = reactive<FilterQuery>({ page: 1, rows: 24, sort: 'hot' })
const items = ref<VideoPosterItem[]>([])
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const panelLoading = ref(true)
const error = ref('')
const total = ref(0)
let seq = 0

const activeRow = computed<FilterRow | undefined>(
  () => rows.value.find((row) => row.type === activeRowType.value) || rows.value[0],
)

const activeFilterCount = computed(() => {
  let count = 0
  if (query.dramaType) count += 1
  if (query.area) count += 1
  if (query.year) count += 1
  if (query.plotType) count += 1
  if (query.contentLabel) count += 1
  if (query.sort && query.sort !== 'hot') count += 1
  return count
})

const statusText = computed(() => {
  const suffix = activeFilterCount.value > 0 ? ` · 已选 ${activeFilterCount.value} 项` : ''
  if (loading.value) return '正在加载…'
  if (error.value) return '加载失败'
  if (loadingMore.value) return `已加载 ${items.value.length} 部 · 正在加载更多`
  if (total.value > 0) return `共 ${total.value} 部${suffix}`
  return `片库筛选${suffix}`
})

function saveFilterPrefs(): void {
  if (!vbox?.storage || typeof vbox.storage.set !== 'function') return
  try {
    void vbox.storage
      .set(FILTER_KEY, {
        dramaType: query.dramaType || '',
        area: query.area || '',
        year: query.year || '',
        plotType: query.plotType || '',
        contentLabel: query.contentLabel || '',
        sort: query.sort || 'hot',
      })
      .catch(() => {})
  } catch {
    // ignore
  }
}

async function loadFilterPrefs(): Promise<void> {
  if (!vbox?.storage || typeof vbox.storage.get !== 'function') return
  try {
    const saved = await vbox.storage.get<Record<string, unknown>>(FILTER_KEY)
    if (!saved || typeof saved !== 'object') return
    const pick = (key: string): string =>
      typeof saved[key] === 'string' ? String(saved[key]).trim() : ''
    query.dramaType = pick('dramaType') || undefined
    query.area = pick('area') || undefined
    query.year = pick('year') || undefined
    query.plotType = pick('plotType') || undefined
    query.contentLabel = pick('contentLabel') || undefined
    const sort = pick('sort')
    if (sort) query.sort = sort
  } catch {
    // ignore corrupt prefs
  }
}

function backHome(): void {
  location.hash = '#/home'
}

type FilterTextKey = 'dramaType' | 'area' | 'year' | 'plotType' | 'sort' | 'contentLabel'

function queryKey(type: string): FilterTextKey {
  const known: FilterTextKey[] = ['dramaType', 'area', 'year', 'plotType', 'sort', 'contentLabel']
  return known.includes(type as FilterTextKey) ? (type as FilterTextKey) : 'plotType'
}

function choose(type: string, value: string): void {
  const key = queryKey(type)
  if (query[key] === value || (value === '' && !query[key])) return
  query[key] = value || undefined
  saveFilterPrefs()
  void load(true)
}

const RESERVED_OPTION_NAMES = new Set(['全部', '不限'])

function selectRow(type: string): void {
  if (activeRowType.value === type) return
  activeRowType.value = type
}

function rowActiveCount(row: FilterRow): number {
  const key = queryKey(row.type)
  const value = query[key]
  if (row.type === 'sort') return value && value !== 'hot' ? 1 : 0
  return value ? 1 : 0
}

const optionTabs = computed(() => {
  const row = activeRow.value
  if (!row) return []
  return rowOptions(row).map((option) => ({
    key: option.value || '__all__',
    label: option.name,
  }))
})

const activeOptionKey = computed(() => {
  const row = activeRow.value
  if (!row) return ''
  const value = query[queryKey(row.type)] || ''
  return value || '__all__'
})

function onSelectOption(key: string): void {
  const row = activeRow.value
  if (!row) return
  choose(row.type, key === '__all__' ? '' : key)
}

function rowOptions(row: FilterRow): { name: string; value: string }[] {
  const seen = new Set<string>()
  const options: { name: string; value: string }[] = []
  for (const option of row.options) {
    if (!option.name || !option.value) continue
    if (option.name === row.name || RESERVED_OPTION_NAMES.has(option.name)) continue
    if (seen.has(option.value)) continue
    seen.add(option.value)
    options.push(option)
  }
  if (row.type === 'sort') return options
  return [{ name: '全部', value: '' }, ...options]
}

function reset(): void {
  query.dramaType = undefined
  query.area = undefined
  query.year = undefined
  query.plotType = undefined
  query.contentLabel = undefined
  query.sort = 'hot'
  saveFilterPrefs()
  void load(true)
}

async function load(resetList: boolean, fresh = false): Promise<void> {
  if (resetList) {
    query.page = 1
    items.value = []
    hasMore.value = false
    loading.value = true
    loadingMore.value = false
    error.value = ''
  } else {
    query.page = (query.page || 1) + 1
    loadingMore.value = true
    error.value = ''
  }
  const currentSeq = ++seq
  const snapshot = { ...query }
  const cacheKey = `filter:${JSON.stringify(snapshot)}`
  try {
    const page = await cachedLoad(
      cacheKey,
      3 * 60 * 1000,
      () => service.filterSearch(snapshot),
      { fresh },
    )
    if (currentSeq !== seq) return
    total.value = page.total
    hasMore.value = page.hasMore
    items.value = resetList ? toPosters(page.items) : [...items.value, ...toPosters(page.items)]
  } catch (err) {
    if (currentSeq === seq) error.value = describeHostError(err)
    if (!resetList) query.page = Math.max(1, (query.page || 1) - 1)
  } finally {
    if (currentSeq === seq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

onMounted(async () => {
  await loadFilterPrefs()
  panelLoading.value = true
  try {
    rows.value = await cachedLoad('filter-panel', 60 * 60 * 1000, () => service.filterPanel())
    if (!activeRowType.value && rows.value.length) activeRowType.value = rows.value[0].type
  } catch {
    rows.value = []
  } finally {
    panelLoading.value = false
  }
  await load(true)
})
</script>

<template>
  <div class="rr-subpage">
    <PageScroll class="rr-subpage-scroll">
      <div class="vbox-page-content">
        <PageHeader title="片库筛选" @back="backHome">
          <template #tabs>
            <nav
              v-if="rows.length > 1"
              class="rr-channel-tabs vbox-segmented is-scrollable"
              role="tablist"
              aria-label="筛选分类"
            >
              <div class="vbox-segmented__viewport">
                <button
                  v-for="row in rows"
                  :key="row.type"
                  type="button"
                  role="tab"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': activeRow?.type === row.type }"
                  :aria-selected="activeRow?.type === row.type"
                  :title="row.name"
                  @click="selectRow(row.type)"
                >
                  {{ row.name }}
                  <span v-if="rowActiveCount(row)" class="vbox-segmented__count">
                    {{ rowActiveCount(row) }}
                  </span>
                </button>
              </div>
            </nav>
          </template>
          <template #actions>
            <div class="vbox-toolbar" role="status" aria-live="polite">
              <span class="vbox-hint rr-head-status" :title="statusText">
                <AppIcon v-if="loading" name="loader" :size="12" class="vbox-video-spin" />
                <AppIcon v-else-if="error" name="alert" :size="12" />
                <AppIcon v-else name="filter" :size="12" />
                <span class="rr-head-status-text">{{ statusText }}</span>
              </span>
              <span class="vbox-toolbar__sep" aria-hidden="true"></span>
              <button
                type="button"
                class="vbox-icon-btn"
                :disabled="loading"
                title="重置筛选条件"
                aria-label="重置筛选条件"
                @click="reset"
              >
                <AppIcon name="refresh" :size="15" />
              </button>
            </div>
          </template>
        </PageHeader>

        <div class="vbox-page-body">
          <section v-if="panelLoading" class="vbox-stack" aria-busy="true" aria-label="正在加载筛选条件">
            <div class="vbox-row">
              <span class="vbox-skeleton vbox-skeleton--title"></span>
            </div>
            <div class="vbox-row">
              <span class="vbox-skeleton vbox-skeleton--line"></span>
            </div>
            <div class="vbox-row">
              <span class="vbox-skeleton vbox-skeleton--line"></span>
            </div>
            <div class="vbox-row">
              <span class="vbox-skeleton vbox-skeleton--short"></span>
            </div>
          </section>

          <PosterSkeletonGrid
            v-if="panelLoading"
            :count="12"
            label="正在加载筛选结果"
          />

          <section v-if="!panelLoading" class="vbox-stack" aria-live="polite">
            <div v-if="activeRow" class="vbox-page-head">
              <TextTabs
                :key="activeRow.type"
                :items="optionTabs"
                :active-key="activeOptionKey"
                :aria-label="activeRow.name"
                role="group"
                @select="onSelectOption"
              />
              <span v-if="activeFilterCount > 0" class="vbox-hint">
                已选 {{ activeFilterCount }} 项
              </span>
            </div>

            <VideoPosterGrid
              :items="items"
              :loading="loading"
              :loading-more="loadingMore"
              :has-more="hasMore && !error"
              :error="error"
              empty-title="没有符合条件的剧集"
              empty-desc="试试减少筛选条件，或点击右上角重置后重新浏览。"
              @open="(item) => openDrama(item.id)"
              @load-more="load(false)"
              @retry="load(true, true)"
            >
              <template #actions="{ item }">
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`播放 ${item.title}`"
                  title="播放"
                  @click.stop="openDrama(item.id)"
                >
                  <AppIcon name="play" :size="15" filled />
                </button>
              </template>
              <template #empty>
                <button
                  v-if="activeFilterCount > 0"
                  type="button"
                  class="vbox-btn vbox-btn--primary"
                  @click="reset"
                >
                  清空筛选
                </button>
              </template>
            </VideoPosterGrid>
          </section>
        </div>
      </div>
    </PageScroll>
  </div>
</template>
