// SPDX-License-Identifier: GPL-3.0-only
import { dramaTypeLabel } from './api/normalize'

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function formatTimeAgo(timestamp: number): string {
  if (!timestamp) return ''
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return new Date(timestamp).toLocaleDateString('zh-CN')
}

export function formatSpeed(bytesPerSec: number): string {
  const value = Number(bytesPerSec) || 0
  if (value <= 0) return '0 KB/s'
  if (value < 1024) return `${Math.round(value)} B/s`
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB/s`
  return `${(value / (1024 * 1024)).toFixed(1)} MB/s`
}

export function posterSubtitle(
  info: {
    episodeTotal?: number
    score?: string
    year?: string
    area?: string
    statusText?: string
    dramaType?: string
  },
  options: { withScore?: boolean } = {},
): string {
  const type = info.dramaType ? dramaTypeLabel(info.dramaType) : ''
  const parts = [
    options.withScore && info.score ? `★ ${info.score}` : '',
    info.year || '',
    info.area || '',
    type,
    info.statusText || '',
    info.episodeTotal ? `${info.episodeTotal}集` : '',
  ].filter(Boolean)
  return parts.join(' · ')
}
