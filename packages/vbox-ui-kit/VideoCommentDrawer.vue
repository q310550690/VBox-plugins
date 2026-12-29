<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared right-side comments + danmaku drawer for VBox video plugins.
// Visual styles come from the VBox UI Kit (.vbox-video-* classes); data access
// and write actions are injected by each plugin through callbacks.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import { VIDEO_EMOJI_OPTIONS } from './emoji'
import type { VideoComment, VideoCommentPage, VideoDanmaku, VideoDanmakuPage } from './types'

const props = withDefaults(
  defineProps<{
    open: boolean
    context?: string
    loggedIn?: boolean
    commentsRequireLogin?: boolean
    resetKey?: string
    currentTimeSec?: number
    loadComments?: ((cursor: string | null) => Promise<VideoCommentPage>) | null
    loadDanmaku?: ((cursor: string | null) => Promise<VideoDanmakuPage>) | null
    submitComment?: ((text: string) => Promise<VideoComment | null | void>) | null
    loadReplies?: ((comment: VideoComment, cursor: string | null) => Promise<VideoCommentPage>) | null
    submitReply?: ((
      comment: VideoComment,
      text: string,
      replyTo?: VideoComment,
    ) => Promise<VideoComment | null | void>) | null
    toggleCommentLike?: ((comment: VideoComment, nextLiked: boolean) => Promise<void>) | null
    toggleFollow?: ((userId: string, nextFollowed: boolean) => Promise<void>) | null
    loadFollowedIds?: (() => Promise<string[]>) | null
    submitDanmaku?: ((text: string, offsetMs: number) => Promise<void>) | null
    formatCreatedAt?: ((comment: VideoComment) => string) | null
    formatError?: ((error: unknown, fallback: string) => string) | null
    emptyText?: string
    emptyDanmakuText?: string
    loginHint?: string
    ariaLabel?: string
    /** 头像防盗链图床的请求头（透传给 MediaCover） */
    mediaReferer?: string
    mediaUserAgent?: string
  }>(),
  {
    context: '',
    loggedIn: false,
    commentsRequireLogin: true,
    resetKey: '',
    currentTimeSec: 0,
    loadComments: null,
    loadDanmaku: null,
    submitComment: null,
    loadReplies: null,
    submitReply: null,
    toggleCommentLike: null,
    toggleFollow: null,
    loadFollowedIds: null,
    submitDanmaku: null,
    formatCreatedAt: null,
    formatError: null,
    emptyText: '还没有评论，来抢一个沙发吧',
    emptyDanmakuText: '还没有弹幕，快来发一条吧',
    loginHint: '登录后即可查看评论、点赞和发表评论。',
    ariaLabel: '评论与弹幕',
    mediaReferer: '',
    mediaUserAgent: '',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'need-login'): void
  (e: 'comment-sent'): void
  (e: 'reply-sent', comment: VideoComment): void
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
const repliesByParent = ref<Record<string, VideoComment[]>>({})
const replyCursors = ref<Record<string, string | null>>({})
const repliesOpen = ref<Set<string>>(new Set())
const repliesLoading = ref<Set<string>>(new Set())
const repliesLoadingMore = ref<Set<string>>(new Set())
const repliesErrors = ref<Record<string, string>>({})
const replyTarget = ref<{ parent: VideoComment; to?: VideoComment } | null>(null)
let replyToken = 0
const danmakuItems = ref<VideoDanmaku[]>([])
const danmakuCursor = ref<string | null>(null)
const danmakuListLoading = ref(false)
const danmakuListLoadingMore = ref(false)
const danmakuListLoaded = ref(false)
const danmakuListError = ref('')
const danmakuText = ref('')
const danmakuBusy = ref(false)
const danmakuError = ref('')
const followedIds = ref<Set<string>>(new Set())
const followBusyId = ref('')
const commentScrollRef = ref<{ wrapRef?: HTMLElement } | null>(null)
const commentInputRef = ref<HTMLTextAreaElement | null>(null)
const danmakuInputRef = ref<HTMLInputElement | null>(null)
const emojiTarget = ref<'comment' | 'danmaku' | null>(null)

let disposed = false
let token = 0
let danmakuListToken = 0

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
  replyToken += 1
  comments.value = []
  cursor.value = null
  loading.value = false
  loadingMore.value = false
  loaded.value = false
  error.value = ''
  likedIds.value = new Set()
  busyLikeId.value = ''
  repliesByParent.value = {}
  replyCursors.value = {}
  repliesOpen.value = new Set()
  repliesLoading.value = new Set()
  repliesLoadingMore.value = new Set()
  repliesErrors.value = {}
  replyTarget.value = null
}

