<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Library tab panels merged into Mine: local parse history and cloud watch
// history (via the host auth cookie container).
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import PosterCard from './PosterCard.vue'
import type { HistoryEntry } from '../api/types'
import { formatHostError, formatTime } from '../format'
import {
  MAX_HISTORY,
  STORAGE_KEY,
  emptyState,
  parseStoredState,
  removeHistory,
  type HistoryItem,
  type StoredState,
} from '../history'
import { isAuthExpiredError } from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { loadRemoteHistory } from '../services/history-sync'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

type MineTab = 'favorites' | 'likes' | 'local' | 'remote'

const props = withDefaults(
  defineProps<{
    tab: MineTab
    loggedIn?: boolean
  }>(),
  { loggedIn: false },
)

const emit = defineEmits<{
  (e: 'counts', value: { local: number; remote: number }): void
  (e: 'login'): void
}>()

const vbox = getVbox()
const available = !!vbox

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const caps = {
  net: available && supports('net'),
  crypto: available && !!vbox?.crypto && supports('crypto'),
  auth: available && supports('auth.login') && !!vbox?.auth,
  storage: available && supports('storage'),
}
const http: HttpFn | null = vbox && caps.net ? createVboxHttp(vbox) : null

const isHistoryTab = computed(() => props.tab === 'local' || props.tab === 'remote')

let disposed = false

function toast(message: string, type: VBoxToastType = 'info'): void {
  if (!vbox) return
  try {
    vbox.ui.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failures must never break this panel.
  }
}

function clockMs(ms: number): string {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/* ---------------- local parse history ---------------- */

const localState = ref<StoredState>(emptyState())
const localLoaded = ref(false)
const localError = ref('')
const removingVid = ref('')

async function loadLocal(): Promise<void> {
  const host = vbox
  localLoaded.value = false
  localError.value = ''
  if (!host || !caps.storage) {
    localState.value = emptyState()
    localLoaded.value = true
    return
  }
  try {
    const raw = await host.storage.get<unknown>(STORAGE_KEY)
    if (disposed) return
    localState.value = parseStoredState(raw)
  } catch (failure) {
    if (!disposed) localError.value = `读取解析历史失败：${formatHostError(failure)}`
  } finally {
    if (!disposed) localLoaded.value = true
  }
}

async function persistLocal(): Promise<void> {
  const host = vbox
  if (!host || !caps.storage) return
  const snapshot: StoredState = {
    version: 1,
    history: localState.value.history.slice(0, MAX_HISTORY).map((item) => ({ ...item })),
    prefs: { ...localState.value.prefs },
  }
  try {
    await host.storage.set(STORAGE_KEY, snapshot)
  } catch (failure) {
    toast(`保存解析历史失败：${formatHostError(failure)}`, 'warning')
  }
}

async function removeLocal(item: HistoryItem): Promise<void> {
  if (removingVid.value) return
  removingVid.value = item.vid
  localState.value = {
    ...localState.value,
    history: removeHistory(localState.value.history, item.vid),
  }
  await persistLocal()
  removingVid.value = ''
  toast('已删除该条解析历史', 'info')
}

async function clearLocal(): Promise<void> {
  const host = vbox
  if (!host || !localState.value.history.length) return
  try {
    const confirmed = await host.ui.confirm({
      title: '清空解析历史',
      message: `确定要删除全部 ${localState.value.history.length} 条解析历史吗？此操作不可撤销。`,
      confirmText: '清空',
      cancelText: '取消',
      danger: true,
    })
    if (!confirmed) return
  } catch (failure) {
    toast(`无法打开确认框：${formatHostError(failure)}`, 'warning')
    return
  }
  localState.value = { ...localState.value, history: [] }
  await persistLocal()
  toast('已清空解析历史', 'success')
}

function rerunLocal(item: HistoryItem): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/parse?vid=${encodeURIComponent(item.vid)}&auto=1`
  }
}

function goParse(): void {
  if (typeof location !== 'undefined') location.hash = '#/parse'
}

/* ---------------- cloud watch history ---------------- */

const remoteEntries = ref<HistoryEntry[]>([])
const remoteLoading = ref(false)
const remoteLoaded = ref(false)
const remoteAuthChecked = ref(false)
const remoteLoggedIn = ref(false)
const remoteAuthExpired = ref(false)
const remoteError = ref('')
let remoteToken = 0

async function loadRemote(force = false): Promise<void> {
  const host = vbox
  const client = http
  if (!caps.auth || !host) {
    remoteAuthChecked.value = true
    remoteLoggedIn.value = false
    remoteLoaded.value = true
    return
  }
  if (!client || !caps.crypto) {
    remoteAuthChecked.value = true
    remoteLoaded.value = true
    remoteError.value = '当前 VBox 缺少网络或加密原语能力（net / crypto），无法读取云端观看记录。'
    return
  }
  if (remoteLoading.value && !force) return
  const token = ++remoteToken
  remoteLoading.value = true
  remoteError.value = ''
  remoteAuthExpired.value = false
  try {
    if (!props.loggedIn) {
      remoteAuthChecked.value = true
      remoteLoggedIn.value = false
      remoteEntries.value = []
      remoteLoaded.value = true
      return
    }
    remoteAuthChecked.value = true
    remoteLoggedIn.value = true
    const entries = await loadRemoteHistory(client, Date.now())
    if (disposed || token !== remoteToken) return
    remoteEntries.value = entries
    remoteLoaded.value = true
  } catch (failure) {
    if (disposed || token !== remoteToken) return
    remoteAuthChecked.value = true
    remoteLoaded.value = true
    if (isAuthExpiredError(failure)) {
      remoteAuthExpired.value = true
      remoteError.value = '登录状态已失效，请重新登录后再试。'
    } else {
      remoteError.value = friendlyServiceError(failure, '读取云端观看记录失败，请稍后重试。')
    }
  } finally {
    if (!disposed && token === remoteToken) remoteLoading.value = false
  }
}

function goPlay(seriesId: string): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/home?play=${encodeURIComponent(seriesId)}`
  }
}

