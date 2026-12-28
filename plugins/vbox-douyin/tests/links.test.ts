// Offline tests for Douyin share text / URL / aweme id parsing.
import assert from 'node:assert/strict'
import {
  extractAwemeIdFromUrl,
  extractUrl,
  isDouyinHost,
  isShortDouyinUrl,
  parseDouyinInput,
  resolveRedirectTarget,
} from '../src/protocol/links'

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok  ${name}`))
}

const ID = '7723712230777696906'

async function main(): Promise<void> {
  console.log('links')

  await test('解析分享文案中的视频链接', () => {
    const text = `4.35 TlP:/ 复制此链接，打开抖音搜索，直接观看视频！ https://www.douyin.com/video/${ID}?previous_page=app_code_link 8@0.com`
    const parsed = parseDouyinInput(text)
    assert.equal(parsed.awemeId, ID)
    assert.equal(parsed.url, `https://www.douyin.com/video/${ID}?previous_page=app_code_link`)
    assert.equal(parsed.short, false)
  })

  await test('解析短链接并识别可展开性', () => {
    const parsed = parseDouyinInput('7.24 a@b.cn 看看这个 https://v.douyin.com/iRNBho6u/ 复制打开抖音')
    assert.equal(parsed.awemeId, '')
    assert.equal(parsed.url, 'https://v.douyin.com/iRNBho6u/')
    assert.equal(parsed.short, true)
    assert.equal(isShortDouyinUrl(parsed.url), true)
  })

  await test('纯数字 ID 与多个链接格式', () => {
    assert.deepEqual(parseDouyinInput(` ${ID} `), { awemeId: ID, url: '', short: false })
    assert.equal(parseDouyinInput('  ').awemeId, '')
    assert.equal(parseDouyinInput('没有链接').awemeId, '')
    assert.equal(extractAwemeIdFromUrl(`https://www.douyin.com/note/${ID}`), ID)
    assert.equal(extractAwemeIdFromUrl(`https://www.iesdouyin.com/share/video/${ID}/`), ID)
    assert.equal(extractAwemeIdFromUrl(`https://m.douyin.com/share/video/${ID}`), ID)
    assert.equal(extractAwemeIdFromUrl(`https://www.douyin.com/jingxuan?modal_id=${ID}`), ID)
    assert.equal(extractAwemeIdFromUrl('https://v.douyin.com/abc/'), '')
  })

  await test('忽略非抖音域名链接', () => {
    const parsed = parseDouyinInput('https://example.com/video/7723712230777696906')
    assert.equal(parsed.awemeId, ID)
    assert.equal(isDouyinHost(parsed.url), false)
    assert.equal(isDouyinHost('https://www.iesdouyin.com/share/video/1/'), true)
    assert.equal(isDouyinHost('https://aweme.snssdk.com/aweme/v1/play/'), true)
    assert.equal(isDouyinHost('not a url'), false)
  })

  await test('短链 Location 解析为绝对地址', () => {
    assert.equal(resolveRedirectTarget('/share/video/7723712230777696906/', 'https://v.douyin.com/abc/'), 'https://v.douyin.com/share/video/7723712230777696906/')
    assert.equal(
      resolveRedirectTarget('https://www.iesdouyin.com/share/video/7723712230777696906/?region=CN', 'https://v.douyin.com/abc/'),
      'https://www.iesdouyin.com/share/video/7723712230777696906/?region=CN',
    )
    assert.equal(extractUrl('text (https://v.douyin.com/x/), more'), 'https://v.douyin.com/x/')
  })
}

await main()
