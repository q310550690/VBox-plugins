// SPDX-License-Identifier: GPL-3.0-only
import { PATHS } from '../api/endpoints'
import { parseDanmakuPage } from '../api/normalize'
import type { DouyinDanmakuPage } from '../api/types'
import { signedJson, standardWebParams, type DouyinRequest } from './http'

/** Load video danmaku for the whole clip; returns an empty page on errors. */
export async function loadDanmaku(
  request: DouyinRequest,
  awemeId: string,
  durationSec: number,
): Promise<DouyinDanmakuPage> {
  const duration = Math.max(1, Math.round(durationSec || 0))
  try {
    const params = standardWebParams({
      aweme_id: awemeId,
      item_id: awemeId,
      duration: String(duration),
      start_time: '0',
      end_time: String(duration * 1000),
      item_type: '0',
    })
    const json = await signedJson(request, PATHS.danmaku, params, {
      referer: `https://www.douyin.com/video/${awemeId}`,
    })
    return parseDanmakuPage(json)
  } catch {
    return { items: [], total: 0 }
  }
}
