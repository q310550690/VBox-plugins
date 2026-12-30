<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Detail page: metadata, episodes, favorites, in-app playback/download and
// official-platform fallback.
import { computed, ref, watch } from 'vue'
import { AppIcon, MediaCover, PageScroll, VideoPosterShelf } from '@vbox/ui-kit'
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { EpisodeItem, MediaDetail, MediaItem, MediaSource } from '../api/types'
import { fetchGagaDetail, fetchGagaRelated } from '../api/gaga'
import { fetchVikiDetail } from '../api/viki'
import { fetchYouTubeVideo, youtubeInfoToDetail } from '../api/youtube'
import { fetchJellyfinDetail } from '../api/jellyfin'
import {
  cleanText,
  formatDateTime,
  formatDuration,
  freeLabel,
  kindLabel,
  sourceName,
  sourceShort,
} from '../format'
import { describeHostError, getHttpClient, getVbox, openExternalUrl, showToast } from '../vbox-client'
import { openDetail, toPosters } from '../poster'
import { isFavorite, recordHistory, toggleFavorite } from '../services/library'
import { loadSourceConfig, directEntryToItem } from '../services/sources'
import {
  downloadInVbox,
  isPlayableSource,
  playInVbox,
  resolveEpisodePlay,
  resolveItemPlay,
} from '../services/playback'
import type { PlaySource } from '../services/playback'
import PageHeader from '../components/PageHeader.vue'

const props = withDefaults(
  defineProps<{
    source: string
    sourceId: string
    slug?: string
  }>(),
  { slug: '' },
)

const client = getHttpClient()
const vbox = getVbox()
const loading = ref(true)
const error = ref('')
const detail = ref<MediaDetail | null>(null)
const related = ref<MediaItem[]>([])
const favorited = ref(false)
const actionBusy = ref(false)
const historySavedAt = ref(0)

let seq = 0

const source = computed<MediaSource>(() => {
  if (
    props.source === 'viki' ||
    props.source === 'youtube' ||
    props.source === 'jellyfin' ||
    props.source === 'direct'
  ) {
    return props.source
  }
  return 'gaga'
})
const sourceLabel = computed(() => sourceName(source.value))
const pageTitle = computed(() => detail.value?.title || '剧集详情')
const initial = computed(() => Array.from(detail.value?.title?.trim() || '影')[0] || '影')
const relatedPosters = computed<VideoPosterItem[]>(() => toPosters(related.value))
const playable = computed(() => Boolean(detail.value && isPlayableSource(detail.value.source)))

const firstPlayableEpisode = computed<EpisodeItem | null>(() => {
  const episodes = detail.value?.episodes ?? []
  return (
    episodes.find((episode) => episode.available && episode.playable) ||
    episodes.find((episode) => episode.playable) ||
    null
  )
})

const primaryPlayLabel = computed(() => {
  if (!detail.value) return '在 VBox 播放'
  if (detail.value.source === 'jellyfin' && firstPlayableEpisode.value) {
    const number = firstPlayableEpisode.value.episode
    return number ? `播放第 ${number} 集` : '播放第一集'
  }
  return '在 VBox 播放'
})

const primaryDownloadLabel = computed(() => {
  if (detail.value?.source === 'jellyfin' && firstPlayableEpisode.value) return '下载第一集'
  return '下载'
})

const metaParts = computed<string[]>(() => {
  const item = detail.value
  if (!item) return []
  const parts: string[] = [sourceLabel.value]
  if (item.channelName && item.channelName !== sourceLabel.value && item.source === 'youtube') {
    parts.push(item.channelName)
  }
  if (item.publishedText) parts.push(item.publishedText)
  if (item.year) parts.push(String(item.year))
  const kind = kindLabel(item.kind)
  if (kind) parts.push(kind)
  const free = freeLabel(item)
  if (free) parts.push(free)
  if (item.rating) parts.push(`评分 ${item.rating.toFixed(1)}`)
  if (item.countries.length) parts.push(item.countries.join(' / '))
  if (item.durationMin) parts.push(`${item.durationMin} 分钟`)
  if (item.durationSec) {
    const duration = formatDuration(item.durationSec)
    if (duration) parts.push(duration)
  }
  if (item.episodeCount) parts.push(`共 ${item.episodeCount} 集`)
  else if (item.episodes.length) parts.push(`共 ${item.episodes.length} 集`)
  return parts
})

