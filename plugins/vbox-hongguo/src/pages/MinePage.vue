<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// "Mine" page (M3): host-managed login window, profile/stats, favorites and
// likes lists with pagination and unfavorite/unlike actions.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from '../components/AppIcon.vue'
import MediaCover from '../components/MediaCover.vue'
import MineHistoryPanels from '../components/MineHistoryPanels.vue'
import PosterCard from '../components/PosterCard.vue'
import { LOGIN_READY_COOKIE, LOGIN_URL } from '../api/endpoints'
import type { FavoriteItem, LikeItem, UserProfile, UserStats } from '../api/types'
import { formatCount, formatHostError, formatTime } from '../format'
import {
  isAuthExpiredError,
  loadFavorites,
  loadLikes,
  loadProfile,
  loadStats,
  setFavorite,
  setSeriesLike,
} from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { syncHostFavorites } from '../services/library'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

const vbox = getVbox()
const available = !!vbox

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const caps = {
  net: available && supports('net'),
  crypto: available && !!vbox?.crypto && supports('crypto'),
  auth: available && supports('auth.login') && !!vbox?.auth,
}
const http: HttpFn | null = vbox && caps.net ? createVboxHttp(vbox) : null
const ready = computed(() => !!http && caps.crypto && caps.auth)

const checking = ref(true)
const loggedIn = ref(false)
const loginBusy = ref(false)
const loggingOut = ref(false)
const statusError = ref('')
const authExpired = ref(false)

