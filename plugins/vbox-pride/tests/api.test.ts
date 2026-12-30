// SPDX-License-Identifier: GPL-3.0-only
// Offline unit tests for normalization, catalog aggregation and filters.
import assert from 'node:assert/strict'
import type { HomeCatalog, HttpJsonClient, MediaItem } from '../src/api/types'
import {
  fetchGagaDetail,
  fetchGagaPlaylists,
  searchGaga,
} from '../src/api/gaga'
import {
  fetchVikiCurated,
  fetchVikiDetail,
  fetchVikiSearch,
  VIKI_CURATED_IDS,
} from '../src/api/viki'
import {
  DEFAULT_FILTERS,
  countActiveFilters,
  filterCatalog,
  selectHomeChannel,
} from '../src/services/catalog'
import { formatDateTime, formatDuration, primaryTag, posterSubtitle } from '../src/format'
import { toPoster } from '../src/poster'
import { fetchYouTubeOfficial, fetchYouTubeVideo, parseYouTubeFeed } from '../src/api/youtube'
import { fetchJellyfinDetail, fetchJellyfinLibrary } from '../src/api/jellyfin'
import { directEntryToItem, parseM3u } from '../src/services/sources'
import { clearCatalogCache, loadYouTubeOfficial } from '../src/services/catalog'

function mockClient(
  routes: Record<string, unknown>,
  textRoutes: Record<string, string | Error> = {},
): HttpJsonClient {
  return {
    async json<T>(url: string): Promise<T> {
      for (const [pattern, value] of Object.entries(routes)) {
        if (url.includes(pattern)) {
          if (value instanceof Error) throw value
          return value as T
        }
      }
      throw new Error(`unexpected request: ${url}`)
    },
    async text(url: string): Promise<string> {
      for (const [pattern, value] of Object.entries(textRoutes)) {
        if (url.includes(pattern)) {
          if (value instanceof Error) throw value
          return value
        }
      }
      throw new Error(`unexpected text request: ${url}`)
    },
  }
}

function gagaVideo(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 10065,
    category_id: 3,
    slug: 'infidelity-its-a-disease-2025',
    name_local: '花心，是一种病',
    year_released: 2025,
    duration_min: 38,
    type: 0,
    name: 'Infidelity, It’s a Disease',
    description: 'A synopsis.',
    country: ['China'],
    langs: ['Mandarin'],
    director: ['MR.D'],
    actor: ['Sun Wei Hao'],
    tags: ['Gay', 'BL', 'Movies', ''],
    is_free: 0,
    is_series: 0,
    is_coming_soon: 0,
    poster: { url: 'https://img.gagaoolala.com/media/a-lg.jpg', thumb_url: 'https://img.gagaoolala.com/media/a-sm.jpg' },
    url: 'https://www.gagaoolala.com/en/videos/10065/infidelity-its-a-disease-2025',
    ...overrides,
  }
}

async function testGagaPlaylists(): Promise<void> {
  const client = mockClient({
    '/api/v3.0/en/playlists': {
      success: 1,
      msg: '',
      data: [
        {
          id: 119,
          name: 'New BL Releases',
          type: 'videos',
          videos: [
            gagaVideo(),
            gagaVideo({ id: 10066, slug: 'second', name: 'Second Show', tags: ['Gay', 'Series'], is_series: 2, type: 2, is_free: 2 }),
          ],
        },
        {
          id: 239942,
          name: 'New Verticals Releases',
          type: 'verticals',
          videos: [
            gagaVideo({ id: 10544, slug: 'vertical', name: 'Vertical Show', tags: ['BL', 'Verticals'], is_series: 4, type: 4, is_free: 1 }),
            gagaVideo(),
          ],
        },
      ],
    },
  })
  const catalog = await fetchGagaPlaylists(client)
  assert.equal(catalog.playlists.length, 2)
  assert.equal(catalog.all.length, 3, 'duplicates across playlists must collapse')
  assert.equal(catalog.playlists[0].items.length, 2)
  assert.equal(catalog.playlists[1].items.length, 2)

  const first = catalog.all[0]
  assert.equal(first.key, 'gaga:10065')
  assert.equal(first.source, 'gaga')
  assert.equal(first.title, 'Infidelity, It’s a Disease')
  assert.equal(first.localTitle, '花心，是一种病')
  assert.equal(first.countries[0], '中国大陆')
  assert.equal(first.kind, 'movie')
  assert.equal(first.cover, 'https://img.gagaoolala.com/media/a-lg.jpg')
  assert.deepEqual(first.tags, ['Gay', 'BL', 'Movies'])
  assert.equal(first.freeTier, 0)
  assert.equal(first.year, 2025)
  assert.equal(first.actors?.[0], 'Sun Wei Hao')

  const series = catalog.all[1]
  assert.equal(series.kind, 'series')
  assert.equal(series.isSeries, true)
  assert.equal(series.freeTier, 2)

  const vertical = catalog.all[2]
  assert.equal(vertical.kind, 'vertical')
  assert.equal(vertical.isSeries, true)
  assert.equal(vertical.freeTier, 1)
}

