<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// My page: local favorites and viewing history with host library mirroring.
import { computed, onMounted, ref } from 'vue'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { MediaItem } from '../api/types'
import { formatDateTime } from '../format'
import {
  clearHistory,
  listFavorites,
  listHistory,
  removeFavorite,
  removeHistory,
} from '../services/library'
import type { HistoryEntry } from '../services/library'
import { describeHostError, getVbox, showToast } from '../vbox-client'
import { openDetail, openRoute, toPoster, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'

type MineTab = 'favorites' | 'history'

const vbox = getVbox()
const tab = ref<MineTab>('favorites')
const favorites = ref<MediaItem[]>([])
const history = ref<HistoryEntry[]>([])
const loading = ref(true)
const error = ref('')
const scrollRef = ref<{ setScrollTop?: (value: number) => void } | null>(null)

const favoritePosters = computed<VideoPosterItem[]>(() => toPosters(favorites.value))
const historyPosters = computed<VideoPosterItem[]>(() =>
  history.value.map((entry) => {
    const poster = toPoster(entry.item)
    const visited = formatDateTime(entry.visitedAt)
    const subtitle = poster.subtitle || ''
    return {
      ...poster,
      subtitle: [visited ? `看过 ${visited}` : '', subtitle].filter(Boolean).join(' · ') || undefined,
    }
  }),
)
const currentPosters = computed(() =>
  tab.value === 'favorites' ? favoritePosters.value : historyPosters.value,
)
const currentItems = computed<MediaItem[]>(() =>
  tab.value === 'favorites' ? favorites.value : history.value.map((entry) => entry.item),
)
const itemByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const entry of currentItems.value) map.set(entry.key, entry)
  return map
})
const emptyTitle = computed(() =>
  tab.value === 'favorites' ? '还没有收藏的剧集' : '还没有观看记录',
)
const emptyDesc = computed(() =>
  tab.value === 'favorites'
    ? '在剧集详情页点击「收藏」，喜欢的剧集会出现在这里。'
    : '打开任意剧集详情后，会自动记录在这里，方便再次找到。',
)
const sourceSummary = computed(() => {
  const gaga = favorites.value.filter((item) => item.source === 'gaga').length
  const viki = favorites.value.filter((item) => item.source === 'viki').length
  return `收藏：Gaga ${gaga} · Viki ${viki}`
})

async function loadLibrary(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const [favs, hist] = await Promise.all([listFavorites(), listHistory()])
    favorites.value = favs
    history.value = hist
  } catch (err) {
    error.value = describeHostError(err)
  } finally {
    loading.value = false
  }
}

function switchTab(next: MineTab): void {
  if (tab.value === next) return
  tab.value = next
  scrollRef.value?.setScrollTop?.(0)
}

function onOpen(poster: VideoPosterItem): void {
  const item = itemByKey.value.get(poster.id)
  if (item) openDetail(item)
}

async function onRemove(poster: VideoPosterItem): Promise<void> {
  const item = itemByKey.value.get(poster.id)
  if (!item) return
  try {
    if (tab.value === 'favorites') {
      await removeFavorite(item.key)
      favorites.value = favorites.value.filter((entry) => entry.key !== item.key)
      showToast(vbox, '已移出收藏')
    } else {
      await removeHistory(item.key)
      history.value = history.value.filter((entry) => entry.item.key !== item.key)
      showToast(vbox, '已删除观看记录')
    }
  } catch (err) {
    showToast(vbox, `操作失败：${describeHostError(err)}`)
  }
}

async function onClearHistory(): Promise<void> {
  if (!history.value.length) return
  let confirmed = true
  if (vbox && vbox.ui && typeof vbox.ui.confirm === 'function') {
    try {
      confirmed = await vbox.ui.confirm({
        title: '清空观看记录',
        message: `确定要清空全部 ${history.value.length} 条观看记录吗？`,
        confirmText: '清空',
        cancelText: '取消',
        danger: true,
      })
    } catch {
      confirmed = false
    }
  }
  if (!confirmed) return
  try {
    await clearHistory()
    history.value = []
    showToast(vbox, '已清空观看记录')
  } catch (err) {
    showToast(vbox, `清空失败：${describeHostError(err)}`)
  }
}

function goHome(): void {
  location.hash = '#/home'
}

onMounted(() => {
  void loadLibrary()
})
</script>

