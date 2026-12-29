// SPDX-License-Identifier: GPL-3.0-only
// Network adapter and signed Douyin Web request helpers.
// All HTTP traffic goes through the host `vbox.net.request` contract; tests can
// inject a fake request function instead.
import { ABogus, hostRng } from '../protocol/abogus'
import { DOUYIN_UA, baseWebParams, encodeQuery, fakeMsToken } from '../protocol/device'
import { DOUYIN_HOST, JSON_HEADERS } from '../api/endpoints'

export interface DouyinHttpRequest {
  url: string
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
  redirect?: 'follow' | 'manual'
  timeoutMs?: number
}

export interface DouyinHttpResponse {
  status: number
  text: string
  headers: Record<string, string>
  url: string
}

export type DouyinRequest = (request: DouyinHttpRequest) => Promise<DouyinHttpResponse>

const FORBIDDEN_HEADERS = new Set([
  'host',
  'cookie',
  'content-length',
  'connection',
  'proxy-authorization',
  'transfer-encoding',
  'upgrade',
  'expect',
  'proxy-connection',
])

function sanitizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  for (const [key, value] of Object.entries(headers)) {
    if (!key || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue
    if (value === undefined || value === null) continue
    out[key] = String(value)
  }
  return out
}

export function createHostRequest(): DouyinRequest | null {
  if (typeof window === 'undefined') return null
  const vbox = window.vbox
  if (!vbox || typeof vbox.net?.request !== 'function') return null
  return async (request) => {
    const response = await vbox.net.request<string>({
      url: request.url,
      method: request.method || 'GET',
      headers: sanitizeHeaders(request.headers),
      ...(request.body !== undefined ? { body: request.body } : {}),
      responseType: 'text',
      timeoutMs: Math.min(60_000, Math.max(100, Math.floor(request.timeoutMs || 15_000))),
      redirect: request.redirect || 'follow',
    })
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(response.headers || {})) {
      if (typeof value === 'string') headers[key.toLowerCase()] = value
    }
    return {
      status: Number(response.status) || 0,
      text: typeof response.data === 'string' ? response.data : String(response.data ?? ''),
      headers,
      url: response.url || request.url,
    }
  }
}

export class DouyinError extends Error {
  code: string

  constructor(message: string, code = 'DOUYIN_ERROR') {
    super(message)
    this.name = 'DouyinError'
    this.code = code
  }
}