async function testGagaNormalizationFallbacks(): Promise<void> {
  const client = mockClient({
    '/api/v3.0/en/playlists': {
      success: 1,
      data: [
        {
          id: 1,
          name: 'Misc',
          videos: [
            { id: '42', slug: 'legacy', name: 'Legacy Title', tags: ['Shorts'], is_free: '3', poster: { thumb_url: 'https://img.gagaoolala.com/t.jpg' } },
            { id: '', name: 'Ignored' },
          ],
        },
      ],
    },
  })
  const catalog = await fetchGagaPlaylists(client)
  assert.equal(catalog.all.length, 1)
  const item = catalog.all[0]
  assert.equal(item.kind, 'short')
  assert.equal(item.freeTier, 3)
  assert.equal(item.url, 'https://www.gagaoolala.com/en/videos/42/legacy')
  assert.equal(item.cover, 'https://img.gagaoolala.com/t.jpg')
}

async function testGagaSearchAndDetail(): Promise<void> {
  const client = mockClient({
    '/playlists/search': {
      success: 1,
      data: {
        name: 'Related search results',
        videos: [
          gagaVideo({ id: 200, slug: 'only-one', name: 'Only One', is_free: 3, is_series: 2, type: 2 }),
          gagaVideo({ id: 200, slug: 'only-one', name: 'Only One' }),
        ],
      },
    },
    '/videos/7585/the-boy/related': {
      success: 1,
      data: [gagaVideo({ id: 300, slug: 'related-one', name: 'Related One' })],
    },
    '/videos/7585/the-boy': {
      success: 1,
      data: {
        ...gagaVideo({
          id: 7585,
          slug: 'the-boy',
          name: 'The Boy',
          name_local: '少年',
          is_series: 2,
          type: 2,
          tags: ['Gay', 'BL', 'Series'],
        }),
        description: 'Long description',
        episodes: [
          { id: 7587, slug: 'ep2', name: '2', episode: 2, season: 1, is_free: 0, availability: { status: 'available' } },
          { id: 7586, slug: 'ep1', name: '1', episode: 1, season: 1, is_free: 1, availability: { status: 'available' } },
          { id: 7588, slug: 'ep3', name: '3', episode: 3, season: 1, is_free: 1, is_coming_soon: 1, availability: { status: 'upcoming', available_at: 1799083200 } },
        ],
        subtitles: ['English', { key: 'zh', name_local: '中文' }],
        langs: ['Thai'],
        availability: { status: 'available' },
      },
    },
  })
  const results = await searchGaga(client, 'love')
  assert.equal(results.length, 1, 'search results must dedupe by id')
  assert.equal(results[0].freeTier, 3)
  assert.equal(results[0].kind, 'series')

  const detail = await fetchGagaDetail(client, '7585', 'the-boy')
  assert.equal(detail.key, 'gaga:7585')
  assert.equal(detail.localTitle, '少年')
  assert.equal(detail.episodes.length, 3)
  assert.deepEqual(detail.episodes.map((episode) => episode.id), ['7586', '7587', '7588'])
  assert.equal(detail.episodes[0].available, true)
  assert.equal(detail.episodes[2].available, false)
  assert.equal(detail.episodes[2].statusText, '2027-01-05 上线')
  assert.deepEqual(detail.subtitles, ['English', '中文'])
  assert.equal(detail.languages?.[0], 'Thai')
}

