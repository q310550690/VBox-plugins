// SPDX-License-Identifier: GPL-3.0-only
// Signed web endpoint listing videos that use a given Douyin music.
import { PATHS } from '../api/endpoints'
import { parseMusicAwemeResponse } from '../api/normalize'
import type { DouyinMusicPostPage } from '../api/types'
import { DouyinError, parseJson, type DouyinRequest } from './http'
import { signedWebGet } from './websign'

export async function loadMusicAwemes(
  request: DouyinRequest,
  musicId: string,
  cursor = 0,
  count = 20,
): Promise<DouyinMusicPostPage> {
  const id = String(musicId || '').trim()
  if (!id) throw new DouyinError('缺少配乐标识', 'INVALID_INPUT')
  const safeCursor = Math.max(0, Math.floor(Number(cursor) || 0))
  const safeCount = Math.min(30, Math.max(1, Math.floor(Number(count) || 20)))
  const { response } = await signedWebGet(
    request,
    PATHS.musicAweme,
    {
      music_id: id,
      cursor: String(safeCursor),
      count: String(safeCount),
    },
    { referer: `https://www.douyin.com/music/${encodeURIComponent(id)}` },
  )
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 403 && /uifid|signature|validate/i.test(response.text)) {
      throw new DouyinError('抖音接口签名校验失败，请稍后重试', 'CAPTCHA')
    }
    throw new DouyinError(`抖音接口返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const root = parseJson<Record<string, any>>(response.text, '配乐作品')
  const parsed = parseMusicAwemeResponse(root)
  if (parsed.statusCode !== 0) {
    throw new DouyinError(
      parsed.statusMessage || `配乐作品接口业务错误（${parsed.statusCode}）`,
      'BUSINESS_ERROR',
    )
  }
  return parsed.page
}
