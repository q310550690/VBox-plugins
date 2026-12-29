<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Author profile drawer: public profile data from the legacy share endpoint and
// the author's works grid from the signed web post list.
import { computed, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinAuthor, DouyinAuthorPlayback, DouyinAweme, DouyinMix } from '../api/types'
import { friendlyError, type DouyinRequest } from '../services/http'
import { setAuthorFollow } from '../services/interactions'
import { loadUserPosts, loadUserProfile } from '../services/users'
import { formatCount, formatDuration } from '../format'
import { getVbox } from '../vbox-client'

const props = withDefaults(
  defineProps<{
    open: boolean
    author: DouyinAuthor | null
    request: DouyinRequest | null
    loggedIn?: boolean
    mix?: DouyinMix | null
  }>(),
  { loggedIn: false, mix: null },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'login'): void
  (event: 'open-mix', mix: DouyinMix): void
  (event: 'play-post', payload: DouyinAuthorPlayback): void
}>()

const vbox = getVbox()
const profile = ref<DouyinAuthor | null>(null)
const loading = ref(false)
const error = ref('')
const following = ref(false)
const followBusy = ref(false)
let token = 0

const posts = ref<DouyinAweme[]>([])
const postsCursor = ref(0)
const postsHasMore = ref(false)
const postsLoading = ref(false)
const postsLoadingMore = ref(false)
const postsError = ref('')
const postsRestricted = ref(false)
let postsToken = 0

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    if (vbox?.ui && typeof vbox.ui.toast === 'function') {
      vbox.ui.toast(message, { type, duration: 2600 })
      return
    }
  } catch {
    // ignore
  }
  console.log(`[douyin] ${message}`)
}

const current = computed(() => profile.value || props.author)

watch(
  () => current.value?.following,
  (value) => {
    following.value = Boolean(value)
  },
  { immediate: true },
)

const profileUrl = computed(() => {
  const secUid = current.value?.secUid || ''
  if (secUid) return `https://www.douyin.com/user/${encodeURIComponent(secUid)}`
  const uniqueId = current.value?.uniqueId || ''
  if (uniqueId) return `https://www.douyin.com/search/${encodeURIComponent(uniqueId)}`
  return 'https://www.douyin.com/'
})

const limitedNote = computed(() => {
  const author = current.value
  if (!author || !posts.value.length) return ''
  if (postsRestricted.value) {
    const total = author.awemeCount || 0
    return total > posts.value.length
      ? `更多作品需登录抖音或在抖音 App 查看（已显示 ${posts.value.length} / ${total}）`
      : '更多作品需登录抖音或在抖音 App 查看'
  }
  if (!postsHasMore.value && !postsLoading.value && author.awemeCount > posts.value.length) {
    return `已显示 ${posts.value.length} 条公开作品，完整列表请在抖音查看`
  }
  return ''
})

async function loadProfile(initial: DouyinAuthor | null, seq: number): Promise<void> {
  if (!props.open) return
  profile.value = initial
  error.value = ''
  const secUid = initial?.secUid || ''
  if (!secUid) return
  if (!props.request) {
    error.value = '当前缺少网络能力，仅显示已有作者信息'
    return
  }
  loading.value = true
  try {
    const loaded = await loadUserProfile(props.request, secUid)
    if (seq !== token) return
    profile.value = {
      ...loaded,
      nickname: loaded.nickname || initial?.nickname || '抖音用户',
      avatar: loaded.avatar || initial?.avatar || '',
      uniqueId: loaded.uniqueId || initial?.uniqueId || '',
      signature: loaded.signature || initial?.signature || '',
      followerCount: loaded.followerCount || initial?.followerCount || 0,
      followingCount: loaded.followingCount || initial?.followingCount || 0,
      totalFavorited: loaded.totalFavorited || initial?.totalFavorited || 0,
      awemeCount: loaded.awemeCount || initial?.awemeCount || 0,
    }
  } catch (failure) {
    if (seq !== token) return
    error.value = friendlyError(failure, '加载作者资料失败')
  } finally {
    if (seq === token) loading.value = false
  }
}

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