async function testCatalogChannelsAndFilters(): Promise<void> {
  const client = mockClient({
    '/api/v3.0/en/playlists': {
      success: 1,
      data: [
        {
          id: 119,
          name: 'New BL Releases',
          videos: [
            gagaVideo({ id: 1, slug: 'bl-2026', name: 'BL 2026', year_released: 2026, tags: ['Gay', 'BL', 'Series'], is_series: 2, type: 2, is_free: 1, country: ['South Korea'] }),
            gagaVideo({ id: 2, slug: 'bl-2025', name: 'BL 2025', year_released: 2025, tags: ['BL', 'Movies'], is_free: 0, country: ['Thailand'] }),
          ],
        },
        {
          id: 36,
          name: 'New Gay Releases',
          videos: [
            gagaVideo({ id: 3, slug: 'gay-2024', name: 'Gay 2024', year_released: 2024, tags: ['Gay', 'Movies'], is_free: 0, country: ['USA'] }),
            gagaVideo({ id: 1, slug: 'bl-2026', name: 'BL 2026' }),
          ],
        },
        {
          id: 51,
          name: 'GagaOOLala Originals',
          videos: [gagaVideo({ id: 4, slug: 'original', name: 'Original', tags: ['Originals', 'Gay'], year_released: 2023, country: ['Taiwan'] })],
        },
        {
          id: 37,
          name: 'New Lesbian Releases',
          videos: [gagaVideo({ id: 5, slug: 'lesbian', name: 'Lesbian Show', tags: ['Lesbian', 'GL'], is_free: 1, year_released: 2023, country: ['Japan'] })],
        },
      ],
    },
  })
  const catalog: HomeCatalog = await fetchGagaPlaylists(client)
  assert.equal(catalog.all.length, 5)

  const recommend = selectHomeChannel(catalog, 'recommend')
  assert.equal(recommend[0].key, 'gaga:1')
  assert.equal(recommend.filter((item) => item.key === 'gaga:1').length, 1)

  const bl = selectHomeChannel(catalog, 'bl')
  assert.equal(bl.length, 2)
  const gay = selectHomeChannel(catalog, 'gay')
  assert.equal(gay.length, 2)
  const free = selectHomeChannel(catalog, 'free')
  assert.deepEqual(free.map((item) => item.key), ['gaga:1'], 'free channel keeps gay-focused free titles')
  const originals = selectHomeChannel(catalog, 'originals')
  assert.deepEqual(originals.map((item) => item.key), ['gaga:4'])

  const all = catalog.all
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, tag: 'gay' }).length, 3)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, tag: 'bl' }).length, 2)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, tag: 'gl' }).length, 1)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, tag: 'queer' }).length, 0)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, kind: 'series' }).length, 1)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, kind: 'movie' }).length, 2)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, country: 'kr' }).length, 1)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, country: 'west' }).length, 1)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, country: 'cn' }).length, 0)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, year: '2025' }).length, 1)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, year: 'older' }).length, 2)
  assert.equal(filterCatalog(all, { ...DEFAULT_FILTERS, freeOnly: true }).length, 2)
  assert.equal(
    filterCatalog(all, { ...DEFAULT_FILTERS, tag: 'bl', country: 'kr', year: '2026', freeOnly: true }).length,
    1,
  )
  assert.equal(countActiveFilters({ ...DEFAULT_FILTERS, tag: 'gay', freeOnly: true }), 2)
}

