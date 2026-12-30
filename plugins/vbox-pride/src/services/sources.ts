// SPDX-License-Identifier: GPL-3.0-only
// Persistent configuration for user-provided sources: Jellyfin credentials
// and direct media links / parsed M3U entries.
import type { MediaItem } from '../api/types'
import type { JellyfinConfig } from '../api/jellyfin'
import { getVbox } from '../vbox-client'

const SOURCES_KEY = 'pride.sources.v1'

export interface DirectEntry {
  id: string
  title: string
  url: string
  group?: string
}

export interface SourceConfig {
  jellyfin?: JellyfinConfig
  direct: DirectEntry[]
}

function emptyConfig(): SourceConfig {
  return { direct: [] }
}

function sanitizeDirectEntry(raw: unknown): DirectEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<DirectEntry>
  if (typeof value.url !== 'string' || !/^https?:\/\//i.test(value.url.trim())) return null
  const url = value.url.trim()
  const id = typeof value.id === 'string' && value.id.trim() ? value.id.trim() : hashId(url)
  const title =
    typeof value.title === 'string' && value.title.trim()
      ? value.title.trim()
      : url.split('/').pop()?.split('?')[0] || '未命名媒体'
  return {
    id,
    title,
    url,
    group: typeof value.group === 'string' && value.group.trim() ? value.group.trim() : undefined,
  }
}

function sanitizeConfig(raw: unknown): SourceConfig {
  if (!raw || typeof raw !== 'object') return emptyConfig()
  const record = raw as Record<string, unknown>
  const config = emptyConfig()
  const jf = record.jellyfin
  if (jf && typeof jf === 'object') {
    const j = jf as Record<string, unknown>
    const url = typeof j.url === 'string' ? j.url.trim().replace(/\/+$/, '') : ''
    const apiKey = typeof j.apiKey === 'string' ? j.apiKey.trim() : ''
    if (/^https?:\/\//i.test(url) && apiKey) {
      config.jellyfin = {
        url,
        apiKey,
        userId: typeof j.userId === 'string' && j.userId.trim() ? j.userId.trim() : undefined,
      }
    }
  }
  if (Array.isArray(record.direct)) {
    const seen = new Set<string>()
    for (const rawEntry of record.direct) {
      const entry = sanitizeDirectEntry(rawEntry)
      if (!entry) continue
      const key = `${entry.id}|${entry.url}`
      if (seen.has(key)) continue
      seen.add(key)
      config.direct.push(entry)
    }
  }
  return config
}

export async function loadSourceConfig(): Promise<SourceConfig> {
  const vbox = getVbox()
  if (!vbox || typeof vbox.storage?.get !== 'function') return emptyConfig()
  try {
    return sanitizeConfig(await vbox.storage.get<unknown>(SOURCES_KEY))
  } catch {
    return emptyConfig()
  }
}

export async function saveSourceConfig(config: SourceConfig): Promise<void> {
  const vbox = getVbox()
  if (!vbox || typeof vbox.storage?.set !== 'function') return
  try {
    await vbox.storage.set(SOURCES_KEY, sanitizeConfig(config))
  } catch {
    // Storage failures are non-fatal for the current session.
  }
}

export async function saveJellyfinConfig(config: JellyfinConfig): Promise<void> {
  const current = await loadSourceConfig()
  current.jellyfin = {
    url: config.url.trim().replace(/\/+$/, ''),
    apiKey: config.apiKey.trim(),
    userId: config.userId,
  }
  await saveSourceConfig(current)
}

export async function clearJellyfinConfig(): Promise<void> {
  const current = await loadSourceConfig()
  delete current.jellyfin
  await saveSourceConfig(current)
}

export async function addDirectEntries(entries: DirectEntry[]): Promise<DirectEntry[]> {
  const current = await loadSourceConfig()
  const existing = new Set(current.direct.map((entry) => entry.url))
  for (const raw of entries) {
    const entry = sanitizeDirectEntry(raw)
    if (!entry || existing.has(entry.url)) continue
    existing.add(entry.url)
    current.direct.push(entry)
  }
  await saveSourceConfig(current)
  return current.direct
}

export async function removeDirectEntry(id: string): Promise<DirectEntry[]> {
  const current = await loadSourceConfig()
  current.direct = current.direct.filter((entry) => entry.id !== id)
  await saveSourceConfig(current)
  return current.direct
}

/** Deterministic short id from a URL/title string. */
export function hashId(text: string): string {
  let hash = 5381
  for (let index = 0; index < text.length; index++) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

export function directEntryToItem(entry: DirectEntry): MediaItem {
  return {
    key: `direct:${entry.id}`,
    source: 'direct',
    sourceId: entry.id,
    slug: '',
    title: entry.title,
    description: entry.group ? `媒体库 · ${entry.group}` : '自定义直链媒体',
    tags: ['直链', ...(entry.group ? [entry.group] : [])],
    countries: [],
    kind: 'other',
    url: entry.url,
    channelName: entry.group || '自定义媒体',
    playable: true,
    playUrl: entry.url,
  }
}

export function parseM3u(text: string): DirectEntry[] {
  const out: DirectEntry[] = []
  const seenUrls = new Set<string>()
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let pending: { title?: string; group?: string } | null = null
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('#EXTINF')) {
      const attrs: Record<string, string> = {}
      for (const attr of line.matchAll(/([A-Za-z0-9_-]+)="([^"]*)"/g)) {
        attrs[attr[1].toLowerCase()] = attr[2].trim()
      }
      const comma = line.lastIndexOf(',')
      const displayTitle = comma >= 0 ? line.slice(comma + 1).trim() : ''
      pending = {
        title: attrs['tvg-name'] || displayTitle || undefined,
        group: attrs['group-title'] || undefined,
      }
      continue
    }
    if (line.startsWith('#')) {
      if (line.startsWith('#EXTGRP:')) {
        const group = line.slice(8).trim()
        pending = { ...(pending || {}), group: group || pending?.group }
      }
      continue
    }
    if (!/^https?:\/\//i.test(line)) continue
    const url = line
    if (seenUrls.has(url)) continue
    seenUrls.add(url)
    const fallbackTitle = url.split('/').pop()?.split('?')[0] || '未命名媒体'
    const title = pending?.title || fallbackTitle
    out.push({ id: hashId(`${url}|${title}`), title, url, group: pending?.group })
    pending = null
  }
  return out
}