const profile = ref<UserProfile | null>(null)
const stats = ref<UserStats | null>(null)
const favorites = ref<FavoriteItem[]>([])
const likes = ref<LikeItem[]>([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
const statsError = ref('')
const favoritesError = ref('')
const likesError = ref('')
const likesLoading = ref(false)
const likesMore = ref(false)
const likesNextOffset = ref(0)
const busyFavorite = ref('')
const busyLike = ref('')
type MineTab = 'favorites' | 'likes' | 'local' | 'remote'
const activeTab = ref<MineTab>('favorites')
const libraryCounts = reactive({ local: 0, remote: 0 })
const tabScrollRef = ref<{
  wrapRef?: HTMLElement
  setScrollTop?: (value: number) => void
} | null>(null)
const accountMenuOpen = ref(false)
const accountMenuRef = ref<HTMLElement | null>(null)

function onLibraryCounts(counts: { local: number; remote: number }): void {
  libraryCounts.local = counts.local
  libraryCounts.remote = counts.remote
}

watch(activeTab, () => {
  void nextTick(() => tabScrollRef.value?.setScrollTop?.(0))
})

const statItems = computed(() => [
  { label: '关注', value: stats.value?.follows ?? null, icon: 'userCheck' },
  { label: '粉丝', value: stats.value?.fans ?? null, icon: 'users' },
  { label: '获赞', value: stats.value?.likes ?? null, icon: 'heart' },
])

const showProfile = computed(
  () =>
    caps.auth &&
    caps.net &&
    caps.crypto &&
    loggedIn.value &&
    loaded.value &&
    !loading.value &&
    !!profile.value,
)

let disposed = false
let accountToken = 0

function toast(message: string, type: VBoxToastType = 'info'): void {
  if (!vbox) return
  try {
    vbox.ui.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failures must never break the account flow.
  }
}

function statText(value: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? formatCount(value) : '—'
}

function listMeta(item: FavoriteItem | LikeItem, timeLabel: string): string {
  const bits: string[] = []
  if (item.episodeCount > 0) bits.push(`全 ${item.episodeCount} 集`)
  bits.push(timeLabel)
  return bits.join(' · ')
}

function accountError(failure: unknown, fallback: string): string {
  if (isAuthExpiredError(failure)) return '登录状态已失效，请重新登录后再试。'
  return friendlyServiceError(failure, fallback)
}

function goHome(): void {
  if (typeof location !== 'undefined') location.hash = '#/home'
}

function goParse(): void {
  if (typeof location !== 'undefined') location.hash = '#/parse'
}

function goPlay(seriesId: string): void {
  if (typeof location === 'undefined') return
  location.hash = `#/home?play=${encodeURIComponent(seriesId)}`
}

async function refreshStatus(): Promise<void> {
  const host = vbox
  if (!host || !caps.auth) {
    checking.value = false
    return
  }
  try {
    const status = await host.auth.status()
    if (disposed) return
    loggedIn.value = !!status?.loggedIn
    statusError.value = ''
  } catch (failure) {
    if (disposed) return
    loggedIn.value = false
    statusError.value = `读取登录状态失败：${formatHostError(failure)}`
  } finally {
    if (!disposed) checking.value = false
  }
}

async function refreshAccount(): Promise<void> {
  const client = http
  if (!client || !caps.crypto) {
    error.value = '当前 VBox 缺少网络或加密原语能力（net / crypto），无法读取账号数据。'
    loaded.value = true
    loading.value = false
    return
  }
  const token = ++accountToken
  loading.value = true
  loaded.value = false
  error.value = ''
  statsError.value = ''
  favoritesError.value = ''
  likesError.value = ''
  authExpired.value = false
  profile.value = null
  stats.value = null
  favorites.value = []
  likes.value = []
  likesMore.value = false
  likesNextOffset.value = 0
  const now = Date.now()
  try {
    const [profileResult, statsResult, favoritesResult, likesResult] = await Promise.allSettled([
      loadProfile(client, now),
      loadStats(client, now),
      loadFavorites(client, now),
      loadLikes(client, 0, 50, now),
    ])
    if (disposed || token !== accountToken) return
    if (profileResult.status === 'fulfilled') {
      profile.value = profileResult.value
    } else {
      error.value = accountError(profileResult.reason, '读取账号资料失败，请稍后重试。')
      if (isAuthExpiredError(profileResult.reason)) authExpired.value = true
    }
    if (statsResult.status === 'fulfilled') {
      stats.value = statsResult.value
    } else {
      statsError.value = accountError(statsResult.reason, '读取账号统计失败。')
    }
    if (favoritesResult.status === 'fulfilled') {
      favorites.value = favoritesResult.value
      void syncHostFavorites(
        favorites.value.map((item) => ({
          id: item.id,
          name: item.title,
          cover: item.cover,
        })),
      )
    } else {
      favoritesError.value = accountError(favoritesResult.reason, '读取收藏列表失败，请稍后重试。')
    }
    if (likesResult.status === 'fulfilled') {
      likes.value = likesResult.value.items
      likesMore.value = likesResult.value.hasMore
      likesNextOffset.value = likesResult.value.nextOffset
    } else {
      likesError.value = accountError(likesResult.reason, '读取点赞列表失败，请稍后重试。')
    }
    loaded.value = true
  } finally {
    if (!disposed && token === accountToken) loading.value = false
  }
}

async function init(): Promise<void> {
  if (!caps.auth) {
    checking.value = false
    return
  }
  await refreshStatus()
  if (disposed) return
  if (loggedIn.value && ready.value) await refreshAccount()
}

async function login(): Promise<void> {
  const host = vbox
  if (!host || !caps.auth || loginBusy.value) return
  loginBusy.value = true
  statusError.value = ''
  authExpired.value = false
  try {
    const result = await host.auth.openLogin({
      url: LOGIN_URL,
      readyCookie: LOGIN_READY_COOKIE,
      timeoutSecs: 180,
      windowWidth: 1280,
      windowHeight: 760,
      autoClickText: '登录',
    })
    if (disposed) return
    if (result && result.success) {
      loggedIn.value = true
      toast('登录成功', 'success')
      await refreshAccount()
    } else {
      toast('未完成登录，可稍后重试', 'info')
    }
  } catch (failure) {
    if (disposed) return
    statusError.value = `登录失败：${formatHostError(failure)}`
    toast(`登录失败：${formatHostError(failure)}`, 'error')
  } finally {
    if (!disposed) loginBusy.value = false
  }
}

async function logout(): Promise<void> {
  const host = vbox
  if (!host || !caps.auth || loggingOut.value) return
  try {
    const confirmed = await host.ui.confirm({
      title: '退出登录',
      message: '退出后将清空本插件在 VBox 中保存的登录 Cookie，收藏与点赞需重新登录后查看。',
      confirmText: '退出登录',
      cancelText: '取消',
      danger: true,
    })
    if (!confirmed) return
  } catch (failure) {
    toast(`无法打开确认框：${formatHostError(failure)}`, 'warning')
    return
  }
  loggingOut.value = true
  try {
    await host.auth.logout()
    if (disposed) return
    loggedIn.value = false
    accountMenuOpen.value = false
    profile.value = null
    stats.value = null
    favorites.value = []
    likes.value = []
    loaded.value = false
    error.value = ''
    statsError.value = ''
    favoritesError.value = ''
    likesError.value = ''
    authExpired.value = false
    toast('已退出登录', 'success')
  } catch (failure) {
    toast(`退出登录失败：${formatHostError(failure)}`, 'error')
  } finally {
    if (!disposed) loggingOut.value = false
  }
}

async function loadMoreLikes(): Promise<void> {
  const host = http
  if (!host || !caps.crypto || likesLoading.value || !likesMore.value) return
  likesLoading.value = true
  likesError.value = ''
  try {
    const page = await loadLikes(host, likesNextOffset.value, 50, Date.now())
    if (disposed) return
    const seen = new Set(likes.value.map((item) => item.id))
    for (const item of page.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      likes.value.push(item)
    }
    likesMore.value =
      page.hasMore && page.nextOffset > likesNextOffset.value && page.items.length > 0
    likesNextOffset.value = page.nextOffset
  } catch (failure) {
    if (!disposed) likesError.value = accountError(failure, '加载更多点赞失败，请稍后重试。')
  } finally {
    if (!disposed) {
      likesLoading.value = false
      void nextTick(() => maybeAutoLoadLikes())
    }
  }
}

const likesSentinel = ref<HTMLElement | null>(null)
let likesObserver: IntersectionObserver | null = null

function maybeAutoLoadLikes(): void {
  if (likesLoading.value || !likesMore.value || likesError.value) return
  const el = likesSentinel.value
  if (!el || typeof window === 'undefined') return
  const rect = el.getBoundingClientRect()
  if (rect.top <= (window.innerHeight || document.documentElement.clientHeight) + 160) {
    void loadMoreLikes()
  }
}

function setupLikesObserver(): void {
  likesObserver?.disconnect()
  likesObserver = null
  if (!likesSentinel.value || typeof IntersectionObserver === 'undefined') return
  likesObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void maybeAutoLoadLikes()
    },
    { rootMargin: '160px 0px' },
  )
  likesObserver.observe(likesSentinel.value)
}

