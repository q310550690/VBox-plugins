<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Ranking page using host UI Kit page / panel / segmented / poster grid.
import { computed, onMounted, ref } from 'vue'
import { ElScrollbar } from 'element-plus'
import { AppIcon, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { RankBoard, RankContainer } from '../protocol/types'
import { getService } from '../services/singleton'
import { cachedLoad } from '../services/cache'
import { describeHostError } from '../vbox-client'
import { openDrama, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'

const service = getService()
const containers = ref<RankContainer[]>([])
const activeBoard = ref<RankBoard | null>(null)
const items = ref<VideoPosterItem[]>([])
const page = ref(1)
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const panelLoading = ref(true)
let seq = 0

const boards = computed(() => containers.value.flatMap((c) => c.boards.map((b) => ({ container: c, board: b }))))

const statusText = computed(() => {
  if (panelLoading.value) return '正在加载榜单…'
  if (loading.value) return '正在加载榜单…'
  if (error.value) return '加载失败'
  if (!activeBoard.value) return '暂无榜单'
  if (loadingMore.value) return `已加载 ${items.value.length} 部 · 正在加载更多`
  return `${activeBoard.value.name || '榜单'} · ${items.value.length} 部`
})

function backHome(): void {
  location.hash = '#/home'
}

async function load(resetList: boolean, fresh = false): Promise<void> {
  const board = activeBoard.value
  if (!board) return
  if (resetList) {
    page.value = 1
    items.value = []
    hasMore.value = false
    loading.value = true
    loadingMore.value = false
    error.value = ''
  } else {
    page.value += 1
    loadingMore.value = true
    error.value = ''
  }
  const currentSeq = ++seq
  const requestedPage = page.value
  try {
    const result = await cachedLoad(
      `rank:${board.id}:${requestedPage}`,
      requestedPage === 1 ? 10 * 60 * 1000 : 5 * 60 * 1000,
      () => service.rankList(board.id, requestedPage, 20),
      { fresh },
    )
    if (currentSeq !== seq) return
    hasMore.value = result.hasMore
    const startRank = (requestedPage - 1) * 20 + 1
    const ranked = toPosters(result.items).map((item, index) => ({
      ...item,
      badge: { text: `TOP ${startRank + index}`, tone: 'progress' as const },
    }))
    items.value = resetList ? ranked : [...items.value, ...ranked]
  } catch (err) {
    if (currentSeq === seq) error.value = describeHostError(err)
    if (!resetList) page.value = Math.max(1, page.value - 1)
  } finally {
    if (currentSeq === seq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function selectBoard(board: RankBoard): void {
  if (activeBoard.value?.id === board.id) return
  activeBoard.value = board
  void load(true)
}

function refresh(): void {
  if (!activeBoard.value) return
  void load(true, true)
}

onMounted(async () => {
  panelLoading.value = true
  try {
    containers.value = await cachedLoad('rank-home', 10 * 60 * 1000, () => service.rankHome())
    activeBoard.value = containers.value[0]?.boards[0] || null
  } catch {
    containers.value = []
    activeBoard.value = null
  } finally {
    panelLoading.value = false
  }
  if (activeBoard.value) await load(true)
})
</script>

<template>
  <div class="rr-subpage">
    <ElScrollbar class="rr-subpage-scroll vbox-page-scroll">
      <div class="vbox-page-content">
        <PageHeader title="榜单" @back="backHome">
          <template #actions>
            <div class="vbox-toolbar" role="status" aria-live="polite">
              <span class="rr-head-status" :title="statusText">
                <AppIcon v-if="panelLoading || loading" name="loader" :size="12" class="rr-spin" />
                <AppIcon v-else-if="error" name="alert" :size="12" />
                <AppIcon v-else-if="activeBoard" name="ranking" :size="12" />
                <AppIcon v-else name="info" :size="12" />
                <span class="rr-head-status-text">{{ statusText }}</span>
              </span>
              <span class="vbox-toolbar__sep" aria-hidden="true"></span>
              <button
                type="button"
                class="vbox-icon-btn"
                :disabled="loading || !activeBoard"
                title="刷新榜单"
                aria-label="刷新榜单"
                @click="refresh"
              >
                <AppIcon name="refresh" :size="15" :class="{ 'rr-spin': loading }" />
              </button>
            </div>
          </template>
        </PageHeader>

        <div class="vbox-page-body">
          <section class="vbox-panel rr-rank-panel" aria-label="榜单分类">
            <div v-if="panelLoading" class="rr-panel-loading" role="status">
              <AppIcon name="loader" :size="18" class="rr-spin" />
              <span>正在加载榜单…</span>
            </div>
            <div v-else-if="!boards.length" class="rr-panel-loading">
              <span>暂无榜单数据</span>
            </div>
            <template v-else>
              <div v-if="containers.length > 1" class="rr-rank-groups">
                <div v-for="c in containers" :key="c.id" class="rr-filter-row">
                  <span class="vbox-field-label">{{ c.name || '榜单' }}</span>
                  <div
                    class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset rr-filter-options"
                    role="tablist"
                    :aria-label="c.name || '榜单'"
                  >
                    <button
                      v-for="b in c.boards"
                      :key="b.id"
                      type="button"
                      role="tab"
                      class="vbox-segmented__item"
                      :class="{ 'is-active': activeBoard?.id === b.id }"
                      :aria-selected="activeBoard?.id === b.id"
                      @click="selectBoard(b)"
                    >
                      {{ b.name }}
                    </button>
                  </div>
                </div>
              </div>
              <div
                v-else
                class="vbox-segmented vbox-segmented--wrap vbox-segmented--inset rr-filter-options"
                role="tablist"
                aria-label="榜单"
              >
                <button
                  v-for="b in containers[0]?.boards || []"
                  :key="b.id"
                  type="button"
                  role="tab"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': activeBoard?.id === b.id }"
                  :aria-selected="activeBoard?.id === b.id"
                  @click="selectBoard(b)"
                >
                  {{ b.name }}
                </button>
              </div>
              <p v-if="activeBoard?.rules" class="vbox-hint rr-rank-rules">
                <AppIcon name="info" :size="13" />
                <span>{{ activeBoard.rules }}</span>
              </p>
            </template>
          </section>

          <section class="rr-results-section" aria-live="polite">
            <template v-if="activeBoard && !panelLoading">
              <div class="rr-results-head">
                <h2 class="vbox-section-title">{{ activeBoard.name || '榜单' }}</h2>
                <span class="vbox-hint">
                  {{ loading ? '正在加载…' : `已加载 ${items.length} 部` }}
                </span>
              </div>

              <VideoPosterGrid
                :items="items"
                :loading="loading"
                :loading-more="loadingMore"
                :has-more="hasMore && !error"
                :error="error"
                empty-title="榜单暂无内容"
                empty-desc="稍后刷新重试，或切换其他榜单。"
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
              </VideoPosterGrid>
            </template>

            <div v-else-if="!panelLoading" class="vbox-empty vbox-empty--plain" role="status">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="ranking" :size="24" />
              </span>
              <h2 class="vbox-empty__title">暂无榜单数据</h2>
              <p class="vbox-empty__desc">请稍后刷新重试。</p>
            </div>
          </section>
        </div>
      </div>
    </ElScrollbar>
  </div>
</template>
