<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Music sheet: shows the active sound info and videos that use it.
import { computed, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinAweme, DouyinMusic } from '../api/types'
import { friendlyError, type DouyinRequest } from '../services/http'
import { loadMusicAwemes } from '../services/music'
import { formatCount, formatDuration } from '../format'

const props = withDefaults(
  defineProps<{
    open: boolean
    music: DouyinMusic | null
    request: DouyinRequest | null
  }>(),
  {},
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select-aweme', aweme: DouyinAweme): void
}>()

const posts = ref<DouyinAweme[]>([])
const cursor = ref(0)
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const restricted = ref(false)
let token = 0

const musicLabel = computed(() => {
  const music = props.music
  if (!music) return '配乐'
  const title = music.title || '原声'
  return music.author ? `${title} - ${music.author}` : title
})

const restrictedNote = computed(() => {
  if (!restricted.value || !posts.value.length) return ''
  return '更多视频需登录抖音或在抖音 App 查看'
})

function resetState(): void {
  token += 1
  posts.value = []
  cursor.value = 0
  hasMore.value = false
  loading.value = false
  loadingMore.value = false
  error.value = ''
  restricted.value = false
}

async function loadPage(reset: boolean): Promise<void> {
  if (!props.open) return
  const request = props.request
  const musicId = String(props.music?.id || '').trim()
  if (!request) {
    loading.value = false
    loadingMore.value = false
    error.value = '当前缺少网络能力，无法加载配乐视频'
    return
  }
  if (!musicId) {
    loading.value = false
    loadingMore.value = false
    error.value = '配乐信息不完整，无法加载使用该配乐的视频'
    return
  }
  if (!reset && (loading.value || loadingMore.value || !hasMore.value)) return
  const seq = reset ? ++token : token
  error.value = ''
  if (reset) {
    posts.value = []
    cursor.value = 0
    hasMore.value = false
    restricted.value = false
    loadingMore.value = false
    loading.value = true
  } else {
    loadingMore.value = true
  }
  try {
    const page = await loadMusicAwemes(request, musicId, reset ? 0 : cursor.value, 20)
    if (seq !== token || !props.open) return
    if (page.restricted) {
      restricted.value = true
      hasMore.value = false
      return
    }
    const seen = new Set<string>(reset ? [] : posts.value.map((item) => item.id))
    const additions = page.items.filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    posts.value = reset ? additions : [...posts.value, ...additions]
    cursor.value = page.cursor
    hasMore.value = page.hasMore && posts.value.length > 0 && (reset || additions.length > 0)
  } catch (failure) {
    if (seq !== token || !props.open) return
    error.value = friendlyError(failure, '加载配乐视频失败')
  } finally {
    if (seq === token) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

watch(
  () => [props.open, props.music?.id || ''] as const,
  ([open]) => {
    if (!open) {
      resetState()
      return
    }
    resetState()
    void loadPage(true)
  },
  { immediate: true },
)

function retry(): void {
  void loadPage(!posts.value.length)
}

function selectAweme(aweme: DouyinAweme): void {
  emit('select-aweme', aweme)
}
</script>

<template>
  <div v-if="open" class="vbox-video-drawer-backdrop is-music" @click.self="emit('close')">
    <aside class="vbox-video-drawer dy-music-sheet" role="dialog" aria-modal="true" aria-label="配乐">
      <header class="vbox-video-drawer-head">
        <div class="vbox-video-drawer-tabs">
          <button type="button" class="vbox-video-drawer-tab is-active" aria-current="true">
            <AppIcon name="volume" :size="15" weight="line-duotone" />
            <span>配乐</span>
          </button>
        </div>
        <button class="vbox-video-icon-btn" type="button" aria-label="关闭配乐" @click="emit('close')">
          <AppIcon name="close" :size="16" />
        </button>
      </header>

      <ElScrollbar class="vbox-video-drawer-scroll dy-music-body">
        <div class="vbox-video-drawer-scroll-inner dy-music-body-inner">
          <div v-if="music" class="dy-music-head">
            <div class="dy-music-cover">
              <MediaCover
                :src="music.cover"
                :alt="musicLabel"
                ratio="1 / 1"
                :fallback-text="(music.title || '乐').slice(0, 1)"
              />
            </div>
            <div class="dy-music-meta">
              <h2 class="dy-music-title">{{ music.title || '原声' }}</h2>
              <p v-if="music.author" class="dy-music-author">{{ music.author }}</p>
              <p class="dy-music-sub">使用这个配乐的视频</p>
            </div>
          </div>

          <div v-if="loading && !posts.length" class="dy-music-state">
            <AppIcon name="loader" :size="16" class="vbox-video-spin" />
            <span>正在加载配乐视频…</span>
          </div>
          <div v-else-if="error && !posts.length" class="dy-music-error" role="alert">
            <span>{{ error }}</span>
            <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retry">重试</button>
          </div>
          <div v-else-if="!posts.length" class="dy-music-state is-empty">
            <AppIcon name="volume" :size="22" />
            <span>{{ restricted ? '暂时无法读取该配乐的视频，请稍后重试或登录抖音' : '暂时没有找到使用这个配乐的视频' }}</span>
          </div>
          <template v-else>
            <ul class="dy-music-grid">
              <li v-for="post in posts" :key="post.id">
                <button
                  class="dy-music-card"
                  type="button"
                  :title="post.desc || '播放作品'"
                  :aria-label="`播放作品：${post.desc || '无标题作品'}`"
                  @click="selectAweme(post)"
                >
                  <div class="dy-music-card-cover">
                    <MediaCover :src="post.cover" :alt="post.desc || '作品封面'" fill />
                    <span class="dy-music-card-shade" aria-hidden="true"></span>
                    <span v-if="post.isImage" class="dy-music-card-badge">图文</span>
                    <span v-else-if="post.durationSec > 0" class="dy-music-card-badge">
                      {{ formatDuration(post.durationSec) }}
                    </span>
                    <span class="dy-music-card-stats">
                      <AppIcon name="heart" :size="12" />
                      {{ formatCount(post.stats.diggCount) }}
                    </span>
                  </div>
                </button>
              </li>
            </ul>
            <div v-if="error" class="dy-music-error" role="alert">
              <span>{{ error }}</span>
              <button class="dy-inline-btn vbox-btn vbox-btn--sm" type="button" @click="retry">重试</button>
            </div>
            <p v-if="restrictedNote" class="dy-music-note">{{ restrictedNote }}</p>
            <button
              v-if="hasMore"
              class="dy-more-btn vbox-btn vbox-btn--sm dy-music-more"
              type="button"
              :disabled="loadingMore"
              @click="loadPage(false)"
            >
              <AppIcon v-if="loadingMore" name="loader" :size="14" class="vbox-video-spin" />
              {{ loadingMore ? '加载中…' : '加载更多视频' }}
            </button>
          </template>
        </div>
      </ElScrollbar>
    </aside>
  </div>
</template>

<style scoped>
.vbox-video-drawer-backdrop.is-music {
  z-index: 90;
}

.dy-music-sheet {
  z-index: 95;
  width: min(440px, 96vw);
}

.dy-music-body {
  flex: 1;
  min-height: 0;
  margin-top: var(--space-3, 12px);
}

.dy-music-body-inner {
  padding: 0 2px 4px;
}

.dy-music-head {
  display: flex;
  align-items: center;
  gap: var(--space-3, 12px);
  padding-bottom: var(--space-3, 12px);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.dy-music-cover {
  flex: none;
  width: 62px;
  height: 62px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
}

.dy-music-cover :deep(.media-cover) {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
}

.dy-music-meta {
  flex: 1;
  min-width: 0;
}

.dy-music-title {
  margin: 0;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.96);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-music-author {
  margin: 4px 0 0;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.58);
  font-size: 12px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dy-music-sub {
  margin: 4px 0 0;
  color: rgba(255, 255, 255, 0.4);
  font-size: 11px;
  line-height: 1.4;
}

.dy-music-state,
.dy-music-error {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: var(--space-2, 8px);
  min-height: 110px;
  margin-top: var(--space-3, 12px);
  padding: var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg, 12px);
  background: rgba(0, 0, 0, 0.22);
  color: rgba(255, 255, 255, 0.46);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}

.dy-music-state.is-empty {
  min-height: 96px;
}

.dy-music-error {
  color: #ffb4b4;
  flex-direction: row;
  flex-wrap: wrap;
  min-height: 0;
  justify-content: flex-start;
}

.dy-music-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: var(--space-3, 12px) 0 0;
  padding: 0;
  list-style: none;
}

.dy-music-grid > li {
  min-width: 0;
}

.dy-music-card {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.dy-music-card:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent, #8ab4ff) 80%, #fff);
  outline-offset: 2px;
}

.dy-music-card-cover {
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

.dy-music-card:hover .dy-music-card-cover {
  border-color: rgba(255, 255, 255, 0.24);
  transform: translateY(-1px);
}

.dy-music-card-cover :deep(.media-cover) {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.dy-music-card-cover :deep(.media-cover-img) {
  object-fit: cover;
}

.dy-music-card-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0) 48%, rgba(0, 0, 0, 0.62) 100%);
  pointer-events: none;
}

.dy-music-card-badge {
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

.dy-music-card-stats {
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

.dy-music-note {
  margin: var(--space-2, 8px) 0 0;
  color: rgba(255, 255, 255, 0.42);
  font-size: 11px;
  line-height: 1.6;
}

.dy-music-more {
  display: flex;
  gap: 6px;
  width: fit-content;
  margin-inline: auto;
}
</style>