async function loadPosts(reset: boolean): Promise<void> {
  if (!props.open) return
  const request = props.request
  const secUid = (props.author?.secUid || profile.value?.secUid || '').trim()
  if (!request) {
    postsLoading.value = false
    postsLoadingMore.value = false
    postsError.value = '当前缺少网络能力，无法加载作者作品'
    return
  }
  if (!secUid) {
    postsLoading.value = false
    postsLoadingMore.value = false
    postsError.value = '缺少作者标识，无法加载作者作品'
    return
  }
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
    if (seq !== postsToken || !props.open) return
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
    if (seq !== postsToken || !props.open) return
    postsError.value = friendlyError(failure, '加载作者作品失败')
  } finally {
    if (seq === postsToken) {
      postsLoading.value = false
      postsLoadingMore.value = false
    }
  }
}

watch(
  () => [props.open, props.author?.secUid || '', props.author?.nickname || ''] as const,
  ([open]) => {
    if (!open) {
      token += 1
      loading.value = false
      error.value = ''
      resetPosts()
      return
    }
    const seq = ++token
    void loadProfile(props.author, seq)
    resetPosts()
    void loadPosts(true)
  },
  { immediate: true },
)

function retryProfile(): void {
  const seq = ++token
  void loadProfile(props.author, seq)
}

function retryPosts(): void {
  void loadPosts(!posts.value.length)
}

function onPostClick(index: number): void {
  const post = posts.value[index]
  if (!post) return
  const author = current.value ? { ...current.value } : { ...post.author }
  emit('play-post', {
    author,
    posts: posts.value.slice(),
    index,
    cursor: postsCursor.value,
    hasMore: postsHasMore.value,
  })
}

async function onFollow(): Promise<void> {
  if (!props.loggedIn) {
    toast('关注需要登录抖音账号', 'warning')
    emit('login')
    return
  }
  const target = current.value
  if (!target || followBusy.value) return
  if (!props.request) {
    toast('当前缺少网络能力，无法关注作者', 'warning')
    return
  }
  const next = !following.value
  followBusy.value = true
  try {
    await setAuthorFollow(
      props.request,
      { uid: target.uid || undefined, secUid: target.secUid || undefined },
      next,
    )
    following.value = next
    if (profile.value) profile.value.following = next
    toast(next ? '已关注作者' : '已取消关注', 'success')
  } catch (failure) {
    toast(friendlyError(failure, next ? '关注失败' : '取消关注失败'), 'error')
  } finally {
    followBusy.value = false
  }
}

function onMessage(): void {
  if (!props.loggedIn) {
    toast('私信需要登录抖音账号', 'warning')
    return
  }
  toast('插件内暂不支持私信（抖音 Web IM 需要 protobuf/WebSocket 会话），可在抖音网页版或客户端私信', 'info')
}

async function openProfile(): Promise<void> {
  if (!vbox?.ui?.openUrl) {
    toast('当前宿主不支持打开外部链接', 'warning')
    return
  }
  try {
    await vbox.ui.openUrl(profileUrl.value)
  } catch (failure) {
    toast(friendlyError(failure, '打开抖音主页失败'), 'error')
  }
}

async function copyProfileLink(): Promise<void> {
  const url = profileUrl.value
  try {
    if (vbox?.ui?.copyText) {
      await vbox.ui.copyText(url)
      toast('主页链接已复制', 'success')
      return
    }
  } catch {
    // fallback below
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      toast('主页链接已复制', 'success')
      return
    }
  } catch {
    // ignore
  }
  toast(`主页链接：${url}`, 'info')
}

function openMix(): void {
  if (props.mix) emit('open-mix', props.mix)
}
</script>

