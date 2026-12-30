<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Media library page: connect a user's own Jellyfin server and manage direct
// media links / M3U playlists for in-app playback and download.
import { computed, onMounted, ref } from 'vue'
import { AppIcon, PageScroll, VideoPosterGrid } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { MediaItem } from '../api/types'
import {
  fetchJellyfinLibrary,
  fetchJellyfinUsers,
  normalizeJellyfinBase,
} from '../api/jellyfin'
import { describeHostError, getHttpClient, getVbox, showToast } from '../vbox-client'
import {
  addDirectEntries,
  clearJellyfinConfig,
  directEntryToItem,
  hashId,
  loadSourceConfig,
  parseM3u,
  removeDirectEntry,
  saveJellyfinConfig,
} from '../services/sources'
import type { DirectEntry } from '../services/sources'
import { openDetail, openRoute, toPosters } from '../poster'
import PageHeader from '../components/PageHeader.vue'

const client = getHttpClient()
const vbox = getVbox()

const loadingConfig = ref(true)
const jellyfinUrl = ref('')
const jellyfinKey = ref('')
const jellyfinUserName = ref('')
const jellyfinUserId = ref('')
const jellyfinItems = ref<MediaItem[]>([])
const jellyfinLoading = ref(false)
const jellyfinSaving = ref(false)
const jellyfinError = ref('')
const jellyfinStatus = ref('')

const directTitle = ref('')
const directUrl = ref('')
const directGroup = ref('')
const directEntries = ref<DirectEntry[]>([])
const m3uText = ref('')
const directError = ref('')

const jellyfinPosters = computed<VideoPosterItem[]>(() => toPosters(jellyfinItems.value))
const directItems = computed<MediaItem[]>(() => directEntries.value.map((entry) => directEntryToItem(entry)))
const jellyfinItemByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const item of jellyfinItems.value) map.set(item.key, item)
  return map
})
const directItemByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const item of directItems.value) map.set(item.key, item)
  return map
})

async function loadJellyfinFromConfig(config: { url: string; apiKey: string; userId?: string }): Promise<void> {
  if (!client) throw new Error('未检测到 VBox 宿主')
  jellyfinLoading.value = true
  jellyfinError.value = ''
  try {
    const library = await fetchJellyfinLibrary(client, config)
    jellyfinItems.value = library.items
    const users = await fetchJellyfinUsers(client, config).catch(() => [])
    const user = users.find((entry) => entry.id === library.userId) || users[0]
    jellyfinUserName.value = user?.name || ''
    jellyfinUserId.value = library.userId
    jellyfinStatus.value = `已连接${jellyfinUserName.value ? `：${jellyfinUserName.value}` : ''} · ${library.items.length} 部`
  } catch (err) {
    jellyfinError.value = describeHostError(err)
    jellyfinItems.value = []
    jellyfinStatus.value = ''
  } finally {
    jellyfinLoading.value = false
  }
}

async function connectJellyfin(): Promise<void> {
  directError.value = ''
  jellyfinError.value = ''
  if (!client || jellyfinSaving.value) return
  jellyfinSaving.value = true
  try {
    const base = normalizeJellyfinBase(jellyfinUrl.value)
    const apiKey = jellyfinKey.value.trim()
    if (!apiKey) throw new Error('请输入 Jellyfin API Key')
    const users = await fetchJellyfinUsers(client, { url: base, apiKey })
    const user = users[0]
    await saveJellyfinConfig({ url: base, apiKey, userId: user.id })
    jellyfinUrl.value = base
    jellyfinKey.value = apiKey
    jellyfinUserName.value = user.name
    jellyfinUserId.value = user.id
    jellyfinStatus.value = `连接成功：${user.name}，正在加载媒体库…`
    await loadJellyfinFromConfig({ url: base, apiKey, userId: user.id })
    showToast(vbox, 'Jellyfin 已连接')
  } catch (err) {
    jellyfinError.value = describeHostError(err)
    jellyfinStatus.value = ''
  } finally {
    jellyfinSaving.value = false
  }
}