const descriptionText = computed(() => cleanText(detail.value?.description) || '暂无简介。')
const actorsText = computed(() => detail.value?.actors?.join(' / ') || '')
const directorsText = computed(() => detail.value?.directors?.join(' / ') || '')
const languagesText = computed(() => detail.value?.languages?.join(' / ') || '')
const subtitlesText = computed(() => detail.value?.subtitles?.slice(0, 8).join(' / ') || '')
const tagList = computed(() => detail.value?.tags.slice(0, 20) ?? [])

const availableEpisodeCount = computed(
  () => detail.value?.episodes.filter((episode) => episode.available).length ?? 0,
)

const noticeText = computed(() => {
  if (!detail.value) return ''
  if (detail.value.source === 'youtube') {
    return '该内容来自官方 YouTube 频道的公开视频，在 VBox 内通过公开解析接口播放；下载是否成功取决于公开 HLS 流，请遵守平台条款。'
  }
  if (detail.value.source === 'jellyfin') {
    return '内容来自你自己的 Jellyfin 媒体服务器，播放和下载使用你的服务器直链；请确保你拥有访问该媒体的权限。'
  }
  if (detail.value.source === 'direct') {
    return '内容来自你添加的自定义直链 / M3U 媒体，播放与下载会直接访问该地址；请确保你有权访问和使用该媒体。'
  }
  return '本插件聚合公开目录信息，不代理或破解付费内容；点击「去官方观看」会在系统浏览器打开对应平台。会员、付费与 DRM 内容以官方平台为准。'
})

const sourceLineLabel = computed(() => {
  if (detail.value?.source === 'direct') return '媒体地址'
  if (detail.value?.source === 'jellyfin') return 'Jellyfin 页面'
  return '官方页面'
})

function summaryOf(item: MediaDetail): MediaItem {
  return {
    key: item.key,
    source: item.source,
    sourceId: item.sourceId,
    slug: item.slug,
    title: item.title,
    localTitle: item.localTitle,
    year: item.year,
    cover: item.cover,
    description: item.description,
    tags: item.tags,
    countries: item.countries,
    freeTier: item.freeTier,
    isSeries: item.isSeries,
    kind: item.kind,
    rating: item.rating,
    url: item.url,
    isComingSoon: item.isComingSoon,
    durationMin: item.durationMin,
    actors: item.actors,
    directors: item.directors,
    channelName: item.channelName,
    publishedText: item.publishedText,
    playUrl: item.playUrl,
    durationSec: item.durationSec,
    playable: item.playable,
  }
}

async function loadDetail(): Promise<void> {
  const current = ++seq
  loading.value = true
  error.value = ''
  detail.value = null
  related.value = []
  favorited.value = false
  try {
    if (!client) throw new Error('未检测到 VBox 宿主')
    if (!props.sourceId) throw new Error('缺少剧集 ID')
    if (source.value === 'viki') {
      const result = await fetchVikiDetail(client, props.sourceId)
      if (current !== seq) return
      detail.value = result
    } else if (source.value === 'youtube') {
      const info = await fetchYouTubeVideo(client, props.sourceId)
      if (current !== seq) return
      detail.value = youtubeInfoToDetail(info)
    } else if (source.value === 'jellyfin') {
      const config = await loadSourceConfig()
      if (!config.jellyfin) throw new Error('请先在「媒体库」配置 Jellyfin 服务器')
      const result = await fetchJellyfinDetail(client, config.jellyfin, props.sourceId)
      if (current !== seq) return
      detail.value = result
    } else if (source.value === 'direct') {
      const config = await loadSourceConfig()
      const entry = config.direct.find((value) => value.id === props.sourceId)
      if (!entry) throw new Error('直链媒体不存在，可能在「媒体库」中已被移除')
      if (current !== seq) return
      const item = directEntryToItem(entry)
      detail.value = { ...item, episodes: [], related: [], releaseStatus: '自定义直链' }
    } else {
      const slug = props.slug.trim() || 'video'
      const [result, relatedItems] = await Promise.all([
        fetchGagaDetail(client, props.sourceId, slug),
        fetchGagaRelated(client, props.sourceId, slug).catch(() => [] as MediaItem[]),
      ])
      if (current !== seq) return
      detail.value = { ...result, related: relatedItems }
      related.value = relatedItems
    }
    if (!detail.value) return
    const summary = summaryOf(detail.value)
    void recordHistory(summary)
    historySavedAt.value = Date.now()
    try {
      favorited.value = await isFavorite(summary.key)
    } catch {
      favorited.value = false
    }
  } catch (err) {
    if (current === seq) error.value = describeHostError(err)
  } finally {
    if (current === seq) loading.value = false
  }
}

