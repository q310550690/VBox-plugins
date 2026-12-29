<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Library filter page using host UI Kit page / panel / segmented / poster grid.
import { computed, onMounted, reactive, ref } from 'vue'
import { ElScrollbar } from 'element-plus'
import { AppIcon, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { FilterQuery, FilterRow } from '../protocol/types'
import { getService } from '../services/singleton'
import { cachedLoad } from '../services/cache'
import { getVbox, describeHostError } from '../vbox-client'
import { openDrama, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'

const service = getService()
const vbox = getVbox()
const FILTER_KEY = 'renren.filter.v1'
const rows = ref<FilterRow[]>([])
const query = reactive<FilterQuery>({ page: 1, rows: 24, sort: 'hot' })
const items = ref<VideoPosterItem[]>([])
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const panelLoading = ref(true)
const error = ref('')
const total = ref(0)
let seq = 0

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

function isActive(type: string, value: string): boolean {
  const key = queryKey(type)
  const current = query[key]
  return value === '' ? !current : current === value
}

function choose(type: string, value: string): void {
  const key = queryKey(type)
  if (query[key] === value || (value === '' && !query[key])) return
  query[key] = value || undefined
  saveFilterPrefs()
  void load(true)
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
    <ElScrollbar class="rr-subpage-scroll vbox-page-scroll">
      <div class="vbox-page-content">
        <PageHeader title="片库筛选" @back="backHome">
          <template #actions>
            <div class="vbox-toolbar" role="status" aria-live="polite">
              <span class="rr-head-status" :title="statusText">
                <AppIcon v-if="loading" name="loader" :size="12" class="rr-spin" />
                <AppIcon v-else-if="error" name="alert" :size="12" />
                <AppIcon v-else name="filter" :size="12" />
                <span class="rr-head-status-text">{{ statusText }}</span>
              </span>
              <span class="vbox-toolbar__sep" aria-hidden="true"></span>
              <button
                type="button"
                class="vbox-btn vbox-btn--sm vbox-btn--quiet rr-toolbar-btn"
                :disabled="loading"
                title="重置筛选条件"
                @click="reset"
              >
                重置
              </button>
            </div>
          </template>
        </PageHeader>

        <div class="vbox-page-body">
          <section class="vbox-panel rr-filter-panel" aria-label="筛选条件">
            <div v-if="panelLoading" class="rr-panel-loading" role="status">
              <AppIcon name="loader" :size="18" class="rr-spin" />
              <span>正在加载筛选条件…</span>
            </div>
            <div v-else-if="!rows.length" class="rr-panel-loading">
              <span>暂无可选筛选条件，可直接浏览下方剧集。</span>
            </div>
            <div v-else class="rr-filter-list">
              <div v-for="row in rows" :key="row.type" class="rr-filter-row">
                <span class="vbox-field-label">{{ row.name }}</span>
                <div
                  class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset rr-filter-options"
                  role="group"
                  :aria-label="row.name"
                >
                  <button
                    type="button"
                    class="vbox-segmented__item"
                    :class="{ 'is-active': isActive(row.type, '') }"
                    @click="choose(row.type, '')"
                  >
                    全部
                  </button>
                  <button
                    v-for="opt in row.options"
                    :key="opt.value"
                    type="button"
                    class="vbox-segmented__item"
                    :class="{ 'is-active': isActive(row.type, opt.value) }"
                    @click="choose(row.type, opt.value)"
                  >
                    {{ opt.name }}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section v-if="!panelLoading" class="rr-results-section" aria-live="polite">
            <div class="rr-results-head">
              <h2 class="vbox-section-title">筛选结果</h2>
              <span class="vbox-hint">
                <template v-if="total > 0">共 {{ total }} 部</template>
                <template v-else-if="activeFilterCount > 0">已选 {{ activeFilterCount }} 项条件</template>
                <template v-else>全部剧集</template>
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
    </ElScrollbar>
  </div>
</template>
