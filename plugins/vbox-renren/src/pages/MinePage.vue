<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// "Mine" page: local watch history + VBox favorites shown as host UI Kit poster grids.
import { computed, onMounted, ref } from 'vue'
import { ElScrollbar } from 'element-plus'
import { AppIcon, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import PageHeader from '../components/PageHeader.vue'
import { getVbox } from '../vbox-client'
import { formatTimeAgo } from '../format'
import { normalizeImageURL, WEB_REFERER, USER_AGENT } from '../protocol/crypto'
import { openDrama } from '../poster'
import {
  clearWatchHistory,
  loadWatchHistory,
  progressPercent,
  removeWatchEntry,
} from '../services/watch-history'
import type { WatchEntry } from '../services/watch-history'

type MineTab = 'history' | 'favorites'

const history = ref<WatchEntry[]>([])
const favorites = ref<VBoxFavoriteItem[]>([])
const favoritesLoading = ref(false)
const favoritesError = ref('')
const activeTab = ref<MineTab>('history')

const info = computed(() => {
  const vbox = getVbox()
  return {
    sdk: vbox?.app?.sdkVersion || '1.11.0+',
    host: vbox?.app?.hostVersion || '',
  }
})

const historyPosters = computed<VideoPosterItem[]>(() =>
  history.value.map((entry) => {
    const progress = progressPercent(entry)
    return {
      id: entry.dramaId,
      title: entry.title,
      cover: normalizeImageURL(entry.coverUrl, true),
      coverReferer: WEB_REFERER,
      coverUserAgent: USER_AGENT,
      subtitle: `第 ${entry.episodeNo || 1} 集 · ${formatTimeAgo(entry.updatedAt)}`,
      description: progress > 0 ? `已看 ${progress}%` : '尚未开始播放',
      progress,
      hint: `继续观看《${entry.title}》`,
    }
  }),
)

const favoritePosters = computed<VideoPosterItem[]>(() =>
  favorites.value.map((item) => {
    const meta = [item.year, item.area].filter(Boolean).join(' · ')
    return {
      id: item.id,
      title: item.name || '未命名剧集',
      cover: normalizeImageURL(item.cover || '', true),
      coverReferer: WEB_REFERER,
      coverUserAgent: USER_AGENT,
      subtitle: meta || item.remark || '已收藏',
      description: item.remark || '点击查看详情',
      hint: `播放《${item.name || item.id}》`,
    }
  }),
)

function backHome(): void {
  location.hash = '#/home'
}

function go(route: string): void {
  location.hash = `#/${route}`
}

function showToast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast?.(message, { type, duration: 2200 })
  } catch {
    // ignore
  }
}

function resume(entry: WatchEntry): void {
  openDrama(entry.dramaId, entry.episodeSid, entry.positionSec)
}

function onHistoryOpen(item: VideoPosterItem): void {
  const entry = history.value.find((row) => row.dramaId === item.id)
  if (entry) resume(entry)
}

function onFavoriteOpen(item: VideoPosterItem): void {
  openDrama(item.id)
}

async function remove(dramaId: string): Promise<void> {
  history.value = await removeWatchEntry(dramaId)
}

async function clearAll(): Promise<void> {
  if (!history.value.length) return
  const host = getVbox()
  try {
    if (host?.ui && typeof host.ui.confirm === 'function') {
      const ok = await host.ui.confirm({
        title: '清空观看记录',
        message: '确定要清空全部本地观看记录吗？此操作不可恢复。',
        confirmText: '清空',
        cancelText: '取消',
        danger: true,
      })
      if (!ok) return
    }
  } catch {
    // Fall through to clearing when the host confirm dialog is unavailable.
  }
  await clearWatchHistory()
  history.value = []
}

async function loadFavorites(): Promise<void> {
  const favoritesApi = getVbox()?.favorites
  if (!favoritesApi || typeof favoritesApi.list !== 'function') {
    favorites.value = []
    return
  }
  favoritesLoading.value = true
  favoritesError.value = ''
  try {
    const list = await favoritesApi.list()
    favorites.value = Array.isArray(list) ? list : []
  } catch (err) {
    favoritesError.value = err instanceof Error ? err.message : '读取收藏失败'
  } finally {
    favoritesLoading.value = false
  }
}

async function removeFavorite(item: VideoPosterItem): Promise<void> {
  const favoritesApi = getVbox()?.favorites
  if (!favoritesApi || typeof favoritesApi.remove !== 'function') return
  try {
    await favoritesApi.remove(item.id)
    favorites.value = favorites.value.filter((row) => row.id !== item.id)
    showToast('已取消收藏', 'success')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '取消收藏失败', 'error')
  }
}

function selectTab(tab: MineTab): void {
  activeTab.value = tab
  if (tab === 'favorites') void loadFavorites()
}

onMounted(async () => {
  history.value = await loadWatchHistory()
  void loadFavorites()
})
</script>

