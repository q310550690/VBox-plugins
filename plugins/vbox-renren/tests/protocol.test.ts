// SPDX-License-Identifier: GPL-3.0-only
// Offline protocol tests: signatures, AES-ECB/CBC decryption, transport failover.
import assert from 'node:assert/strict'
import { createCipheriv, createHmac } from 'node:crypto'
import { nodeHostCrypto } from './node-host-crypto.ts'
import {
  Buffer,
  RESPONSE_AES_KEY,
  SIGN_SECRET,
  decryptPlayURL,
  decryptResponse,
  normalizeImageURL,
  pkcs7Unpad,
  stripHTML,
} from '../src/protocol/crypto.ts'
import { hasRenrenCrypto, setHostCrypto } from '../src/protocol/host-crypto.ts'
import { encodeSortedQuery, signRequest } from '../src/protocol/sign.ts'
import { RenrenClient, RRAPIError } from '../src/protocol/client.ts'
import type { HttpFn, HttpResult } from '../src/protocol/types.ts'

setHostCrypto(nodeHostCrypto)

function ecbEncrypt(plain: Uint8Array, keyHex = RESPONSE_AES_KEY): Uint8Array {
  const cipher = createCipheriv('aes-128-ecb', Buffer.from(keyHex, 'utf8'), null)
  return Buffer.concat([cipher.update(plain), cipher.final()])
}

function cbcEncrypt(plain: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const cipher = createCipheriv('aes-128-cbc', key, iv)
  return Buffer.concat([cipher.update(plain), cipher.final()])
}

function okResponse(data: string): HttpResult {
  return { status: 200, headers: { servertimestamp: '1700000000000' }, data: Buffer.from(data, 'utf8') }
}

// 1. sorted query matches Go url.Values.Encode()
assert.equal(
  encodeSortedQuery({ z: '1', a: 'hello world', b: 2, skip: undefined }),
  'a=hello+world&b=2&z=1',
)
assert.equal(encodeSortedQuery({}), '')
assert.equal(encodeSortedQuery(undefined), '')

// 2. x-ca-sign equals Node HMAC-SHA256 reference
{
  const method = 'GET'
  const aliId = 'A1B2C3D4-1111-4222-8333-444455556666'
  const ts = '1700000000123'
  const path = '/m-station/app/page'
  const sorted = 'pageNum=1&personalRecommend=0&position=CHANNEL_INDEX'
  const message = `${method}\naliId:${aliId}\nct:web_pc\ncv:1.0.0\nt:${ts}\n${path}?${sorted}`
  const expected = createHmac('sha256', SIGN_SECRET).update(message).digest('base64')
  assert.equal(signRequest(method, aliId, ts, path, sorted), expected)
}

// 3. response decryption: plain JSON and AES-128-ECB encrypted JSON
{
  const plain = '{"code":"0000","data":{"title":"测试"}}'
  assert.equal(Buffer.from(decryptResponse(Buffer.from(plain))).toString('utf8'), plain)

  const encrypted = ecbEncrypt(Buffer.from(plain, 'utf8'))
  const b64 = Buffer.from(encrypted).toString('base64')
  assert.equal(Buffer.from(decryptResponse(Buffer.from(`"${b64}"`))).toString('utf8'), plain)
  assert.equal(Buffer.from(decryptResponse(Buffer.from(b64.replace(/=+$/, '')))).toString('utf8'), plain)
}

// 4. play URL decryption: AES-128-CBC with key=newSign[4:20] and fixed IV
{
  const newSign = 'XXXX0123456789abcdef0123456789abcdef'
  const url = 'https://vod.example.com/EP01.m3u8?auth_key=1800000000-0-0-abc'
  const key = Buffer.from(newSign.slice(4, 20), 'utf8')
  const iv = Buffer.from('b1da7878016e4e2b', 'utf8')
  const ct = cbcEncrypt(Buffer.from(url, 'utf8'), key, iv)
  assert.equal(decryptPlayURL(Buffer.from(ct).toString('base64'), newSign), url)
  assert.equal(decryptPlayURL(url, ''), url)
  assert.equal(decryptPlayURL('', newSign), '')
}

// 5. helpers
assert.equal(pkcs7Unpad(Buffer.from([1, 2, 3, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13])).length, 3)
assert.equal(normalizeImageURL('http://img.bwcgee.cn/a.jpg', true).startsWith('https://img.bwcgee.cn/a.jpg?'), true)
assert.equal(normalizeImageURL('//img.bwcgee.cn/a.jpg'), 'https://img.bwcgee.cn/a.jpg')
assert.equal(stripHTML('<b>美剧</b>&nbsp;第一季 &amp; 续订'), '美剧 第一季 & 续订')
assert.equal(hasRenrenCrypto(), true)

// 6. transport: signed headers, clock sync, primary->fallback failover, 429 retry, play pacing
{
  const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = []
  let primaryFailures = 0
  let status429Count = 0
  let now = 1_700_000_000_000
  let slept = 0
  const http: HttpFn = async (method, url, headers) => {
    calls.push({ method, url, headers })
    if (url.startsWith('https://api.yichengwlkj.com') && primaryFailures++ < 1) {
      throw new Error('network down')
    }
    if (status429Count++ === 0) {
      return { status: 429, headers: {}, data: Buffer.alloc(0) }
    }
    return okResponse('{"code":"0000","data":{"ok":true}}')
  }
  const client = new RenrenClient(http, {
    deviceId: 'TEST-DEVICE',
    now: () => now,
    sleep: async (ms) => {
      slept += ms
      now += ms
    },
  })
  const res = await client.api<{ ok: boolean }>('GET', '/m-station/app/page', { position: 'CHANNEL_INDEX' })
  assert.equal(res.data.ok, true)
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url.startsWith('https://api.yichengwlkj.com'), true)
  assert.equal(calls[1].url.startsWith('https://api.rrmj.plus'), true)
  assert.equal(calls[2].url.startsWith('https://api.rrmj.plus'), true)
  assert.equal(calls[0].headers.aliId, 'TEST-DEVICE')
  assert.equal(calls[0].headers['x-ca-sign'], signRequest('GET', 'TEST-DEVICE', calls[0].headers.t, '/m-station/app/page', 'position=CHANNEL_INDEX'))
  assert.equal(slept >= 1200, true)
  // servertimestamp=1700000000000 was recorded on the previous response;
  // after 1000ms the signed timestamp must follow server clock, not local drift (+1200ms).
  now += 1000
  await client.api('GET', '/m-station/top/home')
  assert.equal(Number(calls[3].headers.t), 1700000001000)
}

// 7. API error code propagation
{
  const http: HttpFn = async () => okResponse('{"code":"1024","msg":"need login"}')
  const client = new RenrenClient(http, { deviceId: 'TEST-DEVICE' })
  await assert.rejects(
    () => client.api('GET', '/m-station/drama/page'),
    (err: unknown) => err instanceof RRAPIError && err.code === '1024',
  )
}

// 8. legacy host missing SDK 1.11.0 crypto is rejected explicitly
setHostCrypto({ ...nodeHostCrypto, hmacSha256: undefined } as unknown as VBoxCrypto)
assert.equal(hasRenrenCrypto(), false)
setHostCrypto(nodeHostCrypto)

console.log('protocol tests passed')