function setSetValue(target: typeof repliesOpen, key: string, active: boolean): void {
  const next = new Set(target.value)
  if (active) next.add(key)
  else next.delete(key)
  target.value = next
}

function repliesCount(comment: VideoComment): number {
  const loaded = repliesByParent.value[comment.id]?.length || 0
  return Math.max(Number(comment.replyCount) || 0, loaded)
}

function isRepliesOpen(comment: VideoComment): boolean {
  return repliesOpen.value.has(comment.id)
}

async function loadRepliesFor(comment: VideoComment, reset: boolean): Promise<void> {
  const loader = props.loadReplies
  if (!loader) return
  const key = comment.id
  if (reset) {
    if (repliesLoading.value.has(key)) return
    setSetValue(repliesOpen, key, true)
    setSetValue(repliesLoading, key, true)
  } else {
    const cursor = replyCursors.value[key] || null
    if (!cursor || repliesLoadingMore.value.has(key) || repliesLoading.value.has(key)) return
    setSetValue(repliesLoadingMore, key, true)
  }
  const errors = { ...repliesErrors.value }
  delete errors[key]
  repliesErrors.value = errors
  const currentToken = replyToken
  const currentResetKey = props.resetKey
  try {
    const page = await loader(comment, reset ? null : replyCursors.value[key] || null)
    if (disposed || currentToken !== replyToken || currentResetKey !== props.resetKey) return
    const existing = reset ? [] : repliesByParent.value[key] || []
    const seen = new Set(existing.map((item) => item.id))
    const merged = existing.slice()
    for (const item of page.items || []) {
      if (!item || seen.has(item.id)) continue
      seen.add(item.id)
      merged.push(item.parentId ? item : { ...item, parentId: key })
    }
    repliesByParent.value = { ...repliesByParent.value, [key]: merged }
    replyCursors.value = { ...replyCursors.value, [key]: page.nextCursor || null }
    if (comment.replyCount === undefined || comment.replyCount < merged.length) {
      comments.value = comments.value.map((item) =>
        item.id === key ? { ...item, replyCount: Math.max(item.replyCount || 0, merged.length) } : item,
      )
    }
  } catch (failure) {
    if (disposed || currentToken !== replyToken) return
    repliesErrors.value = {
      ...repliesErrors.value,
      [key]: formatError(failure, '加载回复失败，请稍后重试'),
    }
  } finally {
    if (!disposed) {
      setSetValue(repliesLoading, key, false)
      setSetValue(repliesLoadingMore, key, false)
    }
  }
}

function toggleReplies(comment: VideoComment): void {
  if (repliesOpen.value.has(comment.id)) {
    setSetValue(repliesOpen, comment.id, false)
    return
  }
  setSetValue(repliesOpen, comment.id, true)
  if (!repliesByParent.value[comment.id]?.length) void loadRepliesFor(comment, true)
}

function startReply(parent: VideoComment, to?: VideoComment): void {
  if (!props.submitReply) return
  if (!props.loggedIn) {
    emit('need-login')
    return
  }
  replyTarget.value = { parent, to }
  emojiTarget.value = null
  void nextTick(() => commentInputRef.value?.focus())
}

function cancelReply(): void {
  replyTarget.value = null
}

