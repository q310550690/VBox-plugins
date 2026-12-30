// SPDX-License-Identifier: GPL-3.0-only
// Live upstream probe: exercises the Renren API, cover images and playable
// streams end to end. Run: npx tsx tests/live-probe.ts
// This file is test-only and never bundled into dist/.
import { writeFileSync } from 'node:fs'
import { nodeHostCrypto } from './node-host-crypto.ts'
import { setHostCrypto } from '../src/protocol/host-crypto.ts'
import { Buffer, WEB_REFERER, USER_AGENT } from '../src/protocol/crypto.ts'
import { RenrenClient } from '../src/protocol/client.ts'
import { RenrenService } from '../src/services/rr.ts'
import type { HttpFn, HttpResult } from '../src/protocol/types.ts'
import type { Drama, DramaDetail, Playback } from '../src/protocol/types.ts'

setHostCrypto(nodeHostCrypto)

const log = (...args: unknown[]): void => console.log(...args)
const failures: string[] = []
function fail(scope: string, message: string): void {
  failures.push(`${scope}: ${message}`)
  log(`  FAIL ${scope}: ${message}`)
}

const http: HttpFn = async (method, url, headers, body, timeoutMs) => {
  const response = await fetch(url, {
    method,
    headers,
    body: body && body.length ? Buffer.from(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs || 20000),
  })
  const data = new Uint8Array(await response.arrayBuffer())
  const responseHeaders: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    responseHeaders[key] = value
  })
  return { status: response.status, headers: responseHeaders, data } satisfies HttpResult
}

const client = new RenrenClient(http)
const service = new RenrenService(client)
let dumpDone = false
const seenCovers = new Set<string>()
const coverQueue: Array<{ label: string; url: string }> = []

function rememberCover(label: string, url: string): void {
  const clean = (url || '').trim()
  if (!clean || seenCovers.has(clean)) return
  seenCovers.add(clean)
  coverQueue.push({ label, url: clean })
}

function shortURL(raw: string): string {
  try {
    const u = new URL(raw)
    return `${u.protocol}//${u.host}${u.pathname}${u.search ? `?...${u.search.slice(-24)}` : ''}`
  } catch {
    return raw.slice(0, 120)
  }
}

async function probeMedia(rawURL: string, label: string, headers: Record<string, string>): Promise<void> {
  try {
    const res = await fetch(rawURL, {
      method: 'GET',
      headers: { ...headers, Range: 'bytes=0-2047' },
      signal: AbortSignal.timeout(20000),
    })
    const bytes = new Uint8Array(await res.arrayBuffer())
    const contentType = res.headers.get('content-type') || ''
    const contentRange = res.headers.get('content-range') || ''
    const head = Buffer.from(bytes.subarray(0, 16))
    const hex = head.toString('hex')
    const ascii = head.toString('utf8').replace(/[^\x20-\x7e]/g, '.')
    log(`  [${label}] HTTP ${res.status} ${contentType} len=${bytes.length} range=${contentRange} head=${hex} (${ascii})`)
    if (res.status !== 200 && res.status !== 206) fail(label, `HTTP ${res.status} ${contentType}`)
  } catch (error) {
    fail(label, error instanceof Error ? error.message : String(error))
  }
}

async function probeCover(label: string, rawURL: string): Promise<void> {
  const url = rawURL
  log(`\n[cover] ${label}: ${shortURL(url)}`)
  await probeMedia(url, `cover:${label}`, { Referer: WEB_REFERER, 'User-Agent': USER_AGENT })
  // No-referer probe exposes whether the host media proxy must pass Referer.
  try {
    const plain = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-1023' },
      signal: AbortSignal.timeout(15000),
    })
    const plainBytes = new Uint8Array(await plain.arrayBuffer())
    log(`  [cover:${label}:no-referer] HTTP ${plain.status} ${plain.headers.get('content-type') || ''} len=${plainBytes.length}`)
  } catch (error) {
    log(`  [cover:${label}:no-referer] ERR ${error instanceof Error ? error.message : String(error)}`)
  }
  if (url.includes('img.bwcgee.cn') && !url.includes('?')) {
    const resized = `${url}?imageMogr2/thumbnail/400x/strip/quality/70/format/webp`
    log(`  [cover:${label}:resize-url] ${shortURL(resized)}`)
    await probeMedia(resized, `cover-resize:${label}`, { Referer: WEB_REFERER, 'User-Agent': USER_AGENT })
  }
}

