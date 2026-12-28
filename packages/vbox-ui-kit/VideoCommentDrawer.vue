<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared right-side comments + danmaku drawer for VBox video plugins.
// Visual styles come from the VBox UI Kit (.vbox-video-* classes); data access
// and write actions are injected by each plugin through callbacks.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { VideoComment, VideoCommentPage } from './types'

const props = withDefaults(
  defineProps<{
    open: boolean
    context?: string
    loggedIn?: boolean
    commentsRequireLogin?: boolean
    resetKey?: string
    currentTimeSec?: number
    loadComments?: ((cursor: string | null) => Promise<VideoCommentPage>) | null
    submitComment?: ((text: string) => Promise<VideoComment | null | void>) | null
    toggleCommentLike?: ((comment: VideoComment, nextLiked: boolean) => Promise<void>) | null
    toggleFollow?: ((userId: string, nextFollowed: boolean) => Promise<void>) | null
    loadFollowedIds?: (() => Promise<string[]>) | null
    submitDanmaku?: ((text: string, offsetMs: number) => Promise<void>) | null
    formatCreatedAt?: ((comment: VideoComment) => string) | null
    formatError?: ((error: unknown, fallback: string) => string) | null
    emptyText?: string
    loginHint?: string
    ariaLabel?: string
  }>(),
  {
    context: '',
    loggedIn: false,
    commentsRequireLogin: true,
    resetKey: '',
    currentTimeSec: 0,
    loadComments: null,
    submitComment: null,
    toggleCommentLike: null,
    toggleFollow: null,
    loadFollowedIds: null,
    submitDanmaku: null,
    formatCreatedAt: null,
    formatError: null,
    emptyText: '还没有评论，来抢一个沙发吧',
    loginHint: '登录后即可查看评论、点赞和发表评论。',
    ariaLabel: '评论与弹幕',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'need-login'): void
  (e: 'comment-sent'): void
  (e: 'danmaku-sent', payload: { text: string; offsetMs: number }): void
}>()

const tab = ref<'comments' | 'danmaku'>('comments')
const comments = ref<VideoComment[]>([])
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

const canViewComments = computed(() => !props.commentsRequireLogin || props.loggedIn)

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failures must never break the drawer.
  }
}

function formatTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '刚刚'
  const date = new Date(timestamp)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

function createdAtLabel(comment: VideoComment): string {
  if (props.formatCreatedAt) {
    const label = props.formatCreatedAt(comment)
    if (label) return label
  }
  if (comment.createdAtText) return comment.createdAtText
  if (typeof comment.createdAt === 'number' && comment.createdAt > 0) {
    return formatTimestamp(comment.createdAt)
  }
  return '刚刚'
}