async function testVikiSearchAndDetail(): Promise<void> {
  const searchPayload = {
    data: {
      items: {
        more: true,
        count: 2,
        response: [
          {
            id: '36770c',
            type: 'series',
            titles: { en: 'Go Ahead', zh: '以家人之名' },
            url: { web: 'https://www.viki.com/tv/36770c-go-ahead' },
            images: {
              poster: { url: 'https://1.vikiplatform.com/c/36770c/poster.jpg?x=b' },
              title_thumbnails: { '2x3': { en: { url: 'https://1.vikiplatform.com/c/36770c/thumb.jpg' } } },
            },
            blocking: { geo: false, paywall: false, upcoming: false },
            genres: ['1067g', '1073g', '1068g', '9g'],
            origin: { country: 'tw', language: 'zh' },
            descriptions: { en: 'A family story.', zh: '一个家庭故事。' },
            review_stats: { average_rating: 9.1 },
          },
          { id: '999c', type: 'person', titles: { en: 'Some Actor' } },
          { id: '', type: 'series', titles: { en: 'Invalid' } },
        ],
      },
    },
  }
  const client = mockClient({
    '/v2/api/search': searchPayload,
    '/v4/containers/36770c.json': {
      id: '36770c',
      type: 'series',
      titles: { en: 'Go Ahead', zh: '以家人之名' },
      descriptions: { en: 'A family story.' },
      url: { web: 'https://www.viki.com/tv/36770c-go-ahead' },
      images: { poster: { url: 'https://1.vikiplatform.com/c/36770c/poster.jpg?x=b' } },
      genres: ['1067g', '1073g', '9g'],
      origin: { country: 'tw' },
      blocking: { paywall: true, upcoming: false },
      episodes: { count: 40 },
      review_stats: { average_rating: 9.1 },
    },
  })
  const page = await fetchVikiSearch(client, 'boys love', 1, 24)
  assert.equal(page.hasMore, true)
  assert.equal(page.total, 2)
  assert.equal(page.items.length, 1)
  const item = page.items[0]
  assert.equal(item.key, 'viki:36770c')
  assert.equal(item.title, 'Go Ahead')
  assert.equal(item.localTitle, '以家人之名')
  assert.equal(item.cover, 'https://1.vikiplatform.com/c/36770c/poster.jpg?x=b')
  assert.deepEqual(item.tags, ['BL', 'LGBTQ+', '爱情', '剧情'])
  assert.deepEqual(item.countries, ['中国台湾'])
  assert.equal(item.rating, 9.1)
  assert.equal(item.kind, 'series')
  assert.equal(item.url, 'https://www.viki.com/tv/36770c-go-ahead')
  assert.equal(item.description, 'A family story.')

  const emptyClient = mockClient({ '/v2/api/search': { data: { items: { more: false, count: 0, response: [] } } } })
  const emptyPage = await fetchVikiSearch(emptyClient, 'nothing')
  assert.equal(emptyPage.items.length, 0)
  assert.equal(emptyPage.hasMore, false)

  const detail = await fetchVikiDetail(client, '36770c')
  assert.equal(detail.key, 'viki:36770c')
  assert.equal(detail.episodeCount, 40)
  assert.equal(detail.episodes.length, 0)
  assert.equal(detail.releaseStatus, '会员/付费内容')
  assert.deepEqual(detail.tags, ['BL', 'LGBTQ+', '剧情'])

  await assert.rejects(() => fetchVikiDetail(client, ''), /缺少 Viki 剧集 ID/)
}

async function testVikiCurated(): Promise<void> {
  assert.equal(VIKI_CURATED_IDS.length >= 30, true)
  const calls: string[] = []
  const client: HttpJsonClient = {
    async json<T>(url: string): Promise<T> {
      calls.push(url)
      if (url.includes('/containers/bad.json')) throw new Error('boom')
      const id = url.match(/containers\/([^/.]+)\.json/)?.[1] || 'x'
      return {
        id,
        type: 'series',
        titles: { en: `Show ${id}` },
        genres: ['1067g'],
        episodes: { count: 8 },
      } as T
    },
  }
  const items = await fetchVikiCurated(client, ['a', 'bad', 'c'], 2)
  assert.deepEqual(items.map((item) => item.sourceId), ['a', 'c'])
  assert.equal(calls.length, 3)

  const failing: HttpJsonClient = {
    async json<T>(): Promise<T> {
      throw new Error('offline')
    },
  }
  await assert.rejects(() => fetchVikiCurated(failing, ['a', 'b']), /Viki 精选加载失败/)
}

function rssEntry(videoId: string, title: string, channel: string, published: string): string {
  return `<entry>
    <id>yt:video:${videoId}</id>
    <yt:videoId>${videoId}</yt:videoId>
    <title>${title}</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/>
    <author><name>${channel}</name></author>
    <published>${published}</published>
    <media:group>
      <media:title>${title}</media:title>
      <media:thumbnail url="https://i.ytimg.com/vi/${videoId}/hqdefault.jpg" width="480" height="360"/>
      <media:description>官方说明 &amp; 字幕</media:description>
    </media:group>
  </entry>`
}

