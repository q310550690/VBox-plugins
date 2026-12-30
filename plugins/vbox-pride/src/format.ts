// SPDX-License-Identifier: GPL-3.0-only
// Display formatting helpers shared across pages.
import type { MediaItem, MediaKind, MediaSource } from './api/types'

export function sourceName(source: MediaSource): string {
  if (source === 'gaga') return 'GagaOOLala'
  if (source === 'viki') return 'Viki'
  if (source === 'youtube') return 'YouTube 官方频道'
  if (source === 'jellyfin') return 'Jellyfin'
  return '自定义媒体'
}

export function sourceShort(source: MediaSource): string {
  if (source === 'gaga') return 'Gaga'
  if (source === 'viki') return 'Viki'
  if (source === 'youtube') return 'YouTube'
  if (source === 'jellyfin') return 'Jellyfin'
  return '直链'
}

export function kindLabel(kind: MediaKind): string {
  if (kind === 'series') return '剧集'
  if (kind === 'movie') return '电影'
  if (kind === 'short') return '短片'
  if (kind === 'vertical') return '竖屏短剧'
  return ''
}

export function primaryTag(item: MediaItem): string {
  const priority = ['BL', 'Gay', 'Lesbian', 'GL', 'Queer', 'Transgender', 'Bisexual', 'LGBTQ+']
  for (const tag of priority) {
    if (item.tags.includes(tag)) return tag
  }
  return item.tags.find((tag) => tag.length <= 12) || ''
}

export function freeLabel(item: MediaItem): string {
  if (typeof item.freeTier !== 'number' || item.freeTier <= 0) return ''
  return item.freeTier === 1 ? '免费' : '限免'
}

export function posterSubtitle(item: MediaItem): string {
  const parts: string[] = []
  if (item.isComingSoon) parts.push('即将上线')
  if (item.year) parts.push(String(item.year))
  const tag = primaryTag(item)
  if (tag) parts.push(tag)
  const kind = kindLabel(item.kind)
  if (kind) parts.push(kind)
  if (!parts.length && item.channelName) parts.push(item.channelName)
  return parts.join(' · ')
}

export function posterDescription(item: MediaItem): string | undefined {
  const local = item.localTitle?.trim()
  if (local && local !== item.title) return local
  if (item.source === 'youtube' && item.channelName) return item.channelName
  return undefined
}

export function posterHint(item: MediaItem): string {
  return [
    item.title,
    item.localTitle,
    sourceName(item.source),
    item.channelName,
    item.year ? String(item.year) : '',
    item.countries.join(' / '),
    item.tags.slice(0, 5).join(' · '),
  ]
    .filter((value) => Boolean(value))
    .join(' · ')
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function cleanText(value: string | undefined): string {
  if (!value) return ''
  return value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function formatDuration(seconds: number | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return ''
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (value: number): string => String(value).padStart(2, '0')
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(secs)}`
  return `${minutes}:${pad(secs)}`
}
