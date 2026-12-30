// SPDX-License-Identifier: GPL-3.0-only
// Normalized data contracts shared by data sources and UI pages.

export interface HttpJsonInit {
  headers?: Record<string, string>
  timeoutMs?: number
}

export interface HttpJsonClient {
  json<T>(url: string, init?: HttpJsonInit): Promise<T>
  /** Fetch a text/HTML/XML document. Implemented by the host adapter and probes. */
  text?(url: string, init?: HttpJsonInit): Promise<string>
}

export type MediaSource = 'gaga' | 'viki' | 'youtube' | 'jellyfin' | 'direct'

export const MEDIA_SOURCES: readonly MediaSource[] = ['gaga', 'viki', 'youtube', 'jellyfin', 'direct']

export function isMediaSource(value: unknown): value is MediaSource {
  return typeof value === 'string' && (MEDIA_SOURCES as readonly string[]).includes(value)
}

export type MediaKind = 'series' | 'movie' | 'short' | 'vertical' | 'other'

export interface MediaItem {
  /** Stable plugin key, e.g. "gaga:10065" / "viki:36971c" / "youtube:abc123". */
  key: string
  source: MediaSource
  sourceId: string
  slug: string
  title: string
  localTitle?: string
  year?: number
  cover?: string
  description?: string
  tags: string[]
  countries: string[]
  /** GagaOOLala free tier (0 paid, 1/2/3 free or limited-free). */
  freeTier?: number
  isSeries?: boolean
  kind: MediaKind
  rating?: number
  url: string
  isComingSoon?: boolean
  durationMin?: number
  actors?: string[]
  directors?: string[]
  /** Official channel / media-server name (YouTube / Jellyfin). */
  channelName?: string
  /** Human-readable release/upload date from feed metadata. */
  publishedText?: string
  /** Direct playable URL when known (Jellyfin / direct link / m3u8). */
  playUrl?: string
  /** Duration in seconds when known (YouTube). */
  durationSec?: number
  /** True when the plugin can attempt in-app playback. */
  playable?: boolean
}

export interface EpisodeItem {
  id: string
  slug: string
  title: string
  episode?: number
  season?: number
  freeTier?: number
  available: boolean
  statusText?: string
  url: string
  /** Playable media URL for Jellyfin episodes. */
  streamUrl?: string
  playable?: boolean
}

export interface MediaDetail extends MediaItem {
  episodes: EpisodeItem[]
  episodeCount?: number
  related: MediaItem[]
  subtitles?: string[]
  languages?: string[]
  releaseStatus?: string
  trailerUrl?: string
}

export interface GagaPlaylist {
  id: number
  name: string
  items: MediaItem[]
}

export interface HomeCatalog {
  all: MediaItem[]
  playlists: GagaPlaylist[]
}

export interface VikiSearchPage {
  items: MediaItem[]
  hasMore: boolean
  page: number
  total: number
}
