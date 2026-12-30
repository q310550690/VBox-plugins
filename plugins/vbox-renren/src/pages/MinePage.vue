<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// "Mine" page: Renren account card / QR login, watch history and favorites.
// Signed-in users read favorites from the Renren account; guests keep using
// VBox host favorites.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppIcon, MediaCover, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { Account, Drama } from '../protocol/types'
import PageHeader from '../components/PageHeader.vue'
import PosterSkeletonGrid from '../components/PosterSkeletonGrid.vue'
import { getVbox, describeHostError } from '../vbox-client'
import { formatTimeAgo } from '../format'
import { normalizeImageURL, WEB_REFERER, USER_AGENT } from '../protocol/crypto'
import { openDrama, toPosters } from '../poster'
import {
  clearWatchHistory,
  loadWatchHistory,
  progressPercent,
  removeWatchEntry,
} from '../services/watch-history'
import type { WatchEntry } from '../services/watch-history'
import { getService } from '../services/singleton'
import {
  currentAccount,
  handleAuthError,
  isLoggedIn,
  loginWithHost,
  logout,
  refreshProfile,
  subscribeAuth,
} from '../services/auth'
import { pullCloudHistory } from '../services/cloud-history'

type MineTab = 'history' | 'favorites'

const service = getService()
const history = ref<WatchEntry[]>([])
const localFavorites = ref<VBoxFavoriteItem[]>([])
const cloudFavorites = ref<Drama[]>([])
const favoritesPage = ref(1)
const favoritesHasMore = ref(false)
const favoritesTotal = ref(0)
const favoritesLoading = ref(false)
const favoritesLoadingMore = ref(false)
const favoritesError = ref('')
const activeTab = ref<MineTab>('history')
const loggedIn = ref(isLoggedIn())
const account = ref<Account | null>(currentAccount())
const profileLoading = ref(false)
const authError = ref('')
const loginBusy = ref(false)
let unsubscribeAuth: (() => void) | null = null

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

