<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Right-side episode comments and danmaku composer for the immersive player.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { CommentItem } from '../api/types'
import { formatTime } from '../format'
import { isAuthExpiredError } from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { likeComment, loadComments, publishComment } from '../services/comments'
import { sendDanmaku } from '../services/danmaku'
import { loadFollowedUserIds, setUserFollowed } from '../services/follow'
import type { HttpFn } from '../protocol/types'

const props = defineProps<{
  open: boolean
  http: HttpFn | null
  loggedIn: boolean
  seriesId: string
  episodeId: string
  episodeTitle?: string
  episodeNumber?: number
  currentTimeSec: number
  durationMs: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'need-login'): void
  (e: 'danmaku-sent', payload: { text: string; offsetMs: number }): void
  (e: 'comment-sent'): void
}>()

const tab = ref<'comments' | 'danmaku'>('comments')
const comments = ref<CommentItem[]>([])
const cursor = ref<string | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const loaded = ref(false)
const error = ref('')
const commentText = ref('')
const publishing = ref(false)
const likedIds = ref<Set<string>>(new Set())
const busyLikeId = ref('')
const danmakuText = ref('')
const danmakuBusy = ref(false)
const danmakuError = ref('')
const followedIds = ref<Set<string>>(new Set())
const followBusyId = ref('')
const commentScrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)

let disposed = false
let token = 0

const title = computed(() => {
  const number = props.episodeNumber || 0
  return number > 0 ? `第 ${number} 集` : '当前分集'
})

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failures must never break the drawer.
  }
}

function resetComments(): void {
  token += 1
  comments.value = []
  cursor.value = null
  loading.value = false
  loadingMore.value = false
  loaded.value = false
  error.value = ''
  likedIds.value = new Set()
  busyLikeId.value = ''
}

async function loadPage(reset: boolean): Promise<void> {
  const client = props.http
  if (!client || !props.seriesId || !props.episodeId) return
  if (!props.loggedIn) {
    resetComments()
    loaded.value = true
    return
  }
  if (!reset && (loading.value || loadingMore.value || !cursor.value)) return
  const currentToken = reset ? ++token : token
  const cursorValue = reset ? '' : cursor.value || ''
  if (reset) {
    resetComments()
    token = currentToken
    loading.value = true
  } else {
    loadingMore.value = true
    error.value = ''
  }
  const episodeId = props.episodeId
  try {
    const page = await loadComments(client, props.seriesId, episodeId, cursorValue, Date.now())
    if (disposed || currentToken !== token || episodeId !== props.episodeId) return
    if (reset) {
      comments.value = page.comments
    } else {
      const seen = new Set(comments.value.map((item) => item.id))
      for (const item of page.comments) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        comments.value.push(item)
      }
    }
    cursor.value = page.nextCursor
    loaded.value = true
  } catch (failure) {
    if (disposed || currentToken !== token) return
    error.value = isAuthExpiredError(failure)
      ? '登录状态已失效，请重新登录'
      : friendlyServiceError(failure, '加载评论失败，请稍后重试')
    loaded.value = true
  } finally {
    if (!disposed && currentToken === token) {
      if (reset) loading.value = false
      else loadingMore.value = false
      void nextTick(() => maybeAutoLoadMore())
    }
  }
}

function maybeAutoLoadMore(): void {
  if (!props.open || tab.value !== 'comments' || !props.loggedIn) return
  if (loading.value || loadingMore.value || !cursor.value || error.value) return
  if (error.value) return
  const wrap = commentScrollRef.value?.wrapRef
  if (!wrap) return
  const nearBottom = wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 80
  const notScrollable = wrap.scrollHeight <= wrap.clientHeight + 24
  if (nearBottom || notScrollable) void loadPage(false)
}

