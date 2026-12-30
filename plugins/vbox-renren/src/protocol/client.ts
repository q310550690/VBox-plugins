// SPDX-License-Identifier: GPL-3.0-only
// Renren Video Web PC transport: signed requests, clock sync, primary/fallback
// failover, 429 retry, play pacing and AES-128-ECB response decryption.
import {
  CLIENT_TYPE,
  CLIENT_VERSION,
  USER_AGENT,
  WEB_ORIGIN,
  WEB_REFERER,
  Buffer,
  decryptResponse,
  parseExactJSON,
  uuid,
} from './crypto'
import { encodeSortedQuery, signRequest, type QueryValue } from './sign'
import type { HttpFn, HttpResult } from './types'

export const DEFAULT_API_BASE = 'https://api.yichengwlkj.com'
export const FALLBACK_API_BASE = 'https://api.rrmj.plus'
export const DEFAULT_DANMU_BASE = 'https://static-dm.yichengwlkj.com'
export const FALLBACK_DANMU_BASE = 'https://static-dm.lequkeji.com'

const CLOCK_OFFSET_TTL = 5 * 60 * 1000
const DEFAULT_PLAY_MIN_INTERVAL = 900
const RETRY_429_GAP = 1200
const MAX_JSON_BODY = 8 << 20

export class RRAPIError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message ? `人人视频接口错误 (${code}): ${message}` : `人人视频接口错误 (${code})`)
    this.name = 'RRAPIError'
    this.code = code
  }
}

/** Server codes meaning the stored login token is missing, expired or invalid. */
export function isAuthExpiredCode(code: string): boolean {
  const value = String(code || '').trim()
  return value === '1024' || value === '10032'
}

export function isRRAPIError(error: unknown, code?: string): error is RRAPIError {
  if (!(error instanceof RRAPIError)) return false
  return code === undefined || error.code === code
}

export interface ApiEnvelope<T = unknown> {
  code: string
  msg: string
  recordsTotal: number
  data: T
}

export interface ClientOptions {
  deviceId?: string
  allowHEVC?: boolean
  preferAliCDN?: boolean
  apiBases?: string[]
  danmuBases?: string[]
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

function contentBytes(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }
  if (typeof data === 'string') return Buffer.from(data, 'utf8')
  return new Uint8Array(0)
}

function headerLookup(headers: Record<string, string> | undefined, key: string): string {
  if (!headers) return ''
  const direct = headers[key]
  if (direct) return direct
  const lower = key.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v
  }
  return ''
}

export class RenrenClient {
  private readonly http: HttpFn
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly apiBases: string[]
  private readonly danmuBases: string[]
  private deviceIdValue: string
  private tokenValue = ''
  readonly allowHEVC: boolean
  readonly preferAliCDN: boolean

  private clockOffsetMs = 0
  private clockSyncedAt = 0
  private nextPlayAt = 0

  constructor(http: HttpFn, options: ClientOptions = {}) {
    this.http = http
    this.now = options.now ?? (() => Date.now())
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.deviceIdValue = (options.deviceId || uuid()).trim()
    this.allowHEVC = !!options.allowHEVC
    this.preferAliCDN = options.preferAliCDN !== false
    this.apiBases = options.apiBases?.length ? options.apiBases : [DEFAULT_API_BASE, FALLBACK_API_BASE]
    this.danmuBases = options.danmuBases?.length
      ? options.danmuBases
      : [DEFAULT_DANMU_BASE, FALLBACK_DANMU_BASE]
  }

  get deviceId(): string {
    return this.deviceIdValue
  }

  setDeviceId(deviceId: string): void {
    const next = (deviceId || '').trim()
    if (next) this.deviceIdValue = next
  }

  get token(): string {
    return this.tokenValue
  }

  /** Login token is attached as the `token` request header on every signed call. */
  setToken(token: string): void {
    this.tokenValue = (token || '').trim()
  }

  mediaHeaders(): Record<string, string> {
    return { Referer: WEB_REFERER, 'User-Agent': USER_AGENT }
  }

  private adjustedTimestampMs(): string {
    const now = this.now()
    if (this.clockSyncedAt > 0 && now - this.clockSyncedAt < CLOCK_OFFSET_TTL) {
      return String(now + this.clockOffsetMs)
    }
    return String(now)
  }

  private recordServerTimestamp(headers: Record<string, string> | undefined): void {
    const raw = headerLookup(headers, 'servertimestamp').trim()
    if (!raw) return
    const serverMs = Number(raw)
    if (!Number.isFinite(serverMs) || serverMs <= 0) return
    const now = this.now()
    this.clockOffsetMs = serverMs - now
    this.clockSyncedAt = now
  }

