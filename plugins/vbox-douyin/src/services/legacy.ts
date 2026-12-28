// SPDX-License-Identifier: GPL-3.0-only
// Public share/mobile legacy endpoints (www.iesdouyin.com, aid=1128).
// These endpoints work without cookies/signing and expose real mix/comment/
// author data that the signed web endpoints gate behind login + UIFID.
import { IES_HOST } from '../api/endpoints'
import { DOUYIN_MOBILE_UA, encodeQuery } from '../protocol/device'
import { DouyinError, parseJson, type DouyinRequest } from './http'

export function legacyWebParams(extra: Record<string, string> = {}): Record<string, string> {
  return {
    aid: '1128',
    device_platform: 'web',
    version_code: '280500',
    version_name: '28.5.0',
    ...extra,
  }
}

function legacyStatus(root: Record<string, any>): { code: number; message: string } {
  const raw = root.status_code
  if (raw && typeof raw === 'object') {
    const code = Number(raw.StatusCode ?? raw.status_code ?? 0)
    const message = String(raw.StatusMsg ?? raw.status_msg ?? '')
    return { code: Number.isFinite(code) ? code : 0, message }
  }
  const code = Number(raw ?? 0)
  return {
    code: Number.isFinite(code) ? code : 0,
    message: typeof root.status_msg === 'string' ? root.status_msg : '',
  }
}

export interface LegacyGetOptions {
  referer?: string
}

export async function legacyGetJson(
  request: DouyinRequest,
  path: string,
  params: Record<string, string> = {},
  options: LegacyGetOptions = {},
): Promise<Record<string, any>> {
  const query = encodeQuery({ ...params })
  const url = `${IES_HOST}${path}?${query}`
  const response = await request({
    url,
    method: 'GET',
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'User-Agent': DOUYIN_MOBILE_UA,
      Referer: options.referer || 'https://www.douyin.com/',
    },
    timeoutMs: 15_000,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new DouyinError(`抖音接口返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const root = parseJson<Record<string, any>>(response.text, '抖音接口')
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new DouyinError('抖音接口返回数据格式异常', 'DECODE_ERROR')
  }
  const status = legacyStatus(root)
  if (status.code !== 0) {
    throw new DouyinError(
      status.message || `抖音接口业务错误（${status.code}）`,
      'BUSINESS_ERROR',
    )
  }
  return root
}
