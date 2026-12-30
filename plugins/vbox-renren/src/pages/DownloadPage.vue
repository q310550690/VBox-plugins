<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Download center: lists this plugin's VBox download tasks and exposes
// pause / resume / cancel / retry controls using host download API.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppIcon, PageScroll } from '@vbox/ui-kit'
import PageHeader from '../components/PageHeader.vue'
import { getVbox, describeHostError } from '../vbox-client'
import { formatSpeed } from '../format'

const vbox = getVbox()
const tasks = ref<VBoxDownloadTask[]>([])
const loading = ref(true)
const error = ref('')
const busyIds = ref<Set<string>>(new Set())
let unsubscribe: (() => void) | null = null
let disposed = false

const supported = computed(
  () => !!vbox?.download && typeof vbox.download.list === 'function',
)

const activeCount = computed(
  () => tasks.value.filter((task) => task.status === 'downloading' || task.status === 'queued').length,
)

const sortedTasks = computed(() =>
  [...tasks.value].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
)

function statusLabel(status: VBoxDownloadStatus): string {
  switch (status) {
    case 'queued':
      return '排队中'
    case 'downloading':
      return '下载中'
    case 'paused':
      return '已暂停'
    case 'completed':
      return '已完成'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
    default:
      return status
  }
}

function progressPercent(task: VBoxDownloadTask): number {
  const percent = task.progress?.percent
  if (typeof percent === 'number' && Number.isFinite(percent)) {
    return Math.max(0, Math.min(100, Math.round(percent)))
  }
  if (task.status === 'completed') return 100
  return 0
}

