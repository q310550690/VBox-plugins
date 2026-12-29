// SPDX-License-Identifier: GPL-3.0-only
// VBox host adapters. Every remote request goes through `window.vbox.net.request`.
import { Buffer } from './protocol/crypto'
import { RenrenClient } from './protocol/client'
import type { HttpFn, HttpResult } from './protocol/types'
import { RenrenService } from './services/rr'
import { hasRenrenCrypto } from './protocol/host-crypto'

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

export function hasVbox(): boolean {
  return typeof window !== 'undefined' && !!window.vbox && typeof window.vbox === 'object'
}

export function getVbox(): VBoxSdk | null {
  return hasVbox() ? window.vbox : null
}

export function sanitizeHeaders(headers: Record<string, string> | undefined | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  for (const [key, value] of Object.entries(headers)) {
    if (!key || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue
    if (value === undefined || value === null) continue
    out[key] = String(value)
  }
  return out
}

function clampTimeout(timeoutMs?: number): number {
  const raw = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) ? timeoutMs : 15000
  return Math.min(60000, Math.max(100, Math.floor(raw)))
}

function responseBytes(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }
  if (typeof data === 'string') return Buffer.from(data, 'utf8')
  return new Uint8Array(0)
}

export function createVboxHttp(vbox: VBoxSdk): HttpFn {
  return async (method, url, headers, body, timeoutMs) => {
    const request: VBoxRequest = {
      url,
      method: method.toUpperCase() as VBoxHttpMethod,
      headers: sanitizeHeaders(headers),
      responseType: 'bytes',
      timeoutMs: clampTimeout(timeoutMs),
    }
    if (body && body.length > 0 && request.method !== 'GET' && request.method !== 'HEAD') {
      request.body = body
    }
    const response = await vbox.net.request<unknown>(request)
    const responseHeaders: Record<string, string> = {}
    if (response.headers) {
      for (const [k, v] of Object.entries(response.headers)) {
        responseHeaders[k] = String(v)
      }
    }
    const result: HttpResult = {
      status: response.status,
      headers: responseHeaders,
      data: responseBytes(response.data),
    }
    return result
  }
}

export function createService(vbox: VBoxSdk): RenrenService {
  if (!hasRenrenCrypto()) {
    throw new Error('当前 VBox 宿主缺少 SDK 1.11.0 加密原语（HMAC-SHA256 / AES-ECB），请升级 VBox')
  }
  const client = new RenrenClient(createVboxHttp(vbox))
  return new RenrenService(client)
}

export function describeHostError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return '未知错误'
}