async function disconnectJellyfin(): Promise<void> {
  await clearJellyfinConfig()
  jellyfinKey.value = ''
  jellyfinUserName.value = ''
  jellyfinUserId.value = ''
  jellyfinItems.value = []
  jellyfinStatus.value = ''
  jellyfinError.value = ''
  showToast(vbox, '已断开 Jellyfin')
}

async function refreshJellyfin(): Promise<void> {
  if (!jellyfinUrl.value.trim() || !jellyfinKey.value.trim()) {
    showToast(vbox, '请先填写并连接 Jellyfin')
    return
  }
  const config = { url: normalizeJellyfinBase(jellyfinUrl.value), apiKey: jellyfinKey.value.trim(), userId: jellyfinUserId.value || undefined }
  await saveJellyfinConfig(config)
  await loadJellyfinFromConfig(config)
}

async function refreshDirectEntries(): Promise<void> {
  const config = await loadSourceConfig()
  directEntries.value = config.direct
}

async function addDirect(): Promise<void> {
  directError.value = ''
  const url = directUrl.value.trim()
  const title = directTitle.value.trim()
  if (!/^https?:\/\//i.test(url)) {
    directError.value = '请输入 http(s) 开头的媒体直链（MP4 / M3U8 等）'
    return
  }
  const entryTitle = title || url.split('/').pop()?.split('?')[0] || '未命名媒体'
  try {
    await addDirectEntries([
      {
        id: hashId(`${url}|${entryTitle}`),
        title: entryTitle,
        url,
        group: directGroup.value.trim() || undefined,
      },
    ])
    await refreshDirectEntries()
    directTitle.value = ''
    directUrl.value = ''
    showToast(vbox, '已添加直链媒体')
  } catch (err) {
    directError.value = describeHostError(err)
  }
}

async function importM3u(): Promise<void> {
  directError.value = ''
  const text = m3uText.value.trim()
  if (!text) {
    directError.value = '请粘贴 M3U / M3U8 播放列表内容'
    return
  }
  const entries = parseM3u(text)
  if (!entries.length) {
    directError.value = '没有解析到有效的媒体地址'
    return
  }
  try {
    const before = directEntries.value.length
    await addDirectEntries(entries)
    await refreshDirectEntries()
    m3uText.value = ''
    const added = Math.max(0, directEntries.value.length - before)
    showToast(vbox, `已导入 ${added} 个媒体${added < entries.length ? '（已跳过重复项）' : ''}`)
  } catch (err) {
    directError.value = describeHostError(err)
  }
}

async function removeDirect(id: string): Promise<void> {
  try {
    await removeDirectEntry(id)
    await refreshDirectEntries()
    showToast(vbox, '已移除直链媒体')
  } catch (err) {
    directError.value = describeHostError(err)
  }
}

function openJellyfin(poster: VideoPosterItem): void {
  const item = jellyfinItemByKey.value.get(poster.id)
  if (item) openDetail(item)
}

function openDirect(entry: DirectEntry): void {
  const item = directItemByKey.value.get(`direct:${entry.id}`)
  if (item) openDetail(item)
}

function goHome(): void {
  location.hash = '#/home'
}

onMounted(async () => {
  try {
    const config = await loadSourceConfig()
    directEntries.value = config.direct
    if (config.jellyfin) {
      jellyfinUrl.value = config.jellyfin.url
      jellyfinKey.value = config.jellyfin.apiKey
      jellyfinUserId.value = config.jellyfin.userId || ''
      await loadJellyfinFromConfig(config.jellyfin)
    }
  } catch (err) {
    directError.value = describeHostError(err)
  } finally {
    loadingConfig.value = false
  }
})
</script>

