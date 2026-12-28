// SPDX-License-Identifier: GPL-3.0-only
// a_bogus signing for Douyin Web requests.
// Ported from Evil0ctal/Douyin_TikTok_Download_API (Apache-2.0)
// src/dtk/signing/native/abogus.py, reversed from bdms.js 1.0.1.19-fix.01.
// Uses the host `vbox.crypto.sm3` primitive; no Node/native dependencies.
import { randomBytes, sm3 } from './crypto'

const ALPHABETS = {
  s3: 'ckdp1h4ZKsUB80/Mfvw36XIgR25+WQAlEi7NLboqYTOPuzmFjJnryx9HVGDaStCe',
  s4: 'Dkdpgh2ZmsQB80/MfvV36XI1R45-WUAlEixNLwoqYTOPuzKFjJnry79HbGcaStCe',
} as const

const SALT = 'dhzx'
const HEADER_MAGIC: readonly [number, number] = [3, 82]
const SDK_VERSION: readonly [number, number, number, number] = [1, 0, 1, 0]
const PAYLOAD_KEY = 0xd3
const FORTNIGHT_EPOCH_MS = 1_721_836_800_000
const PAGE_ID = 6241
const AID = 6383
const NOISE_MASKS = [0x91, 0x42, 0x2c] as const
const DATA_MASKS = [0x6e, 0xbd, 0xd3] as const
const FIELD_ORDER = [
  'L34', 'L44', 'L56', 'L61', 'L73', 'L29', 'L70', 'L45', 'L35', 'L49',
  'L38', 'L66', 'L51', 'L68', 'L28', 'L48', 'L64', 'L47', 'L30', 'L71',
  'L26', 'L55', 'L31', 'L69', 'L59', 'L40', 'L62', 'L63', 'L27', 'L72',
  'L41', 'L74', 'L57', 'L52', 'L42', 'L39', 'L33', 'L67', 'L53', 'L43',
  'L65', 'L46', 'L36', 'L24', 'L60', 'L32', 'L79', 'L80', 'L84', 'L85',
] as const

const CANARIES = [
  [3, 11, 12],
  [4, 8, 9],
  [5, 12, 13],
] as const

const DIGEST_CHAINS = {
  query: { slots: ['L48', 'L49', 'L51'], indices: [9, 18], canary: CANARIES[0] },
  body: { slots: ['L52', 'L53', 'L55'], indices: [10, 19], canary: CANARIES[1] },
  user_agent: { slots: ['L56', 'L57', 'L59'], indices: [11, 21], canary: CANARIES[2] },
} as const

const ENV_FLAGS = 1
const DETECT_FLAGS = 14
const NR_FLAGS = 0x21
const NR_TAG = [0, 0, 0, 0] as const
const TRIPWIRE_LOCKED = 3
const CALL_BUCKET = 6

export const DEFAULT_BROWSER_INFO = '1920|947|1920|1032|1920|1032|1920|1080|Win32'

const HEADER_NOISE_BANDS: Record<string, number> = {
  chrome: 0,
  firefox: 40,
  safari: 81,
  edge: 125,
  huawei: 170,
  other: 210,
}
const TRIPWIRE_SET = 0xb2
const TRIPWIRE_FREE = 0x4d

export type RandomFn = () => number

/** Deterministic PRNG used by tests; production seeds this from host random bytes. */
export function seededRng(seed: number): RandomFn {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

export function hostRng(): RandomFn {
  const bytes = randomBytes(4)
  return seededRng(bytes.readUInt32LE(0))
}

function sm3ToArray(data: string | number[] | Uint8Array): number[] {
  let bytes: Uint8Array
  if (typeof data === 'string') bytes = new TextEncoder().encode(data)
  else if (data instanceof Uint8Array) bytes = data
  else bytes = Uint8Array.from(data)
  return Array.from(sm3(bytes))
}

function digestOf(text: string): number[] {
  return sm3ToArray(sm3ToArray(text + SALT))
}

function rc4(key: number[], data: number[]): number[] {
  const box = new Array<number>(256)
  for (let i = 0; i < 256; i += 1) box[255 - i] = i
  let j = 0
  for (let i = 0; i < 256; i += 1) {
    j = (j * box[i] + j + key[i % key.length]) % 256
    const tmp = box[i]
    box[i] = box[j]
    box[j] = tmp
  }
  const out = new Array<number>(data.length)
  let i = 0
  j = 0
  for (let index = 0; index < data.length; index += 1) {
    i = (i + 1) % 256
    j = (j + box[i]) % 256
    const tmp = box[i]
    box[i] = box[j]
    box[j] = tmp
    out[index] = data[index] ^ box[(box[i] + box[j]) % 256]
  }
  return out
}

function encodeBase64(data: number[], alphabet: 's3' | 's4'): string {
  const table = ALPHABETS[alphabet]
  const out: string[] = []
  for (let offset = 0; offset < data.length; offset += 3) {
    const chunk = data.slice(offset, offset + 3)
    let block = 0
    for (let k = 0; k < 3; k += 1) block = (block << 8) | (chunk[k] ?? 0)
    const digits = [(block >> 18) & 0x3f, (block >> 12) & 0x3f, (block >> 6) & 0x3f, block & 0x3f]
    for (let k = 0; k < chunk.length + 1; k += 1) out.push(table[digits[k]])
  }
  const pad = (4 - (out.length % 4)) % 4
  for (let k = 0; k < pad; k += 1) out.push('=')
  return out.join('')
}

function jsBytes(text: string): number[] {
  const out: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code & 0xff00) out.push((code >> 8) & 0xff)
    out.push(code & 0xff)
  }
  return out
}