function formatBytes(value: number | null | undefined): string {
  const bytes = Number(value) || 0
  if (bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function taskMeta(task: VBoxDownloadTask): string {
  const bits: string[] = [statusLabel(task.status)]
  const percent = progressPercent(task)
  if (task.status === 'downloading' || task.status === 'paused' || task.status === 'completed') {
    bits.push(`${percent}%`)
  }
  const total = task.progress?.totalBytes
  if (typeof total === 'number' && total > 0) {
    bits.push(formatBytes(total))
  } else if (task.progress?.receivedBytes) {
    bits.push(formatBytes(task.progress.receivedBytes))
  }
  if (task.status === 'downloading' && task.progress?.speedBytesPerSec) {
    bits.push(formatSpeed(task.progress.speedBytesPerSec))
  }
  return bits.join(' · ')
}

function setTask(next: VBoxDownloadTask): void {
  const index = tasks.value.findIndex((task) => task.id === next.id)
  if (index >= 0) {
    const copy = tasks.value.slice()
    copy[index] = next
    tasks.value = copy
  } else {
    tasks.value = [next, ...tasks.value]
  }
}

function setBusy(id: string, busy: boolean): void {
  const next = new Set(busyIds.value)
  if (busy) next.add(id)
  else next.delete(id)
  busyIds.value = next
}

async function refresh(): Promise<void> {
  if (!supported.value || !vbox?.download) return
  loading.value = true
  error.value = ''
  try {
    const list = await vbox.download.list()
    if (disposed) return
    tasks.value = Array.isArray(list) ? list : []
  } catch (err) {
    if (!disposed) error.value = describeHostError(err)
  } finally {
    if (!disposed) loading.value = false
  }
}

async function runAction(id: string, action: 'pause' | 'resume' | 'cancel' | 'retry'): Promise<void> {
  const download = vbox?.download
  if (!download || busyIds.value.has(id)) return
  setBusy(id, true)
  try {
    if (action === 'pause') await download.pause(id)
    else if (action === 'resume') await download.resume(id)
    else if (action === 'cancel') await download.cancel(id)
    else await download.retry(id)
    await refresh()
  } catch (err) {
    if (!disposed) {
      try {
        vbox?.ui?.toast?.(describeHostError(err), { type: 'error', duration: 2400 })
      } catch {
        // ignore toast failures
      }
    }
  } finally {
    if (!disposed) setBusy(id, false)
  }
}

function backHome(): void {
  location.hash = '#/home'
}

onMounted(async () => {
  if (!supported.value || !vbox?.download) {
    loading.value = false
    return
  }
  await refresh()
  try {
    if (typeof vbox.download.onChange === 'function') {
      unsubscribe = vbox.download.onChange((task) => {
        if (disposed || !task) return
        setTask(task)
      })
    }
  } catch {
    // on-demand refresh still works
  }
})

onBeforeUnmount(() => {
  disposed = true
  try {
    unsubscribe?.()
  } catch {
    // ignore
  }
  unsubscribe = null
})
</script>

<template>
  <div class="rr-subpage">
    <PageScroll class="rr-subpage-scroll">
      <div class="vbox-page-content">
        <PageHeader title="下载管理" @back="backHome">
          <template #actions>
            <div class="vbox-toolbar" role="status" aria-live="polite">
              <span class="vbox-hint rr-head-status">
                <AppIcon v-if="loading" name="loader" :size="12" class="vbox-video-spin" />
                <AppIcon v-else name="download" :size="12" />
                <span class="rr-head-status-text">
                  {{ activeCount > 0 ? `${activeCount} 个进行中` : `共 ${tasks.length} 个任务` }}
                </span>
              </span>
              <span class="vbox-toolbar__sep" aria-hidden="true"></span>
              <button
                type="button"
                class="vbox-icon-btn"
                :disabled="loading || !supported"
                aria-label="刷新下载任务"
                title="刷新下载任务"
                @click="refresh"
              >
                <AppIcon name="refresh" :size="15" :class="{ 'vbox-video-spin': loading }" />
              </button>
            </div>
          </template>
        </PageHeader>

        <div class="vbox-page-body">
          <div v-if="!supported" class="vbox-empty vbox-empty--plain vbox-empty--fill" role="alert">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="alert" :size="24" />
            </span>
            <h2 class="vbox-empty__title">当前宿主不支持下载</h2>
            <p class="vbox-empty__desc">需要支持 download 能力的 VBox 版本。</p>
          </div>

          <div v-else-if="error" class="vbox-notice vbox-notice--danger" role="alert">
            <span class="vbox-notice__icon" aria-hidden="true">
              <AppIcon name="alert" :size="16" />
            </span>
            <span>{{ error }}</span>
            <button type="button" class="vbox-btn vbox-btn--sm" @click="refresh">重试</button>
          </div>

          <div v-else-if="loading && !tasks.length" class="vbox-stack" aria-busy="true" aria-label="正在读取下载任务">
            <article v-for="n in 3" :key="n" class="vbox-card vbox-stack">
              <div class="vbox-row">
                <span class="vbox-skeleton vbox-skeleton--title"></span>
              </div>
              <span class="vbox-skeleton vbox-skeleton--line"></span>
              <div class="vbox-row">
                <span class="vbox-skeleton vbox-skeleton--short"></span>
              </div>
            </article>
          </div>

          <div v-else-if="!sortedTasks.length" class="vbox-empty vbox-empty--plain vbox-empty--fill" role="status">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="download" :size="24" />
            </span>
            <h2 class="vbox-empty__title">还没有下载任务</h2>
            <p class="vbox-empty__desc">在播放页打开「剧集详情」，即可下载当前集或全部剧集。</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn vbox-btn--primary" @click="backHome">
                去首页看看
              </button>
            </div>
          </div>

          <div v-else class="vbox-stack">
            <article v-for="task in sortedTasks" :key="task.id" class="vbox-card vbox-stack">
              <div class="vbox-page-head">
                <div>
                  <h2 class="vbox-body-text" :title="task.title">{{ task.title || '未命名任务' }}</h2>
                  <p class="vbox-hint">{{ taskMeta(task) }}</p>
                </div>
                <span
                  class="vbox-tag rr-download-status"
                  :class="{
                    'is-active': task.status === 'downloading' || task.status === 'queued',
                    'is-done': task.status === 'completed',
                    'is-error': task.status === 'failed',
                  }"
                >
                  {{ statusLabel(task.status) }}
                </span>
              </div>

              <div
                class="rr-download-track"
                role="progressbar"
                aria-label="下载进度"
                :aria-valuemin="0"
                :aria-valuemax="100"
                :aria-valuenow="progressPercent(task)"
              >
                <span
                  class="rr-download-fill"
                  :class="{ 'is-done': task.status === 'completed', 'is-error': task.status === 'failed' }"
                  :style="{ width: `${progressPercent(task)}%` }"
                />
              </div>

              <p v-if="task.error" class="vbox-notice vbox-notice--danger" role="alert">{{ task.error }}</p>

              <div class="vbox-row">
                <button
                  v-if="task.status === 'downloading' || task.status === 'queued'"
                  type="button"
                  class="vbox-btn vbox-btn--sm"
                  :disabled="busyIds.has(task.id)"
                  @click="runAction(task.id, 'pause')"
                >
                  暂停
                </button>
                <button
                  v-if="task.status === 'paused'"
                  type="button"
                  class="vbox-btn vbox-btn--primary vbox-btn--sm"
                  :disabled="busyIds.has(task.id)"
                  @click="runAction(task.id, 'resume')"
                >
                  继续
                </button>
                <button
                  v-if="task.status === 'failed'"
                  type="button"
                  class="vbox-btn vbox-btn--primary vbox-btn--sm"
                  :disabled="busyIds.has(task.id)"
                  @click="runAction(task.id, 'retry')"
                >
                  重试
                </button>
                <button
                  v-if="task.status === 'downloading' || task.status === 'queued' || task.status === 'paused'"
                  type="button"
                  class="vbox-btn vbox-btn--sm vbox-btn--danger"
                  :disabled="busyIds.has(task.id)"
                  @click="runAction(task.id, 'cancel')"
                >
                  取消
                </button>
              </div>
            </article>
          </div>
        </div>
      </div>
    </PageScroll>
  </div>
</template>
