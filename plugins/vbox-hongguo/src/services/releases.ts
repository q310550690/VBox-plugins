// SPDX-License-Identifier: GPL-3.0-only
// Official new-release calendar orchestration (`/reading/user/subscribe/list/v1/`).
import { newReleasesRequest } from '../api/endpoints'
import { parseNewReleases } from '../api/releases'
import type { NewReleaseCursor, NewReleasePage } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

export async function loadNewReleases(
  http: HttpFn,
  date = '',
  cursor: NewReleaseCursor | null = null,
  now = Date.now(),
): Promise<NewReleasePage> {
  const targetDate = String(date || cursor?.date || '').trim()
  const spec = newReleasesRequest(
    targetDate,
    cursor ? { offset: cursor.offset, sessionId: cursor.sessionId } : undefined,
  )
  const root = await signedAppSpec(http, spec, now, '上新日历接口')
  return parseNewReleases(root, {
    date: targetDate,
    offset: cursor?.offset || 0,
    sessionId: cursor?.sessionId || '',
  })
}
