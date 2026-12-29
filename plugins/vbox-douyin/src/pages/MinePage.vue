<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// "我的主页" secondary page: current Douyin account profile (profile/self),
// own public works grid (aweme/post) and local VBox favorites.
import { computed, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import { AppIcon, MediaCover, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { DouyinAuthor, DouyinAuthorPlayback, DouyinAweme } from '../api/types'
import { friendlyError, type DouyinRequest } from '../services/http'
import { loadSelfProfile, loadUserPosts } from '../services/users'
import { formatCount, formatDate, formatDuration, formatRelativeTime } from '../format'

type MineTab = 'works' | 'favorites'

const props = withDefaults(
  defineProps<{
    request: DouyinRequest | null
    loggedIn?: boolean
    favorites?: VBoxFavoriteItem[]
    favoritesLoading?: boolean
    favoritesError?: string
  }>(),
  {
    loggedIn: false,
    favorites: () => [],
    favoritesLoading: false,
    favoritesError: '',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'login'): void
  (e: 'logout'): void
  (e: 'play-post', payload: DouyinAuthorPlayback): void
  (e: 'open-favorite', item: VBoxFavoriteItem): void
  (e: 'remove-favorite', item: VBoxFavoriteItem): void
  (e: 'refresh-favorites'): void
}>()

const activeTab = ref<MineTab>('works')
const profile = ref<DouyinAuthor | null>(null)
const profileLoading = ref(false)
const profileError = ref('')
const posts = ref<DouyinAweme[]>([])
const postsCursor = ref(0)
const postsHasMore = ref(false)
const postsLoading = ref(false)
const postsLoadingMore = ref(false)
const postsError = ref('')
const postsRestricted = ref(false)
let profileToken = 0
let postsToken = 0

function resetPosts(): void {
  postsToken += 1
  posts.value = []
  postsCursor.value = 0
  postsHasMore.value = false
  postsLoading.value = false
  postsLoadingMore.value = false
  postsError.value = ''
  postsRestricted.value = false
}

function resetAll(): void {
  profileToken += 1
  postsToken += 1
  profile.value = null
  profileLoading.value = false
  profileError.value = ''
  resetPosts()
}

async function loadPosts(reset: boolean): Promise<void> {
  if (!props.loggedIn) return
  const request = props.request
  const secUid = profile.value?.secUid || ''
  if (!request) {
    postsError.value = '当前缺少网络能力，无法加载我的作品'
    return
  }
  if (!secUid) return
  if (!reset && (postsLoading.value || postsLoadingMore.value || !postsHasMore.value)) return
  const seq = reset ? ++postsToken : postsToken
  postsError.value = ''
  if (reset) {
    posts.value = []
    postsCursor.value = 0
    postsHasMore.value = false
    postsRestricted.value = false
    postsLoadingMore.value = false
    postsLoading.value = true
  } else {
    postsLoadingMore.value = true
  }
  try {
    const page = await loadUserPosts(request, secUid, reset ? 0 : postsCursor.value, 20)
    if (seq !== postsToken || !props.loggedIn) return
    if (page.restricted) {
      postsRestricted.value = true
      postsHasMore.value = false
      return
    }
    const seen = new Set<string>(reset ? [] : posts.value.map((item) => item.id))
    const additions = page.items.filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    posts.value = reset ? additions : [...posts.value, ...additions]
    postsCursor.value = page.cursor
    postsHasMore.value = page.hasMore && Boolean(posts.value.length) && (reset || additions.length > 0)
  } catch (failure) {
    if (seq !== postsToken || !props.loggedIn) return
    postsError.value = friendlyError(failure, '加载我的作品失败')
  } finally {
    if (seq === postsToken) {
      postsLoading.value = false
      postsLoadingMore.value = false
    }
  }
}

async function loadProfile(force = false): Promise<void> {
  if (!props.loggedIn) return
  const request = props.request
  if (!request) {
    profileError.value = '当前缺少网络能力，无法读取抖音主页'
    return
  }
  if (profileLoading.value && !force) return
  const seq = ++profileToken
  profileLoading.value = true
  profileError.value = ''
  try {
    const author = await loadSelfProfile(request)
    if (seq !== profileToken || !props.loggedIn) return
    profile.value = author
    if (author.secUid) void loadPosts(true)
  } catch (failure) {
    if (seq !== profileToken || !props.loggedIn) return
    if (!profile.value) profileError.value = friendlyError(failure, '读取抖音主页失败')
    else profileError.value = friendlyError(failure, '刷新抖音主页失败')
  } finally {
    if (seq === profileToken) profileLoading.value = false
  }
}

function reloadAll(): void {
  void loadProfile(true)
  emit('refresh-favorites')
}

function retryProfile(): void {
  void loadProfile(true)
}

function retryPosts(): void {
  if (posts.value.length) void loadPosts(false)
  else {
    if (!profile.value?.secUid) void loadProfile(true)
    else void loadPosts(true)
  }
}

function loadMorePosts(): void {
  void loadPosts(false)
}

watch(
  () => props.loggedIn,
  (value) => {
    if (value) {
      void loadProfile(true)
      emit('refresh-favorites')
    } else {
      resetAll()
    }
  },
  { immediate: true },
)

const ownPosters = computed<VideoPosterItem[]>(() =>
  posts.value.map((post) => {
    const meta = [
      post.isImage ? '图文' : post.durationSec > 0 ? formatDuration(post.durationSec) : '',
      post.createTime ? formatDate(post.createTime) : '',
    ]
      .filter(Boolean)
      .join(' · ')
    return {
      id: post.id,
      title: post.desc || '无标题作品',
      cover: post.cover,
      subtitle: `${formatCount(post.stats.diggCount)} 赞 · ${formatCount(post.stats.commentCount)} 评论`,
      description: meta || undefined,
      hint: `播放 ${post.desc || '作品'}`,
    }
  }),
)

const favoritePosters = computed<VideoPosterItem[]>(() =>
  props.favorites.map((item) => ({
    id: item.id,
    title: item.name || '抖音收藏',
    cover: item.cover || '',
    subtitle: item.remark || item.area || '抖音收藏',
    description: item.createdAt ? `收藏于 ${formatRelativeTime(item.createdAt)}` : undefined,
    hint: `播放 ${item.name || '收藏视频'}`,
  })),
)

const postsLimitedNote = computed(() => {
  if (!posts.value.length) return ''
  if (postsRestricted.value && !postsHasMore.value) {
    return '更多作品需在抖音 App 或抖音网页版查看'
  }
  if (!postsHasMore.value && !postsLoading.value && (profile.value?.awemeCount || 0) > posts.value.length) {
    return `已显示 ${posts.value.length} / ${profile.value?.awemeCount || 0} 条公开作品`
  }
  return ''
})

function onPostOpen(item: VideoPosterItem): void {
  const index = posts.value.findIndex((post) => post.id === item.id)
  if (index < 0) return
  const author: DouyinAuthor = profile.value
    ? { ...profile.value }
    : {
        secUid: '',
        uid: '',
        nickname: '抖音用户',
        uniqueId: '',
        signature: '',
        avatar: '',
        followerCount: 0,
        awemeCount: 0,
        followingCount: 0,
        totalFavorited: 0,
        verify: '',
      }
  emit('play-post', {
    author,
    posts: posts.value.slice(),
    index,
    cursor: postsCursor.value,
    hasMore: postsHasMore.value,
  } satisfies DouyinAuthorPlayback)
}

function rawFavorite(item: VideoPosterItem): VBoxFavoriteItem | null {
  return props.favorites.find((row) => row.id === item.id) || null
}

function onFavoriteOpen(item: VideoPosterItem): void {
  const target = rawFavorite(item)
  if (target) emit('open-favorite', target)
}

function onFavoriteRemove(item: VideoPosterItem): void {
  const target = rawFavorite(item)
  if (target) emit('remove-favorite', target)
}
</script>

<template>
  <div class="dy-subpage dy-mine-page">
    <ElScrollbar class="dy-mine-scroll vbox-page-scroll">
      <div class="vbox-page-content">
        <header class="dy-page-head vbox-page-head vbox-page-header is-sticky">
          <button
            type="button"
            class="dy-page-back vbox-icon-btn vbox-page-header__back vbox-page-header__back--titled"
            aria-label="返回"
            title="返回"
            @click="emit('close')"
          >
            <AppIcon name="arrowLeft" :size="16" />
            <span class="vbox-page-header__back-sep" aria-hidden="true"></span>
            <span class="vbox-page-header__name">我的主页</span>
          </button>
          <span class="vbox-page-header__spacer" />
          <div v-if="loggedIn" class="dy-page-actions" role="group" aria-label="主页操作">
            <button
              type="button"
              class="vbox-btn vbox-btn--sm"
              :disabled="profileLoading"
              @click="reloadAll"
            >
              <AppIcon name="refresh" :size="14" :class="{ 'dy-spin': profileLoading }" />
              <span>刷新</span>
            </button>
            <button type="button" class="vbox-btn vbox-btn--sm" @click="emit('logout')">
              <AppIcon name="logout" :size="14" />
              <span>退出登录</span>
            </button>
          </div>
        </header>

        <div class="vbox-page-body">
          <template v-if="!loggedIn">
            <div class="vbox-empty vbox-empty--plain dy-mine-gate" role="status">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="user" :size="24" />
              </span>
              <h2 class="vbox-empty__title">登录后查看你的抖音主页</h2>
              <p class="vbox-empty__desc">
                登录窗口由 VBox 宿主管理，Cookie 保存在隔离容器中，不会暴露给插件脚本。
              </p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="emit('login')">
                  <AppIcon name="user" :size="15" />
                  <span>去登录</span>
                </button>
              </div>
            </div>
          </template>

          <template v-else-if="profileLoading && !profile">
            <div class="dy-mine-status" role="status">
              <AppIcon name="loader" :size="20" class="dy-spin" />
              <span>正在读取抖音主页…</span>
            </div>
          </template>

          <template v-else-if="profileError && !profile">
            <div class="vbox-empty vbox-empty--plain" role="alert">
              <span class="vbox-empty__icon" aria-hidden="true">
                <AppIcon name="alert" :size="24" />
              </span>
              <h2 class="vbox-empty__title">读取抖音主页失败</h2>
              <p class="vbox-empty__desc">{{ profileError }}</p>
              <div class="vbox-empty__actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="retryProfile">
                  重试
                </button>
                <button type="button" class="vbox-btn" @click="emit('login')">重新登录</button>
              </div>
            </div>
          </template>

          <template v-else-if="profile">
            <section class="vbox-card dy-mine-hero" aria-label="抖音账号资料">
              <div class="dy-mine-avatar">
                <MediaCover
                  :src="profile.avatar"
                  :alt="`${profile.nickname || '抖音用户'} 头像`"
                  ratio="1 / 1"
                  :fallback-text="(profile.nickname || '抖').slice(0, 1)"
                />
              </div>
              <div class="dy-mine-identity">
                <div class="dy-mine-name-row">
                  <h2 class="dy-mine-name" :title="profile.nickname || '抖音用户'">
                    {{ profile.nickname || '抖音用户' }}
                  </h2>
                  <span class="dy-mine-badge">
                    <span class="dy-mine-badge-dot" aria-hidden="true"></span>
                    已登录
                  </span>
                </div>
                <p v-if="profile.uniqueId" class="dy-mine-handle">@{{ profile.uniqueId }}</p>
                <p v-if="profile.signature" class="dy-mine-signature">{{ profile.signature }}</p>
                <p v-else class="dy-mine-signature is-empty">还没有填写个人简介</p>
              </div>
            </section>

            <div class="dy-mine-stats" aria-label="账号统计">
              <span class="dy-mine-stat">
                <strong>{{ formatCount(profile.followingCount) }}</strong>
                <span>关注</span>
              </span>
              <span class="dy-mine-stat">
                <strong>{{ formatCount(profile.followerCount) }}</strong>
                <span>粉丝</span>
              </span>
              <span class="dy-mine-stat">
                <strong>{{ formatCount(profile.totalFavorited) }}</strong>
                <span>获赞</span>
              </span>
              <span class="dy-mine-stat">
                <strong>{{ formatCount(profile.awemeCount) }}</strong>
                <span>作品</span>
              </span>
            </div>

            <div class="dy-mine-tabs vbox-segmented" role="tablist" aria-label="我的内容">
              <button
                type="button"
                role="tab"
                class="vbox-segmented__item"
                :class="{ 'is-active': activeTab === 'works' }"
                :aria-selected="activeTab === 'works'"
                @click="activeTab = 'works'"
              >
                <span>我的作品</span>
                <span class="vbox-segmented__count">{{ posts.length }}</span>
              </button>
              <button
                type="button"
                role="tab"
                class="vbox-segmented__item"
                :class="{ 'is-active': activeTab === 'favorites' }"
                :aria-selected="activeTab === 'favorites'"
                @click="activeTab = 'favorites'; emit('refresh-favorites')"
              >
                <span>我的收藏</span>
                <span class="vbox-segmented__count">{{ favorites.length }}</span>
              </button>
            </div>

            <section v-if="activeTab === 'works'" class="dy-mine-section" aria-label="我的作品">
              <div class="dy-mine-section-head">
                <div class="dy-mine-section-main">
                  <h3 class="vbox-section-title">我的作品</h3>
                  <span v-if="postsLimitedNote" class="vbox-hint">{{ postsLimitedNote }}</span>
                </div>
              </div>
              <div v-if="profileError" class="vbox-notice vbox-notice--danger" role="alert">
                <span class="vbox-notice__icon" aria-hidden="true">
                  <AppIcon name="alert" :size="16" />
                </span>
                <span>{{ profileError }}</span>
                <button type="button" class="vbox-btn vbox-btn--sm" @click="retryProfile">重试</button>
              </div>
              <VideoPosterGrid
                :items="ownPosters"
                :loading="postsLoading"
                :loading-more="postsLoadingMore"
                :has-more="postsHasMore"
                :error="postsError"
                empty-title="还没有公开作品"
                empty-desc="在抖音发布作品后，会显示在这里。"
                @open="onPostOpen"
                @load-more="loadMorePosts"
                @retry="retryPosts"
              >
                <template #actions="{ item }">
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`播放 ${item.title}`"
                    title="播放"
                    @click.stop="onPostOpen(item)"
                  >
                    <AppIcon name="play" :size="15" filled />
                  </button>
                </template>
              </VideoPosterGrid>
            </section>

            <section v-else class="dy-mine-section" aria-label="我的收藏">
              <div class="dy-mine-section-head">
                <div class="dy-mine-section-main">
                  <h3 class="vbox-section-title">我的收藏</h3>
                  <span v-if="favorites.length" class="vbox-hint">{{ favorites.length }} 条</span>
                </div>
                <button
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  :disabled="favoritesLoading"
                  @click="emit('refresh-favorites')"
                >
                  <AppIcon name="refresh" :size="13" :class="{ 'dy-spin': favoritesLoading }" />
                  <span>刷新</span>
                </button>
              </div>
              <div v-if="favoritesError" class="vbox-notice vbox-notice--danger" role="alert">
                <span class="vbox-notice__icon" aria-hidden="true">
                  <AppIcon name="alert" :size="16" />
                </span>
                <span>{{ favoritesError }}</span>
                <button
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  @click="emit('refresh-favorites')"
                >
                  重试
                </button>
              </div>
              <div v-else-if="favoritesLoading && !favorites.length" class="dy-mine-status" role="status">
                <AppIcon name="loader" :size="18" class="dy-spin" />
                <span>正在读取收藏…</span>
              </div>
              <div v-else-if="!favorites.length" class="vbox-empty vbox-empty--plain" role="status">
                <span class="vbox-empty__icon" aria-hidden="true">
                  <AppIcon name="star" :size="24" />
                </span>
                <h2 class="vbox-empty__title">还没有收藏的视频</h2>
                <p class="vbox-empty__desc">在播放页点击右侧「收藏」，喜欢的视频会保存在这里。</p>
                <div class="vbox-empty__actions">
                  <button type="button" class="vbox-btn vbox-btn--primary" @click="emit('close')">
                    去首页看看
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
                    @click.stop="onFavoriteRemove(item)"
                  >
                    <AppIcon name="star" :size="15" weight="line-duotone" />
                  </button>
                </template>
              </VideoPosterGrid>
            </section>

            <footer class="dy-mine-foot vbox-hint">
              主页资料与作品来自已登录的抖音账号；收藏保存在 VBox 收藏库，可在「收藏」页统一管理。
            </footer>
          </template>
        </div>
      </div>
    </ElScrollbar>
  </div>
</template>

<style scoped>
.dy-subpage {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: transparent;
  color: var(--text);
}

.dy-mine-scroll {
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
}

.dy-page-head {
  flex: none;
  width: 100%;
}

.dy-page-back {
  flex: none;
}

.dy-page-actions {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2, 8px);
  margin-left: auto;
}

.dy-mine-gate,
.dy-mine-status {
  margin: var(--space-6, 32px) auto;
}

.dy-mine-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2, 8px);
  padding: var(--space-6, 32px) var(--space-4, 16px);
  color: var(--text-muted);
  font-size: var(--fs-body, 13px);
}