function formatError(failure: unknown, fallback: string): string {
  if (props.formatError) {
    const text = props.formatError(failure, fallback)
    if (text) return text
  }
  if (failure instanceof Error && failure.message) return failure.message
  const record = failure as { message?: unknown } | null
  if (record && typeof record.message === 'string' && record.message) return record.message
  return fallback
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
  const loader = props.loadComments
  if (!loader || !props.resetKey) return
  if (!canViewComments.value) {
    resetComments()
    loaded.value = true
    return
  }
  if (!reset && (loading.value || loadingMore.value || !cursor.value)) return
  const currentToken = reset ? ++token : token
  const cursorValue = reset ? null : cursor.value
  if (reset) {
    resetComments()
    token = currentToken
    loading.value = true
  } else {
    loadingMore.value = true
    error.value = ''
  }
  const resetKey = props.resetKey
  try {
    const page = await loader(cursorValue)
    if (disposed || currentToken !== token || resetKey !== props.resetKey) return
    if (reset) {
      comments.value = page.items
    } else {
      const seen = new Set(comments.value.map((item) => item.id))
      for (const item of page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        comments.value.push(item)
      }
    }
    cursor.value = page.nextCursor
    loaded.value = true
  } catch (failure) {
    if (disposed || currentToken !== token) return
    error.value = formatError(failure, '加载评论失败，请稍后重试')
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
  if (!props.open || tab.value !== 'comments' || !canViewComments.value) return
  if (loading.value || loadingMore.value || !cursor.value || error.value) return
  const wrap = commentScrollRef.value?.wrapRef
  if (!wrap) return
  const nearBottom = wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 80
  const notScrollable = wrap.scrollHeight <= wrap.clientHeight + 24
  if (nearBottom || notScrollable) void loadPage(false)
}

async function submitComment(): Promise<void> {
  if (publishing.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const text = commentText.value.trim()
  if (!text) {
    toast('评论内容不能为空', 'warning')
    return
  }
  if (Array.from(text).length > 500) {
    toast('评论最多 500 字', 'warning')
    return
  }
  const submitter = props.submitComment
  if (!submitter) {
    toast('当前版本暂不支持发表评论', 'info')
    return
  }
  publishing.value = true
  try {
    const posted = await submitter(text)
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
    toast('评论已发送', 'success')
  } catch (failure) {
    if (!disposed) {
      toast(`评论发送失败：${formatError(failure, '请稍后再试')}`, 'error')
    }
  } finally {
    if (!disposed) publishing.value = false
  }
}

async function toggleCommentLike(comment: VideoComment): Promise<void> {
  if (busyLikeId.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const nextLiked = !likedIds.value.has(comment.id)
  const toggler = props.toggleCommentLike
  if (!toggler) {
    toast('当前版本暂不支持评论点赞', 'info')
    return
  }
  busyLikeId.value = comment.id
  try {
    await toggler(comment, nextLiked)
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
      toast(`评论点赞失败：${formatError(failure, '请稍后再试')}`, 'error')
    }
  } finally {
    if (!disposed) busyLikeId.value = ''
  }
}

async function submitDanmaku(): Promise<void> {
  if (danmakuBusy.value) return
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
  const offsetMs = Math.max(0, Math.floor((Number(props.currentTimeSec) || 0) * 1000))
  const submitter = props.submitDanmaku
  if (!submitter) {
    danmakuError.value = '当前版本暂不支持发送弹幕'
    return
  }
  danmakuBusy.value = true
  danmakuError.value = ''
  try {
    await submitter(text, offsetMs)
    if (disposed) return
    danmakuText.value = ''
    emit('danmaku-sent', { text, offsetMs })
    toast('弹幕已发送', 'success')
  } catch (failure) {
    if (disposed) return
    const record = failure as { cooldownMs?: unknown } | null
    if (record && typeof record.cooldownMs === 'number' && record.cooldownMs > 0) {
      danmakuError.value = `发送过于频繁，请 ${Math.max(1, Math.round(record.cooldownMs / 1000))} 秒后再试`
    } else {
      danmakuError.value = formatError(failure, '发送弹幕失败，请稍后重试')
    }
  } finally {
    if (!disposed) danmakuBusy.value = false
  }
}

async function toggleFriendFollow(comment: VideoComment): Promise<void> {
  const userId = comment.authorId || ''
  if (!userId || followBusyId.value) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  const toggler = props.toggleFollow
  if (!toggler) {
    toast('当前版本暂不支持关注操作', 'info')
    return
  }
  const next = !followedIds.value.has(userId)
  followBusyId.value = userId
  try {
    await toggler(userId, next)
    if (disposed) return
    const ids = new Set(followedIds.value)
    if (next) ids.add(userId)
    else ids.delete(userId)
    followedIds.value = ids
    toast(next ? '已关注该作者' : '已取消关注', 'success')
  } catch (failure) {
    if (!disposed) {
      toast(`关注操作失败：${formatError(failure, '请稍后再试')}`, 'error')
    }
  } finally {
    if (!disposed) followBusyId.value = ''
  }
}

async function loadFollowCache(): Promise<void> {
  const loader = props.loadFollowedIds
  if (!loader) {
    followedIds.value = new Set()
    return
  }
  try {
    const ids = await loader()
    if (!disposed) followedIds.value = new Set(ids)
  } catch {
    // Local follow cache failure only affects button labels.
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => [props.open, props.loggedIn, props.resetKey, props.commentsRequireLogin] as const,
  ([open]) => {
    if (!open) return
    void nextTick(() => {
      tab.value = 'comments'
      danmakuError.value = ''
      void loadFollowCache()
      if (canViewComments.value && props.resetKey) void loadPage(true)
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
  { immediate: true },
)

onBeforeUnmount(() => {
  disposed = true
  token += 1
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Transition name="vbox-video-drawer-fade">
    <div v-if="open" class="vbox-video-drawer-backdrop" @click="emit('close')"></div>
  </Transition>
  <Transition name="vbox-video-drawer-slide">
    <aside v-if="open" class="vbox-video-drawer" role="dialog" aria-modal="true" :aria-label="ariaLabel">
      <header class="vbox-video-drawer-head">
        <div class="vbox-video-drawer-tabs">
          <button
            type="button"
            class="vbox-video-drawer-tab"
            :class="{ 'is-active': tab === 'comments' }"
            @click="tab = 'comments'"
          >
            <AppIcon name="message" :size="15" />
            <span>评论</span>
          </button>
          <button
            type="button"
            class="vbox-video-drawer-tab"
            :class="{ 'is-active': tab === 'danmaku' }"
            @click="tab = 'danmaku'"
          >
            <AppIcon name="sparkles" :size="15" />
            <span>弹幕</span>
          </button>
        </div>
        <button type="button" class="vbox-video-icon-btn" aria-label="关闭评论" @click="emit('close')">
          <AppIcon name="close" :size="16" />
        </button>
      </header>
      <p class="vbox-video-drawer-context">{{ context }}</p>

      <template v-if="tab === 'comments'">
        <div v-if="!canViewComments" class="vbox-video-drawer-login">
          <p>{{ loginHint }}</p>
          <button type="button" class="vbox-video-primary-btn" @click="emit('need-login')">
            <AppIcon name="user" :size="15" />
            <span>去登录</span>
          </button>
        </div>
        <template v-else>
          <ElScrollbar
            ref="commentScrollRef"
            class="vbox-video-comment-scroll"
            @scroll="maybeAutoLoadMore"
          >
            <div class="vbox-video-comment-scroll-inner">
              <div v-if="loading" class="vbox-video-panel-loading">
                <AppIcon name="loader" :size="16" class="vbox-video-spin" />
                <span>正在加载评论…</span>
              </div>
              <div v-else-if="error && !comments.length" class="vbox-video-panel-empty">
                <p>{{ error }}</p>
                <button type="button" class="vbox-video-text-btn" @click="loadPage(true)">重试</button>
              </div>
              <div v-else-if="loaded && !comments.length" class="vbox-video-panel-empty">
                {{ emptyText }}
              </div>
              <ul v-else class="vbox-video-comment-list">
                <li v-for="comment in comments" :key="comment.id" class="vbox-video-comment-item">
                  <div class="vbox-video-comment-avatar">
                    <MediaCover :src="comment.avatarUrl" :alt="`${comment.author} 头像`" ratio="1 / 1" icon="user" />
                  </div>
                  <div class="vbox-video-comment-body">
                    <div class="vbox-video-comment-meta">
                      <strong>{{ comment.author }}</strong>
                      <span>{{ createdAtLabel(comment) }}</span>
                      <button
                        v-if="comment.authorId"
                        type="button"
                        class="vbox-video-comment-follow"
                        :class="{ 'is-active': followedIds.has(comment.authorId) }"
                        :disabled="followBusyId === comment.authorId"
                        @click="toggleFriendFollow(comment)"
                      >
                        {{ followedIds.has(comment.authorId) ? '已关注' : '+ 关注' }}
                      </button>
                    </div>
                    <p class="vbox-video-comment-text">{{ comment.text }}</p>
                    <button
                      type="button"
                      class="vbox-video-comment-like"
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
              <div v-if="loadingMore" class="vbox-video-panel-loading">
                <AppIcon name="loader" :size="16" class="vbox-video-spin" />
                <span>正在加载更多评论…</span>
              </div>
              <p v-else-if="error && comments.length" class="vbox-video-inline-error">{{ error }}</p>
              <button
                v-if="error && cursor && comments.length"
                type="button"
                class="vbox-video-more-btn"
                :disabled="loadingMore"
                @click="loadPage(false)"
              >
                {{ loadingMore ? '加载中…' : '重试加载更多评论' }}
              </button>
            </div>
          </ElScrollbar>
          <form class="vbox-video-comment-form" @submit.prevent="submitComment">
            <textarea
              v-model="commentText"
              rows="1"
              maxlength="500"
              placeholder="说说你对这一集的看法吧"
              aria-label="评论内容"
              @keydown.enter.exact.prevent="submitComment"
            ></textarea>
            <span class="vbox-video-comment-count">{{ Array.from(commentText).length }}/500</span>
            <button type="submit" class="vbox-video-primary-btn" :disabled="publishing">
              <AppIcon name="send" :size="14" />
              <span>{{ publishing ? '发送中…' : '发送评论' }}</span>
            </button>
          </form>
        </template>
      </template>

      <template v-else>
        <div v-if="!loggedIn" class="vbox-video-drawer-login">
          <p>登录后即可发送弹幕，弹幕会出现在当前点赞作品上。</p>
          <button type="button" class="vbox-video-primary-btn" @click="emit('need-login')">
            <AppIcon name="user" :size="15" />
            <span>去登录</span>
          </button>
        </div>
        <form v-else class="vbox-video-danmaku-form" @submit.prevent="submitDanmaku">
          <label for="vbox-video-danmaku-input">发送弹幕（最多 50 字）</label>
          <div class="vbox-video-danmaku-row">
            <input
              id="vbox-video-danmaku-input"
              v-model="danmakuText"
              type="text"
              maxlength="50"
              placeholder="发一条弹幕吧…"
              autocomplete="off"
            />
            <button type="submit" class="vbox-video-primary-btn" :disabled="danmakuBusy">
              <AppIcon name="send" :size="14" />
              <span>{{ danmakuBusy ? '发送中…' : '发送' }}</span>
            </button>
          </div>
          <p class="vbox-video-danmaku-hint">
            发送位置：{{ Math.floor(currentTimeSec) }} 秒 · {{ Array.from(danmakuText).length }}/50
          </p>
          <p v-if="danmakuError" class="vbox-video-inline-error" role="alert">{{ danmakuError }}</p>
        </form>
      </template>
    </aside>
  </Transition>
</template>