  private async waitPlaySlot(): Promise<void> {
    const gap = DEFAULT_PLAY_MIN_INTERVAL
    const now = this.now()
    const wait = now < this.nextPlayAt ? this.nextPlayAt - now : 0
    this.nextPlayAt = Math.max(now, this.nextPlayAt) + gap
    if (wait > 0) await this.sleep(wait)
  }

  private async signedHttp(
    base: string,
    method: string,
    path: string,
    query: Record<string, QueryValue> | undefined,
    bodyBytes: Uint8Array | undefined,
  ): Promise<HttpResult> {
    const sortedQ = encodeSortedQuery(query)
    const url = `${base.replace(/\/+$/, '')}${path}${sortedQ ? `?${sortedQ}` : ''}`
    const ts = this.adjustedTimestampMs()
    const sign = signRequest(method, this.deviceId, ts, path, sortedQ)
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': USER_AGENT,
      Origin: WEB_ORIGIN,
      Referer: WEB_REFERER,
      clientType: CLIENT_TYPE,
      ct: CLIENT_TYPE,
      clientVersion: CLIENT_VERSION,
      cv: CLIENT_VERSION,
      deviceId: this.deviceId,
      umid: this.deviceId,
      aliId: this.deviceId,
      uet: '9',
      token: this.tokenValue,
      t: ts,
      'x-ca-sign': sign,
    }
    if (bodyBytes && bodyBytes.length > 0) {
      headers['Content-Type'] = 'application/json'
    }
    return this.http(method.toUpperCase(), url, headers, bodyBytes, 20000)
  }

  /** Returns decoded `data` plus envelope metadata. */
  async api<T = unknown>(
    method: string,
    path: string,
    query?: Record<string, QueryValue>,
    body?: unknown,
    options: { pacePlay?: boolean } = {},
  ): Promise<ApiEnvelope<T>> {
    if (options.pacePlay) await this.waitPlaySlot()
    const upper = method.toUpperCase()
    const bodyBytes =
      body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined
    let lastError: unknown = null

    for (const base of this.apiBases) {
      let res: HttpResult
      try {
        res = await this.signedHttp(base, upper, path, query, bodyBytes)
      } catch (error) {
        lastError = error
        continue
      }
      this.recordServerTimestamp(res.headers)
      if (res.status === 429) {
        try {
          await this.sleep(RETRY_429_GAP)
          res = await this.signedHttp(base, upper, path, query, bodyBytes)
          this.recordServerTimestamp(res.headers)
        } catch (error) {
          lastError = error
          continue
        }
        if (res.status === 429) {
          throw new RRAPIError('429', '请求过于频繁，请稍后再试')
        }
      }
      if (res.status >= 500 && res.status <= 599) {
        lastError = new Error(`rr: HTTP ${res.status}`)
        continue
      }
      if (res.status < 200 || res.status >= 300) {
        throw new RRAPIError(String(res.status), `HTTP ${res.status}`)
      }
      const bytes = contentBytes(res.data).subarray(0, MAX_JSON_BODY)
      const plain = decryptResponse(bytes)
      const text = Buffer.from(plain).toString('utf8').trim()
      if (!text) return { code: '', msg: '', recordsTotal: 0, data: undefined as T }
      const env = parseExactJSON<ApiEnvelope<T>>(text)
      const code = String(env.code ?? '').trim()
      if (!code || code === '0000' || code === '00000') return env
      throw new RRAPIError(code, env.msg || '')
    }
    throw lastError instanceof Error ? lastError : new Error('rr: 网络请求失败')
  }

  /** Static danmaku CDN; 404 / "Document not found" means no danmaku. */
  async danmuRaw(episodeSid: string, choiceOnly = false): Promise<string> {
    const sid = (episodeSid || '').trim()
    if (!sid) return ''
    const path = choiceOnly
      ? `/v1/produce/danmu/choice/EPISODE/${encodeURIComponent(sid)}`
      : `/v1/produce/danmu/EPISODE/${encodeURIComponent(sid)}`
    let lastError: unknown = null
    for (const base of this.danmuBases) {
      try {
        const res = await this.http(
          'GET',
          `${base.replace(/\/+$/, '')}${path}`,
          {
            Accept: 'application/json, text/plain, */*',
            'User-Agent': USER_AGENT,
            Origin: WEB_ORIGIN,
            Referer: WEB_REFERER,
          },
          undefined,
          15000,
        )
        const text = Buffer.from(contentBytes(res.data)).toString('utf8').trim()
        if (res.status === 404 || /Document not found/i.test(text)) return ''
        if (res.status >= 200 && res.status < 300) return text
        lastError = new Error(`rr danmu HTTP ${res.status}`)
      } catch (error) {
        lastError = error
      }
    }
    throw lastError instanceof Error ? lastError : new Error('rr: 弹幕请求失败')
  }
}