function goBack(): void {
  location.hash = '#/home'
}

async function openOfficial(url?: string): Promise<void> {
  const target = url || detail.value?.url
  if (!target || actionBusy.value) return
  actionBusy.value = true
  try {
    const result = await openExternalUrl(target)
    if (result === 'copied') showToast(vbox, '未能打开浏览器，已复制官方链接')
    else if (result === 'failed') showToast(vbox, '打开官方页面失败，请手动复制链接')
  } finally {
    actionBusy.value = false
  }
}

async function openEpisodeOfficial(episode: EpisodeItem): Promise<void> {
  if (!episode.available) {
    showToast(vbox, episode.statusText || '该集暂未上线')
    return
  }
  await openOfficial(episode.url)
}

async function runPlay(resolver: () => Promise<PlaySource>): Promise<void> {
  if (actionBusy.value) return
  actionBusy.value = true
  try {
    const source = await resolver()
    await playInVbox(source)
  } catch (err) {
    showToast(vbox, `播放失败：${describeHostError(err)}`)
  } finally {
    actionBusy.value = false
  }
}

function onPlayPrimary(): void {
  const current = detail.value
  if (!current) return
  if (current.source === 'jellyfin' && firstPlayableEpisode.value) {
    onPlayEpisode(firstPlayableEpisode.value)
    return
  }
  void runPlay(() => resolveItemPlay(summaryOf(current)))
}

function onEpisodeClick(episode: EpisodeItem): void {
  const current = detail.value
  if (current && episode.playable && episode.streamUrl) {
    void runPlay(() => resolveEpisodePlay(current, episode))
    return
  }
  void openEpisodeOfficial(episode)
}

function onPlayEpisode(episode: EpisodeItem): void {
  const current = detail.value
  if (!current) return
  void runPlay(() => resolveEpisodePlay(current, episode))
}

async function onDownloadSource(
  resolve: () => Promise<PlaySource>,
  options: { seriesTitle?: string; episodeTitle?: string; cover?: string } = {},
): Promise<void> {
  if (actionBusy.value) return
  actionBusy.value = true
  try {
    const source = await resolve()
    const task = await downloadInVbox(source, options)
    showToast(vbox, `已加入 VBox 下载队列：${task.title}`)
  } catch (err) {
    showToast(vbox, `下载失败：${describeHostError(err)}`)
  } finally {
    actionBusy.value = false
  }
}

function onDownloadPrimary(): void {
  const current = detail.value
  if (!current) return
  if (current.source === 'jellyfin' && firstPlayableEpisode.value) {
    onDownloadEpisode(firstPlayableEpisode.value)
    return
  }
  void onDownloadSource(() => resolveItemPlay(summaryOf(current)), {
    seriesTitle: current.title,
    cover: current.cover,
  })
}

function onDownloadEpisode(episode: EpisodeItem): void {
  const current = detail.value
  if (!current || !episode.streamUrl) return
  const suffix = episode.episode ? ` 第 ${episode.episode} 集` : ''
  void onDownloadSource(() => resolveEpisodePlay(current, episode), {
    seriesTitle: current.title,
    episodeTitle: `${episode.title}${suffix}`.trim(),
    cover: current.cover,
  })
}

async function onToggleFavorite(): Promise<void> {
  const current = detail.value
  if (!current || actionBusy.value) return
  actionBusy.value = true
  try {
    const next = await toggleFavorite(summaryOf(current))
    favorited.value = next
    showToast(vbox, next ? '已收藏' : '已取消收藏')
  } catch (err) {
    showToast(vbox, `收藏失败：${describeHostError(err)}`)
  } finally {
    actionBusy.value = false
  }
}

async function copyOfficialLink(): Promise<void> {
  const current = detail.value
  if (!current) return
  if (!vbox || !vbox.ui || typeof vbox.ui.copyText !== 'function') {
    showToast(vbox, '当前宿主不支持复制链接')
    return
  }
  try {
    await vbox.ui.copyText(current.url)
    showToast(vbox, '已复制链接')
  } catch (err) {
    showToast(vbox, `复制失败：${describeHostError(err)}`)
  }
}

function onRelatedOpen(poster: VideoPosterItem): void {
  const item = related.value.find((entry) => entry.key === poster.id)
  if (item) openDetail(item)
}

