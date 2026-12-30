<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Ranking page using host UI Kit page / panel / segmented / poster grid.
import { computed, onMounted, ref } from 'vue'
import { AppIcon, PageScroll, TextTabs, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { RankBoard, RankContainer } from '../protocol/types'
import { getService } from '../services/singleton'
import { cachedLoad } from '../services/cache'
import { describeHostError } from '../vbox-client'
import { openDrama, toPoster } from '../poster'
import PageHeader from '../components/PageHeader.vue'
import PosterSkeletonGrid from '../components/PosterSkeletonGrid.vue'

const service = getService()
const containers = ref<RankContainer[]>([])
const activeContainer = ref<RankContainer | null>(null)
const activeBoard = ref<RankBoard | null>(null)
const items = ref<VideoPosterItem[]>([])
const page = ref(1)
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const panelLoading = ref(true)
const updatedAt = ref(0)
let seq = 0

const updatedText = computed(() => {
  if (!updatedAt.value) return ''
  const d = new Date(updatedAt.value)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
})

const boardTabs = computed(() =>
  (activeContainer.value?.boards || []).map((board) => ({
    key: board.id,
    label: board.name,
  })),
)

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
    updatedAt.value = Date.now()
    const startRank = (requestedPage - 1) * 20 + 1
    const ranked = result.items
      .filter((drama) => !!drama.id)
      .map((drama, index) =>
        toPoster(drama, {
          badge: { text: `TOP ${startRank + index}`, tone: 'progress' },
        }),
      )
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

function onSelectBoardKey(key: string): void {
  const board = activeContainer.value?.boards.find((item) => item.id === key)
  if (board) selectBoard(board)
}

function selectContainer(container: RankContainer): void {
  if (activeContainer.value?.id === container.id) return
  activeContainer.value = container
  activeBoard.value = container.boards[0] || null
  if (activeBoard.value) {
    void load(true)
  } else {
    items.value = []
    hasMore.value = false
  }
}

function refresh(): void {
  if (!activeBoard.value) return
  void load(true, true)
}

onMounted(async () => {
  panelLoading.value = true
  try {
    containers.value = await cachedLoad('rank-home', 10 * 60 * 1000, () => service.rankHome())
    activeContainer.value = containers.value[0] || null
    activeBoard.value = activeContainer.value?.boards[0] || null
  } catch {
    containers.value = []
    activeContainer.value = null
    activeBoard.value = null
  } finally {
    panelLoading.value = false
  }
  if (activeBoard.value) await load(true)
})
</script>

<template>
  <div class="rr-subpage">
    <PageScroll class="rr-subpage-scroll">
      <div class="vbox-page-content">
        <PageHeader title="榜单" @back="backHome">
          <template #tabs>
            <nav
              v-if="containers.length > 1"
              class="rr-channel-tabs vbox-segmented is-scrollable"
              role="tablist"
              aria-label="榜单分类"
            >
              <div class="vbox-segmented__viewport">
                <button
                  v-for="c in containers"
                  :key="c.id"
                  type="button"
                  role="tab"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': activeContainer?.id === c.id }"
                  :aria-selected="activeContainer?.id === c.id"
                  :title="c.name"
                  @click="selectContainer(c)"
                >
                  {{ c.name || '榜单' }}
                </button>
              </div>
            </nav>
          </template>
          <template #actions>
            <div class="vbox-toolbar" role="status" aria-live="polite">
              <span class="vbox-hint rr-head-status" :title="statusText">
                <AppIcon v-if="panelLoading || loading" name="loader" :size="12" class="vbox-video-spin" />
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
                <AppIcon name="refresh" :size="15" :class="{ 'vbox-video-spin': loading }" />
              </button>
            </div>
          </template>
        </PageHeader>

        <div class="vbox-page-body">
          <PosterSkeletonGrid
            v-if="panelLoading"
            :count="12"
            label="正在加载榜单"
          />

          <section v-else-if="containers.length" class="vbox-stack" aria-live="polite">
            <div class="vbox-page-head">
              <TextTabs
                :key="activeContainer?.id || 'rank-tabs'"
                :items="boardTabs"
                :active-key="activeBoard?.id || ''"
                :aria-label="activeContainer?.name || '子榜单'"
                role="tablist"
                @select="onSelectBoardKey"
              />
              <span class="vbox-hint">
                <template v-if="updatedAt">
                  更新于 {{ updatedText }}{{ loading ? ' · 正在更新…' : '' }}
                </template>
                <template v-else-if="loading">正在加载…</template>
              </span>
            </div>

            <VideoPosterGrid
              v-if="activeBoard"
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

            <div v-else class="vbox-empty vbox-empty--plain" role="status">
              <p class="vbox-empty__desc">当前榜单暂无子分类。</p>
            </div>
          </section>

          <div v-else class="vbox-empty vbox-empty--plain" role="status">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="ranking" :size="24" />
            </span>
            <h2 class="vbox-empty__title">暂无榜单数据</h2>
            <p class="vbox-empty__desc">请稍后刷新重试。</p>
          </div>
        </div>
      </div>
    </PageScroll>
  </div>
</template>
