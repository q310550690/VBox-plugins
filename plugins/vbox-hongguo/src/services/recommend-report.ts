// SPDX-License-Identifier: GPL-3.0-only
// Best-effort recommendation impression report (silent, deduplicated per session).
import type { FeedCard } from '../api/types'
import { recommendStatRequest } from '../api/endpoints'
import type { HttpFn } from '../protocol/types'
import { signedAppJson } from './app-request'

const reported = new Set<string>()
const MAX_REPORTED = 500

export function resetImpressionReports(): void {
  reported.clear()
}

export async function reportFeedImpression(
  http: HttpFn | null,
  card: FeedCard,
  now = Date.now(),
): Promise<boolean> {
  if (!http) return false
  const groupId = String(card.groupId || card.id || '').trim()
  if (!groupId || reported.has(groupId) || reported.size >= MAX_REPORTED) return false
  reported.add(groupId)
  try {
    await signedAppJson(http, recommendStatRequest(card, now), now, '推荐曝光统计')
    return true
  } catch {
    return false
  }
}