<template>
  <div v-if="open" class="vbox-video-drawer-backdrop is-author" @click.self="emit('close')">
    <aside class="vbox-video-drawer dy-author-sheet" role="dialog" aria-modal="true" aria-label="作者主页">
      <header class="vbox-video-drawer-head">
        <div class="vbox-video-drawer-tabs">
          <button type="button" class="vbox-video-drawer-tab is-active" aria-current="true">
            <AppIcon name="user" :size="15" weight="line-duotone" />
            <span>作者主页</span>
          </button>
        </div>
        <button class="vbox-video-icon-btn" type="button" aria-label="关闭作者主页" @click="emit('close')">
          <AppIcon name="close" :size="16" />
        </button>
      </header>

      <ElScrollbar class="vbox-video-drawer-scroll dy-author-body">
        <div class="vbox-video-drawer-scroll-inner dy-author-body-inner">
          <div v-if="current" class="dy-author-hero">
            <div class="dy-author-avatar">
              <MediaCover
                :src="current.avatar"
                :alt="current.nickname || '作者'"
                ratio="1 / 1"
                :fallback-text="(current.nickname || '抖').slice(0, 1)"
              />
            </div>
            <div class="dy-author-identity">
              <h2 class="dy-author-name">{{ current.nickname || '抖音用户' }}</h2>
              <p class="dy-author-stats-line">
                <span><strong>{{ formatCount(current.followingCount) }}</strong> 关注</span>
                <span><strong>{{ formatCount(current.followerCount) }}</strong> 粉丝</span>
                <span><strong>{{ formatCount(current.totalFavorited) }}</strong> 获赞</span>
                <span><strong>{{ formatCount(current.awemeCount) }}</strong> 作品</span>
              </p>
              <div v-if="current.uniqueId || current.uid || current.verify" class="dy-author-subline">
                <span v-if="current.uniqueId" class="dy-author-handle">@{{ current.uniqueId }}</span>
                <span v-else-if="current.uid" class="dy-author-handle">UID {{ current.uid }}</span>
                <span v-if="current.verify" class="dy-author-verify">
                  <AppIcon name="check" :size="12" />
                  {{ current.verify }}
                </span>
              </div>
            </div>
          </div>

          <div v-if="loading" class="dy-author-loading">
            <AppIcon name="loader" :size="14" class="vbox-video-spin" />
            <span>正在加载完整资料…</span>
          </div>
          <div v-else-if="error" class="dy-author-error" role="alert">
            <span>{{ error }}</span>
            <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retryProfile">重试</button>
          </div>

          <template v-if="current">
            <p v-if="current.signature" class="dy-author-signature">{{ current.signature }}</p>
            <p v-else class="dy-author-signature is-empty">TA 还没有填写简介</p>

            <div class="dy-author-actions">
              <button
                class="vbox-btn"
                :class="following ? 'dy-secondary-btn vbox-btn' : 'dy-primary-btn vbox-btn--primary'"
                type="button"
                :disabled="followBusy"
                :aria-pressed="following"
                @click="onFollow"
              >
                <AppIcon :name="following ? 'userCheck' : 'userPlus'" :size="14" />
                <span>{{ following ? '已关注' : '关注' }}</span>
              </button>
              <button class="dy-secondary-btn vbox-btn" type="button" @click="onMessage">
                <AppIcon name="message" :size="14" />
                <span>私信</span>
              </button>
              <button class="dy-secondary-btn vbox-btn" type="button" @click="openProfile">
                <AppIcon name="link" :size="14" />
                <span>打开抖音主页</span>
              </button>
              <button class="dy-secondary-btn vbox-btn" type="button" @click="copyProfileLink">
                <AppIcon name="copy" :size="14" />
                <span>复制主页链接</span>
              </button>
            </div>

            <section v-if="mix" class="dy-author-mix-card vbox-panel">
              <div class="dy-author-mix-main">
                <span class="dy-author-mix-kicker">合集</span>
                <strong>{{ mix.name || '合集' }}</strong>
                <span v-if="mix.episodeCount > 0" class="dy-author-mix-count">
                  已更新 {{ mix.episodeCount }} 集
                </span>
              </div>
              <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="openMix">
                查看合集
              </button>
            </section>

            <section class="dy-author-works">
              <div class="dy-author-works-head">
                <strong>作品</strong>
                <span v-if="current.awemeCount > 0 || posts.length" class="dy-author-works-meta">
                  <template v-if="current.awemeCount > 0">
                    {{ posts.length }} / {{ formatCount(current.awemeCount) }}
                  </template>
                  <template v-else>{{ posts.length }} 条</template>
                </span>
              </div>

              <div v-if="postsLoading && !posts.length" class="dy-author-works-state">
                <AppIcon name="loader" :size="16" class="vbox-video-spin" />
                <span>正在加载作者作品…</span>
              </div>
              <div v-else-if="postsError && !posts.length" class="dy-author-error" role="alert">
                <span>{{ postsError }}</span>
                <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retryPosts">
                  重试
                </button>
              </div>
              <div v-else-if="!posts.length" class="dy-author-works-state is-empty">
                <AppIcon name="film" :size="22" />
                <span>{{ postsRestricted ? '暂无公开作品，更多内容可能需登录抖音查看' : '这位作者还没有可公开显示的作品' }}</span>
              </div>
              <template v-else>
                <ul class="dy-author-works-grid">
                  <li v-for="(post, index) in posts" :key="post.id">
                    <button
                      class="dy-author-work-card"
                      type="button"
                      :title="post.desc || '播放作品'"
                      :aria-label="`播放作品：${post.desc || '无标题作品'}`"
                      @click="onPostClick(index)"
                    >
                      <div class="dy-author-work-cover">
                        <MediaCover :src="post.cover" :alt="post.desc || '作品封面'" fill />
                        <span class="dy-author-work-shade" aria-hidden="true"></span>
                        <span v-if="post.isImage" class="dy-author-work-badge">图文</span>
                        <span v-else-if="post.durationSec > 0" class="dy-author-work-badge">
                          {{ formatDuration(post.durationSec) }}
                        </span>
                        <span class="dy-author-work-stats">
                          <AppIcon name="heart" :size="12" />
                          {{ formatCount(post.stats.diggCount) }}
                        </span>
                      </div>
                    </button>
                  </li>
                </ul>
                <div v-if="postsError" class="dy-author-error" role="alert">
                  <span>{{ postsError }}</span>
                  <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retryPosts">
                    重试
                  </button>
                </div>
                <p v-if="limitedNote" class="dy-author-works-note">{{ limitedNote }}</p>
                <button
                  v-if="postsHasMore"
                  class="dy-more-btn vbox-btn vbox-btn--sm dy-author-works-more"
                  type="button"
                  :disabled="postsLoadingMore"
                  @click="loadPosts(false)"
                >
                  <AppIcon v-if="postsLoadingMore" name="loader" :size="14" class="vbox-video-spin" />
                  {{ postsLoadingMore ? '加载中…' : '加载更多作品' }}
                </button>
              </template>
            </section>
          </template>

          <div v-else class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="user" :size="24" />
            <strong>暂无作者信息</strong>
          </div>
        </div>
      </ElScrollbar>
    </aside>
  </div>
