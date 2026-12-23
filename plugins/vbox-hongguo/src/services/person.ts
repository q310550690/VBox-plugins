// SPDX-License-Identifier: GPL-3.0-only
// Actor/person profile and works orchestration (signed App endpoints).
import { personProfileRequest, personWorksPageRequest, personWorksTabsRequest } from '../api/endpoints'
import { parsePersonProfile, parsePersonWorksPage, parsePersonWorksTab } from '../api/person'
import type {
  PersonProfile,
  PersonWorksCursor,
  PersonWorksPage,
} from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

export async function loadPersonProfile(
  http: HttpFn,
  userId: string,
  now = Date.now(),
): Promise<PersonProfile> {
  const root = await signedAppSpec(http, personProfileRequest(userId), now, '演员资料接口')
  return parsePersonProfile(root, userId)
}

export async function loadPersonWorksPage(
  http: HttpFn,
  userId: string,
  cursor: PersonWorksCursor | null = null,
  now = Date.now(),
): Promise<PersonWorksPage> {
  let tab = cursor?.tab || 0
  let sub = cursor?.sub || 0
  if (!cursor) {
    const tabsRoot = await signedAppSpec(
      http,
      personWorksTabsRequest(userId),
      now,
      '演员作品分类接口',
    )
    const found = parsePersonWorksTab(tabsRoot)
    if (!found) return { items: [], hasMore: false, next: null }
    tab = found.tab
    sub = found.sub
  }
  const root = await signedAppSpec(
    http,
    personWorksPageRequest(userId, tab, sub, cursor?.cursor || ''),
    now,
    '演员作品接口',
  )
  return parsePersonWorksPage(root, tab, sub, cursor?.cursor || '')
}