function parseM3U8(text: string, baseURL: string): { variants: string[]; segments: string[]; encrypted: boolean } {
  const variants: string[] = []
  const segments: string[] = []
  let encrypted = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('#EXT-X-KEY') && !/METHOD=NONE/i.test(line)) encrypted = true
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const next = text.split(/\r?\n/).slice(text.split(/\r?\n/).indexOf(rawLine)).slice(1).find((row) => row.trim() && !row.trim().startsWith('#'))
      if (next) variants.push(new URL(next.trim(), baseURL).toString())
      continue
    }
    if (!line.startsWith('#')) segments.push(new URL(line, baseURL).toString())
  }
  return { variants, segments, encrypted }
}

async function probeStream(play: Playback, label: string): Promise<void> {
  log(`\n[stream] ${label}: quality=${play.quality} (${play.qualityDesc}) duration=${play.durationSec}s restricted=${play.playRestricted}`)
  log(`  url=${shortURL(play.url)}`)
  log(`  qualities=${play.qualities.map((q) => `${q.code}${q.canPlay ? '' : '(no)'}${q.initial ? '*' : ''}`).join(',')}`)
  if (!/^https?:\/\//i.test(play.url)) {
    fail(`stream:${label}`, 'play URL is not http(s)')
    return
  }
  if (play.playRestricted > 1) {
    log(`  (playRestricted=${play.playRestricted}, expected trailer/restricted path)`)
  }
  const headers = { ...(play.headers || {}), Referer: WEB_REFERER, 'User-Agent': USER_AGENT }
  const dumpPath = process.env.RR_DUMP_STREAM
  if (dumpPath && !dumpDone) {
    dumpDone = true
    writeFileSync(dumpPath, JSON.stringify({ url: play.url, headers }))
  }
  try {
    const res = await fetch(play.url, {
      method: 'GET',
      headers: { ...headers, Range: 'bytes=0-8191' },
      signal: AbortSignal.timeout(20000),
    })
    const bytes = new Uint8Array(await res.arrayBuffer())
    const contentType = res.headers.get('content-type') || ''
    const text = Buffer.from(bytes).toString('utf8')
    log(`  [play] HTTP ${res.status} ${contentType} len=${bytes.length}`)
    if (res.status !== 200 && res.status !== 206) {
      fail(`stream:${label}`, `playlist HTTP ${res.status}`)
      return
    }
    if (/mpegurl/i.test(contentType) || text.trimStart().startsWith('#EXTM3U')) {
      const full = await fetch(play.url, { headers, signal: AbortSignal.timeout(20000) }).then((r) => r.text())
      const parsed = parseM3U8(full, play.url)
      log(`  m3u8: variants=${parsed.variants.length} segments=${parsed.segments.length} encrypted=${parsed.encrypted}`)
      if (!parsed.variants.length && !parsed.segments.length) {
        fail(`stream:${label}`, 'empty m3u8 playlist')
        return
      }
      const target = parsed.variants[0] || parsed.segments[0]
      if (parsed.variants.length) {
        const variantRes = await fetch(parsed.variants[0], {
          headers,
          signal: AbortSignal.timeout(20000),
        })
        const variantText = await variantRes.text()
        log(`  [variant] HTTP ${variantRes.status} ${variantRes.headers.get('content-type') || ''} len=${variantText.length}`)
        if (variantRes.status !== 200) {
          fail(`stream:${label}`, `variant HTTP ${variantRes.status}`)
          return
        }
        const variantParsed = parseM3U8(variantText, parsed.variants[0])
        log(`  variant m3u8: segments=${variantParsed.segments.length} encrypted=${variantParsed.encrypted}`)
        if (!variantParsed.segments.length) {
          fail(`stream:${label}`, 'variant playlist has no segments')
          return
        }
        await probeMedia(variantParsed.segments[0], `stream:${label}:segment`, headers)
      } else {
        await probeMedia(target, `stream:${label}:segment`, headers)
      }
    } else {
      const head = Buffer.from(bytes.subarray(0, 16))
      log(`  [play-body] head=${head.toString('hex')} (${head.toString('utf8').replace(/[^\x20-\x7e]/g, '.')})`)
      if (/text\/html/i.test(contentType)) fail(`stream:${label}`, 'got HTML instead of media')
    }
  } catch (error) {
    fail(`stream:${label}`, error instanceof Error ? error.message : String(error))
  }
}

