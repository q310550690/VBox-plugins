<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Mix/collection info modal: metadata, stats, author shortcut and episodes.
import { computed } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { DouyinAuthor, DouyinMixDetail } from '../api/types'
import { formatCount } from '../format'
import { getVbox } from '../vbox-client'

const props = withDefaults(
  defineProps<{
    open: boolean
    detail: DouyinMixDetail | null
  }>(),
  { detail: null },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'open-author', author: DouyinAuthor): void
  (event: 'open-episodes'): void
}>()

const vbox = getVbox()
const mix = computed(() => props.detail?.mix || null)

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    if (vbox?.ui && typeof vbox.ui.toast === 'function') {
      vbox.ui.toast(message, { type, duration: 2400 })
      return
    }
  } catch {
    // ignore
  }
  console.log(`[douyin] ${message}`)
}

async function openExternal(): Promise<void> {
  const url = mix.value?.shareUrl || ''
  if (!url) return
  if (!vbox?.ui?.openUrl) {
    toast('当前宿主不支持打开外部链接', 'warning')
    return
  }
  try {
    await vbox.ui.openUrl(url)
  } catch {
    toast('打开抖音合集失败', 'error')
  }
}

async function copyLink(): Promise<void> {
  const url = mix.value?.shareUrl || ''
  if (!url) return
  try {
    if (vbox?.ui?.copyText) {
      await vbox.ui.copyText(url)
      toast('合集链接已复制', 'success')
      return
    }
  } catch {
    // fallback
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      toast('合集链接已复制', 'success')
      return
    }
  } catch {
    // ignore
  }
  toast(`合集链接：${url}`, 'info')
}

function openAuthor(): void {
  if (props.detail?.author) emit('open-author', props.detail.author)
}
</script>

<template>
  <div v-if="open && detail && mix" class="dy-modal-backdrop" @click.self="emit('close')">
    <section class="dy-mix-info-sheet vbox-panel" role="dialog" aria-modal="true" aria-label="合集信息">
      <header class="dy-dialog-header">
        <strong>合集信息</strong>
        <button class="dy-icon-btn vbox-icon-btn" type="button" aria-label="关闭合集信息" @click="emit('close')">
          <AppIcon name="close" :size="18" />
        </button>
      </header>

      <ElScrollbar class="dy-mix-info-scroll">
        <div class="dy-mix-info-body">
          <div class="dy-mix-info-hero">
            <div class="dy-mix-info-cover">
              <MediaCover
                :src="mix.cover"
                :alt="mix.name || '合集封面'"
                ratio="1 / 1"
                fill
                icon="playlist"
              />
            </div>
            <div class="dy-mix-info-main">
              <span class="dy-mix-info-kicker">合集</span>
              <h2 class="dy-mix-info-title">{{ mix.name || '合集' }}</h2>
              <p class="dy-mix-info-stats">
                <span>{{ formatCount(detail.playCount) }} 播放</span>
                <span>{{ formatCount(detail.collectCount) }} 收藏</span>
                <span>已更新 {{ detail.updatedEpisode || mix.episodeCount || 0 }} 集</span>
              </p>
            </div>
          </div>

          <p v-if="mix.desc" class="dy-mix-info-desc">{{ mix.desc }}</p>
          <p v-else class="dy-mix-info-desc is-empty">合集暂无简介</p>

          <button
            v-if="detail.author"
            class="dy-mix-info-author"
            type="button"
            @click="openAuthor"
          >
            <div class="dy-mix-info-author-avatar">
              <MediaCover
                :src="detail.author.avatar"
                :alt="detail.author.nickname || '作者'"
                ratio="1 / 1"
                :fallback-text="(detail.author.nickname || '抖').slice(0, 1)"
              />
            </div>
            <div class="dy-mix-info-author-text">
              <strong>@{{ detail.author.nickname || '抖音用户' }}</strong>
              <span v-if="detail.author.uniqueId">{{ detail.author.uniqueId }}</span>
              <span v-if="detail.author.followerCount > 0">
                {{ formatCount(detail.author.followerCount) }} 粉丝
              </span>
            </div>
            <AppIcon name="arrowRight" :size="15" />
          </button>
        </div>
      </ElScrollbar>

      <footer class="dy-mix-info-actions">
        <button class="dy-primary-btn vbox-btn vbox-btn--primary" type="button" @click="emit('open-episodes')">
          <AppIcon name="list" :size="14" />
          <span>查看全部剧集</span>
        </button>
        <button class="dy-secondary-btn vbox-btn" type="button" @click="openExternal">
          <AppIcon name="link" :size="14" />
          <span>在抖音打开</span>
        </button>
        <button class="dy-secondary-btn vbox-btn" type="button" @click="copyLink">
          <AppIcon name="copy" :size="14" />
          <span>复制链接</span>
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.dy-mix-info-sheet {
  display: flex;
  flex-direction: column;
  gap: var(--space-3, 12px);
  width: min(500px, 100%);
  max-height: min(84vh, 640px);
  padding: var(--space-4, 16px);
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-md, 8px);
  background: rgba(18, 18, 22, 0.78);
  color: #fff;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(16px) saturate(140%);
  -webkit-backdrop-filter: blur(16px) saturate(140%);
  animation: dy-slide-up 0.22s var(--ease, ease);
}

.dy-mix-info-scroll {
  flex: 1;
  min-height: 0;
}

.dy-mix-info-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3, 12px);
  padding-right: 2px;
}

.dy-mix-info-hero {
  display: flex;
  align-items: center;
  gap: var(--space-3, 12px);
}

.dy-mix-info-cover {
  flex: none;
  width: 84px;
  height: 84px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-lg, 12px);
  background: rgba(255, 255, 255, 0.08);
}

.dy-mix-info-cover :deep(.media-cover) {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: var(--radius-lg, 12px);
}

.dy-mix-info-main {
  min-width: 0;
}

.dy-mix-info-kicker {
  color: color-mix(in srgb, var(--accent, #8ab4ff) 80%, #fff);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.dy-mix-info-title {
  margin: 4px 0 0;
  color: rgba(255, 255, 255, 0.96);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.dy-mix-info-stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2, 8px);
  margin: 8px 0 0;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
}

.dy-mix-info-desc {
  margin: 0;
  padding: var(--space-3, 12px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg, 12px);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(255, 255, 255, 0.74);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.dy-mix-info-desc.is-empty {
  color: rgba(255, 255, 255, 0.38);
}

.dy-mix-info-author {
  display: flex;
  align-items: center;
  gap: var(--space-3, 12px);
  width: 100%;
  padding: var(--space-2, 8px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg, 12px);
  background: rgba(255, 255, 255, 0.05);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease;
}

.dy-mix-info-author:hover {
  border-color: rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
}

.dy-mix-info-author-avatar {
  flex: none;
  width: 36px;
  height: 36px;
  overflow: hidden;
  border-radius: 50%;
}

.dy-mix-info-author-avatar :deep(.media-cover) {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 50%;
}

.dy-mix-info-author-text {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.dy-mix-info-author-text strong {
  color: rgba(255, 255, 255, 0.92);
  font-size: 13px;
  font-weight: 600;
}

.dy-mix-info-author-text span {
  color: rgba(255, 255, 255, 0.46);
  font-size: 11.5px;
}

.dy-mix-info-actions {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: var(--space-2, 8px);
  justify-content: flex-end;
}

.dy-mix-info-actions .dy-primary-btn,
.dy-mix-info-actions .dy-secondary-btn {
  min-height: 32px;
  padding: 0 var(--space-3, 12px);
  font-size: 12px;
}
</style>
