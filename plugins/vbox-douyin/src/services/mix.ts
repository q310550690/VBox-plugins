// SPDX-License-Identifier: GPL-3.0-only
// Douyin collection (mix) detail and episode list via the public legacy API.
import {
  parseMixAwemeResponse,
  parseMixDetailResponse,
} from '../api/normalize'
import type { DouyinMixAwemePage, DouyinMixDetail } from '../api/types'
import { DouyinError, type DouyinRequest } from './http'
import { legacyGetJson, legacyWebParams } from './legacy'

function assertMixId(mixId: string): string {
  const id = String(mixId || '').trim()
  if (!/^\d{6,25}$/.test(id)) throw new DouyinError('合集 ID 无效', 'INVALID_INPUT')
  return id
}

export async function loadMixDetail(
  request: DouyinRequest,
  mixId: string,
): Promise<DouyinMixDetail> {
  const id = assertMixId(mixId)
  const root = await legacyGetJson(
    request,
    '/aweme/v1/mix/detail/',
    legacyWebParams({ mix_id: id }),
    { referer: `https://www.douyin.com/collection/${id}` },
  )
  const parsed = parseMixDetailResponse(root)
  if (!parsed.detail) {
    throw new DouyinError(
      parsed.statusMessage || '未获取到合集信息，合集可能已下架',
      'NOT_FOUND',
    )
  }
  return parsed.detail
}

export async function loadMixAweme(
  request: DouyinRequest,
  mixId: string,
  cursor = 0,
  count = 15,
): Promise<DouyinMixAwemePage> {
  const id = assertMixId(mixId)
  const safeCount = Math.min(30, Math.max(1, Math.floor(count)))
  const safeCursor = Math.max(0, Math.floor(cursor))
  const root = await legacyGetJson(
    request,
    '/aweme/v1/mix/aweme/',
    legacyWebParams({
      mix_id: id,
      count: String(safeCount),
      cursor: String(safeCursor),
      device_type: '',
    }),
    { referer: `https://www.douyin.com/collection/${id}` },
  )
  const parsed = parseMixAwemeResponse(root)
  if (parsed.statusCode !== 0) {
    throw new DouyinError(
      parsed.statusMessage || `合集接口业务错误（${parsed.statusCode}）`,
      'BUSINESS_ERROR',
    )
  }
  return parsed.page
}