function continueWatching(entry: HistoryEntry): void {
  if (typeof location === 'undefined') return
  const start = entry.positionMs > 0 ? Math.floor(entry.positionMs / 1000) : 0
  location.hash =
    `#/home?play=${encodeURIComponent(entry.seriesId)}` +
    (entry.episodeId ? `&vid=${encodeURIComponent(entry.episodeId)}` : '') +
    (start > 0 ? `&start=${start}` : '')
}

function progressPercent(entry: HistoryEntry): number {
  if (!entry.durationMs || entry.durationMs <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((entry.positionMs / entry.durationMs) * 100)))
}

function watchEpisodeLabel(entry: HistoryEntry): string {
  const number = Math.max(1, entry.episodeIndex + 1)
  const total = entry.episodeCount > 0 ? ` / ${entry.episodeCount}` : ''
  return `第 ${number}${total} 集`
}

const counts = computed(() => ({
  local: localState.value.history.length,
  remote: remoteEntries.value.length,
}))

watch(
  counts,
  (value) => {
    emit('counts', value)
  },
  { immediate: true },
)

watch(
  () => props.tab,
  (tab) => {
    if (tab === 'remote') void loadRemote()
  },
)

watch(
  () => props.loggedIn,
  (loggedIn) => {
    if (loggedIn) {
      void loadRemote()
    } else {
      remoteLoggedIn.value = false
      remoteAuthChecked.value = true
      remoteLoaded.value = true
      remoteEntries.value = []
      remoteError.value = ''
    }
  },
)

onMounted(() => {
  void loadLocal()
  void loadRemote()
})

onBeforeUnmount(() => {
  disposed = true
  remoteToken += 1
})
</script>

