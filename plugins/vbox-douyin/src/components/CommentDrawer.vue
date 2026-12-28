<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Comment drawer backed by Douyin's public legacy comment list. Shows real
// comments, author shortcuts and honest hints for write actions.
import { ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinComment } from '../api/types'
import { loadComments } from '../services/comments'
import { DouyinError, friendlyError, type DouyinRequest } from '../services/http'
import { formatCount, formatDate } from '../format'
import { getVbox } from '../vbox-client'

const props = withDefaults(
  defineProps<{
    open: boolean
    awemeId: string
    commentCount?: number
    loggedIn?: boolean
    request: DouyinRequest | null
    context?: string
  }>(),
  { commentCount: 0, loggedIn: false, context: '' },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'login'): void
  (event: 'open-author', comment: DouyinComment): void
}>()

const vbox = getVbox()
const items = ref<DouyinComment[]>([])
const cursor = ref('0')
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const restricted = ref(false)
const errorText = ref('')
const composerText = ref('')
const composerNotice = ref('')
let epoch = 0

function notify(message: string, type: VBoxToastType = 'info'): void {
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

function reset(): void {
  epoch += 1
  items.value = []
  cursor.value = '0'
  hasMore.value = false
  loading.value = false
  loadingMore.value = false
  restricted.value = false
  errorText.value = ''
  composerText.value = ''
  composerNotice.value = ''
}

async function loadPage(resetPage: boolean): Promise<void> {
  const request = props.request
  const awemeId = props.awemeId
  if (!awemeId) return
  if (!request) {
    errorText.value = '当前缺少网络能力，无法加载评论'
    loading.value = false
    return
  }
  const token = resetPage ? ++epoch : epoch
  if (resetPage) {
    loading.value = true
    errorText.value = ''
    restricted.value = false
  } else {
    loadingMore.value = true
  }
  try {
    const result = await loadComments(request, awemeId, resetPage ? '0' : cursor.value)
    if (token !== epoch) return
    if (resetPage) {
      items.value = result.page.items
      cursor.value = result.page.cursor
      hasMore.value = result.page.hasMore
      restricted.value = result.restricted
    } else {
      const seen = new Set(items.value.map((item) => item.id))
      const merged = items.value.slice()
      for (const item of result.page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        merged.push(item)
      }
      items.value = merged
      cursor.value = result.page.cursor
      hasMore.value = result.page.hasMore
      restricted.value = result.restricted && !merged.length
    }
  } catch (error) {
    if (token !== epoch) return
    errorText.value = friendlyError(error, '加载评论失败')
    if (resetPage) restricted.value = error instanceof DouyinError && error.code === 'EMPTY_RESPONSE'
  } finally {
    if (token === epoch) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function retry(): void {
  void loadPage(true)
}

function loadMore(): void {
  if (loading.value || loadingMore.value || !hasMore.value) return
  void loadPage(false)
}

function submitComment(): void {
  const text = composerText.value.trim()
  if (!text) {
    composerNotice.value = '请输入评论内容'
    return
  }
  if (Array.from(text).length > 500) {
    composerNotice.value = '评论最多 500 字'
    return
  }
  if (!props.loggedIn) {
    composerNotice.value = '发布评论需要先登录抖音账号'
    emit('login')
    return
  }
  composerNotice.value =
    '当前版本暂不支持发布评论（抖音评论发布需要客户端签名与风控凭证），可在抖音客户端发布。'
}

function likeComment(): void {
  if (!props.loggedIn) {
    composerNotice.value = '评论点赞需要先登录抖音账号'
    return
  }
  composerNotice.value = '评论点赞需要抖音客户端签名，当前版本暂不支持；可在抖音客户端操作。'
}

function openReplies(item: DouyinComment): void {
  composerNotice.value = `该评论有 ${formatCount(item.replyCount)} 条回复；当前公开接口仅提供一级热门评论，回复列表暂不可用。`
  notify('当前公开接口仅提供一级评论，回复列表暂不可用', 'info')
}

watch(
  () => [props.open, props.awemeId] as const,
  ([open]) => {
    reset()
    if (open) void loadPage(true)
  },
)
</script>

<template>
  <div v-if="open" class="dy-drawer-backdrop" @click.self="emit('close')">
    <aside class="dy-comment-drawer" role="dialog" aria-label="评论">
      <header class="dy-drawer-header">
        <div class="dy-drawer-tabs">
          <button type="button" class="dy-drawer-tab is-active" aria-current="true">
            <AppIcon name="message" :size="15" />
            <span>评论</span>
            <span v-if="commentCount > 0" class="dy-drawer-count">{{ formatCount(commentCount) }}</span>
          </button>
        </div>
        <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="关闭评论" @click="emit('close')">
          <AppIcon name="close" :size="16" />
        </button>
      </header>

      <p v-if="context" class="dy-drawer-context">{{ context }}</p>

      <ElScrollbar class="dy-comment-scroll">
        <div class="dy-comment-scroll-inner">
          <div v-if="loading" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="loader" :size="16" class="dy-spin" />
            <span>正在加载评论…</span>
          </div>
          <div v-else-if="errorText" class="dy-drawer-state is-error vbox-empty vbox-empty--plain">
            <AppIcon name="alert" :size="22" />
            <span>{{ errorText }}</span>
            <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retry">重试</button>
          </div>
          <div v-else-if="restricted && !items.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="message" :size="24" />
            <strong>暂无可见评论</strong>
            <span>评论接口未返回内容（可能需要登录或触发风控），请稍后重试。</span>
            <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retry">重新加载</button>
          </div>
          <div v-else-if="!items.length" class="dy-drawer-state vbox-empty vbox-empty--plain">
            <AppIcon name="message" :size="24" />
            <strong>还没有评论</strong>
            <span>来发表第一条评论吧。</span>
          </div>
          <ul v-else class="dy-comment-list">
            <li v-for="item in items" :key="item.id" class="dy-comment-item">
              <button
                class="dy-comment-avatar"
                type="button"
                :aria-label="`查看 ${item.authorName || '用户'} 的主页`"
                @click="emit('open-author', item)"
              >
                <MediaCover :src="item.avatar" :alt="item.authorName || '用户'" ratio="1 / 1" />
              </button>
              <div class="dy-comment-main">
                <div class="dy-comment-meta">
                  <button
                    class="dy-comment-author dy-comment-author-btn"
                    type="button"
                    @click="emit('open-author', item)"
                  >
                    {{ item.authorName || '抖音用户' }}
                  </button>
                  <span v-if="item.ipLabel" class="dy-comment-ip">{{ item.ipLabel }}</span>
                  <span v-if="item.createdAt" class="dy-comment-date">
                    {{ formatDate(item.createdAt) }}
                  </span>
                </div>
                <p class="dy-comment-text">{{ item.text }}</p>
                <div class="dy-comment-actions">
                  <button
                    class="dy-comment-action-btn"
                    type="button"
                    aria-label="点赞评论"
                    @click="likeComment()"
                  >
                    <AppIcon name="heart" :size="13" />
                    <span>{{ formatCount(item.likes) }}</span>
                  </button>
                  <button
                    v-if="item.replyCount > 0"
                    class="dy-comment-action-btn"
                    type="button"
                    @click="openReplies(item)"
                  >
                    回复 {{ formatCount(item.replyCount) }}
                  </button>
                </div>
              </div>
            </li>
          </ul>
          <p v-if="items.length && !hasMore && !loading" class="dy-comment-tail">
            已展示抖音公开热门评论
          </p>
          <button
            v-if="items.length && hasMore"
            class="dy-more-btn vbox-btn vbox-btn--sm"
            type="button"
            :disabled="loadingMore"
            @click="loadMore"
          >
            {{ loadingMore ? '加载中…' : '加载更多评论' }}
          </button>
        </div>
      </ElScrollbar>

      <footer class="dy-comment-footer">
        <form class="dy-comment-form" @submit.prevent="submitComment">
          <textarea
            v-model="composerText"
            rows="1"
            maxlength="500"
            placeholder="说说你对这个视频的看法…"
            aria-label="评论内容"
            :disabled="!request"
            @input="composerNotice = ''"
            @keydown.enter.exact.prevent="submitComment"
          ></textarea>
          <span class="dy-comment-count">{{ Array.from(composerText).length }}/500</span>
          <button
            type="submit"
            class="dy-primary-btn vbox-btn vbox-btn--primary"
            :disabled="!request || !composerText.trim()"
          >
            <AppIcon name="send" :size="13" />
            <span>发布评论</span>
          </button>
        </form>
        <p v-if="composerNotice" class="dy-comment-notice" role="status">{{ composerNotice }}</p>
        <p v-else class="dy-comment-privacy">公开接口仅支持评论浏览，发布/点赞需在抖音客户端操作。</p>
      </footer>
    </aside>
  </div>
</template>
