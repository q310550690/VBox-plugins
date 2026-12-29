// SPDX-License-Identifier: GPL-3.0-only
// Renren Video protocol crypto facade backed exclusively by vbox.crypto.
// No crypto libraries are bundled into the plugin; offline tests inject an
// equivalent host implementation via setHostCrypto.
import { getRenrenCrypto } from './host-crypto'

export const SIGN_SECRET = 'ES513W0B1CsdUrR13Qk5EgDAKPeeKZY'
export const RESPONSE_AES_KEY = '3b744389882a4067'
export const PLAY_URL_IV = 'b1da7878016e4e2b'
export const CLIENT_TYPE = 'web_pc'
export const CLIENT_VERSION = '1.0.0'
export const WEB_ORIGIN = 'https://mh.yichengwlkj.com'
export const WEB_REFERER = 'https://mh.yichengwlkj.com/'
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
export const IMG_RESIZE_QUERY = 'imageMogr2/thumbnail/400x/strip/quality/70/format/webp'

export type Buffer = VBoxCryptoBuffer

export const Buffer: VBoxCryptoBufferConstructor = new Proxy({} as VBoxCryptoBufferConstructor, {
  get(_target, prop) {
    const ctor = getRenrenCrypto().Buffer as unknown as Record<PropertyKey, unknown>
    const value = ctor[prop]
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(ctor) : value
  },
})

export function hmacSha256(
  key: Uint8Array | ArrayBuffer | string,
  data: Uint8Array | ArrayBuffer | string,
): Buffer {
  return getRenrenCrypto().hmacSha256(key, data)
}

export function base64Encode(data: Uint8Array | ArrayBuffer | string): string {
  return getRenrenCrypto().base64Encode(data)
}

export function base64Decode(text: string): Buffer {
  return getRenrenCrypto().base64Decode(text)
}

export function aesEcbDecryptNoPad(key: Uint8Array, data: Uint8Array): Buffer {
  return getRenrenCrypto().aesEcbDecryptNoPad(key, data)
}

export function aesCbcDecryptNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Buffer {
  return getRenrenCrypto().aesCbcDecryptNoPad(key, iv, data)
}

export function parseExactJSON<T = unknown>(text: string): T {
  return getRenrenCrypto().parseExactJSON<T>(text)
}

export function uuid(): string {
  return getRenrenCrypto().uuid().toUpperCase()
}

export function pkcs7Unpad(data: Uint8Array): Uint8Array {
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error('rr: invalid pkcs7 block length')
  }
  const pad = data[data.length - 1]
  if (pad < 1 || pad > 16 || pad > data.length) {
    throw new Error(`rr: invalid pkcs7 padding ${pad}`)
  }
  for (let i = data.length - pad; i < data.length; i++) {
    if (data[i] !== pad) throw new Error('rr: corrupted pkcs7 padding')
  }
  return data.subarray(0, data.length - pad)
}

function cleanBase64(text: string): string {
  return text
    .replace(/^"+|"+$/g, '')
    .replace(/[\s\t\r\n]/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
}

function decodeBase64Lenient(text: string): Uint8Array {
  const cleaned = cleanBase64(text)
  const padded = cleaned.length % 4 ? cleaned + '='.repeat(4 - (cleaned.length % 4)) : cleaned
  const out = base64Decode(padded)
  if (out.length > 0) return out
  throw new Error('rr: invalid base64 payload')
}

/** Plain JSON passes through; otherwise base64 + AES-128-ECB + PKCS#7. */
export function decryptResponse(raw: Uint8Array): Uint8Array {
  const text = Buffer.from(raw).toString('utf8').trim()
  if (!text) return new Uint8Array(0)
  if (text.startsWith('{') || text.startsWith('[')) return Buffer.from(text, 'utf8')
  const ct = decodeBase64Lenient(text)
  if (ct.length === 0 || ct.length % 16 !== 0) {
    throw new Error(`rr: invalid encrypted response length ${ct.length}`)
  }
  const plain = aesEcbDecryptNoPad(Buffer.from(RESPONSE_AES_KEY, 'utf8'), ct)
  return pkcs7Unpad(plain)
}

/** Encrypted play URL uses AES-128-CBC with key=newSign[4:20] and fixed IV. */
export function decryptPlayURL(raw: string, newSign: string): string {
  const s = (raw || '').trim()
  if (!s) return ''
  if (s.startsWith('http://') || s.startsWith('https://')) return s
  if (newSign.length < 20) {
    throw new Error('rr: invalid newSign length for play url decryption')
  }
  const ct = decodeBase64Lenient(s)
  if (ct.length === 0 || ct.length % 16 !== 0) {
    throw new Error(`rr: invalid encrypted play url length ${ct.length}`)
  }
  const key = Buffer.from(newSign.slice(4, 20), 'utf8')
  const iv = Buffer.from(PLAY_URL_IV, 'utf8')
  const plain = aesCbcDecryptNoPad(key, iv, ct)
  return Buffer.from(pkcs7Unpad(plain)).toString('utf8').trim()
}

/** Upgrade http://img.bwcgee.cn to https and optionally append WebP resize. */
export function normalizeImageURL(raw: string, resizeWebP = false): string {
  const s = (raw || '').trim()
  if (!s) return ''
  const full = s.startsWith('//') ? `https:${s}` : s
  try {
    const u = new URL(full)
    if (u.hostname.toLowerCase() === 'img.bwcgee.cn') {
      if (u.protocol === 'http:') u.protocol = 'https:'
      if (resizeWebP && !u.search) u.search = IMG_RESIZE_QUERY
      return u.toString()
    }
    return full
  } catch {
    return full
  }
}

export function stripHTML(value: string): string {
  return (value || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim()
}

export function firstNonEmpty(...values: Array<string | undefined | null>): string {
  for (const v of values) {
    const s = (v ?? '').trim()
    if (s) return s
  }
  return ''
}

export function cleanStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  return values
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter((v) => v.length > 0)
}

export function flexString(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

export function flexNumber(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0
  const n = typeof value === 'number' ? value : Number(String(value).trim().replace(/^"|"$/g, ''))
  return Number.isFinite(n) ? n : 0
}

export function flexBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return ['true', '1', 'TRUE', 'True'].includes(value.trim().replace(/^"|"$/g, ''))
  return false
}