function leBytes(value: number, count: number): number[] {
  const out: number[] = []
  let current = value
  for (let index = 0; index < count; index += 1) {
    out.push(current % 256)
    current = Math.floor(current / 256)
  }
  return out
}

function canary(digest: number[], offset: number, sentinel: number, fallback: number): number {
  for (let index = offset; index < digest.length; index += 1) {
    if (digest[index] !== sentinel) return digest[index]
  }
  return fallback
}

interface DigestChain {
  readonly slots: readonly [string, string, string]
  readonly indices: readonly [number, number]
  readonly canary: readonly [number, number, number]
}

function chainBytes(chain: DigestChain, digest: number[]): [number, number, number] {
  return [
    digest[chain.indices[0]],
    digest[chain.indices[1]],
    canary(digest, chain.canary[0], chain.canary[1], chain.canary[2]),
  ]
}

function userAgentDigest(userAgent: string): number[] {
  const key = [Math.floor(ENV_FLAGS / 256) % 256, ENV_FLAGS % 256, DETECT_FLAGS % 256]
  const units = jsBytes(userAgent.trim()).map((byte) => byte & 0xff)
  const sealed = rc4(key, units)
  return sm3ToArray(encodeBase64(sealed, 's3'))
}

function familyOf(userAgent: string): string {
  const lower = userAgent.toLowerCase()
  if (lower.includes('edg')) return 'edge'
  if (lower.includes('huawei')) return 'huawei'
  if (lower.includes('firefox')) return 'firefox'
  if (lower.includes('chrome')) return 'chrome'
  if (lower.includes('safari')) return 'safari'
  return 'other'
}

function headerNoise(userAgent: string, rng: RandomFn): number {
  return (HEADER_NOISE_BANDS[familyOf(userAgent)] + Math.floor(rng() * 40)) & 0xff
}

function probeNoise(rng: RandomFn): number {
  const value = Math.floor(rng() * 240)
  return value > 109 ? value + (value % 2) + 1 : value
}

function tripwireNoise(rng: RandomFn): number {
  return (Math.floor(rng() * 255) & TRIPWIRE_FREE) | TRIPWIRE_SET
}

function maskPair(
  pair: readonly [number, number],
  rng: RandomFn,
  low?: number,
  high?: number,
): number[] {
  const noise = Math.floor(rng() * 65535)
  const lo = (low === undefined ? noise & 0xff : low & 0xff) & 0xff
  const hi = (high === undefined ? (noise >> 8) & 0xff : high & 0xff) & 0xff
  return [
    (lo & 0xaa) | (pair[0] & 0x55),
    (lo & 0x55) | (pair[0] & 0xaa),
    (hi & 0xaa) | (pair[1] & 0x55),
    (hi & 0x55) | (pair[1] & 0xaa),
  ]
}

function expandNoise(body: number[], rng: RandomFn): number[] {
  const out: number[] = []
  for (let offset = 0; offset < body.length; offset += 3) {
    const group = body.slice(offset, offset + 3)
    if (group.length < 3) {
      out.push(group[0])
      if (group.length > 1 && group[1]) out.push(group[1])
      continue
    }
    const noise = Math.floor(rng() * 1000) & 0xff
    for (let k = 0; k < 3; k += 1) {
      out.push((noise & NOISE_MASKS[k]) | (group[k] & DATA_MASKS[k]))
    }
    out.push(
      (group[0] & NOISE_MASKS[0]) |
        (group[1] & NOISE_MASKS[1]) |
        (group[2] & NOISE_MASKS[2]),
    )
  }
  return out
}