</template>

<style scoped>
.vbox-video-drawer-backdrop.is-author {
  z-index: 90;
}

.dy-author-sheet {
  z-index: 95;
  width: min(440px, 96vw);
}

.dy-author-body {
  flex: 1;
  min-height: 0;
  margin-top: var(--space-3, 12px);
}

.dy-author-body-inner {
  padding: 0 2px 4px;
}

.dy-author-hero {
  display: flex;
  align-items: center;
  gap: var(--space-3, 12px);
}

.dy-author-avatar {
  flex: none;
  width: 68px;
  height: 68px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
}

.dy-author-avatar :deep(.media-cover) {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
}

.dy-author-identity {
  flex: 1;
  min-width: 0;
}

.dy-author-name {
  margin: 0;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.96);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.01em;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-author-stats-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 10px;
  margin: 5px 0 0;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
  line-height: 1.4;
}

.dy-author-stats-line span {
  white-space: nowrap;
}

.dy-author-stats-line strong {
  color: rgba(255, 255, 255, 0.9);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.dy-author-subline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 4px;
}

.dy-author-handle {
  margin: 0;
  color: rgba(255, 255, 255, 0.44);
  font-size: 12px;
  line-height: 1.4;
}

.dy-author-verify {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 1px 7px;
  border-radius: var(--radius-pill, 999px);
  background: color-mix(in srgb, var(--accent, #8ab4ff) 16%, transparent);
  color: color-mix(in srgb, var(--accent, #8ab4ff) 82%, #fff);
  font-size: 11px;
  line-height: 1.5;
}

.dy-author-loading,
.dy-author-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2, 8px);
  margin-top: var(--space-3, 12px);
  padding: var(--space-2, 8px) var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg, 12px);
  background: rgba(0, 0, 0, 0.22);
  color: rgba(255, 255, 255, 0.56);
  font-size: 12px;
  line-height: 1.5;
}

.dy-author-error {
  color: #ffb4b4;
}

.dy-author-signature {
  margin: var(--space-3, 12px) 0 0;
  color: rgba(255, 255, 255, 0.72);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.dy-author-signature.is-empty {
  color: rgba(255, 255, 255, 0.36);
}

.dy-author-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2, 8px);
  margin-top: var(--space-3, 12px);
}