async function submitComment(): Promise<void> {
  const client = props.http
  if (!client || publishing.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const text = commentText.value.trim()
  if (!text) {
    toast('请输入评论内容', 'warning')
    return
  }
  if (Array.from(text).length > 500) {
    toast('评论最多 500 字', 'warning')
    return
  }
  publishing.value = true
  try {
    const posted = await publishComment(
      client,
      { kind: 'comments', seriesId: props.seriesId, videoId: props.episodeId, text },
      Date.now(),
    )
    if (disposed) return
    commentText.value = ''
    if (posted) {
      if (!comments.value.some((item) => item.id === posted.id)) {
        comments.value = [posted, ...comments.value]
      }
      loaded.value = true
    } else {
      await loadPage(true)
    }
    emit('comment-sent')
    toast('评论已发布', 'success')
  } catch (failure) {
    if (!disposed) {
      toast(
        `发布评论失败：${
          isAuthExpiredError(failure) ? '登录状态已失效，请重新登录' : friendlyServiceError(failure, '请稍后重试')
        }`,
        'error',
      )
    }
  } finally {
    if (!disposed) publishing.value = false
  }
}

async function toggleCommentLike(comment: CommentItem): Promise<void> {
  const client = props.http
  if (!client || busyLikeId.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const likedNow = likedIds.value.has(comment.id)
  const nextLiked = !likedNow
  busyLikeId.value = comment.id
  try {
    await likeComment(
      client,
      { kind: 'comments', commentId: comment.id, videoId: props.episodeId, liked: nextLiked },
      Date.now(),
    )
    if (disposed) return
    const next = new Set(likedIds.value)
    if (nextLiked) next.add(comment.id)
    else next.delete(comment.id)
    likedIds.value = next
    comments.value = comments.value.map((item) =>
      item.id === comment.id
        ? { ...item, likes: Math.max(0, item.likes + (nextLiked ? 1 : -1)) }
        : item,
    )
  } catch (failure) {
    if (!disposed) {
      toast(
        `评论点赞失败：${
          isAuthExpiredError(failure) ? '登录状态已失效，请重新登录' : friendlyServiceError(failure, '请稍后重试')
        }`,
        'error',
      )
    }
  } finally {
    if (!disposed) busyLikeId.value = ''
  }
}

async function submitDanmaku(): Promise<void> {
  const client = props.http
  if (!client || danmakuBusy.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const text = danmakuText.value.trim()
  if (!text) {
    danmakuError.value = '请输入弹幕内容'
    return
  }
  if (Array.from(text).length > 50) {
    danmakuError.value = '弹幕最多 50 字'
    return
  }
  const now = Date.now()
  const offsetMs = Math.max(0, Math.floor(props.currentTimeSec * 1000))
  danmakuBusy.value = true
  danmakuError.value = ''
  try {
    await sendDanmaku(
      client,
      {
        kind: 'danmaku',
        seriesId: props.seriesId,
        videoId: props.episodeId,
        text,
        offsetMs,
        durationMs: Math.max(0, Math.floor(props.durationMs || 0)),
      },
      now,
    )
    if (disposed) return
    danmakuText.value = ''
    emit('danmaku-sent', { text, offsetMs })
    toast('弹幕已发送', 'success')
  } catch (failure) {
    if (disposed) return
    const record = failure as { cooldownMs?: unknown }
    if (typeof record.cooldownMs === 'number' && record.cooldownMs > 0) {
      danmakuError.value = `发送过于频繁，请 ${Math.max(1, Math.round(record.cooldownMs / 1000))} 秒后再试`
    } else if (isAuthExpiredError(failure)) {
      danmakuError.value = '登录状态已失效，请重新登录'
    } else {
      danmakuError.value = friendlyServiceError(failure, '发送弹幕失败，请稍后重试')
    }
  } finally {
    if (!disposed) danmakuBusy.value = false
  }
}

async function toggleFriendFollow(comment: CommentItem): Promise<void> {
  const client = props.http
  const userId = comment.authorId || ''
  if (!client || !userId || followBusyId.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const next = !followedIds.value.has(userId)
  followBusyId.value = userId
  try {
    await setUserFollowed(client, userId, next, Date.now())
    if (disposed) return
    const ids = new Set(followedIds.value)
    if (next) ids.add(userId)
    else ids.delete(userId)
    followedIds.value = ids
    toast(next ? '已关注创作者' : '已取消关注', 'success')
  } catch (failure) {
    if (!disposed) {
      toast(
        `关注操作失败：${
          isAuthExpiredError(failure) ? '登录状态已失效，请重新登录' : friendlyServiceError(failure, '请稍后重试')
        }`,
        'error',
      )
    }
  } finally {
    if (!disposed) followBusyId.value = ''
  }
}

async function loadFollowCache(): Promise<void> {
  try {
    const ids = await loadFollowedUserIds()
    if (!disposed) followedIds.value = ids
  } catch {
    // Local follow cache failure only affects button labels.
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => [props.open, props.loggedIn, props.seriesId, props.episodeId] as const,
  ([open, loggedIn, , episodeId]) => {
    if (!open) return
    void nextTick(() => {
      tab.value = 'comments'
      danmakuError.value = ''
      void loadFollowCache()
      if (loggedIn && episodeId) void loadPage(true)
      else resetComments()
    })
  },
  { immediate: true },
)

watch(
  () => props.open,
  (open) => {
    if (typeof window === 'undefined') return
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
)

onBeforeUnmount(() => {
  disposed = true
  token += 1
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Transition name="hg-drawer-fade">
    <div v-if="open" class="hg-drawer-backdrop" @click="emit('close')"></div>
  </Transition>
  <Transition name="hg-drawer-slide">
    <aside v-if="open" class="hg-comment-drawer" role="dialog" aria-modal="true" aria-label="评论与弹幕">
      <header class="hg-drawer-head">
        <div class="hg-drawer-tabs">
          <button
            type="button"
            class="hg-drawer-tab"
            :class="{ 'is-active': tab === 'comments' }"
            @click="tab = 'comments'"
          >
            <AppIcon name="message" :size="15" />
            <span>评论</span>
          </button>
          <button
            type="button"
            class="hg-drawer-tab"
            :class="{ 'is-active': tab === 'danmaku' }"
            @click="tab = 'danmaku'"
          >
            <AppIcon name="sparkles" :size="15" />
            <span>弹幕</span>
          </button>
        </div>
        <button type="button" class="hg-icon-btn" aria-label="关闭评论" @click="emit('close')">
          <AppIcon name="close" :size="16" />
        </button>
      </header>
      <p class="hg-drawer-context">
        {{ title }}
        <template v-if="episodeTitle"> · {{ episodeTitle }}</template>
      </p>

      <template v-if="tab === 'comments'">
        <div v-if="!loggedIn" class="hg-drawer-login">
          <p>登录后即可查看评论、点赞和发表评论。</p>
          <button type="button" class="hg-primary-btn" @click="emit('need-login')">
            <AppIcon name="user" :size="15" />
            <span>去登录</span>
          </button>
        </div>
        <template v-else>
          <ElScrollbar
            ref="commentScrollRef"
            class="hg-comment-scroll"
            @scroll="maybeAutoLoadMore"
          >
            <div class="hg-comment-scroll-inner">
              <div v-if="loading" class="hg-panel-loading">
                <AppIcon name="loader" :size="16" class="hg-spin" />
                <span>正在加载评论…</span>
              </div>
              <div v-else-if="error && !comments.length" class="hg-panel-empty">
                <p>{{ error }}</p>
                <button type="button" class="hg-text-btn" @click="loadPage(true)">重试</button>
              </div>
              <div v-else-if="loaded && !comments.length" class="hg-panel-empty">
                还没有评论，来发第一条吧
              </div>
              <ul v-else class="hg-comment-list">
                <li v-for="comment in comments" :key="comment.id" class="hg-comment-item">
                  <div class="hg-comment-avatar">
                    <MediaCover :src="comment.avatarUrl" :alt="`${comment.author} 头像`" ratio="1 / 1" icon="user" />
                  </div>
                  <div class="hg-comment-body">
                    <div class="hg-comment-meta">
                      <strong>{{ comment.author }}</strong>
                      <span>{{ comment.createdAt ? formatTime(comment.createdAt) : '刚刚' }}</span>
                      <button
                        v-if="comment.authorId"
                        type="button"
                        class="hg-comment-follow"
                        :class="{ 'is-active': followedIds.has(comment.authorId) }"
                        :disabled="followBusyId === comment.authorId"
                        @click="toggleFriendFollow(comment)"
                      >
                        {{ followedIds.has(comment.authorId) ? '已关注' : '+ 关注' }}
                      </button>
                    </div>
                    <p class="hg-comment-text">{{ comment.text }}</p>
                    <button
                      type="button"
                      class="hg-comment-like"
                      :class="{ 'is-active': likedIds.has(comment.id) }"
                      :disabled="busyLikeId === comment.id"
                      @click="toggleCommentLike(comment)"
                    >
                      <AppIcon name="heart" :size="13" />
                      <span>{{ comment.likes }}</span>
                    </button>
                  </div>
                </li>
              </ul>
              <div v-if="loadingMore" class="hg-panel-loading">
                <AppIcon name="loader" :size="16" class="hg-spin" />
                <span>正在加载更多评论…</span>
              </div>
              <p v-else-if="error && comments.length" class="hg-inline-error">{{ error }}</p>
              <button
                v-if="error && cursor && comments.length"
                type="button"
                class="hg-more-btn"
                :disabled="loadingMore"
                @click="loadPage(false)"
              >
                {{ loadingMore ? '加载中…' : '重试加载更多评论' }}
              </button>
            </div>
          </ElScrollbar>
          <form class="hg-comment-form" @submit.prevent="submitComment">
            <textarea
              v-model="commentText"
              rows="1"
              maxlength="500"
              placeholder="说说你对这一集的看法…"
              aria-label="评论内容"
              @keydown.enter.exact.prevent="submitComment"
            ></textarea>
            <span class="hg-comment-count">{{ Array.from(commentText).length }}/500</span>
            <button type="submit" class="hg-primary-btn" :disabled="publishing">
              <AppIcon name="send" :size="14" />
              <span>{{ publishing ? '发布中…' : '发布评论' }}</span>
            </button>
          </form>
        </template>
      </template>

      <template v-else>
        <div class="hg-drawer-login" v-if="!loggedIn">
          <p>登录后即可发送弹幕，弹幕会叠加在当前播放画面上。</p>
          <button type="button" class="hg-primary-btn" @click="emit('need-login')">
            <AppIcon name="user" :size="15" />
            <span>去登录</span>
          </button>
        </div>
        <form v-else class="hg-danmaku-form" @submit.prevent="submitDanmaku">
          <label for="hg-danmaku-input">发送弹幕（最多 50 字）</label>
          <div class="hg-danmaku-row">
            <input
              id="hg-danmaku-input"
              v-model="danmakuText"
              type="text"
              maxlength="50"
              placeholder="发一条弹幕吧…"
              autocomplete="off"
            />
            <button type="submit" class="hg-primary-btn" :disabled="danmakuBusy">
              <AppIcon name="send" :size="14" />
              <span>{{ danmakuBusy ? '发送中…' : '发送' }}</span>
            </button>
          </div>
          <p class="hg-danmaku-hint">
            发送位置：{{ Math.floor(currentTimeSec) }} 秒 · {{ Array.from(danmakuText).length }}/50
          </p>
          <p v-if="danmakuError" class="hg-inline-error" role="alert">{{ danmakuError }}</p>
        </form>
      </template>
    </aside>
  </Transition>
</template>

<style scoped>
.hg-comment-follow {
  flex: none;
  margin-right: auto;
  height: 20px;
  padding: 0 var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.76);
  font-size: calc(var(--fs-meta) * 0.85);
  line-height: 1;
  cursor: pointer;
}

.hg-comment-follow.is-active {
  border-color: rgba(255, 255, 255, 0.08);
  background: transparent;
  color: rgba(255, 255, 255, 0.46);
}

.hg-comment-follow:disabled {
  opacity: 0.6;
}
</style>