async function probeDrama(drama: Drama, label: string, depth = 0): Promise<DramaDetail | null> {
  log(`\n[drama] ${label}: id=${drama.id} title=${drama.title} score=${drama.score}`)
  log(`  cover=${shortURL(drama.coverUrl)}`)
  rememberCover(label, drama.coverUrl)
  try {
    const detail = await service.dramaDetail(drama.id, 'AI4K')
    log(
      `  detail ok: title=${detail.drama.title} episodes=${detail.episodes.length} intro=${(detail.intro || '').length} seasons=${detail.seasons.length} initialPlay=${detail.initialPlay ? 'yes' : 'no'} restricted=${detail.authorityRestricted}`,
    )
    if (!detail.drama.title) fail(`drama:${label}`, 'empty title')
    if (!detail.drama.coverUrl) fail(`drama:${label}`, 'empty cover')
    if (detail.drama.coverUrl) rememberCover(`detail-${label}`, detail.drama.coverUrl)
    if (!detail.episodes.length) fail(`drama:${label}`, 'no episodes')
    if (detail.initialPlay) {
      log(`  initialPlay quality=${detail.initialPlay.quality} url=${shortURL(detail.initialPlay.url)}`)
      await probeStream(detail.initialPlay, `initial-${label}`)
    } else {
      fail(`drama:${label}`, 'detail has no initialPlay (trailer/restricted?)')
    }
    const ep = detail.episodes[0]
    if (ep) {
      try {
        const play = await service.resolvePlay(drama.id, ep.sid || ep.id, 'AI4K')
        await probeStream(play, `resolve-${label}-ep1`)
      } catch (err) {
        log(`  resolve ep1 failed: ${err instanceof Error ? err.message : String(err)}`)
        const playable = (detail.initialPlay?.qualities || []).find((q) => q.canPlay && q.code !== 'AI4K')
        if (playable) {
          try {
            const fallback = await service.resolvePlay(drama.id, ep.sid || ep.id, playable.code)
            await probeStream(fallback, `resolve-${label}-ep1-${playable.code}`)
          } catch (fallbackErr) {
            fail(`resolve:${label}`, fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr))
          }
        }
      }
    }
    if (depth === 0) {
      const [introText, secondary, rec, comments] = await Promise.all([
        service.dramaIntro(drama.id).catch((err) => {
          fail(`intro:${label}`, err instanceof Error ? err.message : String(err))
          return null
        }),
        service.dramaSecondary(drama.id).catch((err) => {
          fail(`secondary:${label}`, err instanceof Error ? err.message : String(err))
          return null
        }),
        service.dramaRecommend(drama.id).catch((err) => {
          fail(`recommend:${label}`, err instanceof Error ? err.message : String(err))
          return null
        }),
        service.comments(drama.id, 1, 5).catch((err) => {
          fail(`comments:${label}`, err instanceof Error ? err.message : String(err))
          return null
        }),
      ])
      log(
        `  intro=${introText === null ? 'ERR' : introText.length} seasons=${secondary ? secondary.seasons.length : 'ERR'} rec=${rec ? rec.length : 'ERR'} comments=${comments ? `${comments.items.length}/${comments.total}` : 'ERR'}`,
      )
      if (rec) for (const item of rec.slice(0, 2)) rememberCover(`recommend-${label}`, item.coverUrl)
      if (comments) {
        for (const c of comments.items) {
          if (c.avatar) rememberCover(`avatar-${label}`, c.avatar)
          if (c.replies) {
            for (const reply of c.replies) {
              if (reply.avatar) rememberCover(`avatar-reply-${label}`, reply.avatar)
            }
          }
        }
        const firstWithReplies = comments.items.find((c) => c.replyCount > 0)
        if (firstWithReplies) {
          const replies = await service.commentReplies(firstWithReplies.id, 1, 5).catch((err) => {
            fail(`replies:${label}`, err instanceof Error ? err.message : String(err))
            return null
          })
          if (replies) log(`  replies of ${firstWithReplies.id}: ${replies.items.length}`)
        }
      }
    }
    return detail
  } catch (err) {
    fail(`drama:${label}`, err instanceof Error ? err.message : String(err))
    return null
  }
}

