// SPDX-License-Identifier: GPL-3.0-only
// Offline tests for per-episode watch history, legacy migration and the
// VBox unified history mirror.
import assert from 'node:assert/strict'
import {
  clearWatchHistory,
  episodeProgressMap,
  findEpisodeProgress,
  loadWatchHistory,
  mergeWatchHistory,
  progressPercent,
  removeWatchEntry,
  saveWatchProgress,
} from '../src/services/watch-history.ts'

const storage = new Map<string, unknown>()
const recorded: Array<Record<string, unknown>> = []
let historyCleared = 0
const removedHistoryIds: string[] = []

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
    history: {
      async record(item: Record<string, unknown>) {
        recorded.push(item)
        return item
      },
      async remove(id: string) {
        removedHistoryIds.push(id)
      },
      async clear() {
        historyCleared += 1
      },
    },
  },
}

async function main(): Promise<void> {
  // legacy entry without episodes is migrated on read
  storage.set(
    'renren.watch.v1',
    JSON.stringify([
      {
        dramaId: 'legacy-1',
        title: '旧记录',
        coverUrl: 'https://img.bwcgee.cn/a.jpg',
        episodeSid: 'ep-3',
        episodeNo: 3,
        positionSec: 120,
        durationSec: 600,
        quality: 'SD',
        updatedAt: 1000,
      },
    ]),
  )
  const legacy = await loadWatchHistory()
  assert.equal(legacy.length, 1)
  assert.equal(legacy[0].episodes?.length, 1)
  assert.equal(legacy[0].episodes?.[0].episodeSid, 'ep-3')
  assert.equal(progressPercent(legacy[0]), 20)

  // saving another episode merges per-episode progress and keeps latest fields
  const base = {
    dramaId: 'legacy-1',
    title: '旧记录',
    coverUrl: 'https://img.bwcgee.cn/a.jpg',
    episodeSid: 'ep-4',
    episodeNo: 4,
    positionSec: 30,
    durationSec: 600,
    quality: 'HD',
    updatedAt: 2000,
  }
  await saveWatchProgress(base)
  await saveWatchProgress({ ...base, episodeSid: 'ep-5', episodeNo: 5, positionSec: 60, updatedAt: 3000 })
  const list = await loadWatchHistory()
  const entry = list.find((item) => item.dramaId === 'legacy-1')
  assert.ok(entry)
  assert.equal(entry.episodeSid, 'ep-5')
  assert.equal(entry.episodeNo, 5)
  assert.equal(entry.episodes?.length, 3)
  const map = episodeProgressMap(entry)
  assert.equal(map['ep-3'].positionSec, 120)
  assert.equal(findEpisodeProgress(entry, 'ep-4')?.positionSec, 30)
  assert.equal(findEpisodeProgress(entry, 'ep-5')?.positionSec, 60)
  assert.equal(recorded.length, 2)
  assert.equal(recorded[recorded.length - 1].epTitle, '第 5 集')
  assert.equal(recorded[recorded.length - 1].epIndex, 4)

  // cloud merge keeps newer local progress and adds older/other episodes
  const merged = await mergeWatchHistory([
    {
      dramaId: 'legacy-1',
      title: '旧记录',
      coverUrl: 'https://img.bwcgee.cn/a.jpg',
      episodeSid: 'ep-5',
      episodeNo: 5,
      positionSec: 10,
      durationSec: 600,
      quality: 'HD',
      updatedAt: 2500,
    },
    {
      dramaId: 'cloud-2',
      title: '云端新剧',
      coverUrl: '',
      episodeSid: 'cloud-ep-1',
      episodeNo: 1,
      positionSec: 77,
      durationSec: 900,
      quality: 'SD',
      updatedAt: 4000,
    },
  ])
  const mergedLegacy = merged.find((item) => item.dramaId === 'legacy-1')
  assert.ok(mergedLegacy)
  assert.equal(mergedLegacy.positionSec, 60)
  assert.equal(mergedLegacy.updatedAt, 3000)
  assert.equal(episodeProgressMap(mergedLegacy)['ep-5'].positionSec, 60)
  assert.equal(merged[0].dramaId, 'cloud-2')
  assert.equal(merged[0].episodes?.[0].positionSec, 77)

  await removeWatchEntry('legacy-1')
  assert.deepEqual(removedHistoryIds, ['legacy-1'])
  assert.equal((await loadWatchHistory()).length, 1)
  await removeWatchEntry('cloud-2')
  assert.equal((await loadWatchHistory()).length, 0)

  await clearWatchHistory()
  assert.equal(historyCleared, 1)

  console.log('watch-history tests passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
