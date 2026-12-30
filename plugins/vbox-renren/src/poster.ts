// SPDX-License-Identifier: GPL-3.0-only
import type { VideoPosterBadge, VideoPosterItem } from '@vbox/ui-kit'
import type { Drama } from './protocol/types'
import { normalizeImageURL, WEB_REFERER, USER_AGENT } from './protocol/crypto'
import { posterSubtitle } from './format'

export interface PosterOptions {
  /** 自定义封面角标（如榜单 TOP N）；传入后评分会移到副标题行展示 */
  badge?: VideoPosterBadge | null
}

export function toPoster(drama: Drama, options: PosterOptions = {}): VideoPosterItem {
  const customBadge = 'badge' in options
  const badge = customBadge
    ? options.badge ?? null
    : drama.score
      ? { text: drama.score, tone: 'rating' as const }
      : drama.cornerMark
        ? { text: drama.cornerMark, tone: 'progress' as const }
        : null
  return {
    id: drama.id,
    title: drama.title,
    cover: normalizeImageURL(drama.coverUrl, true),
    coverReferer: WEB_REFERER,
    coverUserAgent: USER_AGENT,
    badge,
    subtitle: posterSubtitle(drama, { withScore: customBadge }) || undefined,
    description: drama.plotType || drama.brief,
    hint: [drama.title, drama.year, drama.area, drama.statusText].filter(Boolean).join(' · '),
  }
}

export function toPosters(dramas: Drama[]): VideoPosterItem[] {
  const seen = new Set<string>()
  const out: VideoPosterItem[] = []
  for (const drama of dramas) {
    if (!drama.id || seen.has(drama.id)) continue
    seen.add(drama.id)
    out.push(toPoster(drama))
  }
  return out
}

export function openDrama(id: string, episodeSid = '', startSec = 0): void {
  if (!id) return
  const params = new URLSearchParams({ id })
  if (episodeSid) params.set('ep', episodeSid)
  if (startSec > 0) params.set('start', String(Math.floor(startSec)))
  location.hash = `#/play?${params.toString()}`
}
