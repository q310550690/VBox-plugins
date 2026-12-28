// SPDX-License-Identifier: GPL-3.0-only
// Douyin Web request signing for sign-protected /aweme/v1/web/ endpoints.
//
// Douyin's gateway requires `uifid`, `timestamp` and
// `x-secsdk-web-signature` on protected paths. The web client normally reads
// `uifid` from its own cookie jar, which plugins cannot access. The platform
// also returns a server-issued trace token in the `x-tt-trace-host` response
// header, and the gateway accepts that token as the visitor id. We therefore
// bootstrap `ttwid` through the public /ttwid/register endpoint (the host's
// isolated cookie jar stores it) and sign with the visible trace header. No
// cookie value is read or written by the plugin.
import { DOUYIN_HOST, JSON_HEADERS } from '../api/endpoints'
import { ABogus, hostRng } from '../protocol/abogus'
import { md5 } from '../protocol/crypto'
import { DOUYIN_UA, baseWebParams, encodeQuery, fakeMsToken } from '../protocol/device'
import { DouyinError, type DouyinHttpResponse, type DouyinRequest } from './http'

export const WEBSIGN_SALT = 'A96D855A08C0A9707F8BEF0D9A527E4E'

const TRACE_TTL_MS = 5 * 60_000
let cachedTraceHost = ''
let cachedAt = 0

export function resetWebTraceHostCache(): void {
  cachedTraceHost = ''
  cachedAt = 0
}

/** URL-encode one query component the way Douyin's webSign does. */
export function websignEncode(value: string): string {
  return encodeURIComponent(String(value))
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

export interface WebsignOptions {
  /** Unix seconds; defaults to the current clock. */
  timestampSec?: number
}

export interface WebsignResult {
  /** Full signed query including `uifid`, `timestamp` and the signature. */
  query: string
  timestamp: string
  signature: string
}

/**
 * Compute the canonical query and `x-secsdk-web-signature`.
 *
 * `pairs` must be in the exact order they will be sent (business params,
 * `a_bogus`, then `uifid` is appended if absent). `timestamp` and the
 * signature are appended at the end.
 */
export function signWebsignQuery(
  pairs: ReadonlyArray<readonly [string, string]>,
  uifid: string,
  options: WebsignOptions = {},
): WebsignResult {
  const visitor = String(uifid || '').trim()
  if (!visitor) throw new DouyinError('缺少抖音访问凭证，无法生成签名', 'SIGN_ERROR')
  const timestamp = String(
    Math.max(0, Math.floor(options.timestampSec ?? Math.floor(Date.now() / 1000))),
  )
  const covered: Array<[string, string]> = []
  for (const [key, value] of pairs) {
    if (key === 'timestamp' || key === 'x-secsdk-web-signature') continue
    covered.push([key, value])
  }
  if (!covered.some(([key]) => key === 'uifid')) covered.push(['uifid', visitor])
  const encoded = covered
    .map(([key, value]) => `${websignEncode(key)}=${websignEncode(value)}`)
    .join('&')
  const signed = encoded ? `${encoded}&timestamp=${timestamp}` : `timestamp=${timestamp}`
  const signature = md5(`${visitor}_${timestamp}_${WEBSIGN_SALT}_${signed}`).toString('hex')
  return {
    query: `${signed}&x-secsdk-web-signature=${signature}`,
    timestamp,
    signature,
  }
}

function traceFromHeaders(headers: Record<string, string> | undefined): string {
  if (!headers) return ''
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'x-tt-trace-host' && typeof value === 'string') {
      return value.trim()
    }
  }
  return ''
}

export function updateWebTraceHost(headers: Record<string, string> | undefined): void {
  const trace = traceFromHeaders(headers)
  if (!trace) return
  cachedTraceHost = trace
  cachedAt = Date.now()
}