function appendReply(parent: VideoComment, reply: VideoComment): void {
  const key = parent.id
  const existing = repliesByParent.value[key] || []
  if (!existing.some((item) => item.id === reply.id)) {
    repliesByParent.value = {
      ...repliesByParent.value,
      [key]: [...existing, { ...reply, parentId: key }],
    }
  }
  setSetValue(repliesOpen, key, true)
  comments.value = comments.value.map((item) =>
    item.id === key ? { ...item, replyCount: Math.max(0, (item.replyCount || 0) + 1) } : item,
  )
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

function formatDanmakuOffset(offsetMs: number): string {
  const total = Math.max(0, Math.floor((Number(offsetMs) || 0) / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function sortDanmaku(items: VideoDanmaku[]): VideoDanmaku[] {
  return items.slice().sort((a, b) => {
    const diff = (Number(a.offsetMs) || 0) - (Number(b.offsetMs) || 0)
    if (diff !== 0) return diff
    return String(a.id || '').localeCompare(String(b.id || ''))
  })
}

function danmakuKey(item: VideoDanmaku): string {
  return item.id || `${item.offsetMs}:${item.text}`
}

function resetDanmakuList(): void {
  danmakuListToken += 1
  danmakuItems.value = []
  danmakuCursor.value = null
  danmakuListLoading.value = false
  danmakuListLoadingMore.value = false
  danmakuListLoaded.value = false
  danmakuListError.value = ''
}

async function loadDanmakuPage(reset: boolean): Promise<void> {
  const loader = props.loadDanmaku
  if (!loader || !props.resetKey) {
    if (reset) {
      resetDanmakuList()
      danmakuListLoaded.value = true
    }
    return
  }
  if (!reset && (danmakuListLoading.value || danmakuListLoadingMore.value || !danmakuCursor.value)) {
    return
  }
  const currentToken = reset ? ++danmakuListToken : danmakuListToken
  const cursorValue = reset ? null : danmakuCursor.value
  const resetKey = props.resetKey
  if (reset) {
    danmakuItems.value = []
    danmakuCursor.value = null
    danmakuListError.value = ''
    danmakuListLoading.value = true
    danmakuListLoaded.value = false
  } else {
    danmakuListLoadingMore.value = true
    danmakuListError.value = ''
  }
  try {
    const page = await loader(cursorValue)
    if (disposed || currentToken !== danmakuListToken || resetKey !== props.resetKey) return
    const seen = new Set(danmakuItems.value.map(danmakuKey))
    const merged = danmakuItems.value.slice()
    for (const item of page.items || []) {
      if (!item || !item.text) continue
      const key = danmakuKey(item)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push({
        id: key,
        offsetMs: Math.max(0, Math.floor(Number(item.offsetMs) || 0)),
        text: String(item.text),
        diggCount: Math.max(0, Math.floor(Number(item.diggCount) || 0)),
      })
    }
    danmakuItems.value = sortDanmaku(merged)
    danmakuCursor.value = page.nextCursor || null
    danmakuListLoaded.value = true
  } catch (failure) {
    if (disposed || currentToken !== danmakuListToken) return
    danmakuListError.value = formatError(failure, '弹幕加载失败，请稍后重试')
    danmakuListLoaded.value = true
  } finally {
    if (!disposed && currentToken === danmakuListToken) {
      if (reset) danmakuListLoading.value = false
      else danmakuListLoadingMore.value = false
    }
  }
  // 弹幕抽屉展示完整列表：首屏后再按游标持续拉取剩余分页
  if (
    !disposed &&
    currentToken === danmakuListToken &&
    danmakuCursor.value &&
    !danmakuListError.value &&
    props.open &&
    tab.value === 'danmaku'
  ) {
    await nextTick()
    await loadDanmakuPage(false)
  }
}

function toggleEmoji(target: 'comment' | 'danmaku'): void {
  emojiTarget.value = emojiTarget.value === target ? null : target
}

async function insertEmoji(target: 'comment' | 'danmaku', emoji: string): Promise<void> {
  if (target === 'comment') {
    const next = Array.from(commentText.value + emoji).slice(0, 500).join('')
    commentText.value = next
    await nextTick()
    const input = commentInputRef.value
    if (input) {
      input.focus()
      input.setSelectionRange(next.length, next.length)
    }
    return
  }
  const next = Array.from(danmakuText.value + emoji).slice(0, 50).join('')
  danmakuText.value = next
  await nextTick()
  const input = danmakuInputRef.value
  if (input) {
    input.focus()
    input.setSelectionRange(next.length, next.length)
  }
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
  const target = replyTarget.value
  if (target) {
    const replySubmitter = props.submitReply
    if (!replySubmitter) {
      toast('当前版本暂不支持回复评论', 'info')
      return
    }
    publishing.value = true
    try {
      const posted = await replySubmitter(target.parent, text, target.to)
      if (disposed) return
      commentText.value = ''
      replyTarget.value = null
      if (posted) {
        appendReply(target.parent, posted)
      } else {
        await loadRepliesFor(target.parent, true)
      }
      emit('reply-sent', target.parent)
      toast('回复已发送', 'success')
    } catch (failure) {
      if (!disposed) {
        toast(`回复发送失败：${formatError(failure, '请稍后再试')}`, 'error')
      }
    } finally {
      if (!disposed) publishing.value = false
    }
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
    const nextLikes = (item: VideoComment) =>
      item.id === comment.id
        ? { ...item, likes: Math.max(0, item.likes + (nextLiked ? 1 : -1)) }
        : item
    comments.value = comments.value.map(nextLikes)
    const updatedReplies: Record<string, VideoComment[]> = {}
    for (const [key, list] of Object.entries(repliesByParent.value)) {
      updatedReplies[key] = list.map(nextLikes)
    }
    repliesByParent.value = updatedReplies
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
    const localItem: VideoDanmaku = {
      id: `local-${Date.now()}`,
      offsetMs,
      text,
      diggCount: 0,
    }
    const seen = new Set(danmakuItems.value.map(danmakuKey))
    if (!seen.has(localItem.id)) {
      danmakuItems.value = sortDanmaku([...danmakuItems.value, localItem])
    }
    danmakuListLoaded.value = true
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
      emojiTarget.value = null
      resetDanmakuList()
      void loadFollowCache()
      if (canViewComments.value && props.resetKey) void loadPage(true)
      else resetComments()
    })
  },
  { immediate: true },
)

watch(tab, (value) => {
  emojiTarget.value = null
  if (value === 'danmaku' && props.open) void loadDanmakuPage(true)
})

watch(
  () => props.open,
  (open) => {
    if (typeof window === 'undefined') return
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
    if (!open) emojiTarget.value = null
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  disposed = true
  token += 1
  danmakuListToken += 1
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
            <AppIcon
              name="message"
              :size="15"
              :weight="tab === 'comments' ? 'line-duotone' : 'linear'"
            />
            <span>评论</span>
          </button>
          <button
            type="button"
            class="vbox-video-drawer-tab"
            :class="{ 'is-active': tab === 'danmaku' }"
            @click="tab = 'danmaku'"
          >
            <AppIcon
              name="danmaku"
              :size="15"
              :weight="tab === 'danmaku' ? 'line-duotone' : 'linear'"
            />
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
                    <MediaCover
                      :src="comment.avatarUrl"
                      :alt="`${comment.author} 头像`"
                      :referer="mediaReferer"
                      :user-agent="mediaUserAgent"
                      ratio="1 / 1"
                      icon="user"
                    />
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
                    <div class="vbox-video-comment-actions">
                      <button
                        type="button"
                        class="vbox-video-comment-like"
                        :class="{ 'is-active': likedIds.has(comment.id) }"
                        :disabled="busyLikeId === comment.id"
                        @click="toggleCommentLike(comment)"
                      >
                        <AppIcon
                          name="heart"
                          :size="13"
                          :weight="likedIds.has(comment.id) ? 'line-duotone' : 'linear'"
                        />
                        <span>{{ comment.likes }}</span>
                      </button>
                      <button
                        v-if="submitReply"
                        type="button"
                        class="vbox-video-comment-reply-btn"
                        @click="startReply(comment)"
                      >
                        回复
                      </button>
                    </div>
                    <button
                      v-if="loadReplies && (repliesCount(comment) > 0 || isRepliesOpen(comment))"
                      type="button"
                      class="vbox-video-comment-reply-toggle"
                      :aria-expanded="isRepliesOpen(comment)"
                      @click="toggleReplies(comment)"
                    >
                      {{
                        isRepliesOpen(comment)
                          ? '收起回复'
                          : `查看 ${repliesCount(comment)} 条回复`
                      }}
                    </button>
                    <div
                      v-if="loadReplies && isRepliesOpen(comment)"
                      class="vbox-video-comment-replies"
                    >
                      <div
                        v-if="repliesLoading.has(comment.id)"
                        class="vbox-video-reply-state"
                      >
                        <AppIcon name="loader" :size="14" class="vbox-video-spin" />
                        <span>正在加载回复…</span>
                      </div>
                      <div
                        v-else-if="repliesErrors[comment.id] && !(repliesByParent[comment.id] || []).length"
                        class="vbox-video-reply-state is-error"
                      >
                        <span>{{ repliesErrors[comment.id] }}</span>
                        <button
                          type="button"
                          class="vbox-video-comment-reply-btn"
                          @click="loadRepliesFor(comment, true)"
                        >
                          重试
                        </button>
                      </div>
                      <template v-else>
                        <div
                          v-for="reply in repliesByParent[comment.id] || []"
                          :key="reply.id"
                          class="vbox-video-comment-reply"
                        >
                          <div class="vbox-video-comment-reply-avatar">
                            <MediaCover
                              :src="reply.avatarUrl"
                              :alt="`${reply.author} 头像`"
                              :referer="mediaReferer"
                              :user-agent="mediaUserAgent"
                              ratio="1 / 1"
                              icon="user"
                            />
                          </div>
                          <div class="vbox-video-comment-reply-body">
                            <div class="vbox-video-comment-meta">
                              <strong>{{ reply.author }}</strong>
                              <span>{{ createdAtLabel(reply) }}</span>
                              <button
                                v-if="reply.authorId"
                                type="button"
                                class="vbox-video-comment-follow"
                                :class="{ 'is-active': followedIds.has(reply.authorId) }"
                                :disabled="followBusyId === reply.authorId"
                                @click="toggleFriendFollow(reply)"
                              >
                                {{ followedIds.has(reply.authorId) ? '已关注' : '+ 关注' }}
                              </button>
                            </div>
                            <p class="vbox-video-comment-text">{{ reply.text }}</p>
                            <div class="vbox-video-comment-actions">
                              <button
                                type="button"
                                class="vbox-video-comment-like"
                                :class="{ 'is-active': likedIds.has(reply.id) }"
                                :disabled="busyLikeId === reply.id"
                                @click="toggleCommentLike(reply)"
                              >
                                <AppIcon
                                  name="heart"
                                  :size="12"
                                  :weight="likedIds.has(reply.id) ? 'line-duotone' : 'linear'"
                                />
                                <span>{{ reply.likes }}</span>
                              </button>
                              <button
                                v-if="submitReply"
                                type="button"
                                class="vbox-video-comment-reply-btn"
                                @click="startReply(comment, reply)"
                              >
                                回复
                              </button>
                            </div>
                          </div>
                        </div>
                        <div
                          v-if="repliesErrors[comment.id] && (repliesByParent[comment.id] || []).length"
                          class="vbox-video-reply-state is-error"
                        >
                          <span>{{ repliesErrors[comment.id] }}</span>
                        </div>
                        <button
                          v-if="replyCursors[comment.id]"
                          type="button"
                          class="vbox-video-comment-reply-more"
                          :disabled="repliesLoadingMore.has(comment.id)"
                          @click="loadRepliesFor(comment, false)"
                        >
                          {{ repliesLoadingMore.has(comment.id) ? '加载中…' : '加载更多回复' }}
                        </button>
                      </template>
                    </div>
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
            <div v-if="replyTarget" class="vbox-video-comment-reply-banner">
              <span>回复 @{{ replyTarget.to?.author || replyTarget.parent.author }}</span>
              <button type="button" @click="cancelReply">取消回复</button>
            </div>
            <div class="vbox-video-composer">
              <button
                type="button"
                class="vbox-video-composer-emoji"
                :class="{ 'is-active': emojiTarget === 'comment' }"
                aria-label="插入表情"
                :aria-expanded="emojiTarget === 'comment'"
                @click="toggleEmoji('comment')"
              >
                <AppIcon name="smileCircle" :size="20" />
              </button>
              <textarea
                ref="commentInputRef"
                v-model="commentText"
                class="vbox-video-composer-input"
                rows="1"
                maxlength="500"
                :placeholder="
                  replyTarget
                    ? `回复 @${replyTarget.to?.author || replyTarget.parent.author}`
                    : loggedIn
                      ? '说说你对这一集的看法吧'
                      : '登录后发表评论'
                "
                aria-label="评论内容"
                @keydown.enter.exact.prevent="submitComment"
              ></textarea>
              <button
                type="submit"
                class="vbox-video-composer-send"
                :disabled="publishing || !commentText.trim()"
                :aria-label="publishing ? '发送中' : replyTarget ? '发送回复' : '发送评论'"
                :title="publishing ? '发送中' : replyTarget ? '发送回复' : '发送评论'"
              >
                <AppIcon
                  :name="publishing ? 'loader' : 'send'"
                  :size="16"
                  :class="{ 'vbox-video-spin': publishing }"
                />
              </button>
            </div>
            <div
              v-if="emojiTarget === 'comment'"
              class="vbox-video-emoji-panel"
              role="listbox"
              aria-label="表情"
            >
              <button
                v-for="emoji in VIDEO_EMOJI_OPTIONS"
                :key="emoji"
                type="button"
                class="vbox-video-emoji-btn"
                @click="insertEmoji('comment', emoji)"
              >
                {{ emoji }}
              </button>
            </div>
          </form>
        </template>
      </template>

      <template v-else>
        <div v-if="!loggedIn && !loadDanmaku" class="vbox-video-drawer-login">
          <p>登录后即可发送弹幕，弹幕会出现在当前点赞作品上。</p>
          <button type="button" class="vbox-video-primary-btn" @click="emit('need-login')">
            <AppIcon name="user" :size="15" />
            <span>去登录</span>
          </button>
        </div>
        <template v-else>
          <ElScrollbar class="vbox-video-comment-scroll">
            <div class="vbox-video-comment-scroll-inner">
              <div v-if="danmakuListLoading && !danmakuItems.length" class="vbox-video-panel-loading">
                <AppIcon name="loader" :size="16" class="vbox-video-spin" />
                <span>正在加载弹幕…</span>
              </div>
              <div
                v-else-if="danmakuListError && !danmakuItems.length"
                class="vbox-video-panel-empty"
              >
                <p>{{ danmakuListError }}</p>
                <button type="button" class="vbox-video-text-btn" @click="loadDanmakuPage(true)">
                  重试
                </button>
              </div>
              <div
                v-else-if="
                  (danmakuListLoaded || !loadDanmaku) &&
                  !danmakuItems.length &&
                  !danmakuListLoadingMore
                "
                class="vbox-video-panel-empty"
              >
                {{ emptyDanmakuText }}
              </div>
              <ul v-else class="vbox-video-danmaku-list">
                <li
                  v-for="item in danmakuItems"
                  :key="item.id"
                  class="vbox-video-danmaku-item"
                >
                  <span class="vbox-video-danmaku-time">{{ formatDanmakuOffset(item.offsetMs) }}</span>
                  <span class="vbox-video-danmaku-text">{{ item.text }}</span>
                  <span v-if="item.diggCount" class="vbox-video-danmaku-likes">
                    <AppIcon name="heart" :size="12" />
                    {{ item.diggCount }}
                  </span>
                </li>
              </ul>
              <div
                v-if="danmakuListLoadingMore || (danmakuListLoading && !!danmakuItems.length)"
                class="vbox-video-panel-loading"
              >
                <AppIcon name="loader" :size="16" class="vbox-video-spin" />
                <span>正在加载更多弹幕…</span>
              </div>
              <p
                v-else-if="danmakuListError && danmakuItems.length"
                class="vbox-video-inline-error"
              >
                {{ danmakuListError }}
              </p>
              <button
                v-if="danmakuListError && danmakuItems.length && danmakuCursor"
                type="button"
                class="vbox-video-more-btn"
                @click="loadDanmakuPage(false)"
              >
                重试加载更多弹幕
              </button>
            </div>
          </ElScrollbar>
          <form class="vbox-video-comment-form" @submit.prevent="submitDanmaku">
            <div class="vbox-video-composer">
              <button
                type="button"
                class="vbox-video-composer-emoji"
                :class="{ 'is-active': emojiTarget === 'danmaku' }"
                aria-label="插入表情"
                :aria-expanded="emojiTarget === 'danmaku'"
                @click="toggleEmoji('danmaku')"
              >
                <AppIcon name="smileCircle" :size="20" />
              </button>
              <input
                ref="danmakuInputRef"
                v-model="danmakuText"
                class="vbox-video-composer-input"
                type="text"
                maxlength="50"
                :placeholder="loggedIn ? '发一条友善的弹幕吧…' : '登录后发送弹幕'"
                aria-label="弹幕内容"
                autocomplete="off"
              />
              <button
                type="submit"
                class="vbox-video-composer-send"
                :disabled="danmakuBusy || !danmakuText.trim()"
                :aria-label="danmakuBusy ? '发送中' : '发送弹幕'"
                :title="danmakuBusy ? '发送中' : '发送弹幕'"
              >
                <AppIcon
                  :name="danmakuBusy ? 'loader' : 'send'"
                  :size="16"
                  :class="{ 'vbox-video-spin': danmakuBusy }"
                />
              </button>
            </div>
            <div
              v-if="emojiTarget === 'danmaku'"
              class="vbox-video-emoji-panel"
              role="listbox"
              aria-label="表情"
            >
              <button
                v-for="emoji in VIDEO_EMOJI_OPTIONS"
                :key="emoji"
                type="button"
                class="vbox-video-emoji-btn"
                @click="insertEmoji('danmaku', emoji)"
              >
                {{ emoji }}
              </button>
            </div>
            <p v-if="danmakuError" class="vbox-video-inline-error" role="alert">{{ danmakuError }}</p>
          </form>
        </template>
      </template>
    </aside>
  </Transition>
</template>
