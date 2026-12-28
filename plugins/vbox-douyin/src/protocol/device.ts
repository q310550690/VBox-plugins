// SPDX-License-Identifier: GPL-3.0-only
// Browser identity constants and guest parameter generators for Douyin Web.
import { randomBytes } from './crypto'
import type { RandomFn } from './abogus'

export const DOUYIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export const DOUYIN_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

export const BROWSER_INFO = '1920|947|1920|1032|1920|1032|1920|1080|Win32'

export interface BrowserProfile {
  screenWidth: number
  screenHeight: number
  browserName: string
  browserVersion: string
  engineName: string
  engineVersion: string
  osName: string
  osVersion: string
  cpuCoreNum: number
  deviceMemory: number
  platform: string
  browserPlatform: string
  language: string
}

export const BROWSER_PROFILE: BrowserProfile = {
  screenWidth: 1920,
  screenHeight: 1080,
  browserName: 'Chrome',
  browserVersion: '130.0.0.0',
  engineName: 'Blink',
  engineVersion: '130.0.0.0',
  osName: 'Windows',
  osVersion: '10',
  cpuCoreNum: 12,
  deviceMemory: 8,
  platform: 'PC',
  browserPlatform: 'Win32',
  language: 'zh-CN',
}

const MS_TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-'
const VERIFY_FP_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

function randomIndexes(count: number): number[] {
  return Array.from(randomBytes(count))
}

export function randomHex(byteCount: number): string {
  return randomBytes(byteCount).toString('hex')
}

/** A locally generated msToken; Douyin web accepts this shape on most endpoints. */
export function fakeMsToken(length = 126, rng?: RandomFn): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let index = 0; index < length; index += 1) {
    if (rng) out += MS_TOKEN_ALPHABET[Math.floor(rng() * MS_TOKEN_ALPHABET.length)]
    else out += MS_TOKEN_ALPHABET[bytes[index] % MS_TOKEN_ALPHABET.length]
  }
  return `${out}==`
}

function base36(value: number): string {
  return Math.max(0, Math.floor(value)).toString(36)
}

/** Generate `verify_<ms base36>_<uuid-like 36 chars>` used as verifyFp / fp. */
export function generateVerifyFp(nowMs = Date.now()): string {
  const tail = new Array<string>(36).fill('')
  for (const index of [8, 13, 18, 23]) tail[index] = '_'
  tail[14] = '4'
  const bytes = randomIndexes(36)
  for (let index = 0; index < 36; index += 1) {
    if (tail[index]) continue
    let position = bytes[index] % VERIFY_FP_ALPHABET.length
    if (index === 19) position = (3 & position) | 8
    tail[index] = VERIFY_FP_ALPHABET[position]
  }
  return `verify_${base36(nowMs)}_${tail.join('')}`
}

export function baseWebParams(extra: Record<string, string> = {}): Record<string, string> {
  return {
    device_platform: 'webapp',
    aid: '6383',
    channel: 'channel_pc_web',
    pc_client_type: '1',
    pc_libra_divert: BROWSER_PROFILE.osName,
    support_h265: '1',
    support_dash: '1',
    cpu_core_num: String(BROWSER_PROFILE.cpuCoreNum),
    version_code: '290100',
    version_name: '29.1.0',
    cookie_enabled: 'true',
    screen_width: String(BROWSER_PROFILE.screenWidth),
    screen_height: String(BROWSER_PROFILE.screenHeight),
    browser_language: BROWSER_PROFILE.language,
    browser_platform: BROWSER_PROFILE.browserPlatform,
    browser_name: BROWSER_PROFILE.browserName,
    browser_version: BROWSER_PROFILE.browserVersion,
    browser_online: 'true',
    engine_name: BROWSER_PROFILE.engineName,
    engine_version: BROWSER_PROFILE.engineVersion,
    os_name: BROWSER_PROFILE.osName,
    os_version: BROWSER_PROFILE.osVersion,
    device_memory: String(BROWSER_PROFILE.deviceMemory),
    platform: BROWSER_PROFILE.platform,
    downlink: '10',
    effective_type: '4g',
    round_trip_time: '0',
    update_version_code: '170400',
    ...extra,
  }
}

/** Query encoder matching Python urllib.parse.urlencode (quote_plus). */
export function pyQuotePlus(value: string): string {
  return encodeURIComponent(String(value))
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+')
}

export function encodeQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${pyQuotePlus(key)}=${pyQuotePlus(value)}`)
    .join('&')
}

export interface SignedQueryParts {
  /** Full encoded query after appending a_bogus (send verbatim after `?`). */
  query: string
  /** Raw a_bogus value (unencoded), the exact value sent decoded by the server. */
  abogus: string
  msToken: string
}