async function testYouTubeCrawler(): Promise<void> {
  const xml = `<?xml version="1.0"?><feed>${rssEntry('vid00000001', 'Bad Buddy EP.1', 'GMMTV OFFICIAL', '2026-12-20T10:00:00+00:00')}${rssEntry('vid00000002', 'Official Trailer', 'GMMTV OFFICIAL', '2026-12-19T10:00:00+00:00')}${rssEntry('vid00000003', 'Kiss Me EP.2', 'MeMindY Official', '2026-12-21T10:00:00+00:00')}</feed>`
  const parsed = parseYouTubeFeed(xml, { name: 'GMMTV OFFICIAL' })
  assert.equal(parsed.length, 3)
  assert.equal(parsed[0].key, 'youtube:vid00000001')
  assert.equal(parsed[0].source, 'youtube')
  assert.equal(parsed[0].title, 'Bad Buddy EP.1')
  assert.equal(parsed[0].channelName, 'GMMTV OFFICIAL')
  assert.equal(parsed[0].description, '官方说明 & 字幕')
  assert.equal(parsed[0].publishedText, '2026-12-20')
  assert.equal(parsed[0].playable, true)
  assert.equal(parsed[0].cover, 'https://i.ytimg.com/vi/vid00000001/hqdefault.jpg')

  const client = mockClient(
    {},
    {
      '/feeds/videos.xml': `<feed>${rssEntry('vid00000001', 'Bad Buddy EP.1', 'GMMTV OFFICIAL', '2026-12-20T10:00:00+00:00')}${rssEntry('vid00000002', 'Official Trailer', 'GMMTV OFFICIAL', '2026-12-19T10:00:00+00:00')}</feed>`,
    },
  )
  clearCatalogCache()
  const items = await loadYouTubeOfficial(client)
  assert.equal(items.length > 0, true)
  assert.equal(items.every((item) => !/trailer/i.test(item.title)), true)
  assert.equal(items.some((item) => item.key === 'youtube:vid00000001'), true)
  // Ensure the official channel list is crawlable through the public RSS endpoint.
  const official = await fetchYouTubeOfficial(client)
  assert.equal(official.length > 0, true)

  const inv = mockClient({
    '/api/v1/videos/vid00000001': {
      title: 'Bad Buddy EP.1',
      author: 'GMMTV OFFICIAL',
      description: 'desc',
      lengthSeconds: 1800,
      publishedText: '2 days ago',
      hlsUrl: 'https://yt.chocolatemoo53.com/hls/master.m3u8',
      formatStreams: [],
      videoThumbnails: [{ url: 'https://i.ytimg.com/vi/vid00000001/hqdefault.jpg' }],
    },
  })
  const info = await fetchYouTubeVideo(inv, 'vid00000001')
  assert.equal(info.title, 'Bad Buddy EP.1')
  assert.equal(info.hlsUrl, 'https://yt.chocolatemoo53.com/hls/master.m3u8')
  assert.equal(info.lengthSeconds, 1800)

  const fallback = mockClient({
    'yt.chocolatemoo53.com': new Error('down'),
    'invidious.nerdvpn.de/api/v1/videos/vid00000001': {
      title: 'Fallback title',
      author: 'GMMTV OFFICIAL',
      hlsUrl: 'https://yt.chocolatemoo53.com/hls/fallback.m3u8',
    },
  })
  const fallbackInfo = await fetchYouTubeVideo(fallback, 'vid00000001')
  assert.equal(fallbackInfo.title, 'Fallback title')
  assert.equal(fallbackInfo.hlsUrl, 'https://yt.chocolatemoo53.com/hls/fallback.m3u8')
}