async function fetchTraceFromPage(
  request: DouyinRequest,
  url: string,
  accept: string,
): Promise<string> {
  try {
    const response = await request({
      url,
      method: 'GET',
      headers: {
        Accept: accept,
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'User-Agent': DOUYIN_UA,
      },
      timeoutMs: 15_000,
    })
    return traceFromHeaders(response.headers)
  } catch {
    return ''
  }
}

/**
 * Ensure the plugin's cookie jar holds `ttwid` and return a fresh
 * `x-tt-trace-host` visitor token used to sign protected web requests.
 */
export async function ensureWebTraceHost(
  request: DouyinRequest,
  force = false,
): Promise<string> {
  if (!force && cachedTraceHost && Date.now() - cachedAt < TRACE_TTL_MS) {
    return cachedTraceHost
  }
  let trace = ''
  // Small JSON bootstrap: the server sets ttwid in the host cookie jar and
  // echoes the trace token header.
  try {
    const response = await request({
      url: `${DOUYIN_HOST}/ttwid/register`,
      method: 'POST',
      headers: {
        ...JSON_HEADERS,
        'Content-Type': 'application/json',
        Origin: DOUYIN_HOST,
        Referer: `${DOUYIN_HOST}/`,
        'User-Agent': DOUYIN_UA,
      },
      body: JSON.stringify({ aid: 6383, service: 'www.douyin.com' }),
      timeoutMs: 10_000,
    })
    trace = traceFromHeaders(response.headers)
  } catch {
    trace = ''
  }
  if (!trace) {
    // Fallback page that also sets ttwid.
    trace = await fetchTraceFromPage(
      request,
      `${DOUYIN_HOST}/follow`,
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    )
  }
  if (!trace) {
    trace = await fetchTraceFromPage(
      request,
      `${DOUYIN_HOST}/`,
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    )
  }
  if (!trace) {
    throw new DouyinError('无法初始化抖音访问凭证，请稍后重试', 'EMPTY_RESPONSE')
  }
  cachedTraceHost = trace
  cachedAt = Date.now()
  return trace
}

export interface SignedWebGetOptions {
  referer?: string
  timeoutMs?: number
}

export interface SignedWebGetResult {
  response: DouyinHttpResponse
  traceHost: string
}

/**
 * Signed GET for web endpoints protected by `x-secsdk-web-signature`.
 * Business params are merged into the standard web base set, signed with
 * `a_bogus` + webSign, and retried once with a fresh trace token on 403.
 */
export async function signedWebGet(
  request: DouyinRequest,
  path: string,
  businessParams: Record<string, string>,
  options: SignedWebGetOptions = {},
): Promise<SignedWebGetResult> {
  const attempt = async (traceHost: string): Promise<DouyinHttpResponse> => {
    const params = baseWebParams(businessParams)
    params.msToken = fakeMsToken()
    const queryForBogus = encodeQuery(params)
    const abogus = new ABogus(DOUYIN_UA, { rng: hostRng() }).getValue(queryForBogus)
    const pairs: Array<[string, string]> = [...Object.entries(params), ['a_bogus', abogus]]
    const signed = signWebsignQuery(pairs, traceHost)
    const response = await request({
      url: `${DOUYIN_HOST}${path}?${signed.query}`,
      method: 'GET',
      headers: {
        ...JSON_HEADERS,
        'User-Agent': DOUYIN_UA,
        Referer: options.referer || `${DOUYIN_HOST}/`,
        uifid: traceHost,
        'x-secsdk-web-expire': signed.timestamp,
        'x-secsdk-web-signature': signed.signature,
      },
      timeoutMs: options.timeoutMs ?? 20_000,
    })
    updateWebTraceHost(response.headers)
    return response
  }
  let traceHost = await ensureWebTraceHost(request)
  let response = await attempt(traceHost)
  if (response.status === 403) {
    traceHost = await ensureWebTraceHost(request, true)
    response = await attempt(traceHost)
  }
  return { response, traceHost }
}