watch(likesSentinel, () => setupLikesObserver(), { flush: 'post' })

async function unfavorite(item: FavoriteItem): Promise<void> {
  const host = vbox
  const client = http
  if (!host || !client || busyFavorite.value) return
  try {
    const confirmed = await host.ui.confirm({
      title: '取消收藏',
      message: `确定要取消收藏《${item.title}》吗？`,
      confirmText: '取消收藏',
      cancelText: '保留',
      danger: true,
    })
    if (!confirmed) return
  } catch (failure) {
    toast(`无法打开确认框：${formatHostError(failure)}`, 'warning')
    return
  }
  busyFavorite.value = item.id
  try {
    await setFavorite(client, item.id, false, Date.now())
    if (disposed) return
    favorites.value = favorites.value.filter((entry) => entry.id !== item.id)
    void syncHostFavorites(
      favorites.value.map((entry) => ({
        id: entry.id,
        name: entry.title,
        cover: entry.cover,
      })),
    )
    toast('已取消收藏', 'success')
  } catch (failure) {
    if (!disposed) toast(`取消收藏失败：${accountError(failure, '请稍后重试')}`, 'error')
  } finally {
    if (!disposed) busyFavorite.value = ''
  }
}

async function unlike(item: LikeItem): Promise<void> {
  const host = vbox
  const client = http
  if (!host || !client || busyLike.value) return
  busyLike.value = item.id
  try {
    await setSeriesLike(client, { seriesId: item.id, liked: false }, Date.now())
    if (disposed) return
    likes.value = likes.value.filter((entry) => entry.id !== item.id)
    toast('已取消点赞', 'success')
  } catch (failure) {
    if (!disposed) toast(`取消点赞失败：${accountError(failure, '请稍后重试')}`, 'error')
  } finally {
    if (!disposed) busyLike.value = ''
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!accountMenuOpen.value) return
  const root = accountMenuRef.value
  if (root && event.target instanceof Node && !root.contains(event.target)) {
    accountMenuOpen.value = false
  }
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && accountMenuOpen.value) accountMenuOpen.value = false
}

