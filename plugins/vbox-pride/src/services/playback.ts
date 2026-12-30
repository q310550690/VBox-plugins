// SPDX-License-Identifier: GPL-3.0-only
// In-app playback / download resolution for legal sources only:
// YouTube official public videos (via Invidious HLS), Jellyfin and direct links.
import type { MediaItem } from '../api/types'
import { YOUTUBE_HEADERS, fetchYouTubeVideo } from '../api/youtube'
import { buildJellyfinStreamUrl } from '../api/jellyfin'
import { getHttpClient, getVbox } from '../vbox-client'
import { loadSourceConfig } from './sources'

export interface PlaySource {
  url: string
  title: string
  subtitle?: string
  headers?: Record<string, string>
  referer?: string
  userAgent?: string
}

export function isPlayableSource(source: string): boolean {
  return source === 'youtube' || source === 'jellyfin' || source === 'direct'
}

export async function resolveYouTubePlay(videoId: string, title?: string): Promise<PlaySource> {
  const client = getHttpClient()
  if (!client) throw new Error('未检测到 VBox 宿主')
  const info = await fetchYouTubeVideo(client, videoId)
  const url = info.hlsUrl || info.progressiveUrl
  if (!url) throw new Error('未解析到可播放的公开视频流')
  return {
    url,
    title: title || info.title,
    subtitle: info.author,
    userAgent: YOUTUBE_HEADERS['User-Agent'],
  }
}

export async function resolveItemPlay(item: MediaItem): Promise<PlaySource> {
  if (item.source === 'youtube') {
    return resolveYouTubePlay(item.sourceId, item.title)
  }
  if (item.source === 'jellyfin') {
    const config = await loadSourceConfig()
    if (!config.jellyfin) throw new Error('请先在「媒体库」配置 Jellyfin 服务器')
    const url = item.playUrl || buildJellyfinStreamUrl(config.jellyfin, item.sourceId)
    return {
      url,
      title: item.title,
      subtitle: 'Jellyfin',
      userAgent: YOUTUBE_HEADERS['User-Agent'],
    }
  }
  if (item.source === 'direct') {
    const config = await loadSourceConfig()
    const entry = config.direct.find((value) => value.id === item.sourceId)
    const url = item.playUrl || item.url || entry?.url
    if (!url) throw new Error('直链媒体不存在，可能已被删除')
    return { url, title: item.title, subtitle: entry?.group || '自定义媒体' }
  }
  throw new Error('GagaOOLala / Viki 正片受 DRM 保护，无法在 VBox 内直接播放')
}

export async function resolveEpisodePlay(
  item: Pick<MediaItem, 'source' | 'title'>,
  episode: { streamUrl?: string; url: string; title: string; episode?: number },
): Promise<PlaySource> {
  const url = episode.streamUrl
  if (!url) throw new Error('该剧集没有可用的直链播放地址')
  if (item.source === 'jellyfin') {
    const suffix = episode.episode ? ` 第 ${episode.episode} 集` : ''
    return {
      url,
      title: `${item.title}${suffix}`,
      subtitle: episode.title,
      userAgent: YOUTUBE_HEADERS['User-Agent'],
    }
  }
  return { url, title: `${item.title} ${episode.title}`.trim() }
}

export async function playInVbox(source: PlaySource): Promise<void> {
  const vbox = getVbox()
  if (!vbox) throw new Error('未检测到 VBox 宿主')
  if (!vbox.player || typeof vbox.player.play !== 'function') {
    throw new Error('当前 VBox 宿主不支持插件播放')
  }
  const handle = await vbox.player.play({
    url: source.url,
    title: source.title,
    headers: source.headers,
    referer: source.referer,
    userAgent: source.userAgent,
  })
  // Surface asynchronous playback errors through the console; the host overlay
  // already displays its own error UI.
  try {
    handle.on('error', (error) => {
      try {
        vbox.log?.warn?.('[pride] playback error', error)
      } catch {
        // ignore
      }
    })
  } catch {
    // ignore
  }
}

export async function downloadInVbox(
  source: PlaySource,
  options: { seriesTitle?: string; episodeTitle?: string; cover?: string } = {},
): Promise<{ id: string; title: string }> {
  const vbox = getVbox()
  if (!vbox) throw new Error('未检测到 VBox 宿主')
  if (!vbox.download || typeof vbox.download.create !== 'function') {
    throw new Error('当前 VBox 宿主不支持下载')
  }
  const task = await vbox.download.create({
    url: source.url,
    title: source.title,
    seriesTitle: options.seriesTitle,
    episodeTitle: options.episodeTitle || source.title,
    cover: options.cover,
    headers: source.headers,
    referer: source.referer,
    userAgent: source.userAgent,
  })
  return { id: task.id, title: task.title }
}
