// SPDX-License-Identifier: GPL-3.0-only
// Presentation helpers shared by the Douyin plugin pages.

export function formatCount(value: number): string {
  const count = Number(value)
  if (!Number.isFinite(count) || count <= 0) return '0'
  const compact = (n: number): string => n.toFixed(1).replace(/\.0$/, '')
  if (count >= 100_000_000) return `${compact(count / 100_000_000)}亿`
  if (count >= 10_000) return `${compact(count / 10_000)}万`
  return String(Math.floor(count))
}

export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const minutes = Math.floor(total / 60)
  const secs = total % 60
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${minutes}:${pad(secs)}`
}

export function formatDuration(seconds: number): string {
  const total = Math.floor(Number(seconds) || 0)
  if (!Number.isFinite(total) || total <= 0) return '未知时长'
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (value: number): string => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`
}

export function formatDate(timestampSec: number): string {
  const ms = Number(timestampSec) > 0 ? Number(timestampSec) * 1000 : 0
  if (!ms) return ''
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function formatRelativeTime(timestampMs: number): string {
  const ms = Number(timestampMs)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const sameYear = date.getFullYear() === now.getFullYear()
  const sameMonth = sameYear && date.getMonth() === now.getMonth()
  const sameDay = sameMonth && date.getDate() === now.getDate()
  if (sameDay) return `今天 ${time}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return `昨天 ${time}`
  }
  const monthDay = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return sameYear ? `${monthDay} ${time}` : `${date.getFullYear()}-${monthDay} ${time}`
}

export function formatSpeed(bps: number): string {
  const value = Number(bps)
  if (!Number.isFinite(value) || value <= 0) return '0 KB/s'
  const units = ['B', 'KB', 'MB', 'GB']
  let scaled = value
  let unit = 0
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024
    unit += 1
  }
  return `${scaled >= 100 || unit === 0 ? scaled.toFixed(0) : scaled.toFixed(1)} ${units[unit]}/s`
}