async function testSourcesAndJellyfin(): Promise<void> {
  const m3u = `#EXTM3U
#EXTINF:-1 tvg-name="First" group-title="Group A",Display First
https://example.com/a.m3u8
#EXTINF:-1,Second
https://example.com/b.mp4
https://example.com/a.m3u8
`
  const entries = parseM3u(m3u)
  assert.equal(entries.length, 2)
  assert.equal(entries[0].title, 'First')
  assert.equal(entries[0].group, 'Group A')
  assert.equal(entries[1].title, 'Second')
  const item = directEntryToItem(entries[0])
  assert.equal(item.key, `direct:${entries[0].id}`)
  assert.equal(item.source, 'direct')
  assert.equal(item.playable, true)
  assert.equal(item.playUrl, 'https://example.com/a.m3u8')

  const client = mockClient({
    '/Users?api_key=key': [{ Id: 'user1', Name: 'Tester' }],
    '/Users/user1/Items/': {
      Id: 'series1',
      Name: 'My BL Series',
      Type: 'Series',
      ProductionYear: 2025,
      Overview: 'A Jellyfin series',
      Genres: ['Drama'],
    },
    '/Shows/series1/Episodes': {
      Items: [
        { Id: 'ep2', Name: 'Episode 2', IndexNumber: 2, ParentIndexNumber: 1 },
        { Id: 'ep1', Name: 'Episode 1', IndexNumber: 1, ParentIndexNumber: 1 },
      ],
    },
    '/api/v1/videos/vid00000001': {
      title: 'Bad Buddy EP.1',
      author: 'GMMTV OFFICIAL',
      hlsUrl: 'https://yt.chocolatemoo53.com/hls/master.m3u8',
    },
  })
  const detail = await fetchJellyfinDetail(client, { url: 'http://127.0.0.1:8096', apiKey: 'key' }, 'series1')
  assert.equal(detail.source, 'jellyfin')
  assert.equal(detail.key, 'jellyfin:series1')
  assert.equal(detail.kind, 'series')
  assert.equal(detail.episodes.length, 2)
  assert.equal(detail.episodes[0].id, 'ep1')
  assert.equal(detail.episodes[0].playable, true)
  assert.equal(detail.episodes[0].streamUrl?.includes('/Videos/ep1/stream?'), true)
  assert.equal(detail.episodeCount, 2)

  const libClient = mockClient({
    '/Users?api_key=key': [{ Id: 'user1', Name: 'Tester' }],
    '/Users/user1/Items?': {
      Items: [
        {
          Id: 'movie1',
          Name: 'Gay Movie',
          Type: 'Movie',
          ProductionYear: 2020,
          ImageTags: { Primary: 'tag123' },
        },
        { Id: 'series1', Name: 'My BL Series', Type: 'Series' },
        { Id: 'audio1', Name: 'Album', Type: 'Audio' },
      ],
    },
  })
  const library = await fetchJellyfinLibrary(libClient, { url: 'http://localhost:8096/', apiKey: 'key' })
  assert.equal(library.userId, 'user1')
  assert.equal(library.items.length, 2)
  assert.equal(library.items[0].key, 'jellyfin:movie1')
  assert.equal(library.items[0].playable, true)
  assert.equal(library.items[0].playUrl?.includes('/Videos/movie1/stream?'), true)
  assert.equal(library.items[0].cover?.includes('/Items/movie1/Images/Primary?'), true)
  assert.equal(library.items[1].kind, 'series')
}

function testFormattingAndPoster(): void {
  const gagaItem: MediaItem = {
    key: 'gaga:1',
    source: 'gaga',
    sourceId: '1',
    slug: 's',
    title: 'English Title',
    localTitle: '中文名',
    year: 2026,
    cover: 'https://img.gagaoolala.com/a.jpg',
    tags: ['Romance', 'Gay', 'BL'],
    countries: ['韩国'],
    freeTier: 1,
    kind: 'series',
    url: 'https://www.gagaoolala.com/en/videos/1/s',
  }
  assert.equal(primaryTag(gagaItem), 'BL')
  assert.equal(posterSubtitle(gagaItem), '2026 · BL · 剧集')
  const poster = toPoster(gagaItem)
  assert.equal(poster.id, 'gaga:1')
  assert.equal(poster.badge, 'Gaga')
  assert.equal(poster.subtitle, '2026 · BL · 剧集')
  assert.equal(poster.description, '中文名')
  assert.match(poster.hint || '', /GagaOOLala/)
  assert.equal(formatDateTime(0).length > 0, true)
  assert.equal(formatDuration(65), '1:05')
  assert.equal(formatDuration(3661), '1:01:01')
  assert.equal(formatDuration(0), '')
}

async function main(): Promise<void> {
  const tests: Array<[string, () => void | Promise<void>]> = [
    ['Gaga playlists normalization', testGagaPlaylists],
    ['Gaga fallback fields', testGagaNormalizationFallbacks],
    ['Gaga search + detail', testGagaSearchAndDetail],
    ['Catalog channels + filters', testCatalogChannelsAndFilters],
    ['Viki search + detail', testVikiSearchAndDetail],
    ['Viki curated concurrency', testVikiCurated],
    ['YouTube official crawler + resolver', testYouTubeCrawler],
    ['Direct links + Jellyfin adapter', testSourcesAndJellyfin],
    ['Formatting + poster mapping', testFormattingAndPoster],
  ]
  for (const [name, fn] of tests) {
    try {
      await fn()
      console.log(`ok - ${name}`)
    } catch (error) {
      console.error(`FAIL - ${name}`)
      throw error
    }
  }
  console.log(`All ${tests.length} tests passed`)
}

void main()