<template>
  <div class="pride-subpage">
    <PageScroll>
      <div class="vbox-page-content">
        <PageHeader title="媒体库" @back="goHome">
          <template #actions>
            <button
              type="button"
              class="vbox-icon-btn"
              title="片库筛选"
              aria-label="片库筛选"
              @click="openRoute('filter')"
            >
              <AppIcon name="filter" :size="16" />
            </button>
          </template>
        </PageHeader>

        <div class="vbox-page-body pride-library-body">
          <p class="vbox-hint">
            这里接入你自己的媒体：Jellyfin 服务器或自定义直链 / M3U8。播放与下载都走 VBox
            原生播放器和下载队列；请确保你有权访问这些媒体。远程 Jellyfin / 直链域名需加入插件
            <code>plugin.json</code> 的 <code>net</code> 白名单（默认已包含
            <code>localhost</code> / <code>127.0.0.1</code> 及部分测试域名）。
          </p>

          <section class="vbox-panel pride-library-section" aria-label="Jellyfin 配置">
            <div class="pride-library-section-head">
              <h2 class="vbox-section-title">Jellyfin 服务器</h2>
              <span v-if="jellyfinStatus" class="vbox-hint">{{ jellyfinStatus }}</span>
            </div>

            <div class="pride-library-form">
              <label class="pride-library-field">
                <span class="vbox-field-label">服务器地址</span>
                <div class="vbox-input-wrap">
                  <input
                    v-model="jellyfinUrl"
                    class="vbox-input"
                    type="url"
                    inputmode="url"
                    autocomplete="off"
                    placeholder="http://127.0.0.1:8096"
                    @keydown.enter.prevent="connectJellyfin"
                  />
                </div>
              </label>
              <label class="pride-library-field">
                <span class="vbox-field-label">API Key</span>
                <div class="vbox-input-wrap">
                  <input
                    v-model="jellyfinKey"
                    class="vbox-input"
                    type="password"
                    autocomplete="off"
                    placeholder="Jellyfin 控制台 → API 密钥"
                    @keydown.enter.prevent="connectJellyfin"
                  />
                </div>
              </label>
              <div class="pride-library-form-actions">
                <button
                  type="button"
                  class="vbox-btn vbox-btn--primary"
                  :disabled="jellyfinSaving || loadingConfig"
                  @click="connectJellyfin"
                >
                  <AppIcon :name="jellyfinSaving ? 'loader' : 'link'" :size="15" :class="{ 'vbox-video-spin': jellyfinSaving }" />
                  <span>{{ jellyfinSaving ? '正在连接…' : '连接 / 保存' }}</span>
                </button>
                <button
                  type="button"
                  class="vbox-btn vbox-btn--quiet"
                  :disabled="jellyfinLoading"
                  @click="refreshJellyfin"
                >
                  <AppIcon name="refresh" :size="15" />
                  <span>刷新片库</span>
                </button>
                <button
                  v-if="jellyfinUrl || jellyfinKey"
                  type="button"
                  class="vbox-btn vbox-btn--quiet"
                  @click="disconnectJellyfin"
                >
                  <AppIcon name="close" :size="15" />
                  <span>断开</span>
                </button>
              </div>
            </div>

            <div v-if="jellyfinError" class="vbox-notice vbox-notice--danger" role="alert">
              <span class="vbox-notice__icon" aria-hidden="true">
                <AppIcon name="alert" :size="16" />
              </span>
              <span>{{ jellyfinError }}</span>
            </div>

            <VideoPosterGrid
              v-if="jellyfinLoading || jellyfinItems.length"
              :items="jellyfinPosters"
              :loading="jellyfinLoading"
              :auto-load-more="false"
              empty-title="Jellyfin 媒体库为空"
              empty-desc="请在 Jellyfin 中添加电影或剧集后刷新。"
              @open="openJellyfin"
            />
          </section>

          <section class="vbox-panel pride-library-section" aria-label="直链媒体">
            <div class="pride-library-section-head">
              <h2 class="vbox-section-title">自定义直链 / M3U8</h2>
              <span class="vbox-hint">{{ directEntries.length }} 个媒体</span>
            </div>

            <div class="pride-library-form">
              <label class="pride-library-field">
                <span class="vbox-field-label">标题（可选）</span>
                <div class="vbox-input-wrap">
                  <input
                    v-model="directTitle"
                    class="vbox-input"
                    type="text"
                    autocomplete="off"
                    placeholder="例如：我的收藏 - 第一集"
                    @keydown.enter.prevent="addDirect"
                  />
                </div>
              </label>
              <label class="pride-library-field">
                <span class="vbox-field-label">媒体地址（MP4 / M3U8 直链）</span>
                <div class="vbox-input-wrap">
                  <input
                    v-model="directUrl"
                    class="vbox-input"
                    type="url"
                    inputmode="url"
                    autocomplete="off"
                    placeholder="https://example.com/video.mp4 或 .m3u8"
                    @keydown.enter.prevent="addDirect"
                  />
                </div>
              </label>
              <label class="pride-library-field">
                <span class="vbox-field-label">分组（可选）</span>
                <div class="vbox-input-wrap">
                  <input
                    v-model="directGroup"
                    class="vbox-input"
                    type="text"
                    autocomplete="off"
                    placeholder="例如：我的短剧"
                    @keydown.enter.prevent="addDirect"
                  />
                </div>
              </label>
              <div class="pride-library-form-actions">
                <button type="button" class="vbox-btn vbox-btn--primary" @click="addDirect">
                  <AppIcon name="play" :size="15" />
                  <span>添加直链</span>
                </button>
              </div>
            </div>

            <div class="vbox-panel vbox-panel--inset pride-library-m3u">
              <label class="pride-library-field">
                <span class="vbox-field-label">批量导入 M3U / M3U8 播放列表文本</span>
                <textarea
                  v-model="m3uText"
                  class="vbox-input pride-library-textarea"
                  rows="4"
                  placeholder="#EXTM3U&#10;#EXTINF:-1 tvg-name=&quot;示例剧集&quot; group-title=&quot;短剧&quot;,示例剧集&#10;https://example.com/episode1.m3u8"
                ></textarea>
              </label>
              <div class="pride-library-form-actions">
                <button type="button" class="vbox-btn vbox-btn--quiet" @click="importM3u">
                  <AppIcon name="arrowRight" :size="15" />
                  <span>解析并导入</span>
                </button>
              </div>
            </div>

            <div v-if="directError" class="vbox-notice vbox-notice--danger" role="alert">
              <span class="vbox-notice__icon" aria-hidden="true">
                <AppIcon name="alert" :size="16" />
              </span>
              <span>{{ directError }}</span>
            </div>

            <div v-if="directEntries.length" class="pride-source-list">
              <div v-for="entry in directEntries" :key="entry.id" class="pride-source-row">
                <div class="pride-source-row-main">
                  <span class="pride-source-row-title">{{ entry.title }}</span>
                  <span class="vbox-hint">{{ entry.group ? `${entry.group} · ` : '' }}{{ entry.url }}</span>
                </div>
                <div class="pride-source-row-actions">
                  <button
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--sm"
                    @click="openDirect(entry)"
                  >
                    <AppIcon name="play" :size="14" />
                    <span>详情</span>
                  </button>
                  <button
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--sm"
                    :aria-label="`移除 ${entry.title}`"
                    title="移除"
                    @click="removeDirect(entry.id)"
                  >
                    <AppIcon name="close" :size="14" />
                  </button>
                </div>
              </div>
            </div>
            <p v-else class="vbox-hint">还没有自定义直链媒体，添加后会出现在这里。</p>
          </section>
        </div>
      </div>
    </PageScroll>
  </div>
</template>
