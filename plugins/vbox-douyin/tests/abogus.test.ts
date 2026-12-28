// Offline tests for the a_bogus port and guest token generators.
import assert from 'node:assert/strict'
import { installNodeHostCrypto } from './node-host-crypto'

installNodeHostCrypto()

const { ABogus, DEFAULT_BROWSER_INFO, seededRng } = await import('../src/protocol/abogus')
const { fakeMsToken, generateVerifyFp, encodeQuery, pyQuotePlus } = await import('../src/protocol/device')

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const QUERY = 'device_platform=webapp&aid=6383&channel=channel_pc_web&aweme_id=1'
// Verified against the Python reference decoder (structure_error == None).
const VECTOR_123 =
  'DXU5ke6EOdRVOVMG8CbESyoUbejMNTuyjUTQbw1PSNz4O7laAbN0/Nczcow6sQgiLYpsw9IHdDlAbdnczTXwZK9pumpfSO7WdtVAI06L/qq4TzvQgrbhezfzLwMNU5Gqa/V4i14I8UJ96nVAwrd8/d5ytKLF5bSBB1xbkZzcY9B6Z0gAE1c3PpGkuhRP'

async function main(): Promise<void> {
  console.log('abogus')

  await test('固定种子与时间生成可复现的 a_bogus', () => {
    const value = new ABogus(UA, { rng: seededRng(123) }).getValue(QUERY, { nowMs: 1766985600000 })
    assert.equal(value, VECTOR_123)
    assert.equal(value.length % 4, 0)
    assert.match(value, /^[A-Za-z0-9+/=-]+$/)
    assert.ok(value.startsWith('DXU5'))
  })

  await test('随机噪声与时间戳改变签名但不改变格式', () => {
    const first = new ABogus(UA, { rng: seededRng(1) }).getValue(QUERY, { nowMs: 1766985600000 })
    const second = new ABogus(UA, { rng: seededRng(2) }).getValue(QUERY, { nowMs: 1766985600000 })
    const later = new ABogus(UA, { rng: seededRng(1) }).getValue(QUERY, { nowMs: 1766985601000 })
    assert.notEqual(first, second)
    assert.notEqual(first, later)
    for (const value of [first, second, later]) {
      assert.equal(value.length % 4, 0)
      assert.match(value, /^[A-Za-z0-9+/=-]+$/)
    }
  })

  await test('查询内容包括请求体且 multipart 时忽略 body', () => {
    const base = new ABogus(UA, { rng: seededRng(9) }).getValue(QUERY, { nowMs: 1766985600000, body: 'a=1' })
    const multipart = new ABogus(UA, { rng: seededRng(9) }).getValue(QUERY, {
      nowMs: 1766985600000,
      body: 'a=1',
      contentType: 'multipart/form-data; boundary=x',
    })
    const empty = new ABogus(UA, { rng: seededRng(9) }).getValue(QUERY, { nowMs: 1766985600000 })
    assert.equal(multipart, empty)
    assert.notEqual(base, empty)
  })

  await test('内置浏览器指纹可用于不同 UA', () => {
    for (const ua of [UA, 'Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0', 'Mozilla/5.0 Edg/130.0.0.0']) {
      const value = new ABogus(ua, { browserInfo: DEFAULT_BROWSER_INFO, rng: seededRng(7) }).getValue(QUERY, {
        nowMs: 1766985600000,
      })
      assert.ok(value.length > 140)
      assert.equal(value.length % 4, 0)
    }
  })

  await test('早于 epoch 的时钟会拒绝', () => {
    assert.throws(
      () => new ABogus(UA, { rng: seededRng(1) }).getValue(QUERY, { nowMs: 1000 }),
      /epoch/,
    )
  })

  await test('msToken 与 verifyFp 形状正确', () => {
    const token = fakeMsToken()
    assert.equal(token.length, 128)
    assert.ok(token.endsWith('=='))
    assert.match(token, /^[A-Za-z0-9+-]+==$/)
    const fp = generateVerifyFp(1766985600000)
    assert.match(fp, /^verify_[0-9a-z]+_[0-9A-Za-z]{8}_[0-9A-Za-z]{4}_4[0-9A-Za-z]{3}_[89AB][0-9A-Za-z]{3}_[0-9A-Za-z]{12}$/)
  })

  await test('查询编码与 Python quote_plus 对齐', () => {
    assert.equal(pyQuotePlus('a b'), 'a+b')
    assert.equal(pyQuotePlus("!*'()~"), '%21%2A%27%28%29~')
    assert.equal(
      encodeQuery({ keyword: '猫', filter: '{"a":1}' }),
      'keyword=%E7%8C%AB&filter=%7B%22a%22%3A1%7D',
    )
  })
}

await main()
