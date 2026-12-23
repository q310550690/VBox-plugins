// SPDX-License-Identifier: GPL-3.0-only
// Discovery ("找剧") orchestration: signed landpage requests + cursor state.
import { discoveryLandpageRequest } from '../api/endpoints'
import { buildDiscoveryRequestBody, parseDiscoveryPage } from '../api/discovery'
import type { DiscoveryCursor, DiscoveryPage } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

export interface DiscoveryLoadResult {
  page: DiscoveryPage
  next: DiscoveryCursor | null
}

export async function loadDiscoveryPage(
  http: HttpFn,
  selection: Record<string, string>,
  cursor: DiscoveryCursor | null = null,
  now = Date.now(),
  groupKeys: string[] = [],
): Promise<DiscoveryLoadResult> {
  const body = buildDiscoveryRequestBody(selection, cursor, groupKeys)
  const root = await signedAppSpec(http, discoveryLandpageRequest(body), now, '找剧接口')
  const page = parseDiscoveryPage(root, cursor)
  return { page, next: page.next }
}
