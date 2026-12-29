// SPDX-License-Identifier: GPL-3.0-only
// Offline tests for the persistent detail + playback URL cache.
import assert from 'node:assert/strict'
import {
  flushPlaybackCache,
  invalidateCachedDetail,
  invalidateCachedPlay,
  readCachedDetail,
  readCachedPlay,
  saveCachedDetail,
  saveCachedPlay,
} from '../src/services/playback-cache.ts'
import type { DramaDetail, Playback } from '../src/protocol/types.ts'

const storage = new Map<string, unknown>()
function installStorageOnlyHost(): void {
  ;(globalThis as unknown as { window: unknown }).window = {
    vbox: {
      storage: {
        async get(key: string) {
          return storage.get(key)
        },
        async set(key: string, value: unknown) {
          storage.set(key, value)
        },
        async remove(key: string) {
          storage.delete(key)
        },
      },
    },
  }
}
installStorageOnlyHost()

interface HostEntry {
  value: unknown
  savedAt: number
  expiresAt: number
}

const hostEntries = new Map<string, HostEntry>()

function installHostCache(): void {
  ;(globalThis as unknown as { window: unknown }).window = {
    vbox: {
      supports(capability: string) {
        return capability === 'player.cache'
      },
      storage: {
        async get(key: string) {
          return storage.get(key)
        },
        async set(key: string, value: unknown) {
          storage.set(key, value)
        },
        async remove(key: string) {
          storage.delete(key)
        },
      },
      player: {
        cache: {
          async get(key: string) {
            const entry = hostEntries.get(key)
            if (!entry) return null
            if (entry.expiresAt <= Date.now()) {
              hostEntries.delete(key)
              return null
            }
            return JSON.parse(JSON.stringify(entry)) as HostEntry
          },
          async set(key: string, value: unknown, options?: { ttlSec?: number; expiresAt?: number }) {
            const savedAt = Date.now()
            const ttlMs = Math.min(604800, Math.max(60, Number(options?.ttlSec) || 86400)) * 1000
            const expiresAt = Math.min(
              savedAt + ttlMs,
              options?.expiresAt !== undefined ? options.expiresAt : Number.MAX_SAFE_INTEGER,
            )
            hostEntries.set(key, {
              value: JSON.parse(JSON.stringify(value)),
              savedAt,
              expiresAt,
            })
          },
          async remove(key: string) {
            hostEntries.delete(key)
          },
          async clear() {
            hostEntries.clear()
          },
          async keys() {
            return Array.from(hostEntries.keys())
          },
        },
      },
    },
  }
}

const now = Date.now()

function makeDetail(id: string): DramaDetail {
  return {
    drama: {
      id,
      title: `剧集 ${id}`,
      enName: '',
      subtitle: '',
      coverUrl: 'https://img.bwcgee.cn/a.jpg',
      dramaType: 'TV',
      area: '',
      year: '2026',
      score: '8.0',
      statusText: '',
      serialStatus: '',
      plotType: '',
      feeMode: '',
      cornerMark: '',
      brief: '',
      actors: '',
      director: '',
      episodeTotal: 1,
      tags: [],
    },
    intro: '',
    episodes: [{ id: 'ep-1', sid: 'sid-1', episodeNo: 1, title: '第1集', text: '', feeMode: '' }],
    seasons: [],
    trailers: [],
    initialPlay: null,
    authorityRestricted: 0,
    commentRestricted: false,
  }
}

function makePlayback(expiresAt: number): Playback {
  return {
    dramaId: '123',
    episodeSid: 'sid-1',
    quality: 'SD',
    qualityDesc: '标清',
    url: 'https://ali-cdn-play.bwcgee.cn/a.mp4?auth_key=x',
    durationSec: 100,
    startingLengthSec: 0,
    openingLengthSec: 0,
    aspectRatio: 16 / 9,
    headers: {},
    qualities: [],
    fiveMinutePreview: false,
    playRestricted: 0,
    expiresAt,
  }
}

