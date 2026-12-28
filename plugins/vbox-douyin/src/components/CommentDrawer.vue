<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Read-only comment drawer. Douyin gates comment lists behind a full session,
// so an empty response is shown as a login/restricted hint instead of an error.
import { ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinComment } from '../api/types'
import { loadComments } from '../services/comments'
import { DouyinError, friendlyError, type DouyinRequest } from '../services/http'
import { formatCount, formatDate } from '../format'

const props = withDefaults(
  defineProps<{
    open: boolean
    awemeId: string
    commentCount?: number
    loggedIn?: boolean
    request: DouyinRequest | null
  }>(),
  { commentCount: 0, loggedIn: false },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'login'): void
}>()

const items = ref<DouyinComment[]>([])
const cursor = ref('0')
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const restricted = ref(false)
const errorText = ref('')
let epoch = 0

function reset(): void {
  epoch += 1
  items.value = []
  cursor.value = '0'
  hasMore.value = false
  loading.value = false
  loadingMore.value = false
  restricted.value = false
  errorText.value = ''
}

async function loadPage(resetPage: boolean): Promise<void> {
  const request = props.request
  const awemeId = props.awemeId
  if (!request || !awemeId) return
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
        <div class="dy-drawer-title">
          评论
          <span v-if="commentCount > 0" class="dy-drawer-count">{{ formatCount(commentCount) }}</span>
        </div>
        <button class="dy-icon-btn" type="button" aria-label="关闭评论" @click="emit('close')">
          <AppIcon name="close" :size="18" />
        </button>
      </header>

      <div class="dy-comment-body">
        <div v-if="loading" class="dy-drawer-state">
          <AppIcon name="loader" :size="22" />
          <span>正在加载评论…</span>
        </div>
        <div v-else-if="errorText" class="dy-drawer-state is-error">
          <AppIcon name="alert" :size="22" />
          <span>{{ errorText }}</span>
          <button class="dy-inline-btn" type="button" @click="retry">重试</button>
        </div>
        <div v-else-if="restricted && !items.length" class="dy-drawer-state">
          <AppIcon name="message" :size="24" />
          <strong>暂无可见评论</strong>
          <span>抖音评论接口需要完整登录态；登录后再打开可加载评论。</span>
          <button v-if="!loggedIn" class="dy-inline-btn" type="button" @click="emit('login')">去登录</button>
        </div>
        <div v-else-if="!items.length" class="dy-drawer-state">
          <AppIcon name="message" :size="24" />
          <strong>还没有评论</strong>
          <span>来发表第一条评论吧（当前版本评论区只读）。</span>
        </div>
        <ul v-else class="dy-comment-list">
          <li v-for="item in items" :key="item.id" class="dy-comment-item">
            <div class="dy-comment-avatar">
              <MediaCover :src="item.avatar" :alt="item.authorName || '用户'" ratio="1 / 1" />
            </div>
            <div class="dy-comment-main">
              <div class="dy-comment-meta">
                <span class="dy-comment-author">{{ item.authorName || '抖音用户' }}</span>
                <span v-if="item.ipLabel" class="dy-comment-ip">{{ item.ipLabel }}</span>
                <span v-if="item.createdAt" class="dy-comment-date">{{ formatDate(item.createdAt) }}</span>
              </div>
              <p class="dy-comment-text">{{ item.text }}</p>
              <div class="dy-comment-actions">
                <span><AppIcon name="heart" :size="13" /> {{ formatCount(item.likes) }}</span>
                <span v-if="item.replyCount > 0">回复 {{ formatCount(item.replyCount) }}</span>
              </div>
            </div>
          </li>
        </ul>
        <button
          v-if="items.length && hasMore"
          class="dy-more-btn"
          type="button"
          :disabled="loadingMore"
          @click="loadMore"
        >
          {{ loadingMore ? '加载中…' : '加载更多评论' }}
        </button>
      </div>

      <footer class="dy-drawer-footer">
        <span>当前版本评论只读，互动请前往抖音客户端。</span>
      </footer>
    </aside>
  </div>
</template>
