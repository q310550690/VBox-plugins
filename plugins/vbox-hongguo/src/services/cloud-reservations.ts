// SPDX-License-Identifier: GPL-3.0-only
// Signed-in cloud reservation sync (`/reading/user/subscribe/list/v0/`,
// `/reading/bookapi/search/uncover_subscribe/v1/`, `/reading/user/subscribe/delete/v0/`).
import {
  cloudReservationAddRequest,
  cloudReservationCancelRequest,
  cloudReservationsRequest,
} from '../api/endpoints'
import { parseCloudReservationPage } from '../api/cloud-reservations'
import type { CloudReservation } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { assertActionAccepted, serviceError } from './app-response'
import { signedAppJson, signedAppSpec } from './app-request'

const MAX_CLOUD_PAGES = 5
const CLOUD_PAGE_SIZE = 20

export async function loadCloudReservations(
  http: HttpFn,
  now = Date.now(),
): Promise<CloudReservation[]> {
  const out: CloudReservation[] = []
  const seen = new Set<string>()
  for (const online of [true, false]) {
    let offset = 0
    let sessionId = ''
    for (let page = 0; page < MAX_CLOUD_PAGES; page += 1) {
      const root = await signedAppSpec(
        http,
        cloudReservationsRequest(online, offset, CLOUD_PAGE_SIZE, sessionId),
        now,
        '账号预约接口',
      )
      const parsed = parseCloudReservationPage(root, online, offset)
      for (const item of parsed.items) {
        if (seen.has(item.key)) continue
        seen.add(item.key)
        out.push(item)
      }
      if (!parsed.hasMore) break
      const nextOffset = parsed.nextOffset > offset ? parsed.nextOffset : offset + CLOUD_PAGE_SIZE
      if (nextOffset <= offset) break
      offset = nextOffset
      if (parsed.sessionId) sessionId = parsed.sessionId
    }
  }
  return out
}

export async function addCloudReservation(
  http: HttpFn,
  seriesId: string,
  now = Date.now(),
): Promise<void> {
  const root = await signedAppJson(http, cloudReservationAddRequest(seriesId), now, '云端预约')
  assertActionAccepted(root, '云端预约')
}

export async function cancelCloudReservation(
  http: HttpFn,
  itemId: string,
  online: boolean,
  now = Date.now(),
): Promise<void> {
  const root = await signedAppJson(
    http,
    cloudReservationCancelRequest(itemId, online),
    now,
    '取消云端预约',
  )
  assertActionAccepted(root, '取消云端预约')
  const data = root && typeof root === 'object' ? (root as Record<string, any>).data : null
  const failed = data && typeof data === 'object' ? data.del_fail_list : null
  if (Array.isArray(failed) && failed.length > 0) {
    throw serviceError('云端未取消该项预约，请稍后重试', { code: 'APP_BUSINESS_ERROR' })
  }
}

/**
 * Create or cancel the cloud reservation matching a series. Cancelling reads
 * the cloud list first so the correct item id and online bucket are used.
 */
export async function setCloudReservation(
  http: HttpFn,
  seriesId: string,
  reserve: boolean,
  now = Date.now(),
): Promise<void> {
  const id = String(seriesId ?? '').trim()
  if (reserve) {
    await addCloudReservation(http, id, now)
    return
  }
  const list = await loadCloudReservations(http, now)
  const matches = list.filter((item) => item.seriesId === id || item.key === id)
  for (const item of matches) {
    await cancelCloudReservation(http, item.itemId, item.online, now)
  }
}