async function main(): Promise<void> {
  // detail cache round-trip + invalidation
  const detail = makeDetail('123')
  await saveCachedDetail(detail)
  const cachedDetail = await readCachedDetail('123', now)
  assert.ok(cachedDetail)
  assert.equal(cachedDetail.drama.id, '123')
  assert.equal(cachedDetail.episodes[0].sid, 'sid-1')
  // expired detail returns null
  assert.equal(await readCachedDetail('123', now + 8 * 24 * 60 * 60 * 1000), null)
  await saveCachedDetail(detail)
  await invalidateCachedDetail('123')
  assert.equal(await readCachedDetail('123', now), null)

  // invalid detail is ignored
  await saveCachedDetail({ ...detail, episodes: [] })
  assert.equal(await readCachedDetail('123', now), null)

  // playback cache round-trip, expiry margin and invalidation
  const playback = makePlayback(now + 60 * 60 * 1000)
  await saveCachedPlay('123', 'sid-1', 'SD', playback)
  const cachedPlay = await readCachedPlay('123', 'sid-1', 'SD', now)
  assert.ok(cachedPlay)
  assert.equal(cachedPlay.url, playback.url)
  // within 60s of expiry is treated as expired
  assert.equal(await readCachedPlay('123', 'sid-1', 'SD', now + 60 * 60 * 1000 - 30_000), null)
  await saveCachedPlay('123', 'sid-1', 'HD', playback)
  assert.ok(await readCachedPlay('123', 'sid-1', 'HD', now))
  await invalidateCachedPlay('123', 'sid-1', 'HD')
  assert.equal(await readCachedPlay('123', 'sid-1', 'HD', now), null)

  await flushPlaybackCache()

  // ---- host player.cache path (SDK 1.12.0) ----
  // Seed legacy storage caches to verify one-time migration into host cache.
  const legacyDetail = makeDetail('456')
  const legacyPlayback = { ...makePlayback(Date.now() + 60 * 60 * 1000), dramaId: '456', episodeSid: 'sid-2', quality: 'HD' }
  storage.set('renren.detail-cache.v1', {
    version: 1,
    entries: { '456': { savedAt: Date.now(), detail: legacyDetail } },
  })
  storage.set('renren.play-cache.v1', {
    version: 1,
    entries: { '456|sid-2|HD': { savedAt: Date.now(), playback: legacyPlayback } },
  })
  installHostCache()

  const migratedDetail = await readCachedDetail('456')
  assert.ok(migratedDetail)
  assert.equal(migratedDetail.drama.id, '456')
  assert.ok(hostEntries.has('detail:456'))
  assert.equal(storage.has('renren.detail-cache.v1'), false)
  const migratedPlay = await readCachedPlay('456', 'sid-2', 'HD')
  assert.ok(migratedPlay)
  assert.equal(migratedPlay.url, legacyPlayback.url)
  assert.ok(hostEntries.has('play:456|sid-2|HD'))
  assert.equal(storage.has('renren.play-cache.v1'), false)

  // New writes go to host cache, not storage.
  const hostDetail = makeDetail('789')
  await saveCachedDetail(hostDetail)
  assert.ok(hostEntries.has('detail:789'))
  assert.equal((await readCachedDetail('789'))?.drama.id, '789')
  await invalidateCachedDetail('789')
  assert.equal(await readCachedDetail('789'), null)
  assert.equal(hostEntries.has('detail:789'), false)

  // Future expiry is stored with 60s safety margin; unknown expiry uses 6h TTL.
  const hostExpires = Date.now() + 60 * 60 * 1000
  const hostPlay = { ...makePlayback(hostExpires), dramaId: '789', episodeSid: 'sid-3', quality: 'SD' }
  await saveCachedPlay('789', 'sid-3', 'SD', hostPlay)
  const stored = hostEntries.get('play:789|sid-3|SD')
  assert.ok(stored)
  assert.ok(stored.expiresAt <= hostExpires - 60_000)
  assert.ok(await readCachedPlay('789', 'sid-3', 'SD'))
  // Inside the 60s margin is treated as expired and removed.
  assert.equal(await readCachedPlay('789', 'sid-3', 'SD', hostExpires - 30_000), null)
  assert.equal(hostEntries.has('play:789|sid-3|SD'), false)

  const unknownPlay = { ...makePlayback(0), dramaId: '789', episodeSid: 'sid-4', quality: 'SD' }
  await saveCachedPlay('789', 'sid-4', 'SD', unknownPlay)
  const unknownStored = hostEntries.get('play:789|sid-4|SD')
  assert.ok(unknownStored)
  const unknownTtl = unknownStored.expiresAt - unknownStored.savedAt
  assert.ok(unknownTtl <= 6 * 60 * 60 * 1000 + 1000 && unknownTtl >= 6 * 60 * 60 * 1000 - 1000)
  assert.ok(await readCachedPlay('789', 'sid-4', 'SD'))
  assert.equal(await readCachedPlay('789', 'sid-4', 'SD', Date.now() + 6 * 60 * 60 * 1000 + 1000), null)
  await invalidateCachedPlay('789', 'sid-3', 'SD')
  await flushPlaybackCache()

  console.log('playback-cache tests passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