async function main(): Promise<void> {
  log(`Node ${process.version}; API bases: ${client ? 'yichengwlkj + rrmj.plus' : ''}`)

  log('\n=== categories ===')
  let channels: Awaited<ReturnType<RenrenService['categories']>> = []
  try {
    channels = await service.categories()
    log(`channels=${channels.length}: ${channels.slice(0, 12).map((c) => `${c.name}(${c.position})`).join(' | ')}`)
  } catch (err) {
    fail('categories', err instanceof Error ? err.message : String(err))
  }

  log('\n=== home page ===')
  const sampleDramas: Array<{ label: string; drama: Drama }> = []
  try {
    const home = await service.homePage('CHANNEL_INDEX', 1)
    log(
      `home: banners=${home.banners.length} sections=${home.sections.length} flow=${home.flow ? `${home.flow.name}/${home.flow.componentId}` : 'none'} page=${home.page} hasMore=${home.hasMore}`,
    )
    for (const banner of home.banners.slice(0, 3)) {
      rememberCover(`banner-${banner.title}`, banner.coverUrl)
    }
    for (const section of home.sections) {
      log(`  section "${section.name}": ${section.items.length} items`)
      if (section.items[0]) sampleDramas.push({ label: `section-${section.name}`, drama: section.items[0] })
      for (const item of section.items.slice(0, 2)) rememberCover(`home-${section.name}`, item.coverUrl)
    }
    if (home.flow) {
      const flow = await service.recommendFlow(home.flow, 0).catch((err) => {
        fail('recommendFlow', err instanceof Error ? err.message : String(err))
        return null
      })
      if (flow) {
        log(`  flow items=${flow.items.length} next=${flow.next} hasMore=${flow.hasMore}`)
        if (flow.items[0]) sampleDramas.push({ label: 'flow', drama: flow.items[0] })
        for (const item of flow.items.slice(0, 2)) rememberCover('flow', item.coverUrl)
      }
    }
    if (channels[1]) {
      const alt = await service.homePage(channels[1].position, 1).catch((err) => {
        fail(`home:${channels[1].position}`, err instanceof Error ? err.message : String(err))
        return null
      })
      if (alt) {
        log(`  channel ${channels[1].name}(${channels[1].position}): sections=${alt.sections.length} banners=${alt.banners.length}`)
        for (const section of alt.sections.slice(0, 2)) {
          if (section.items[0]) rememberCover(`channel-${channels[1].name}`, section.items[0].coverUrl)
        }
      }
    }
  } catch (err) {
    fail('homePage', err instanceof Error ? err.message : String(err))
  }

  log('\n=== search / hot / rank / filter ===')
  try {
    const hot = await service.hotSearch()
    log(`hotSearch: ${hot.length} items; first=${hot[0]?.title || 'none'}`)
    for (const item of hot.slice(0, 3)) rememberCover('hot', item.coverUrl)
  } catch (err) {
    fail('hotSearch', err instanceof Error ? err.message : String(err))
  }
  try {
    const page = await service.search('美剧', '', 10)
    log(`search "美剧": items=${page.items.length} hasMore=${page.hasMore} nextCursor=${page.nextCursor || ''}`)
    for (const item of page.items.slice(0, 2)) {
      sampleDramas.push({ label: `search-${item.title}`, drama: item })
      rememberCover('search', item.coverUrl)
    }
    const suggest = await service.suggest('美')
    log(`suggest "美": ${suggest.length} items (${suggest.slice(0, 5).join(', ')})`)
  } catch (err) {
    fail('search', err instanceof Error ? err.message : String(err))
  }
  try {
    const containers = await service.rankHome()
    log(`rankHome: containers=${containers.length} boards=${containers.reduce((n, c) => n + c.boards.length, 0)}`)
    const board = containers[0]?.boards[0]
    if (board) {
      const rank = await service.rankList(board.id, 1, 10)
      log(`rankList "${board.name}": items=${rank.items.length} total=${rank.total} hasMore=${rank.hasMore}`)
      for (const item of rank.items.slice(0, 2)) {
        sampleDramas.push({ label: `rank-${item.title}`, drama: item })
        rememberCover('rank', item.coverUrl)
      }
    } else {
      fail('rank', 'no rank boards returned')
    }
  } catch (err) {
    fail('rank', err instanceof Error ? err.message : String(err))
  }
  try {
    const panel = await service.filterPanel()
    log(`filterPanel: ${panel.length} rows; first=${panel[0]?.name || 'none'} (${panel[0]?.options.length || 0} options)`)
    const filtered = await service.filterSearch({ page: 1, rows: 10, sort: 'hot' })
    log(`filterSearch: items=${filtered.items.length} total=${filtered.total} hasMore=${filtered.hasMore}`)
    for (const item of filtered.items.slice(0, 2)) rememberCover('filter', item.coverUrl)
  } catch (err) {
    fail('filter', err instanceof Error ? err.message : String(err))
  }

  log('\n=== auth endpoints (logged-out safety probes) ===')
  try {
    let loginRes: Response | null = null
    let lastLoginError = ''
    for (let attempt = 0; attempt < 3 && !loginRes; attempt += 1) {
      try {
        loginRes = await fetch('https://mh.yichengwlkj.com/pc/', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(20000),
        })
      } catch (err) {
        lastLoginError = err instanceof Error ? err.message : String(err)
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
    if (!loginRes) throw new Error(lastLoginError || 'fetch failed')
    const loginHtml = await loginRes.text()
    log(`login page: HTTP ${loginRes.status} len=${loginHtml.length} hasScripts=${/<script/i.test(loginHtml)}`)
    if (loginRes.status !== 200) fail('auth:loginPage', `HTTP ${loginRes.status}`)
  } catch (err) {
    fail('auth:loginPage', err instanceof Error ? err.message : String(err))
  }
  try {
    await service.profile()
    fail('auth:profile', 'profile unexpectedly succeeded without a token')
  } catch (err) {
    const code = (err as { code?: string }).code || ''
    log(`profile (logged out): rejected code=${code || 'n/a'} msg=${err instanceof Error ? err.message : String(err)}`)
    if (code !== '1024' && code !== '10032') fail('auth:profile', `expected auth error, got code=${code}`)
  }
  try {
    await service.favorites(1, 10)
    fail('auth:favorites', 'favorites unexpectedly succeeded without a token')
  } catch (err) {
    const code = (err as { code?: string }).code || ''
    log(`favorites (logged out): rejected code=${code || 'n/a'}`)
    if (code !== '1024' && code !== '10032') fail('auth:favorites', `expected auth error, got code=${code}`)
  }

  log('\n=== drama detail + playback (home/search/rank samples) ===')
  const testedIds = new Set<string>()
  let tested = 0
  for (const sample of sampleDramas) {
    if (tested >= 8 || testedIds.has(sample.drama.id)) continue
    testedIds.add(sample.drama.id)
    tested += 1
    const detail = await probeDrama(sample.drama, sample.label, tested === 1 ? 0 : 1)
    if (detail && tested === 1) {
      const secondEp = detail.episodes[1]
      if (secondEp) {
        const play = await service.resolvePlay(detail.drama.id, secondEp.sid || secondEp.id, 'AI4K').catch((err) => {
          fail('resolve-ep2', err instanceof Error ? err.message : String(err))
          return null
        })
        if (play) await probeStream(play, 'resolve-first-drama-ep2')
      }
    }
  }

  log('\n=== cover images / avatars ===')
  const hosts = new Map<string, number>()
  for (const cover of coverQueue) {
    try {
      hosts.set(new URL(cover.url).hostname, (hosts.get(new URL(cover.url).hostname) || 0) + 1)
    } catch {
      // ignore malformed URLs
    }
  }
  log(`cover hosts: ${Array.from(hosts.entries()).map(([h, n]) => `${h}×${n}`).join(', ')}`)
  const avatars = coverQueue.filter((c) => c.label.startsWith('avatar'))
  log(`avatars queued=${avatars.length} sample=${avatars.slice(0, 3).map((c) => shortURL(c.url)).join(' | ')}`)
  const selected = [
    ...avatars.slice(0, 4),
    ...coverQueue.filter((c) => !c.label.startsWith('avatar')).slice(0, 8),
  ]
  for (const cover of selected) {
    await probeCover(cover.label, cover.url)
  }

  log(`\n=== SUMMARY: ${failures.length} failure(s) / ${coverQueue.length} unique covers queued ===`)
  for (const failure of failures) log(`  - ${failure}`)
  if (failures.length) process.exitCode = 1
}

main().catch((error) => {
  console.error('live probe crashed:', error)
  process.exitCode = 1
})
