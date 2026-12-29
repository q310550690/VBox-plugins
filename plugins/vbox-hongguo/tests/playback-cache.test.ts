// SPDX-License-Identifier: GPL-3.0-only
// Offline tests for the persistent detail + playback options cache:
// legacy vbox.storage fallback and SDK 1.12.0 vbox.player.cache path.
import assert from 'node:assert/strict'
import {
  flushPlaybackCache,
  invalidateCachedDetail,
  invalidateCachedOptions,
  readCachedDetail,
  readCachedOptions,
  saveCachedDetail,
  saveCachedOptions,
} from '../src/services/playback-cache.ts'
import type { VideoDetail } from '../src/api/types.ts'
import type { PlaybackOption } from '../src/protocol/types.ts'

const storage = new Map<string, unknown>()
function installStorageOnlyHost(): void {
  ;(globalThis as unknown as { window: unknown }).window = {
    vbox: {
      storage: {
        async get(key: string) {
          return storage.get(key)
        },
        async set(key: string, value: unknown) {
          storage.set(key, JSON.parse(JSON.stringify(value)))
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
          storage.set(key, JSON.parse(JSON.stringify(value)))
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
            hostEntries.set(key, { value: JSON.parse(JSON.stringify(value)), savedAt, expiresAt })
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

function makeDetail(seriesId: string): VideoDetail {
  return {
    series: { id: seriesId } as VideoDetail['series'],
    status: '',
    playCount: 0,
    followedCount: 0,
    createTime: 0,
    copyright: '',
    episodes: [{ vid: `${seriesId}-v1`, index: 0 } as VideoDetail['episodes'][number]],
    celebrities: [],
    categories: [],
  }
}

function makeOptions(vid: string): PlaybackOption[] {
  return [
    {
      URL: `https://cdn.example.com/${vid}.mp4`,
      Key: null,
      Codec: 'h264',
      Width: 1280,
      Height: 720,
      Quality: 'HD',
      Duration: 120,
    },
  ]
}

async function main(): Promise<void> {
  // ---- legacy storage fallback ----
  const detail = makeDetail('123')
  await saveCachedDetail(detail)
  assert.equal((await readCachedDetail('123', now))?.series.id, '123')
  assert.equal(await readCachedDetail('123', now + 8 * 24 * 60 * 60 * 1000), null)
  await saveCachedDetail(detail)
  await invalidateCachedDetail('123')
  assert.equal(await readCachedDetail('123', now), null)

  const options = makeOptions('vid-1')
  await saveCachedOptions('vid-1', options)
  assert.equal((await readCachedOptions('vid-1', now))?.[0].URL, options[0].URL)
  assert.equal(await readCachedOptions('vid-1', now + 8 * 24 * 60 * 60 * 1000), null)
  await saveCachedOptions('vid-1', options)
  await invalidateCachedOptions('vid-1')
  assert.equal(await readCachedOptions('vid-1', now), null)

  // ---- SDK 1.12.0 host player.cache + legacy migration ----
  storage.set('hongguo.detail-cache.v1', {
    version: 1,
    entries: { '456': { savedAt: Date.now(), detail: makeDetail('456') } },
  })
  storage.set('hongguo.options-cache.v1', {
    version: 1,
    entries: { 'vid-2': { savedAt: Date.now(), options: makeOptions('vid-2') } },
  })
  installHostCache()

  assert.equal((await readCachedDetail('456'))?.series.id, '456')
  assert.ok(hostEntries.has('detail:456'))
  assert.equal(storage.has('hongguo.detail-cache.v1'), false)
  assert.equal((await readCachedOptions('vid-2'))?.[0].URL, options[0].URL.replace('vid-1', 'vid-2'))
  assert.ok(hostEntries.has('options:vid-2'))
  assert.equal(storage.has('hongguo.options-cache.v1'), false)

  await saveCachedDetail(makeDetail('789'))
  assert.ok(hostEntries.has('detail:789'))
  assert.equal((await readCachedDetail('789'))?.series.id, '789')
  assert.equal(await readCachedDetail('789', Date.now() + 8 * 24 * 60 * 60 * 1000), null)
  assert.equal(hostEntries.has('detail:789'), false)

  await saveCachedOptions('vid-3', makeOptions('vid-3'))
  assert.ok(hostEntries.has('options:vid-3'))
  assert.equal((await readCachedOptions('vid-3'))?.[0].Quality, 'HD')
  await invalidateCachedOptions('vid-3')
  assert.equal(hostEntries.has('options:vid-3'), false)
  await flushPlaybackCache()

  console.log('hongguo playback-cache tests passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