export interface ABogusOptions {
  browserInfo?: string
  pageId?: number
  aid?: number
  rng?: RandomFn
}

export interface ABogusInput {
  body?: string
  contentType?: string
  nowMs?: number
}

export class ABogus {
  private readonly userAgent: string
  private readonly browserInfo: string
  private readonly pageId: number
  private readonly aid: number
  private readonly rng: RandomFn

  constructor(userAgent: string, options: ABogusOptions = {}) {
    this.userAgent = userAgent
    this.browserInfo = options.browserInfo || DEFAULT_BROWSER_INFO
    this.pageId = options.pageId ?? PAGE_ID
    this.aid = options.aid ?? AID
    this.rng = options.rng || hostRng()
  }

  private fields(query: string, body: string, nowMs: number): Record<string, number> {
    const digests = {
      query: digestOf(query),
      body: digestOf(body),
      user_agent: userAgentDigest(this.userAgent),
    }
    const ink = nowMs - 1
    const fortnights = Math.floor((nowMs - FORTNIGHT_EPOCH_MS) / (1000 * 60 * 60 * 24 * 14))
    const infoBytes = jsBytes(this.browserInfo)
    const tailBytes = jsBytes(`${(nowMs + 3) % 256},`)
    const fields: Record<string, number> = {
      L24: 41,
      L26: fortnights,
      L27: CALL_BUCKET,
      L28: 3,
      L35: ENV_FLAGS & 0xff,
      L36: Math.floor(ENV_FLAGS / 256) & 0xff,
      L38: NR_FLAGS & 0xff,
      L39: (NR_FLAGS >> 8) & 0xff,
      L66: TRIPWIRE_LOCKED,
      L79: infoBytes.length & 0xff,
      L80: (infoBytes.length >> 8) & 0xff,
      L84: tailBytes.length & 0xff,
      L85: (tailBytes.length >> 8) & 0xff,
    }
    leBytes(nowMs, 6).forEach((byte, index) => {
      fields[`L${29 + index}`] = byte
    })
    leBytes(DETECT_FLAGS, 4).forEach((byte, index) => {
      fields[`L${44 + index}`] = byte
    })
    NR_TAG.forEach((byte, index) => {
      fields[`L${40 + index}`] = byte
    })
    leBytes(ink, 6).forEach((byte, index) => {
      fields[`L${60 + index}`] = byte
    })
    leBytes(this.pageId, 4).forEach((byte, index) => {
      fields[`L${67 + index}`] = byte
    })
    leBytes(this.aid, 4).forEach((byte, index) => {
      fields[`L${71 + index}`] = byte
    })
    for (const [name, chain] of Object.entries(DIGEST_CHAINS)) {
      const written = chainBytes(chain as DigestChain, digests[name as keyof typeof digests])
      chain.slots.forEach((slot, index) => {
        fields[slot] = written[index]
      })
    }
    return fields
  }

  getValue(query: string, input: ABogusInput = {}): string {
    let body = input.body || ''
    if ((input.contentType || '').toLowerCase().includes('multipart/form-data')) body = ''
    const nowMs = input.nowMs ?? Date.now()
    if (nowMs < FORTNIGHT_EPOCH_MS) throw new RangeError('a_bogus clock is before its epoch')
    const fields = this.fields(query, body, nowMs)
    const version = [
      ...maskPair([SDK_VERSION[0], SDK_VERSION[1]], this.rng),
      ...maskPair(
        [SDK_VERSION[2], SDK_VERSION[3]],
        this.rng,
        probeNoise(this.rng),
        tripwireNoise(this.rng),
      ),
    ]
    let checksum = 0
    for (const byte of version) checksum ^= byte
    for (const name of FIELD_ORDER) checksum ^= fields[name]
    const bodyBytes = [
      ...FIELD_ORDER.map((name) => fields[name]),
      ...jsBytes(this.browserInfo),
      ...jsBytes(`${(nowMs + 3) % 256},`),
      checksum,
    ]
    const header = maskPair(HEADER_MAGIC, this.rng, undefined, headerNoise(this.userAgent, this.rng))
    const frame = expandNoise(bodyBytes, this.rng)
    const sealed = rc4([PAYLOAD_KEY], [...version, ...frame])
    return encodeBase64([...header, ...sealed], 's4')
  }
}
