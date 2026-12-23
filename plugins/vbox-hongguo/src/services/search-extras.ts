// SPDX-License-Identifier: GPL-3.0-only
// Official search discovery orchestration: hot-search plan page and search cues.
import { hotSearchRequest, searchCuesRequest } from '../api/endpoints'
import { parseHotSearch, parseSearchCues } from '../api/search-extras'
import type { HotSearchData } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

export async function loadHotSearch(http: HttpFn, now = Date.now()): Promise<HotSearchData> {
  const root = await signedAppSpec(http, hotSearchRequest(), now, '官方热搜接口')
  return parseHotSearch(root)
}

export async function loadSearchCues(
  http: HttpFn,
  limit = 20,
  now = Date.now(),
): Promise<string[]> {
  const root = await signedAppSpec(http, searchCuesRequest(limit), now, '搜索提示接口')
  return parseSearchCues(root)
}
