// SPDX-License-Identifier: GPL-3.0-only
// Related works / seasons service with host fallback.
import { APP_HOST_C, APP_HOST_HL, APP_HOST_LF, relatedWorksRequest } from '../api/endpoints'
import { parseRelatedWorks } from '../api/related'
import type { RelatedWorkItem } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

const HOSTS = [APP_HOST_C, APP_HOST_HL, APP_HOST_LF]

export async function loadRelatedWorks(
  http: HttpFn,
  seriesId: string,
  now = Date.now(),
): Promise<RelatedWorkItem[]> {
  let lastError: unknown = null
  for (const host of HOSTS) {
    try {
      const root = await signedAppSpec(http, relatedWorksRequest(seriesId, host), now, '相关作品接口')
      return parseRelatedWorks(root, seriesId)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('相关作品暂不可用')
}
