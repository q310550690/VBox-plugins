// SPDX-License-Identifier: GPL-3.0-only
// Sharp/preferred stream selection with deterministic fallback ordering.
import { uriPlayUrl } from '../api/endpoints'
import type { DouyinAweme, DouyinStream } from '../api/types'

export const URI_FALLBACK_STREAM_ID = 'uri-fallback'

const URI_FALLBACK_ID = URI_FALLBACK_STREAM_ID

export interface StreamSelectOptions {
  /** Preferred stream id (user-selected quality persisted in prefs). */
  preferredId?: string
  /** Stream ids already failed and excluded from fallback. */
  exclude?: ReadonlyArray<string>
}

function isExcluded(stream: DouyinStream, exclude?: ReadonlyArray<string>): boolean {
  return Boolean(exclude && exclude.includes(stream.id))
}

/** Prefer H.264 over H.265 for compatibility, then higher resolution and bitrate. */
export function streamFallbackScore(stream: DouyinStream): number {
  const codecBonus = stream.codec === 'H.265' ? 0 : 1
  return stream.height * 10000 + codecBonus * 1000 + Math.min(999, Math.round(stream.bitrate / 1000))
}

export function selectStream(
  streams: ReadonlyArray<DouyinStream>,
  options: StreamSelectOptions = {},
): DouyinStream | null {
  const available = streams.filter((stream) => stream.url && !isExcluded(stream, options.exclude))
  if (!available.length) return null
  const preferredId = String(options.preferredId || '').trim()
  if (preferredId) {
    const preferred = available.find((stream) => stream.id === preferredId)
    if (preferred) return preferred
  }
  const h264 = available.filter((stream) => stream.codec !== 'H.265')
  const pool = h264.length ? h264 : available
  return pool.reduce((best, stream) =>
    stream.height > best.height ||
    (stream.height === best.height && stream.bitrate > best.bitrate)
      ? stream
      : best,
  )
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * Fallback stream resolved through the public `iesdouyin /aweme/v1/play/` endpoint.
 * Some related-feed items point at CDN hosts (e.g. v11-web-prime) that answer 403
 * for signed `bit_rate` URLs; the playUri redirect endpoint remains playable.
 */
export function buildUriFallbackStream(aweme: DouyinAweme): DouyinStream | null {
  const uri = String(aweme.playUri || '').trim()
  if (!uri) return null
  return {
    id: URI_FALLBACK_ID,
    label: '自动线路',
    detail: '兼容播放线路',
    url: uriPlayUrl(uri, '1080p'),
    width: aweme.width,
    height: aweme.height,
    bitrate: 0,
    codec: '',
  }
}

/**
 * Some feed items currently point `bit_rate` at `vN-web-prime.douyinvod.com`
 * which answers 403 for the signed URLs; use the playUri redirect line instead.
 */
export function isUnusableCdnStream(url: string): boolean {
  return /^[a-z0-9-]+-web-prime\.douyinvod\.com$/i.test(hostOf(url))
}

export interface PlaybackStreamOptions extends StreamSelectOptions {
  /** Force the playUri redirect fallback line. */
  uriFallback?: boolean
}

/**
 * Pick a playable stream for the current playback attempt. Prefers the
 * selected/quality stream, swaps known-403 CDN hosts for the playUri fallback,
 * and falls back to the playUri line when all normal streams are exhausted.
 */
export function selectPlaybackStream(
  aweme: DouyinAweme,
  options: PlaybackStreamOptions = {},
): DouyinStream | null {
  const exclude = [...(options.exclude || [])]
  if (options.uriFallback) return buildUriFallbackStream(aweme)
  const stream = selectStream(aweme.streams, {
    preferredId: options.preferredId,
    exclude,
  })
  if (stream && isUnusableCdnStream(stream.url)) {
    const uri = buildUriFallbackStream(aweme)
    if (uri && !exclude.includes(uri.id)) return uri
  }
  if (stream) return stream
  if (exclude.includes(URI_FALLBACK_ID)) return null
  return buildUriFallbackStream(aweme)
}

/**
 * Choose the next stream after `failedStreamId` failed. When all remaining
 * variants share the failed CDN host (common 403 pattern), jump straight to
 * the URI fallback instead of walking every quality on the same dead host.
 */
export function selectFallbackStream(
  aweme: DouyinAweme,
  failedStreamId: string,
  attempted: ReadonlyArray<string>,
): DouyinStream | null {
  if (failedStreamId === URI_FALLBACK_ID) return null
  const excluded = [...attempted, failedStreamId]
  const failed = aweme.streams.find((stream) => stream.id === failedStreamId)
  const failedHost = failed ? hostOf(failed.url) : ''
  const remaining = aweme.streams.filter(
    (stream) => stream.url && !excluded.includes(stream.id),
  )
  const uriFallback = excluded.includes(URI_FALLBACK_ID) ? null : buildUriFallbackStream(aweme)
  const allSameHost =
    Boolean(failedHost) &&
    remaining.length > 0 &&
    remaining.every((stream) => hostOf(stream.url) === failedHost)
  if (uriFallback && (!remaining.length || allSameHost)) return uriFallback
  const next = selectStream(aweme.streams, { exclude: excluded })
  if (next) return next
  return uriFallback
}