.dy-author-actions .dy-primary-btn,
.dy-author-actions .dy-secondary-btn {
  width: 100%;
  min-height: 34px;
  padding: 0 var(--space-3, 12px);
  font-size: 12px;
}

.dy-author-mix-card.vbox-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 12px);
  margin-top: var(--space-3, 12px);
  padding: var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg, 12px);
  background: color-mix(in srgb, var(--accent, #8ab4ff) 8%, rgba(255, 255, 255, 0.04));
  box-shadow: none;
  color: inherit;
}

.dy-author-mix-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dy-author-mix-kicker {
  color: color-mix(in srgb, var(--accent, #8ab4ff) 78%, #fff);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.dy-author-mix-main strong {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.92);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-author-mix-count {
  color: rgba(255, 255, 255, 0.48);
  font-size: 11px;
}

.dy-author-works {
  margin-top: var(--space-4, 16px);
}

.dy-author-works-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2, 8px);
  margin-bottom: var(--space-2, 8px);
}

.dy-author-works-head strong {
  color: rgba(255, 255, 255, 0.92);
  font-size: 13px;
  font-weight: 600;
}

.dy-author-works-meta {
  color: rgba(255, 255, 255, 0.42);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dy-author-works-state {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: var(--space-2, 8px);
  min-height: 110px;
  padding: var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg, 12px);
  background: rgba(255, 255, 255, 0.03);
  color: rgba(255, 255, 255, 0.46);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}

.dy-author-works-state.is-empty {
  min-height: 96px;
}

.dy-author-works-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dy-author-works-grid > li {
  min-width: 0;
}

.dy-author-work-card {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.dy-author-work-card:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent, #8ab4ff) 80%, #fff);
  outline-offset: 2px;
}

.dy-author-work-cover {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  transition:
    border-color 0.16s ease,
    transform 0.16s ease;
}

.dy-author-work-card:hover .dy-author-work-cover {
  border-color: rgba(255, 255, 255, 0.24);
  transform: translateY(-1px);
}

.dy-author-work-cover :deep(.media-cover) {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.dy-author-work-cover :deep(.media-cover-img) {
  object-fit: cover;
}

.dy-author-work-cover :deep(.media-cover-fallback) {
  background: rgba(255, 255, 255, 0.05);
  color: rgba(255, 255, 255, 0.36);
}

.dy-author-work-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0) 48%, rgba(0, 0, 0, 0.62) 100%);
  pointer-events: none;
}

.dy-author-work-badge {
  position: absolute;
  top: 5px;
  right: 5px;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(8, 12, 18, 0.62);
  color: rgba(255, 255, 255, 0.9);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.dy-author-work-stats {
  position: absolute;
  right: 5px;
  bottom: 5px;
  left: 5px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.9);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  text-overflow: ellipsis;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  white-space: nowrap;
}

.dy-author-works-note {
  margin: var(--space-2, 8px) 0 0;
  color: rgba(255, 255, 255, 0.42);
  font-size: 11px;
  line-height: 1.6;
}

.dy-author-works-more {
  display: flex;
  gap: 6px;
  width: fit-content;
  margin-inline: auto;
}
</style>