const localFavoritePosters = computed<VideoPosterItem[]>(() =>
  localFavorites.value.map((item) => {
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

const cloudFavoritePosters = computed<VideoPosterItem[]>(() => toPosters(cloudFavorites.value))

const favoritePosters = computed<VideoPosterItem[]>(() =>
  loggedIn.value ? cloudFavoritePosters.value : localFavoritePosters.value,
)

const favoriteCount = computed(() =>
  loggedIn.value
    ? favoritesTotal.value || cloudFavorites.value.length
    : localFavorites.value.length,
)

const favoriteEmptyDesc = computed(() =>
  loggedIn.value
    ? '在播放页点击右侧「收藏」，剧集会同步到当前人人视频账号。'
    : '在播放页点击右侧「收藏」，剧集会出现在这里。',
)

const accountMeta = computed(() => {
  const a = account.value
  if (!a) return ''
  const parts: string[] = []
  const mobile = a.mobile.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')
  if (mobile) parts.push(mobile)
  if (a.isVip) {
    if (a.vipEndAt > 0) {
      const d = new Date(a.vipEndAt)
      const pad = (v: number): string => String(v).padStart(2, '0')
      parts.push(`VIP 至 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)
    } else {
      parts.push('VIP 会员')
    }
  } else if (a.level > 0) {
    parts.push(`Lv.${a.level}`)
  }
  if (!parts.length && a.id) parts.push(`ID ${a.id}`)
  return parts.join(' · ') || '已登录'
})

const accountInitial = computed(() => {
  const nickname = (account.value?.nickname || '').trim()
  return nickname ? Array.from(nickname)[0] : '人'
})

const accountAvatar = computed(() => normalizeImageURL(account.value?.avatar || '', true))

const favoriteRefreshLabel = computed(() =>
  loggedIn.value ? '刷新账号收藏' : '刷新收藏',
)

function backHome(): void {
  location.hash = '#/home'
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

async function loadLocalFavorites(): Promise<void> {
  const favoritesApi = getVbox()?.favorites
  if (!favoritesApi || typeof favoritesApi.list !== 'function') {
    localFavorites.value = []
    return
  }
  favoritesLoading.value = true
  favoritesError.value = ''
  try {
    const list = await favoritesApi.list()
    localFavorites.value = Array.isArray(list) ? list : []
  } catch (err) {
    favoritesError.value = err instanceof Error ? err.message : '读取收藏失败'
  } finally {
    favoritesLoading.value = false
  }
}

async function loadCloudFavorites(reset = true): Promise<void> {
  if (!loggedIn.value) return
  if (!reset && (!favoritesHasMore.value || favoritesLoadingMore.value)) return
  const page = reset ? 1 : favoritesPage.value + 1
  if (reset) {
    favoritesLoading.value = true
    cloudFavorites.value = []
    favoritesPage.value = 1
    favoritesHasMore.value = false
    favoritesTotal.value = 0
  } else {
    favoritesLoadingMore.value = true
  }
  favoritesError.value = ''
  try {
    const result = await service.favorites(page, 30)
    if (reset) {
      cloudFavorites.value = result.items
    } else {
      const seen = new Set(cloudFavorites.value.map((row) => row.id))
      cloudFavorites.value = [
        ...cloudFavorites.value,
        ...result.items.filter((row) => !seen.has(row.id)),
      ]
    }
    favoritesPage.value = result.page
    favoritesHasMore.value = result.hasMore
    favoritesTotal.value = result.total || cloudFavorites.value.length
  } catch (err) {
    if (await handleAuthError(err)) {
      showToast('登录已过期，请重新登录', 'warning')
      return
    }
    favoritesError.value = describeHostError(err)
  } finally {
    favoritesLoading.value = false
    favoritesLoadingMore.value = false
  }
}

async function loadFavorites(reset = true): Promise<void> {
  if (loggedIn.value) {
    await loadCloudFavorites(reset)
  } else {
    await loadLocalFavorites()
  }
}

function loadMoreFavorites(): void {
  if (!loggedIn.value) return
  void loadCloudFavorites(false)
}

async function removeFavorite(item: VideoPosterItem): Promise<void> {
  if (loggedIn.value) {
    try {
      await service.setFavorite(item.id, false)
      cloudFavorites.value = cloudFavorites.value.filter((row) => row.id !== item.id)
      favoritesTotal.value = Math.max(0, favoritesTotal.value - 1)
      const favoritesApi = getVbox()?.favorites
      if (favoritesApi && typeof favoritesApi.remove === 'function') {
        void favoritesApi.remove(item.id).catch(() => {})
      }
      showToast('已取消收藏', 'success')
    } catch (err) {
      if (await handleAuthError(err)) {
        showToast('登录已过期，请重新登录', 'warning')
        return
      }
      showToast(describeHostError(err), 'error')
    }
    return
  }
  const favoritesApi = getVbox()?.favorites
  if (!favoritesApi || typeof favoritesApi.remove !== 'function') return
  try {
    await favoritesApi.remove(item.id)
    localFavorites.value = localFavorites.value.filter((row) => row.id !== item.id)
    showToast('已取消收藏', 'success')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '取消收藏失败', 'error')
  }
}

async function syncCloudHistory(): Promise<void> {
  if (!loggedIn.value) return
  const merged = await pullCloudHistory()
  if (merged && merged.length) history.value = merged
}

async function refreshAccount(): Promise<void> {
  if (!loggedIn.value) return
  profileLoading.value = true
  authError.value = ''
  try {
    const next = await refreshProfile()
    if (!next) showToast('登录已过期，请重新登录', 'warning')
  } catch (err) {
    authError.value = describeHostError(err)
  } finally {
    profileLoading.value = false
  }
}

async function doLogout(): Promise<void> {
  if (!loggedIn.value) return
  const host = getVbox()
  try {
    if (host?.ui && typeof host.ui.confirm === 'function') {
      const ok = await host.ui.confirm({
        title: '退出登录',
        message: '确定退出当前人人视频账号吗？本地观看记录与 VBox 收藏不会被清除。',
        confirmText: '退出登录',
        cancelText: '取消',
      })
      if (!ok) return
    }
  } catch {
    // Fall through when host confirm is unavailable.
  }
  await logout()
  cloudFavorites.value = []
  favoritesTotal.value = 0
  favoritesHasMore.value = false
  showToast('已退出登录', 'success')
}

function selectTab(tab: MineTab): void {
  activeTab.value = tab
  if (tab === 'favorites') void loadFavorites(true)
}

async function login(): Promise<void> {
  if (loginBusy.value) return
  loginBusy.value = true
  authError.value = ''
  try {
    const next = await loginWithHost()
    if (!next) {
      showToast('已取消登录', 'info')
      return
    }
    account.value = next
    loggedIn.value = true
    showToast(`欢迎回来，${next.nickname || '人人视频用户'}`, 'success')
  } catch (err) {
    authError.value = describeHostError(err)
    showToast(authError.value, 'error')
  } finally {
    loginBusy.value = false
  }
}

function showAccountInfo(): void {
  if (loggedIn.value) {
    const a = account.value
    showToast(
      a
        ? `${a.nickname || '已登录'}${a.isVip ? ' · VIP' : ''}${a.level ? ` · Lv.${a.level}` : ''}`
        : `已登录 · 宿主 SDK ${info.value.sdk}${info.value.host ? ` · VBox ${info.value.host}` : ''}`,
      'info',
    )
    return
  }
  void login()
}

onMounted(async () => {
  history.value = await loadWatchHistory()
  loggedIn.value = isLoggedIn()
  account.value = currentAccount()
  unsubscribeAuth = subscribeAuth((snap) => {
    const wasLoggedIn = loggedIn.value
    loggedIn.value = snap.loggedIn
    account.value = snap.account
    if (snap.loggedIn && !wasLoggedIn) {
      cloudFavorites.value = []
      void syncCloudHistory()
      if (activeTab.value === 'favorites') void loadFavorites(true)
    } else if (!snap.loggedIn && wasLoggedIn) {
      cloudFavorites.value = []
      favoritesTotal.value = 0
      favoritesHasMore.value = false
      if (activeTab.value === 'favorites') void loadFavorites(true)
    }
  })
  void loadFavorites(true)
  if (loggedIn.value) {
    void refreshAccount()
    void syncCloudHistory()
  }
})

onBeforeUnmount(() => {
  unsubscribeAuth?.()
  unsubscribeAuth = null
})
</script>

<template>
  <div class="rr-subpage">
    <PageScroll class="rr-subpage-scroll">
      <div class="vbox-page-content">
        <PageHeader title="我的" @back="backHome">
          <template #tabs>
            <div class="vbox-segmented" role="tablist" aria-label="我的内容">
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
                <span class="vbox-segmented__count">{{ favoriteCount }}</span>
              </button>
            </div>
          </template>
          <template #actions>
            <div class="vbox-toolbar" role="group" aria-label="我的工具">
              <button
                v-if="activeTab === 'favorites'"
                type="button"
                class="vbox-icon-btn"
                :disabled="favoritesLoading"
                :title="favoriteRefreshLabel"
                :aria-label="favoriteRefreshLabel"
                @click="loadFavorites(true)"
              >
                <AppIcon name="refresh" :size="15" :class="{ 'vbox-video-spin': favoritesLoading }" />
              </button>
              <button
                v-else-if="history.length"
                type="button"
                class="vbox-icon-btn"
                title="清空观看记录"
                aria-label="清空观看记录"
                @click="clearAll"
              >
                <AppIcon name="close" :size="15" />
              </button>
              <span
                v-if="activeTab === 'favorites' || history.length"
                class="vbox-toolbar__sep"
                aria-hidden="true"
              />
              <button
                type="button"
                class="vbox-icon-btn"
                :class="{ 'is-active': loggedIn }"
                :disabled="loginBusy"
                :title="loggedIn ? '账号信息' : '登录人人视频'"
                :aria-label="loggedIn ? '账号信息' : '登录人人视频'"
                @click="showAccountInfo"
              >
                <AppIcon
                  name="user"
                  :size="17"
                  :weight="loggedIn ? 'line-duotone' : 'linear'"
                />
              </button>
            </div>
          </template>
        </PageHeader>

        <div class="vbox-page-body">
          <section
            class="vbox-card rr-mine-account"
            :class="{ 'is-guest': !loggedIn }"
            aria-label="人人视频账号"
          >
            <div v-if="loggedIn" class="rr-mine-account-row">
              <span class="rr-mine-avatar">
                <MediaCover
                  :src="accountAvatar"
                  :alt="`${account?.nickname || '人人视频用户'} 头像`"
                  :referer="WEB_REFERER"
                  :user-agent="USER_AGENT"
                  :fallback-text="accountInitial"
                  ratio="1 / 1"
                  icon="user"
                />
              </span>
              <div class="rr-mine-identity">
                <div class="rr-mine-name-row">
                  <h2 class="rr-mine-name" :title="account?.nickname || '人人视频用户'">
                    {{ account?.nickname || '人人视频用户' }}
                  </h2>
                  <span v-if="account?.isVip" class="vbox-tag rr-mine-badge">VIP</span>
                  <span v-if="account?.level" class="vbox-tag">Lv.{{ account.level }}</span>
                </div>
                <p class="vbox-hint">{{ accountMeta }}</p>
              </div>
              <div class="rr-mine-account-actions">
                <button
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  :disabled="profileLoading"
                  @click="refreshAccount"
                >
                  <AppIcon name="refresh" :size="14" :class="{ 'vbox-video-spin': profileLoading }" />
                  <span>刷新</span>
                </button>
                <button type="button" class="vbox-btn vbox-btn--sm vbox-btn--quiet" @click="doLogout">
                  <AppIcon name="logout" :size="14" />
                  <span>退出登录</span>
                </button>
              </div>
            </div>

            <template v-else>
              <div class="rr-mine-account-row">
                <span class="rr-mine-avatar rr-mine-avatar--guest">
                  <AppIcon name="user" :size="22" />
                </span>
                <div class="rr-mine-identity">
                  <h2 class="rr-mine-name">登录人人视频账号</h2>
                  <p class="vbox-hint">
                    登录后可同步账号收藏与观看记录，并使用登录后清晰度与会员权益。登录窗口由 VBox 宿主打开，登录态由宿主隔离保存。
                  </p>
                </div>
                <div class="rr-mine-account-actions">
                  <button
                    type="button"
                    class="vbox-btn vbox-btn--primary"
                    :disabled="loginBusy"
                    @click="login"
                  >
                    <AppIcon
                      :name="loginBusy ? 'loader' : 'user'"
                      :size="15"
                      :class="{ 'vbox-video-spin': loginBusy }"
                    />
                    <span>{{ loginBusy ? '等待登录…' : '登录 / 注册' }}</span>
                  </button>
                </div>
              </div>
            </template>

            <div v-if="authError" class="vbox-notice vbox-notice--warning rr-mine-account-notice" role="alert">
              <span class="vbox-notice__icon" aria-hidden="true">
                <AppIcon name="alert" :size="15" />
              </span>
              <span>{{ authError }}</span>
              <button type="button" class="vbox-btn vbox-btn--sm" @click="refreshAccount">重试</button>
            </div>
          </section>

          <section v-if="activeTab === 'history'" class="vbox-stack vbox-stack--fill" aria-label="观看记录">
            <div v-if="!history.length" class="vbox-empty vbox-empty--plain vbox-empty--fill" role="status">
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

          <section v-else class="vbox-stack vbox-stack--fill" aria-label="我的收藏">
            <div v-if="favoritesError" class="vbox-notice vbox-notice--danger" role="alert">
              <span class="vbox-notice__icon" aria-hidden="true">
                <AppIcon name="alert" :size="16" />
              </span>
              <span>{{ favoritesError }}</span>
              <button type="button" class="vbox-btn vbox-btn--sm" @click="loadFavorites(true)">重试</button>
            </div>

            <PosterSkeletonGrid
              v-else-if="favoritesLoading && !favoritePosters.length"
              :count="12"
              label="正在读取收藏"
            />

            <div
              v-else-if="!favoritePosters.length"
              class="vbox-empty vbox-empty--plain vbox-empty--fill"
              role="status"
            >
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="star" :size="24" />
              </span>
              <h2 class="vbox-empty__title">还没有收藏的剧集</h2>
              <p class="vbox-empty__desc">{{ favoriteEmptyDesc }}</p>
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
              :auto-load-more="loggedIn"
              :has-more="loggedIn && favoritesHasMore"
              :loading-more="favoritesLoadingMore"
              @open="onFavoriteOpen"
              @load-more="loadMoreFavorites"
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
        </div>
      </div>
    </PageScroll>
  </div>
</template>
