// SPDX-License-Identifier: GPL-3.0-only
import type { VideoPosterItem } from '@vbox/ui-kit'
import type { MediaItem } from './api/types'
import { posterDescription, posterHint, posterSubtitle, sourceShort } from './format'

export function toPoster(item: MediaItem): VideoPosterItem {
  return {
    id: item.key,
    title: item.title,
    cover: item.cover || null,
    badge: sourceShort(item.source),
    subtitle: posterSubtitle(item) || undefined,
    description: posterDescription(item),
    hint: posterHint(item),
    ariaLabel: [item.title, item.localTitle, posterSubtitle(item)].filter((value) => Boolean(value)).join('，'),
  }
}

export function toPosters(items: readonly MediaItem[]): VideoPosterItem[] {
  const seen = new Set<string>()
  const out: VideoPosterItem[] = []
  for (const item of items) {
    if (!item?.key || seen.has(item.key)) continue
    seen.add(item.key)
    out.push(toPoster(item))
  }
  return out
}

export function detailHash(item: Pick<MediaItem, 'source' | 'sourceId' | 'slug'>): string {
  const params = new URLSearchParams({
    source: item.source,
    id: item.sourceId,
    slug: item.slug || '',
  })
  return `#/detail?${params.toString()}`
}

export function openDetail(item: Pick<MediaItem, 'source' | 'sourceId' | 'slug'>): void {
  if (typeof location === 'undefined') return
  location.hash = detailHash(item)
}

export function openRoute(route: string): void {
  if (typeof location === 'undefined') return
  location.hash = `#/${route}`
}