<template>
  <div class="rr-subpage">
    <ElScrollbar class="rr-subpage-scroll vbox-page-scroll">
      <div class="vbox-page-content">
        <PageHeader title="我的" @back="backHome" />

        <div class="vbox-page-body">
          <section class="vbox-card rr-mine-hero" aria-label="应用信息">
            <span class="rr-mine-mark" aria-hidden="true">
              <AppIcon name="clapperboard" :size="24" />
            </span>
            <div class="rr-mine-hero-copy">
              <h2 class="rr-mine-hero-title">人人视频</h2>
              <p class="vbox-hint">
                免登录模式 · 观看记录/收藏会同步到 VBox 统一历史与收藏 · 宿主 SDK {{ info.sdk }}
                <template v-if="info.host"> · VBox {{ info.host }}</template>
              </p>
            </div>
          </section>

          <div class="rr-mine-shortcuts vbox-row" role="group" aria-label="快捷入口">
            <button type="button" class="vbox-btn" @click="go('filter')">
              <AppIcon name="compass" :size="15" />
              <span>片库筛选</span>
            </button>
            <button type="button" class="vbox-btn" @click="go('rank')">
              <AppIcon name="ranking" :size="15" />
              <span>排行榜</span>
            </button>
            <button type="button" class="vbox-btn" @click="go('search')">
              <AppIcon name="search" :size="15" />
              <span>搜索剧集</span>
            </button>
            <button type="button" class="vbox-btn" @click="go('downloads')">
              <AppIcon name="download" :size="15" />
              <span>下载管理</span>
            </button>
          </div>

          <div class="vbox-segmented rr-mine-tabs" role="tablist" aria-label="我的内容">
            <button
              type="button"
              role="tab"
              class="vbox-segmented__item"
              :class="{ 'is-active': activeTab === 'history' }"
              :aria-selected="activeTab === 'history'"
              @click="selectTab('history')"
            >
              <span>观看记录</span>
              <span class="vbox-segmented__count">{{ history.length }}</span>
            </button>
            <button
              type="button"
              role="tab"
              class="vbox-segmented__item"
              :class="{ 'is-active': activeTab === 'favorites' }"
              :aria-selected="activeTab === 'favorites'"
              @click="selectTab('favorites')"
            >
              <span>我的收藏</span>
              <span class="vbox-segmented__count">{{ favorites.length }}</span>
            </button>
          </div>

          <section v-if="activeTab === 'history'" class="rr-mine-history" aria-label="观看记录">
            <div class="rr-section-head">
              <div class="rr-section-head-main">
                <h2 class="vbox-section-title">观看记录</h2>
                <span v-if="history.length" class="vbox-hint">{{ history.length }} 部</span>
              </div>
              <button
                v-if="history.length"
                type="button"
                class="vbox-btn vbox-btn--sm vbox-btn--danger"
                @click="clearAll"
              >
                <AppIcon name="close" :size="13" />
                <span>清空记录</span>
              </button>
            </div>

            <div v-if="!history.length" class="vbox-empty vbox-empty--plain" role="status">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="history" :size="24" />
              </span>
              <h2 class="vbox-empty__title">还没有观看记录</h2>
              <p class="vbox-empty__desc">打开任意剧集后，播放进度会保存在本地并同步到 VBox 历史，下次可从这里继续观看。</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="backHome">
                  <AppIcon name="home" :size="15" />
                  <span>去首页看看</span>
                </button>
              </div>
            </div>

            <VideoPosterGrid
              v-else
              :items="historyPosters"
              :auto-load-more="false"
              @open="onHistoryOpen"
            >
              <template #actions="{ item }">
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`继续观看 ${item.title}`"
                  title="继续观看"
                  @click.stop="onHistoryOpen(item)"
                >
                  <AppIcon name="play" :size="15" filled />
                </button>
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`删除 ${item.title} 的观看记录`"
                  title="删除记录"
                  @click.stop="remove(item.id)"
                >
                  <AppIcon name="close" :size="15" />
                </button>
              </template>
            </VideoPosterGrid>
          </section>

          <section v-else class="rr-mine-history" aria-label="我的收藏">
            <div class="rr-section-head">
              <div class="rr-section-head-main">
                <h2 class="vbox-section-title">我的收藏</h2>
                <span v-if="favorites.length" class="vbox-hint">{{ favorites.length }} 部</span>
              </div>
              <button
                type="button"
                class="vbox-btn vbox-btn--sm"
                :disabled="favoritesLoading"
                @click="loadFavorites"
              >
                <AppIcon name="refresh" :size="13" :class="{ 'rr-spin': favoritesLoading }" />
                <span>刷新</span>
              </button>
            </div>

            <div v-if="favoritesError" class="vbox-notice vbox-notice--danger" role="alert">
              <span class="vbox-notice__icon" aria-hidden="true">
                <AppIcon name="alert" :size="16" />
              </span>
              <span>{{ favoritesError }}</span>
              <button type="button" class="vbox-btn vbox-btn--sm" @click="loadFavorites">重试</button>
            </div>

            <div v-else-if="favoritesLoading && !favorites.length" class="rr-panel-loading" role="status">
              <AppIcon name="loader" :size="18" class="rr-spin" />
              <span>正在读取收藏…</span>
            </div>

            <div v-else-if="!favorites.length" class="vbox-empty vbox-empty--plain" role="status">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="star" :size="24" />
              </span>
              <h2 class="vbox-empty__title">还没有收藏的剧集</h2>
              <p class="vbox-empty__desc">在播放页点击右侧「收藏」，剧集会出现在这里。</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="backHome">
                  <AppIcon name="home" :size="15" />
                  <span>去首页看看</span>
                </button>
              </div>
            </div>

            <VideoPosterGrid
              v-else
              :items="favoritePosters"
              :auto-load-more="false"
              @open="onFavoriteOpen"
            >
              <template #actions="{ item }">
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`播放 ${item.title}`"
                  title="播放"
                  @click.stop="onFavoriteOpen(item)"
                >
                  <AppIcon name="play" :size="15" filled />
                </button>
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`取消收藏 ${item.title}`"
                  title="取消收藏"
                  @click.stop="removeFavorite(item)"
                >
                  <AppIcon name="star" :size="15" weight="line-duotone" />
                </button>
              </template>
            </VideoPosterGrid>
          </section>

          <footer class="rr-mine-foot vbox-hint">
            观看进度以本地存储为准并镜像到 VBox 历史；收藏使用 VBox 收藏能力。
          </footer>
        </div>
      </div>
    </ElScrollbar>
  </div>
</template>
