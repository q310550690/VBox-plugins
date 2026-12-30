// SPDX-License-Identifier: GPL-3.0-only
// Best-effort cloud watch-history sync for the signed-in Renren account.
// Local progress is the immediate source of truth; cloud pushes are throttled
// and failures never block playback or local history.
import type { CloudHistoryItem } from '../protocol/types'
import type { WatchEntry } from './watch-history'
import { mergeWatchHistory } from './watch-history'
import { getService } from './singleton'
import { handleAuthError, isLoggedIn } from './auth'

const MIN_SAVE_INTERVAL_MS = 15_000

let pending: WatchEntry | null = null
let flushTimer: ReturnType<typeof setTimeout> | null = null
let flushing = false
let lastSentAt = 0

function toCloudItem(entry: WatchEntry): CloudHistoryItem {
  const positionSec = Math.max(0, Math.floor(entry.positionSec || 0))
  const durationSec = Math.max(0, Math.floor(entry.durationSec || 0))
  return {
    dramaId: entry.dramaId,
    episodeSid: entry.episodeSid,
    episodeNo: Math.max(1, Math.floor(entry.episodeNo || 1)),
    title: entry.title,
    coverUrl: entry.coverUrl,
    dramaType: '',
    quality: entry.quality,
    positionSec,
    durationSec,
    finished: durationSec > 0 && durationSec - positionSec < 30,
    updatedAt: entry.updatedAt || Date.now(),
  }
}

function toWatchEntry(item: CloudHistoryItem): WatchEntry {
  const episodeNo = Math.max(1, Math.floor(item.episodeNo || 1))
  const updatedAt = item.updatedAt > 0 ? item.updatedAt : 0
  const entry: WatchEntry = {
    dramaId: item.dramaId,
    title: item.title,
    coverUrl: item.coverUrl,
    episodeSid: item.episodeSid,
    episodeNo,
    positionSec: Math.max(0, Math.floor(item.positionSec || 0)),
    durationSec: Math.max(0, Math.floor(item.durationSec || 0)),
    quality: item.quality,
    updatedAt,
    episodes: [],
  }
  if (item.episodeSid) {
    entry.episodes = [
      {
        episodeSid: item.episodeSid,
        episodeNo,
        positionSec: entry.positionSec,
        durationSec: entry.durationSec,
        updatedAt,
      },
    ]
  }
  return entry
}

/** Queues the latest progress for upload at most once per 15 seconds. */
export function queueCloudHistorySave(entry: WatchEntry): void {
  if (!isLoggedIn()) return
  pending = { ...entry }
  const wait = Math.max(0, MIN_SAVE_INTERVAL_MS - (Date.now() - lastSentAt))
  if (wait <= 0) {
    void flushCloudHistorySave()
    return
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null
      void flushCloudHistorySave()
    }, wait)
  }
}

export async function flushCloudHistorySave(): Promise<void> {
  if (flushing || !pending || !isLoggedIn()) return
  const entry = pending
  pending = null
  flushing = true
  lastSentAt = Date.now()
  try {
    await getService().saveHistory(toCloudItem(entry))
  } catch (error) {
    await handleAuthError(error)
  } finally {
    flushing = false
    if (pending && isLoggedIn()) queueCloudHistorySave(pending)
  }
}

/** Pulls the first 50 cloud records and merges newer ones into local history. */
export async function pullCloudHistory(): Promise<WatchEntry[] | null> {
  if (!isLoggedIn()) return null
  try {
    const page = await getService().history(1, 50)
    if (!page.items.length) return null
    return await mergeWatchHistory(page.items.map(toWatchEntry))
  } catch (error) {
    await handleAuthError(error)
    return null
  }
}