.dy-mine-hero {
  display: flex;
  align-items: center;
  gap: var(--space-4, 16px);
  padding: var(--space-4, 16px);
}

.dy-mine-avatar {
  flex: none;
  width: 76px;
  height: 76px;
  overflow: hidden;
  border-radius: 50%;
  border: 1px solid var(--border-light);
}

.dy-mine-avatar .media-cover {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 50%;
}

.dy-mine-identity {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1, 4px);
}

.dy-mine-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2, 8px);
}

.dy-mine-name {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-title, 16px);
  font-weight: 650;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.dy-mine-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: var(--radius-pill, 999px);
  background: var(--accent-weak, rgba(138, 180, 255, 0.12));
  color: var(--accent);
  font-size: calc(var(--fs-meta, 12px) * 0.92);
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}

.dy-mine-badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.dy-mine-handle {
  margin: 0;
  color: var(--text-muted);
  font-size: var(--fs-meta, 12px);
}

.dy-mine-signature {
  margin: 0;
  color: var(--text-regular);
  font-size: var(--fs-body, 13px);
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.dy-mine-signature.is-empty {
  color: var(--text-faint);
}

.dy-mine-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-2, 8px);
  margin-top: var(--space-3, 12px);
}

.dy-mine-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--space-3, 12px) var(--space-2, 8px);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg, 12px);
  background: var(--surface-card);
  color: var(--text-muted);
  font-size: var(--fs-meta, 12px);
}

.dy-mine-stat strong {
  color: var(--text);
  font-size: var(--fs-title, 16px);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.dy-mine-tabs {
  margin-top: var(--space-4, 16px);
}

.dy-mine-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3, 12px);
  margin-top: var(--space-4, 16px);
}

.dy-mine-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 12px);
  min-width: 0;
}

.dy-mine-section-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-1, 4px);
  min-width: 0;
}

.dy-mine-section-main .vbox-section-title {
  margin: 0;
}

.dy-mine-foot {
  margin-top: var(--space-5, 20px);
  text-align: center;
}

@media (max-width: 760px) {
  .dy-mine-hero {
    align-items: flex-start;
    padding: var(--space-3, 12px);
  }
  .dy-mine-avatar {
    width: 60px;
    height: 60px;
  }
  .dy-mine-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
