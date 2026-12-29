// SPDX-License-Identifier: GPL-3.0-only
// Resolve the public `iesdouyin /aweme/v1/play/` redirect inside the host
// network layer so mpv receives final CDN URLs (avoids mpv/ffmpeg redirect
// quirks and lets us build a list of playback candidates across ratios).
import { uriPlayUrl } from '../api/endpoints'
import type { DouyinAweme, DouyinStream } from '../api/types'
import { DOUYIN_UA } from '../protocol/device'
import type { DouyinRequest } from './http'
import { URI_FALLBACK_STREAM_ID } from './quality'

const FALLBACK_RATIOS = ['1080p', '720p', '540p'] as const

function looksPlayable(status: number, contentType: string): boolean {
  if (status !== 200 && status !== 206) return false
  const ct = contentType.toLowerCase()
  if (!ct) return true
  return (
    ct.startsWith('video/') ||
    ct.includes('octet-stream') ||
    ct.includes('mpegurl')
  )
}

async function resolveOne(
  request: DouyinRequest,
  aweme: DouyinAweme,
  ratio: string,
): Promise<DouyinStream | null> {
  const uri = String(aweme.playUri || '').trim()
  if (!uri) return null
  const sourceUrl = uriPlayUrl(uri, ratio)
  try {
    const response = await request({
      url: sourceUrl,
      method: 'GET',
      headers: {
        Range: 'bytes=0-1',
        Referer: 'https://www.douyin.com/',
        'User-Agent': DOUYIN_UA,
        Accept: '*/*',
      },
      redirect: 'follow',
      timeoutMs: 8000,
    })
    const finalUrl = String(response.url || sourceUrl)
    const contentType = String(response.headers['content-type'] || '')
    if (looksPlayable(response.status, contentType) && /^https?:\/\//i.test(finalUrl)) {
      return {
        id: URI_FALLBACK_STREAM_ID,
        label: '自动线路',
        detail: `兼容播放线路 · ${ratio}`,
        url: finalUrl,
        width: aweme.width,
        height: aweme.height,
        bitrate: 0,
        codec: '',
      }
    }
  } catch {
    // 单个比例解析失败不影响其它候选。
  }
  return null
}

const RESOLVED_CACHE_TTL_MS = 5 * 60_000
const resolvedCache = new Map<string, { at: number; streams: DouyinStream[] }>()
const resolvedPending = new Map<string, Promise<DouyinStream[]>>()

export function forgetUriFallbackCache(awemeId: string): void {
  if (awemeId) {
    resolvedCache.delete(awemeId)
    resolvedPending.delete(awemeId)
  }
}

/**
 * Same as `resolveUriFallbackStreams` but caches per-aweme candidates briefly
 * and deduplicates concurrent callers. The neighbor preloader warms the next
 * 3 items so switching does not wait on extra redirect resolution requests.
 */
export async function resolveUriFallbackStreamsCached(
  request: DouyinRequest,
  aweme: DouyinAweme,
): Promise<DouyinStream[]> {
  const cached = resolvedCache.get(aweme.id)
  if (cached && Date.now() - cached.at < RESOLVED_CACHE_TTL_MS && cached.streams.length) {
    return cached.streams.map((stream) => ({ ...stream }))
  }
  let pending = resolvedPending.get(aweme.id)
  if (!pending) {
    const task = resolveUriFallbackStreams(request, aweme)
      .then((streams) => {
        if (streams.length) {
          if (resolvedCache.size >= 48) {
            const oldest = resolvedCache.keys().next().value
            if (oldest !== undefined) resolvedCache.delete(oldest)
          }
          resolvedCache.set(aweme.id, { at: Date.now(), streams })
        }
        return streams
      })
      .finally(() => {
        if (resolvedPending.get(aweme.id) === task) resolvedPending.delete(aweme.id)
      })
    resolvedPending.set(aweme.id, task)
    pending = task
  }
  const streams = await pending
  return streams.map((stream) => ({ ...stream }))
}

/**
 * Resolve several playable fallback candidates in parallel (1080p / 720p /
 * 540p). Callers try them in order when mpv rejects a specific CDN edge.
 */
export async function resolveUriFallbackStreams(
  request: DouyinRequest,
  aweme: DouyinAweme,
): Promise<DouyinStream[]> {
  const resolved = await Promise.all(
    FALLBACK_RATIOS.map((ratio) => resolveOne(request, aweme, ratio)),
  )
  const out: DouyinStream[] = []
  const seen = new Set<string>()
  for (const stream of resolved) {
    if (!stream || seen.has(stream.url)) continue
    seen.add(stream.url)
    out.push(stream)
  }
  return out
}
