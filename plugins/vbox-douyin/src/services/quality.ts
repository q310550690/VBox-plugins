// SPDX-License-Identifier: GPL-3.0-only
// Sharp/preferred stream selection with deterministic fallback ordering.
import type { DouyinStream } from '../api/types'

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