export function friendlyError(error: unknown, fallback = '请求失败，请稍后重试'): string {
  const record = (error || {}) as { message?: unknown; code?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  if (code === 'E_NOT_ALLOWED') return '请求被宿主安全策略拦截：目标域名不在插件 net 白名单内'
  if (code === 'E_PERMISSION_DENIED') return '缺少网络权限，无法加载抖音数据'
  if (code === 'E_TIMEOUT' || code === 'UPSTREAM_TIMEOUT') return '请求超时，请检查网络后重试'
  if (code === 'LOGIN_REQUIRED') return '该功能需要抖音登录，请先点击登录'
  if (code === 'CAPTCHA') return '触发抖音风控校验，请稍后重试或先登录抖音账号'
  if (code === 'NOT_FOUND') return '作品不存在、已删除或暂不可见'
  if (code === 'EMPTY_RESPONSE') return '接口返回为空，可能需要登录或触发了风控，请稍后重试'
  const message = typeof record.message === 'string' && record.message.trim() ? record.message.trim() : ''
  return message || fallback
}

export function parseJson<T = unknown>(text: string, label = '接口'): T {
  if (!text || !text.trim()) throw new DouyinError(`${label}返回为空（可能需要登录或触发风控）`, 'EMPTY_RESPONSE')
  try {
    return JSON.parse(text) as T
  } catch {
    if (/<html|__ac_nonce|_\$jsvmprt/i.test(text)) {
      throw new DouyinError(`${label}返回了风控验证页面`, 'CAPTCHA')
    }
    throw new DouyinError(`${label}返回数据格式异常`, 'DECODE_ERROR')
  }
}

export interface SignedJsonOptions {
  referer?: string
  headers?: Record<string, string>
  useMobileUa?: boolean
}

export interface SignedJsonResult<T = Record<string, any>> {
  status: number
  json: T
  text: string
  headers: Record<string, string>
  url: string
}

/** Build the signed URL (msToken + a_bogus) and issue a GET via host net. */
export async function signedGet(
  request: DouyinRequest,
  path: string,
  params: Record<string, string>,
  options: SignedJsonOptions = {},
): Promise<SignedJsonResult> {
  const withToken: Record<string, string> = { ...params, msToken: fakeMsToken() }
  const query = encodeQuery(withToken)
  const userAgent = options.useMobileUa
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    : DOUYIN_UA
  const abogus = new ABogus(userAgent, { rng: hostRng() }).getValue(query)
  const url = `${DOUYIN_HOST}${path}?${query}&a_bogus=${encodeURIComponent(abogus)}`
  const response = await request({
    url,
    method: 'GET',
    headers: {
      ...JSON_HEADERS,
      'User-Agent': userAgent,
      Referer: options.referer || `${DOUYIN_HOST}/`,
      ...(options.headers || {}),
    },
    timeoutMs: 15_000,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new DouyinError(`抖音接口返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const json = parseJson<Record<string, any>>(response.text, '抖音接口')
  return { status: response.status, json, text: response.text, headers: response.headers, url }
}

/** Issue a signed JSON request for a standard Douyin Web endpoint. */
export async function signedJson(
  request: DouyinRequest,
  path: string,
  params: Record<string, string>,
  options: SignedJsonOptions = {},
): Promise<Record<string, any>> {
  const result = await signedGet(request, path, params, options)
  const root = result.json
  if (root && typeof root === 'object' && !Array.isArray(root)) {
    const code = Number(root.status_code)
    if (Number.isFinite(code) && code !== 0) {
      const rawMessage = typeof root.status_msg === 'string' ? root.status_msg : ''
      if (code === 2483 || /登录/.test(rawMessage)) {
        throw new DouyinError('请先登录抖音后再搜索', 'LOGIN_REQUIRED')
      }
      if (code === 12 || /DeviceId/i.test(rawMessage)) {
        throw new DouyinError('设备校验未通过，请重新登录抖音', 'LOGIN_REQUIRED')
      }
      if (/bdturing|captcha|risk|审核|频繁/i.test(rawMessage)) {
        throw new DouyinError(rawMessage || '触发风控校验', 'CAPTCHA')
      }
      throw new DouyinError(rawMessage || `抖音接口业务错误（${code}）`, 'BUSINESS_ERROR')
    }
  }
  return root
}

export function standardWebParams(extra: Record<string, string> = {}): Record<string, string> {
  return baseWebParams(extra)
}

function assertBusinessOk(root: Record<string, any>, label: string): void {
  if (!root || typeof root !== 'object' || Array.isArray(root)) return
  const code = Number(root.status_code)
  if (!Number.isFinite(code) || code === 0) return
  const rawMessage = typeof root.status_msg === 'string' ? root.status_msg : ''
  if (code === 2483 || code === 8 || /登录|login/i.test(rawMessage)) {
    throw new DouyinError('请先登录抖音账号后再操作', 'LOGIN_REQUIRED')
  }
  if (code === 12 || /DeviceId/i.test(rawMessage)) {
    throw new DouyinError('设备校验未通过，请重新登录抖音', 'LOGIN_REQUIRED')
  }
  if (/bdturing|captcha|risk|审核|频繁|验证/i.test(rawMessage)) {
    throw new DouyinError(rawMessage || '触发风控校验', 'CAPTCHA')
  }
  throw new DouyinError(rawMessage || `${label}失败（${code}）`, 'BUSINESS_ERROR')
}

/** Signed POST with form-urlencoded body (write endpoints, requires login cookie). */
export async function signedPostJson(
  request: DouyinRequest,
  path: string,
  body: Record<string, string>,
  options: SignedJsonOptions & { query?: Record<string, string>; actionLabel?: string } = {},
): Promise<Record<string, any>> {
  const label = options.actionLabel || '抖音操作'
  const queryParams: Record<string, string> = {
    ...standardWebParams(options.query || {}),
    msToken: fakeMsToken(),
  }
  const query = encodeQuery(queryParams)
  const bodyText = encodeQuery(body)
  const contentType = 'application/x-www-form-urlencoded'
  const userAgent = options.useMobileUa
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    : DOUYIN_UA
  const abogus = new ABogus(userAgent, { rng: hostRng() }).getValue(query, {
    body: bodyText,
    contentType,
  })
  const url = `${DOUYIN_HOST}${path}?${query}&a_bogus=${encodeURIComponent(abogus)}`
  const response = await request({
    url,
    method: 'POST',
    headers: {
      ...JSON_HEADERS,
      'Content-Type': contentType,
      'User-Agent': userAgent,
      Referer: options.referer || `${DOUYIN_HOST}/`,
      ...(options.headers || {}),
    },
    body: bodyText,
    timeoutMs: 15_000,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new DouyinError(`${label}返回 HTTP ${response.status}`, 'HTTP_ERROR')
  }
  const root = parseJson<Record<string, any>>(response.text, label)
  assertBusinessOk(root, label)
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new DouyinError(`${label}结果异常`, 'DECODE_ERROR')
  }
  return root
}