<template>
  <div class="pride-subpage">
    <PageScroll ref="scrollRef">
      <div class="vbox-page-content">
        <PageHeader title="我的">
          <template #tabs>
            <nav class="pride-mine-tabs vbox-segmented" role="tablist" aria-label="我的内容">
              <div class="vbox-segmented__viewport">
                <button
                  type="button"
                  role="tab"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': tab === 'favorites' }"
                  :aria-selected="tab === 'favorites'"
                  @click="switchTab('favorites')"
                >
                  收藏
                  <span class="vbox-segmented__count">{{ favorites.length }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  class="vbox-segmented__item"
                  :class="{ 'is-active': tab === 'history' }"
                  :aria-selected="tab === 'history'"
                  @click="switchTab('history')"
                >
                  观看记录
                  <span class="vbox-segmented__count">{{ history.length }}</span>
                </button>
              </div>
            </nav>
          </template>
          <template #actions>
            <button
              type="button"
              class="vbox-icon-btn"
              title="刷新"
              aria-label="刷新"
              @click="loadLibrary()"
            >
              <AppIcon name="refresh" :size="16" :class="{ 'vbox-video-spin': loading }" />
            </button>
            <button
              v-if="tab === 'history' && history.length"
              type="button"
              class="vbox-icon-btn"
              title="清空观看记录"
              aria-label="清空观看记录"
              @click="onClearHistory"
            >
              <AppIcon name="close" :size="16" />
            </button>
          </template>
        </PageHeader>

        <div class="vbox-page-body pride-mine-body">
          <section class="vbox-card pride-mine-card" aria-label="关于彩虹剧场">
            <div class="pride-mine-card-main">
              <div class="pride-mine-card-title">
                <AppIcon name="heart" :size="18" weight="line-duotone" />
                <span>彩虹剧场</span>
              </div>
              <p class="vbox-hint">
                聚合 GagaOOLala、Viki 与官方 YouTube 频道，并支持接入你自己的 Jellyfin 和直链媒体；站内可播放/下载自有源与官方免费源，DRM 平台保留官方跳转。
              </p>
              <p class="vbox-hint">{{ sourceSummary }} · 观看记录 {{ history.length }} 条</p>
            </div>
            <div class="pride-mine-shortcuts">
              <button type="button" class="vbox-btn vbox-btn--quiet vbox-btn--sm" @click="goHome">
                <AppIcon name="home" :size="15" />
                <span>首页</span>
              </button>
              <button
                type="button"
                class="vbox-btn vbox-btn--quiet vbox-btn--sm"
                @click="openRoute('search')"
              >
                <AppIcon name="search" :size="15" />
                <span>搜索</span>
              </button>
              <button
                type="button"
                class="vbox-btn vbox-btn--quiet vbox-btn--sm"
                @click="openRoute('filter')"
              >
                <AppIcon name="filter" :size="15" />
                <span>片库筛选</span>
              </button>
              <button
                type="button"
                class="vbox-btn vbox-btn--quiet vbox-btn--sm"
                @click="openRoute('library')"
              >
                <AppIcon name="list" :size="15" />
                <span>媒体库</span>
              </button>
            </div>
          </section>

          <div
            v-if="error"
            class="vbox-notice vbox-notice--danger"
            role="alert"
          >
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span>{{ error }}</span>
          </div>

          <section aria-live="polite" class="pride-mine-list">
            <section v-if="tab === 'history' && history.length" class="pride-mine-list-head">
              <h2 class="vbox-section-title">最近观看</h2>
              <span class="vbox-hint">记录保存在本机，并同步到 VBox 历史（如宿主支持）</span>
            </section>

            <VideoPosterGrid
              v-if="loading || currentPosters.length"
              :items="currentPosters"
              :loading="loading"
              :auto-load-more="false"
              :empty-title="emptyTitle"
              :empty-desc="emptyDesc"
              @open="onOpen"
            >
              <template #actions="{ item }">
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="tab === 'favorites' ? `移出收藏 ${item.title}` : `删除观看记录 ${item.title}`"
                  :title="tab === 'favorites' ? '移出收藏' : '删除记录'"
                  @click.stop="onRemove(item)"
                >
                  <AppIcon name="close" :size="15" />
                </button>
              </template>
            </VideoPosterGrid>

            <div
              v-else
              class="vbox-empty vbox-empty--plain vbox-empty--fill pride-mine-empty"
              role="status"
            >
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon :name="tab === 'favorites' ? 'star' : 'history'" :size="24" />
              </span>
              <h2 class="vbox-empty__title">{{ emptyTitle }}</h2>
              <p class="vbox-empty__desc">{{ emptyDesc }}</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="goHome">
                  去首页逛逛
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </PageScroll>
  </div>
</template>