<template>
  <div v-show="isHistoryTab" class="history-page hg-history-root">
    <Teleport v-if="tab === 'local'" to="#hg-mine-head-actions">
      <span
        class="hg-mine-head-note"
        title="最多保留 50 条本机解析元数据，不保存播放地址或密钥。"
      >
        最多保留 {{ MAX_HISTORY }} 条本机解析元数据，不保存播放地址或密钥。
      </span>
      <button
        type="button"
        class="hg-mine-head-clear"
        :disabled="!localState.history.length || !caps.storage"
        @click="clearLocal"
      >
        清空解析历史
      </button>
    </Teleport>
    <Teleport v-if="tab === 'remote'" to="#hg-mine-head-actions">
      <span
        class="hg-mine-head-note"
        title="登录后通过宿主 Cookie 容器读取云端观看进度。"
      >
        登录后通过宿主 Cookie 容器读取云端观看进度。
      </span>
      <button
        v-if="remoteLoggedIn"
        type="button"
        class="vbox-icon-btn"
        :disabled="remoteLoading"
        aria-label="刷新云端观看记录"
        title="刷新云端观看记录"
        @click="loadRemote(true)"
      >
        <AppIcon name="refresh" :size="15" :class="{ 'hg-spin': remoteLoading }" />
      </button>
    </Teleport>

    <div
      v-if="tab === 'local'"
      id="hg-mine-panel-local"
      class="hg-history-pane"
      role="tabpanel"
      aria-labelledby="hg-mine-tab-local"
    >
      <div v-if="!caps.storage" class="vbox-notice vbox-notice--warning" role="status">
        <span class="vbox-notice__icon" aria-hidden="true">
          <AppIcon name="alert" :size="16" />
        </span>
        <span>当前 VBox 不支持存储能力（storage），解析历史无法持久化保存。</span>
      </div>
      <div v-if="localError" class="vbox-notice vbox-notice--danger" role="alert">
        <span class="vbox-notice__icon" aria-hidden="true">
          <AppIcon name="alert" :size="16" />
        </span>
        <span>{{ localError }}</span>
      </div>

      <div v-if="!localLoaded" class="hg-tab-skeleton" aria-busy="true" aria-label="正在读取解析历史">
        <div class="vbox-skeleton vbox-skeleton--line"></div>
        <div class="vbox-skeleton vbox-skeleton--line"></div>
        <div class="vbox-skeleton vbox-skeleton--line vbox-skeleton--short"></div>
      </div>
      <div v-else-if="!localState.history.length" class="vbox-empty vbox-empty--plain">
        <span class="vbox-empty__icon" aria-hidden="true">
          <AppIcon name="history" :size="22" />
        </span>
        <h2 class="vbox-empty__title">还没有本机解析记录</h2>
        <p class="vbox-empty__desc">解析视频后会记录在这里，仅保存视频 ID 与清晰度摘要。</p>
        <div class="vbox-empty__actions">
          <button type="button" class="vbox-btn vbox-btn--primary" @click="goParse">
            <AppIcon name="wand" :size="15" />
            <span>去解析</span>
          </button>
        </div>
      </div>
      <ul v-else class="history-list">
        <li v-for="item in localState.history" :key="item.vid" class="history-item">
          <div class="history-main">
            <div class="row">
              <span class="mono history-vid">{{ item.vid }}</span>
              <span class="badge">
                {{ item.codecMode === 'auto' ? '自动' : item.codecMode === 'software' ? '软解兼容' : '默认' }}
              </span>
              <span class="badge">类型 {{ item.contentType }}</span>
              <span class="badge badge-accent">{{ item.count }} 个清晰度</span>
            </div>
            <p class="meta">
              {{ formatTime(item.at) }}<template v-if="item.summary"> · {{ item.summary }}</template>
            </p>
          </div>
          <div class="row history-actions">
            <button
              type="button"
              class="vbox-btn vbox-btn--primary vbox-btn--sm"
              @click="rerunLocal(item)"
            >
              <AppIcon name="wand" :size="14" />
              <span>重新解析</span>
            </button>
            <button
              type="button"
              class="vbox-btn vbox-btn--sm"
              :disabled="removingVid === item.vid"
              @click="removeLocal(item)"
            >
              {{ removingVid === item.vid ? '删除中…' : '删除' }}
            </button>
          </div>
        </li>
      </ul>
    </div>

    <div
      v-else-if="tab === 'remote'"
      id="hg-mine-panel-remote"
      class="hg-history-pane"
      role="tabpanel"
      aria-labelledby="hg-mine-tab-remote"
    >
      <div v-if="!caps.auth" class="vbox-notice vbox-notice--warning" role="status">
        <span class="vbox-notice__icon" aria-hidden="true">
          <AppIcon name="alert" :size="16" />
        </span>
        <span>
          <strong class="vbox-notice__title">当前 VBox 未提供登录能力</strong>
          <span class="vbox-notice__desc">需要支持 auth.login 的 VBox 版本才能读取云端观看记录。</span>
        </span>
      </div>

      <template v-else>
        <div
          v-if="(remoteLoading && !remoteLoaded) || (!remoteAuthChecked && !remoteError)"
          class="hg-tab-skeleton"
          aria-busy="true"
          aria-label="正在读取云端观看记录"
        >
          <div class="vbox-skeleton vbox-skeleton--line"></div>
          <div class="vbox-skeleton vbox-skeleton--line"></div>
          <div class="vbox-skeleton vbox-skeleton--line vbox-skeleton--short"></div>
        </div>

        <div v-else-if="remoteError" class="vbox-empty vbox-empty--plain" role="alert">
          <span class="vbox-empty__icon" aria-hidden="true">
            <AppIcon name="alert" :size="22" />
          </span>
          <h2 class="vbox-empty__title">读取云端观看记录失败</h2>
          <p class="vbox-empty__desc">{{ remoteError }}</p>
          <div class="vbox-empty__actions">
            <button type="button" class="vbox-btn vbox-btn--primary" @click="loadRemote(true)">
              <AppIcon name="refresh" :size="15" />
              <span>重试</span>
            </button>
            <button v-if="remoteAuthExpired" type="button" class="vbox-btn" @click="emit('login')">
              重新登录
            </button>
          </div>
        </div>

        <div v-else-if="!remoteLoggedIn" class="vbox-empty vbox-empty--plain">
          <span class="vbox-empty__icon" aria-hidden="true">
            <AppIcon name="user" :size="22" />
          </span>
          <h2 class="vbox-empty__title">登录后查看云端观看记录</h2>
          <p class="vbox-empty__desc">
            观看进度由红果账号同步；登录窗口由 VBox 宿主管理，Cookie 不会暴露给插件脚本。
          </p>
          <div class="vbox-empty__actions">
            <button type="button" class="vbox-btn vbox-btn--primary" @click="emit('login')">
              <AppIcon name="user" :size="15" />
              <span>去登录</span>
            </button>
          </div>
        </div>

        <div v-else-if="!remoteEntries.length" class="vbox-empty vbox-empty--plain">
          <span class="vbox-empty__icon" aria-hidden="true">
            <AppIcon name="history" :size="22" />
          </span>
          <h2 class="vbox-empty__title">暂无云端观看记录</h2>
          <p class="vbox-empty__desc">去播放短剧并登录账号后，观看进度会同步到这里。</p>
          <div class="vbox-empty__actions">
            <button type="button" class="vbox-btn" @click="loadRemote(true)">刷新</button>
          </div>
        </div>

        <div v-else class="vbox-poster-grid">
          <PosterCard
            v-for="entry in remoteEntries"
            :key="`${entry.seriesId}|${entry.episodeId}`"
            :title="entry.seriesTitle"
            :cover="entry.cover"
            :badge="progressPercent(entry) > 0 ? { text: `${progressPercent(entry)}%` } : null"
            :progress="progressPercent(entry)"
            :subtitle="watchEpisodeLabel(entry)"
            :description="`${clockMs(entry.positionMs)} / ${clockMs(entry.durationMs)} · ${formatTime(entry.updatedAt)}`"
            :aria-label="`继续观看 ${entry.seriesTitle} ${watchEpisodeLabel(entry)}`"
            hint="点击继续观看"
            @open="continueWatching(entry)"
          >
            <template #actions>
              <button
                type="button"
                class="vbox-poster-card__action"
                :aria-label="`继续观看 ${entry.seriesTitle}`"
                title="继续观看"
                @click.stop="continueWatching(entry)"
              >
                <AppIcon name="play" :size="15" filled />
              </button>
              <button
                type="button"
                class="vbox-poster-card__action"
                :aria-label="`查看 ${entry.seriesTitle} 详情`"
                title="查看详情"
                @click.stop="goPlay(entry.seriesId)"
              >
                <AppIcon name="arrowRight" :size="15" />
              </button>
            </template>
          </PosterCard>
        </div>
      </template>
    </div>

  </div>
</template>