onMounted(() => {
  void init()
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  document.addEventListener('keydown', onDocumentKeydown)
})

onBeforeUnmount(() => {
  disposed = true
  accountToken += 1
  likesObserver?.disconnect()
  likesObserver = null
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('keydown', onDocumentKeydown)
})
</script>

<template>
  <section class="hg-mine-page vbox-stack" aria-label="我的">
    <Teleport v-if="loggedIn && !checking" to="#hg-subpage-actions">
      <div ref="accountMenuRef" class="hg-mine-head-menu">
        <div class="hg-mine-head-tools vbox-toolbar" role="group" aria-label="账号与工具">
          <button
            type="button"
            class="vbox-icon-btn"
            aria-label="解析工具"
            title="解析工具"
            @click="goParse"
          >
            <AppIcon name="wand" :size="15" />
          </button>
          <span class="hg-mine-head-sep" aria-hidden="true"></span>
          <button
            type="button"
            class="hg-mine-avatar-btn"
            :class="{ 'is-open': accountMenuOpen }"
            :aria-expanded="accountMenuOpen"
            aria-haspopup="dialog"
            :aria-label="`账号：${profile?.nickname || '用户'}`"
            :title="profile?.nickname || '账号'"
            @click="accountMenuOpen = !accountMenuOpen"
          >
            <MediaCover
              :src="profile?.avatarUrl"
              :alt="`${profile?.nickname || '用户'} 头像`"
              ratio="1 / 1"
              icon="user"
              fill
            />
          </button>
        </div>

        <Transition name="hg-pop">
          <div
            v-if="accountMenuOpen"
            class="vbox-panel hg-account-popover"
            role="dialog"
            aria-label="账号信息"
          >
            <div class="hg-account-popover-head">
              <div class="hg-account-popover-identity">
                <h2 class="hg-profile-name">{{ profile?.nickname || '账号' }}</h2>
                <p class="vbox-hint">
                  <template v-if="profile?.id">
                    用户 ID <code class="mono">{{ profile.id }}</code> ·
                  </template>
                  已通过 VBox 登录窗口登录
                </p>
              </div>
              <div class="hg-profile-stats" aria-label="账号统计">
                <span
                  v-for="item in statItems"
                  :key="item.label"
                  class="hg-profile-stat"
                  :title="item.label"
                >
                  <AppIcon :name="item.icon" :size="14" />
                  <strong class="hg-profile-stat__value">{{ statText(item.value) }}</strong>
                  <span class="hg-profile-stat__label">{{ item.label }}</span>
                </span>
              </div>
            </div>

            <p v-if="stats?.signature" class="hg-profile-sign">{{ stats.signature }}</p>
            <p v-if="statsError" class="vbox-hint" role="status">{{ statsError }}</p>
            <p v-if="error && !profile" class="vbox-hint" role="status">{{ error }}</p>

            <div class="hg-account-popover-actions">
              <button
                type="button"
                class="vbox-btn vbox-btn--danger vbox-btn--sm"
                :disabled="loggingOut"
                @click="logout"
              >
                {{ loggingOut ? '正在退出…' : '退出登录' }}
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Teleport>

    <Teleport to="#hg-subpage-tabs">
      <div
        v-if="showProfile"
        class="hg-mine-tabs vbox-segmented vbox-segmented--wrap"
        role="tablist"
        aria-label="账号列表"
      >
        <button
          id="hg-mine-tab-favorites"
          type="button"
          role="tab"
          class="vbox-segmented__item"
          :class="{ 'is-active': activeTab === 'favorites' }"
          :aria-selected="activeTab === 'favorites'"
          aria-controls="hg-mine-panel-favorites"
          @click="activeTab = 'favorites'"
        >
          <span>我的收藏</span>
          <span class="vbox-segmented__count">{{ favorites.length }}</span>
        </button>
        <button
          id="hg-mine-tab-likes"
          type="button"
          role="tab"
          class="vbox-segmented__item"
          :class="{ 'is-active': activeTab === 'likes' }"
          :aria-selected="activeTab === 'likes'"
          aria-controls="hg-mine-panel-likes"
          @click="activeTab = 'likes'"
        >
          <span>最近点赞</span>
          <span class="vbox-segmented__count">{{ likes.length }}</span>
        </button>
        <button
          id="hg-mine-tab-local"
          type="button"
          role="tab"
          class="vbox-segmented__item"
          :class="{ 'is-active': activeTab === 'local' }"
          :aria-selected="activeTab === 'local'"
          aria-controls="hg-mine-panel-local"
          @click="activeTab = 'local'"
        >
          <span>解析历史</span>
          <span class="vbox-segmented__count">{{ libraryCounts.local }}</span>
        </button>
        <button
          id="hg-mine-tab-remote"
          type="button"
          role="tab"
          class="vbox-segmented__item"
          :class="{ 'is-active': activeTab === 'remote' }"
          :aria-selected="activeTab === 'remote'"
          aria-controls="hg-mine-panel-remote"
          @click="activeTab = 'remote'"
        >
          <span>云端观看</span>
          <span class="vbox-segmented__count">{{ libraryCounts.remote }}</span>
        </button>
      </div>
      <h1 v-else class="vbox-page-header__title">我的</h1>
    </Teleport>

    <template v-if="showProfile">
      <section class="vbox-panel hg-mine-lists">
        <ElScrollbar ref="tabScrollRef" class="hg-mine-tab-scroll">
          <div class="hg-mine-tab-body">
            <div
              v-if="activeTab === 'favorites'"
          id="hg-mine-panel-favorites"
          class="hg-mine-list-panel"
          role="tabpanel"
          aria-labelledby="hg-mine-tab-favorites"
        >
          <div v-if="favoritesError" class="vbox-notice vbox-notice--danger" role="alert">
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span class="hg-mine-error-copy">{{ favoritesError }}</span>
            <button type="button" class="vbox-btn vbox-btn--sm" @click="refreshAccount">
              重试
            </button>
          </div>
          <div v-else-if="!favorites.length" class="vbox-empty vbox-empty--plain">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="star" :size="22" />
            </span>
            <h2 class="vbox-empty__title">还没有收藏的短剧</h2>
            <p class="vbox-empty__desc">在播放页点击收藏后，会同步显示在这里。</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn" @click="goHome">去首页看看</button>
            </div>
          </div>
          <div v-else class="vbox-poster-grid">
            <PosterCard
              v-for="item in favorites"
              :key="item.id"
              :title="item.title"
              :cover="item.cover"
              :badge="item.badge ? { text: item.badge } : null"
              :subtitle="listMeta(item, `收藏于 ${formatTime(item.collectedAt)}`)"
              :description="item.description || undefined"
              :aria-label="`查看 ${item.title} 详情`"
              @open="goPlay(item.id)"
            >
              <template #actions>
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :aria-label="`查看 ${item.title} 详情`"
                  title="查看详情"
                  @click.stop="goPlay(item.id)"
                >
                  <AppIcon name="arrowRight" :size="15" />
                </button>
                <button
                  type="button"
                  class="vbox-poster-card__action"
                  :disabled="busyFavorite === item.id"
                  :aria-label="`取消收藏 ${item.title}`"
                  title="取消收藏"
                  @click.stop="unfavorite(item)"
                >
                  <AppIcon name="close" :size="15" />
                </button>
              </template>
            </PosterCard>
          </div>
        </div>

        <div
          v-else-if="activeTab === 'likes'"
          id="hg-mine-panel-likes"
          class="hg-mine-list-panel"
          role="tabpanel"
          aria-labelledby="hg-mine-tab-likes"
        >
          <div v-if="likesError" class="vbox-notice vbox-notice--danger" role="alert">
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span class="hg-mine-error-copy">{{ likesError }}</span>
            <button
              v-if="likes.length"
              type="button"
              class="vbox-btn vbox-btn--sm"
              @click="loadMoreLikes"
            >
              重试加载更多
            </button>
            <button v-else type="button" class="vbox-btn vbox-btn--sm" @click="refreshAccount">
              重试
            </button>
          </div>

          <div v-if="!likes.length && !likesError" class="vbox-empty vbox-empty--plain">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="heart" :size="22" />
            </span>
            <h2 class="vbox-empty__title">还没有点赞的短剧</h2>
            <p class="vbox-empty__desc">在播放页点赞后，会同步显示在这里。</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn" @click="goHome">去首页看看</button>
            </div>
          </div>

          <template v-else-if="likes.length">
            <div class="vbox-poster-grid">
              <PosterCard
                v-for="item in likes"
                :key="item.id"
                :title="item.title"
                :cover="item.cover"
                :badge="item.badge ? { text: item.badge } : null"
                :subtitle="listMeta(item, `点赞于 ${formatTime(item.likedAt)}`)"
                :description="item.description || undefined"
                :aria-label="`查看 ${item.title} 详情`"
                @open="goPlay(item.id)"
              >
                <template #actions>
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`查看 ${item.title} 详情`"
                    title="查看详情"
                    @click.stop="goPlay(item.id)"
                  >
                    <AppIcon name="arrowRight" :size="15" />
                  </button>
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :disabled="busyLike === item.id"
                    :aria-label="`取消点赞 ${item.title}`"
                    title="取消点赞"
                    @click.stop="unlike(item)"
                  >
                    <AppIcon name="close" :size="15" />
                  </button>
                </template>
              </PosterCard>
            </div>
            <div v-if="likesMore" class="hg-mine-more">
              <span v-if="likesLoading" class="vbox-hint">正在加载更多点赞…</span>
              <button
                v-else-if="!likesError"
                type="button"
                class="vbox-btn vbox-btn--sm"
                @click="loadMoreLikes"
              >
                加载更多点赞
              </button>
              <div ref="likesSentinel" class="feed-sentinel" aria-hidden="true"></div>
            </div>
          </template>
        </div>

            <MineHistoryPanels
              :tab="activeTab"
              :logged-in="loggedIn"
              @counts="onLibraryCounts"
              @login="login"
            />
          </div>
        </ElScrollbar>
      </section>
    </template>

    <section v-else class="vbox-panel hg-mine-account">
      <div class="hg-mine-account-head">
        <div class="hg-mine-intro-copy">
          <span class="vbox-eyebrow">
            <AppIcon name="user" :size="14" />
            个人中心
          </span>
          <p class="vbox-body-text">
            登录后可同步账号资料、我的收藏与最近点赞；登录由 VBox 宿主窗口完成，本插件不读取或保存 Cookie 与令牌。
          </p>
        </div>
      </div>

      <div v-if="!caps.auth" class="vbox-notice vbox-notice--warning" role="status">
        <span class="vbox-notice__icon" aria-hidden="true">
          <AppIcon name="alert" :size="16" />
        </span>
        <span>
          <strong class="vbox-notice__title">当前 VBox 未提供登录能力</strong>
          <span class="vbox-notice__desc">
            需要支持 auth.login 的 VBox 版本才能打开宿主隔离的登录窗口；仍可继续使用首页、搜索、解析与历史功能。
          </span>
        </span>
      </div>

      <div
        v-else-if="!caps.net || !caps.crypto"
        class="vbox-notice vbox-notice--warning"
        role="status"
      >
        <span class="vbox-notice__icon" aria-hidden="true">
          <AppIcon name="alert" :size="16" />
        </span>
        <span>
          <strong class="vbox-notice__title">缺少网络或加密原语能力</strong>
          <span class="vbox-notice__desc">
            读取账号资料、收藏与点赞需要 net 与 vbox.crypto（签名请求）能力，请检查插件权限或升级 VBox。
          </span>
        </span>
      </div>

      <template v-else>
        <div v-if="checking" class="hg-mine-skeleton" aria-busy="true" aria-label="正在检查登录状态">
          <div class="vbox-skeleton vbox-skeleton--avatar"></div>
          <div class="vbox-skeleton-group">
            <div class="vbox-skeleton vbox-skeleton--title"></div>
            <div class="vbox-skeleton vbox-skeleton--line"></div>
            <div class="vbox-skeleton vbox-skeleton--line vbox-skeleton--short"></div>
          </div>
        </div>

        <template v-else-if="!loggedIn">
          <div class="hg-login-body">
            <span class="vbox-empty__icon hg-login-mark" aria-hidden="true">
              <AppIcon name="user" :size="24" />
            </span>
            <div class="hg-login-copy">
              <div class="hg-login-head">
                <span class="vbox-eyebrow">红果短剧</span>
                <h2 class="vbox-section-title">登录红果短剧</h2>
                <p class="vbox-body-text">
                  点击下方按钮打开 VBox 托管的登录窗口，支持手机号验证码登录与扫码登录。登录成功后 Cookie
                  仅保存在宿主隔离容器中，由宿主按清单
                  <code class="mono">auth.cookieBridge</code> 规则自动桥接给 App 接口。
                </p>
              </div>
              <ul class="hg-login-feature-list">
                <li>
                  <AppIcon name="check" :size="15" />
                  <span>同步账号昵称、头像与关注 / 粉丝 / 获赞统计</span>
                </li>
                <li>
                  <AppIcon name="check" :size="15" />
                  <span>查看并管理我的收藏与最近点赞</span>
                </li>
                <li>
                  <AppIcon name="check" :size="15" />
                  <span>退出登录时清空本插件在 VBox 中的 Cookie 容器</span>
                </li>
              </ul>
              <div class="hg-login-actions">
                <button
                  type="button"
                  class="vbox-btn vbox-btn--primary vbox-btn--lg"
                  :disabled="loginBusy"
                  @click="login"
                >
                  <AppIcon
                    :name="loginBusy ? 'loader' : 'user'"
                    :size="16"
                    :class="{ 'hg-spin': loginBusy }"
                  />
                  <span>{{ loginBusy ? '等待登录窗口…' : '登录红果短剧' }}</span>
                </button>
                <button type="button" class="vbox-btn vbox-btn--lg" @click="goParse">
                  <AppIcon name="wand" :size="16" />
                  <span>按视频 ID 解析</span>
                </button>
              </div>
            </div>
          </div>
          <div v-if="statusError" class="vbox-notice vbox-notice--danger" role="alert">
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span>{{ statusError }}</span>
          </div>
        </template>

        <template v-else>
          <div v-if="loading" class="hg-mine-skeleton" aria-busy="true" aria-label="正在读取账号数据">
            <div class="vbox-skeleton vbox-skeleton--avatar"></div>
            <div class="vbox-skeleton-group">
              <div class="vbox-skeleton vbox-skeleton--title"></div>
              <div class="vbox-skeleton vbox-skeleton--line"></div>
              <div class="vbox-skeleton vbox-skeleton--line vbox-skeleton--short"></div>
            </div>
          </div>

          <div v-else-if="loaded && error && !profile" class="vbox-empty vbox-empty--plain" role="alert">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="alert" :size="24" />
            </span>
            <h2 class="vbox-empty__title">读取账号信息失败</h2>
            <p class="vbox-empty__desc">{{ error }}</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn vbox-btn--primary" @click="refreshAccount">
                <AppIcon name="refresh" :size="16" />
                <span>重试</span>
              </button>
              <button
                v-if="authExpired"
                type="button"
                class="vbox-btn"
                :disabled="loginBusy"
                @click="login"
              >
                重新登录
              </button>
            </div>
          </div>
        </template>
      </template>
    </section>
  </section>
</template>
