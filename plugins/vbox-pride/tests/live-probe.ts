// SPDX-License-Identifier: GPL-3.0-only
// Live probe against the real GagaOOLala and Viki endpoints.
// Run with network + proxy env:
//   NODE_USE_ENV_PROXY=1 HTTP_PROXY=http://127.0.0.1:7897 HTTPS_PROXY=http://127.0.0.1:7897 npx tsx tests/live-probe.ts
import type { HttpJsonClient } from '../src/api/types'
import {
  fetchGagaDetail,
  fetchGagaPlaylists,
  fetchGagaPopularKeywords,
  fetchGagaRelated,
  searchGaga,
} from '../src/api/gaga'
import {
  fetchVikiCurated,
  fetchVikiDetail,
  fetchVikiSearch,
  VIKI_CURATED_IDS,
} from '../src/api/viki'
import { fetchYouTubeVideo, YT_API_HEADERS, YOUTUBE_HEADERS } from '../src/api/youtube'
import {
  HOME_CHANNELS,
  filterCatalog,
  DEFAULT_FILTERS,
  loadGagaCatalog,
  loadVikiCurated,
  loadYouTubeOfficial,
  selectHomeChannel,
  clearCatalogCache,
} from '../src/services/catalog'

async function fetchTextWithRetry(url: string, init?: { headers?: Record<string, string>; timeoutMs?: number }): Promise<string> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers: Record<string, string> = { ...(init?.headers || {}) }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), init?.timeoutMs ?? 20000)
    try {
      const response = await fetch(url, { headers, signal: controller.signal })
      const text = await response.text()
      if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`)
      return text
    } catch (error) {
      lastError = error
      if (error instanceof Error && error.message.startsWith('HTTP ')) throw error
      if (attempt === 1) throw error
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('request failed')
}

const liveClient: HttpJsonClient = {
  async json<T>(url: string, init): Promise<T> {
    const text = await fetchTextWithRetry(url, init)
    try {
      return JSON.parse(text) as T
    } catch {
      throw new Error(`invalid JSON (${text.slice(0, 80)}) ${url}`)
    }
  },
  text: fetchTextWithRetry,
}

let failures = 0
let passes = 0

async function check(name: string, fn: () => Promise<string>): Promise<void> {
  try {
    const detail = await fn()
    passes += 1
    console.log(`ok   ${name}${detail ? ` — ${detail}` : ''}`)
  } catch (error) {
    failures += 1
    const message = error instanceof Error ? error.message : String(error)
    console.log(`FAIL ${name} — ${message}`)
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function imageProbe(url: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      },
      signal: controller.signal,
    })
    const type = response.headers.get('content-type') || ''
    const bytes = (await response.arrayBuffer()).byteLength
    assert(response.ok, `HTTP ${response.status}`)
    assert(type.startsWith('image/'), `unexpected content-type ${type}`)
    assert(bytes > 500, `image too small (${bytes} bytes)`)
    return `${response.status} ${type} ${bytes}B`
  } finally {
    clearTimeout(timer)
  }
}

async function main(): Promise<void> {
  clearCatalogCache()
  let firstGagaSeriesId = ''
  let firstGagaSeriesSlug = ''
  let firstGagaCover = ''
  let firstVikiCover = ''

  await check('GagaOOLala playlists catalogue', async () => {
    const catalog = await fetchGagaPlaylists(liveClient)
    assert(catalog.playlists.length >= 10, `only ${catalog.playlists.length} playlists`)
    assert(catalog.all.length >= 300, `only ${catalog.all.length} unique videos`)
    const counts = HOME_CHANNELS.filter((channel) => channel.id !== 'viki' && channel.id !== 'youtube')
      .map((channel) => `${channel.label}:${selectHomeChannel(catalog, channel.id).length}`)
      .join(' ')
    assert(selectHomeChannel(catalog, 'recommend').length > 20, 'recommend channel is too small')
    assert(selectHomeChannel(catalog, 'free').length > 0, 'free channel is empty')
    firstGagaCover = catalog.all.find((item) => item.cover)?.cover || ''
    return `${catalog.playlists.length} playlists / ${catalog.all.length} videos (${counts})`
  })

  await check('GagaOOLala search + detail + related + keywords', async () => {
    const results = await searchGaga(liveClient, 'love')
    assert(results.length > 5, `only ${results.length} search results`)
    const series = results.find((item) => item.kind === 'series' && item.slug)
    const target = series || results.find((item) => item.slug) || results[0]
    firstGagaSeriesId = target.sourceId
    firstGagaSeriesSlug = target.slug
    const detail = await fetchGagaDetail(liveClient, target.sourceId, target.slug)
    assert(detail.title.length > 0, 'empty title')
    const related = await fetchGagaRelated(liveClient, target.sourceId, target.slug)
    const keywords = await fetchGagaPopularKeywords(liveClient)
    assert(keywords.length > 0, 'no popular keywords')
    return `search ${results.length}, detail "${detail.title}" (${detail.episodes.length} episodes), related ${related.length}, keywords ${keywords.length}`
  })

  await check('GagaOOLala series episodes', async () => {
    assert(firstGagaSeriesId, 'no series from previous probe')
    const detail = await fetchGagaDetail(liveClient, firstGagaSeriesId, firstGagaSeriesSlug)
    assert(detail.episodes.length > 0, 'series has no episodes')
    const available = detail.episodes.filter((episode) => episode.available).length
    return `"${detail.title}" episodes=${detail.episodes.length}, available=${available}`
  })

  await check('Viki search', async () => {
    const page = await fetchVikiSearch(liveClient, 'boys love', 1, 24)
    assert(page.items.length > 0, 'no Viki search results')
    firstVikiCover = page.items.find((item) => item.cover)?.cover || ''
    const detail = await fetchVikiDetail(liveClient, page.items[0].sourceId)
    assert(detail.title.length > 0, 'empty Viki detail title')
    return `items=${page.items.length}, first="${page.items[0].title}", detail episodes=${detail.episodeCount ?? 0}`
  })

  await check('Viki curated BL/LGBTQ list', async () => {
    const items = await fetchVikiCurated(liveClient)
    assert(items.length >= Math.floor(VIKI_CURATED_IDS.length * 0.8), `only ${items.length}/${VIKI_CURATED_IDS.length} curated items resolved`)
    if (!firstVikiCover) firstVikiCover = items.find((item) => item.cover)?.cover || ''
    return `${items.length}/${VIKI_CURATED_IDS.length} resolved`
  })

  await check('Catalog service cache + filter', async () => {
    clearCatalogCache()
    const catalog = await loadGagaCatalog(liveClient)
    const filtered = filterCatalog(catalog.all, { ...DEFAULT_FILTERS, tag: 'bl', freeOnly: true })
    const viki = await loadVikiCurated(liveClient)
    assert(filtered.length > 0, 'filter result is empty')
    assert(viki.length > 0, 'Viki curated cache is empty')
    return `bl+free=${filtered.length}, viki=${viki.length}`
  })

  await check('YouTube official channels RSS crawler', async () => {
    const items = await loadYouTubeOfficial(liveClient, { fresh: true })
    assert(items.length > 0, 'no videos parsed from official channel RSS feeds')
    const channels = [...new Set(items.map((item) => item.channelName).filter(Boolean))]
    return `${items.length} videos from ${channels.length} channels (${channels.slice(0, 4).join(', ')})`
  })

  await check('YouTube Invidious HLS resolution', async () => {
    const items = await loadYouTubeOfficial(liveClient)
    assert(items.length > 0, 'no YouTube items')
    const info = await fetchYouTubeVideo(liveClient, items[0].sourceId)
    assert(Boolean(info.hlsUrl || info.progressiveUrl), 'no HLS/progressive URL resolved')
    const streamUrl = (info.hlsUrl || info.progressiveUrl) || ''
    const manifest = await fetch(streamUrl, { headers: YT_API_HEADERS })
    assert(manifest.ok, `HLS manifest HTTP ${manifest.status}`)
    const text = await manifest.text()
    assert(text.includes('#EXTM3U'), 'resolved URL is not an HLS playlist')
    return `"${info.title.slice(0, 48)}" => ${manifest.status} m3u8 (${text.length}B)`
  })

  await check('Direct HLS sample reachability', async () => {
    const url = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
    const r = await fetch(url, { headers: { 'User-Agent': YOUTUBE_HEADERS['User-Agent'] } })
    const text = await r.text()
    assert(r.ok, `HTTP ${r.status}`)
    assert(text.includes('#EXTM3U'), 'sample is not HLS')
    return `${r.status} ${text.length}B`
  })

  await check('GagaOOLala cover image', async () => {
    assert(firstGagaCover, 'no Gaga cover URL')
    return `${firstGagaCover.slice(0, 64)}… => ${await imageProbe(firstGagaCover)}`
  })

  await check('Viki cover image', async () => {
    assert(firstVikiCover, 'no Viki cover URL')
    return `${firstVikiCover.slice(0, 64)}… => ${await imageProbe(firstVikiCover)}`
  })

  console.log(`SUMMARY: ${failures} failure(s), ${passes} passed`)
  if (failures > 0) process.exitCode = 1
}

void main()