function episodeHint(episode: EpisodeItem): string {
  const parts = [`第 ${episode.episode ?? '?'} 集`]
  if (episode.title && !/^第\s*\d+\s*集$/.test(episode.title)) parts.push(episode.title)
  if (episode.playable) parts.push('VBox 内播放')
  if (episode.freeTier && episode.freeTier > 0) parts.push('免费')
  if (!episode.available && episode.statusText) parts.push(episode.statusText)
  return parts.join(' · ')
}

watch(
  () => [props.source, props.sourceId, props.slug] as const,
  () => {
    void loadDetail()
  },
  { immediate: true },
)

// Used in template to show the local history timestamp after opening.
const lastOpenedText = computed(() => (historySavedAt.value ? formatDateTime(historySavedAt.value) : ''))
</script>

<template>
  <div class="pride-subpage">
    <PageScroll>
      <div class="vbox-page-content">
        <PageHeader :title="pageTitle" @back="goBack" />

        <div class="vbox-page-body pride-detail-body">
          <div v-if="loading" class="vbox-empty vbox-empty--plain vbox-empty--fill pride-detail-state" role="status">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="loader" :size="26" class="vbox-video-spin" />
            </span>
            <h2 class="vbox-empty__title">正在加载详情…</h2>
            <p class="vbox-empty__desc">正在获取 {{ sourceLabel }} 的内容信息</p>
          </div>

          <div v-else-if="error || !detail" class="vbox-empty vbox-empty--plain vbox-empty--fill pride-detail-state" role="alert">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="alert" :size="26" />
            </span>
            <h2 class="vbox-empty__title">详情加载失败</h2>
            <p class="vbox-empty__desc">{{ error || '未获取到内容详情' }}</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn vbox-btn--primary" @click="loadDetail()">
                重新加载
              </button>
            </div>
          </div>

          <template v-else>
            <section class="vbox-card pride-detail-hero" aria-label="剧集信息">
              <div class="pride-detail-cover-wrap">
                <MediaCover
                  :src="detail.cover || ''"
                  :alt="detail.title"
                  :fallback-text="initial"
                  icon="clapperboard"
                  class="pride-detail-cover"
                />
              </div>

              <div class="pride-detail-info">
                <div class="pride-detail-heading">
                  <span class="vbox-tag pride-source-tag">
                    {{ sourceShort(detail.source) }}
                  </span>
                  <h1 class="pride-detail-title">{{ detail.title }}</h1>
                  <p v-if="detail.localTitle" class="pride-detail-local">{{ detail.localTitle }}</p>
                </div>

                <div class="pride-detail-meta">
                  <span v-for="part in metaParts" :key="part" class="vbox-hint">{{ part }}</span>
                </div>

                <div v-if="tagList.length" class="pride-detail-tags">
                  <span v-for="tag in tagList" :key="tag" class="vbox-tag">{{ tag }}</span>
                </div>

                <p class="pride-detail-desc">{{ descriptionText }}</p>

                <dl v-if="actorsText || directorsText || languagesText || subtitlesText" class="pride-detail-facts">
                  <template v-if="actorsText">
                    <dt>演员</dt>
                    <dd>{{ actorsText }}</dd>
                  </template>
                  <template v-if="directorsText">
                    <dt>导演</dt>
                    <dd>{{ directorsText }}</dd>
                  </template>
                  <template v-if="languagesText">
                    <dt>语言</dt>
                    <dd>{{ languagesText }}</dd>
                  </template>
                  <template v-if="subtitlesText">
                    <dt>字幕</dt>
                    <dd>{{ subtitlesText }}</dd>
                  </template>
                </dl>

                <div class="pride-detail-actions">
                  <button
                    v-if="playable"
                    type="button"
                    class="vbox-btn vbox-btn--primary vbox-btn--lg"
                    :disabled="actionBusy"
                    @click="onPlayPrimary"
                  >
                    <AppIcon name="play" :size="16" filled />
                    <span>{{ primaryPlayLabel }}</span>
                  </button>
                  <button
                    v-else
                    type="button"
                    class="vbox-btn vbox-btn--primary vbox-btn--lg"
                    :disabled="actionBusy"
                    @click="openOfficial()"
                  >
                    <AppIcon name="play" :size="16" />
                    <span>去 {{ sourceLabel }} 观看</span>
                  </button>

                  <button
                    v-if="playable"
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--lg"
                    :disabled="actionBusy"
                    @click="onDownloadPrimary"
                  >
                    <AppIcon name="download" :size="16" />
                    <span>{{ primaryDownloadLabel }}</span>
                  </button>

                  <button
                    v-if="detail.source === 'youtube'"
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--lg"
                    :disabled="actionBusy"
                    @click="openOfficial(detail.url)"
                  >
                    <AppIcon name="link" :size="16" />
                    <span>在 YouTube 打开</span>
                  </button>

                  <button
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--lg"
                    :disabled="actionBusy"
                    :aria-pressed="favorited"
                    @click="onToggleFavorite"
                  >
                    <AppIcon name="star" :size="16" :weight="favorited ? 'line-duotone' : 'linear'" />
                    <span>{{ favorited ? '已收藏' : '收藏' }}</span>
                  </button>
                  <button
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--lg"
                    @click="copyOfficialLink"
                  >
                    <AppIcon name="link" :size="16" />
                    <span>复制链接</span>
                  </button>
                </div>

                <p class="vbox-hint pride-detail-source-line">
                  {{ sourceLineLabel }}：{{ detail.url }}
                  <template v-if="lastOpenedText"> · 已记入观看记录</template>
                </p>
              </div>
            </section>

            <div class="vbox-notice vbox-notice--info pride-detail-notice" role="note">
              <span class="vbox-notice__icon" aria-hidden="true">
                <AppIcon name="info" :size="16" />
              </span>
              <span>{{ noticeText }}</span>
            </div>

            <section v-if="detail.episodes.length" class="vbox-panel pride-detail-episodes" aria-label="选集">
              <div class="pride-detail-section-head">
                <h2 class="vbox-section-title">选集</h2>
                <span class="vbox-hint">
                  已上线 {{ availableEpisodeCount }} / 共 {{ detail.episodes.length }} 集
                </span>
              </div>
              <div class="pride-episode-grid">
                <div
                  v-for="episode in detail.episodes"
                  :key="episode.id"
                  class="pride-episode-item"
                >
                  <button
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--sm pride-episode-btn"
                    :class="{ 'is-unavailable': !episode.available }"
                    :disabled="!episode.available"
                    :title="episodeHint(episode)"
                    @click="onEpisodeClick(episode)"
                  >
                    <span class="pride-episode-num">EP {{ episode.episode ?? '?' }}</span>
                    <span
                      v-if="episode.playable"
                      class="pride-episode-flag is-playable"
                    >
                      VBox 可播
                    </span>
                    <span
                      v-else-if="episode.freeTier && episode.freeTier > 0 && episode.available"
                      class="pride-episode-flag is-free"
                    >
                      免费
                    </span>
                    <span
                      v-else-if="!episode.available && episode.statusText"
                      class="pride-episode-flag"
                    >
                      {{ episode.statusText }}
                    </span>
                  </button>
                  <button
                    v-if="episode.playable"
                    type="button"
                    class="vbox-btn vbox-btn--quiet vbox-btn--sm pride-episode-download"
                    :disabled="actionBusy || !episode.available"
                    :aria-label="`下载第 ${episode.episode ?? '?'} 集`"
                    title="下载本集"
                    @click="onDownloadEpisode(episode)"
                  >
                    <AppIcon name="download" :size="14" />
                  </button>
                </div>
              </div>
              <p class="vbox-hint pride-episode-tip">
                {{
                  detail.source === 'jellyfin'
                    ? '点击剧集在 VBox 内播放；右侧按钮可下载该集。'
                    : '点击已上线剧集会在浏览器打开官方对应剧集页面。'
                }}
              </p>
            </section>

            <section v-else-if="detail.episodeCount" class="vbox-panel pride-detail-episodes">
              <div class="pride-detail-section-head">
                <h2 class="vbox-section-title">剧集信息</h2>
                <span class="vbox-hint">共 {{ detail.episodeCount }} 集</span>
              </div>
              <p class="vbox-hint">
                {{ sourceLabel }} 的剧集列表与播放请在官方页面查看，点击「去 {{ sourceLabel }} 观看」即可跳转。
              </p>
            </section>

            <section v-if="detail.trailerUrl" class="pride-detail-trailer">
              <button type="button" class="vbox-btn vbox-btn--quiet" @click="openOfficial(detail.trailerUrl)">
                <AppIcon name="play" :size="15" />
                <span>查看预告片（官方页面）</span>
              </button>
            </section>

            <section v-if="relatedPosters.length" class="pride-detail-related" aria-label="相关推荐">
              <VideoPosterShelf title="相关推荐" :items="relatedPosters" @open="onRelatedOpen" />
            </section>
          </template>
        </div>
      </div>
    </PageScroll>
  </div>
</template>
