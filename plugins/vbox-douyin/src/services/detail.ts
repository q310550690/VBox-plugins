// SPDX-License-Identifier: GPL-3.0-only
// Share text/link resolution and SSR share-page detail loading.
// The share page works without login and returns the full aweme object.
import { SHARE_HEADERS, shareVideoUrl } from '../api/endpoints'
import { parseShareHtml } from '../api/normalize'
import type { DouyinAweme } from '../api/types'
import { DOUYIN_MOBILE_UA } from '../protocol/device'
import { parseDouyinInput, resolveRedirectTarget } from '../protocol/links'
import { DouyinError, type DouyinRequest } from './http'

function headersForShare(): Record<string, string> {
  return {
    'User-Agent': DOUYIN_MOBILE_UA,
    ...SHARE_HEADERS,
    Referer: 'https://www.douyin.com/',
  }
}

export async function resolveShortLink(request: DouyinRequest, rawUrl: string): Promise<string> {
  let current = rawUrl
  for (let hop = 0; hop < 6; hop += 1) {
    const direct = parseDouyinInput(current).awemeId
    if (direct) return direct
    const response = await request({
      url: current,
      method: 'GET',
      headers: headersForShare(),
      redirect: 'manual',
      timeoutMs: 12_000,
    })
    const location = response.headers.location || ''
    if (location) {
      current = resolveRedirectTarget(location, current)
      const fromLocation = parseDouyinInput(current).awemeId
      if (fromLocation) return fromLocation
      continue
    }
    if (response.status >= 200 && response.status < 400) {
      const fromUrl = parseDouyinInput(response.url).awemeId
      if (fromUrl) return fromUrl
    }
    break
  }
  throw new DouyinError('无法从该分享链接解析作品 ID', 'NOT_FOUND')
}

const FILTER_MESSAGES: Record<string, string> = {
  SYSTEM_ITEM_NOT_EXIST: '作品不存在或已删除',
  author_level_ban: '作者或作品当前不可见',
  status_audit_self_see: '作品当前仅作者可见',
}

function filterMessage(reason: string): string {
  if (!reason) return '作品暂不可见'
  for (const [key, value] of Object.entries(FILTER_MESSAGES)) {
    if (reason.includes(key)) return value
  }
  return '作品当前不可见或已下架'
}

export async function loadShareDetail(request: DouyinRequest, awemeId: string): Promise<DouyinAweme> {
  if (!/^\d{15,25}$/.test(awemeId)) throw new DouyinError('作品 ID 无效', 'INVALID_INPUT')
  const response = await request({
    url: shareVideoUrl(awemeId),
    method: 'GET',
    headers: headersForShare(),
    redirect: 'follow',
    timeoutMs: 15_000,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new DouyinError(`分享页返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const parsed = parseShareHtml(response.text)
  if (parsed.aweme) return parsed.aweme
  if (parsed.filterReason) {
    throw new DouyinError(filterMessage(parsed.filterReason), 'NOT_FOUND')
  }
  if (/__ac_nonce|_\$jsvmprt|bdturing/i.test(response.text)) {
    throw new DouyinError('分享页触发风控校验，请稍后重试', 'CAPTCHA')
  }
  throw new DouyinError('未能从分享页解析作品信息（可能已下架或接口调整）', 'NOT_FOUND')
}

/** Resolve any share caption, URL, short link or raw id into a playable aweme. */
export async function resolveShareInput(request: DouyinRequest, input: string): Promise<DouyinAweme> {
  const parsed = parseDouyinInput(input)
  if (!parsed.awemeId && !parsed.url) {
    throw new DouyinError('请粘贴抖音分享链接、分享文案或作品 ID', 'INVALID_INPUT')
  }
  let awemeId = parsed.awemeId
  if (!awemeId && parsed.url) {
    awemeId = parsed.short ? await resolveShortLink(request, parsed.url) : parseDouyinInput(parsed.url).awemeId
  }
  if (!awemeId) throw new DouyinError('链接中没有识别到作品 ID', 'NOT_FOUND')
  return loadShareDetail(request, awemeId)
}
