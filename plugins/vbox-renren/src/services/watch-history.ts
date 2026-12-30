// SPDX-License-Identifier: GPL-3.0-only
// Local watch progress persisted through vbox.storage. Only non-sensitive
// metadata is stored — never media URLs, keys, cookies or tokens.
const KEY = 'renren.watch.v1'
const MAX_ITEMS = 24
const MAX_EPISODES_PER_DRAMA = 500

export interface EpisodeProgress {
  episodeSid: string
  episodeNo: number
  positionSec: number
  durationSec: number
  updatedAt: number
}

export interface WatchEntry {
  dramaId: string
  title: string
  coverUrl: string
  episodeSid: string
  episodeNo: number
  positionSec: number
  durationSec: number
  quality: string
  updatedAt: number
  /** Per-episode progress for the episode sheet (optional on write, filled on read). */
  episodes?: EpisodeProgress[]
}

function getVbox(): VBoxSdk | null {
  if (typeof window === 'undefined') return null
  return window.vbox ?? null
}

function normalizeEpisodeProgress(raw: unknown): EpisodeProgress | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Partial<EpisodeProgress>
  const sid = typeof row.episodeSid === 'string' ? row.episodeSid.trim() : ''
  if (!sid) return null
  const position = Number(row.positionSec)
  const duration = Number(row.durationSec)
  const episodeNo = Number(row.episodeNo)
  const updatedAt = Number(row.updatedAt)
  return {
    episodeSid: sid,
    episodeNo: Number.isFinite(episodeNo) && episodeNo > 0 ? Math.floor(episodeNo) : 1,
    positionSec: Number.isFinite(position) && position > 0 ? Math.floor(position) : 0,
    durationSec: Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 0,
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
  }
}

function normalizeWatchEntry(raw: unknown): WatchEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Partial<WatchEntry>
  const dramaId = typeof e.dramaId === 'string' ? e.dramaId.trim() : ''
  if (!dramaId) return null
  const episodeSid = typeof e.episodeSid === 'string' ? e.episodeSid.trim() : ''
  const episodeNo = Number(e.episodeNo) || 1
  const positionSec = Math.max(0, Math.floor(Number(e.positionSec) || 0))
  const durationSec = Math.max(0, Math.floor(Number(e.durationSec) || 0))
  const updatedAt = Number(e.updatedAt) || 0
  const episodes: EpisodeProgress[] = Array.isArray(e.episodes)
    ? (e.episodes.map(normalizeEpisodeProgress).filter(Boolean) as EpisodeProgress[])
    : []
  const hasCurrent = episodeSid
    ? episodes.some((item) => item.episodeSid === episodeSid)
    : true
  if (episodeSid && !hasCurrent) {
    episodes.push({
      episodeSid,
      episodeNo: Math.max(1, Math.floor(episodeNo)),
      positionSec,
      durationSec,
      updatedAt,
    })
  }
  return {
    dramaId,
    title: typeof e.title === 'string' ? e.title : '',
    coverUrl: typeof e.coverUrl === 'string' ? e.coverUrl : '',
    episodeSid,
    episodeNo: Math.max(1, Math.floor(episodeNo)),
    positionSec,
    durationSec,
    quality: typeof e.quality === 'string' ? e.quality : '',
    updatedAt,
    episodes,
  }
}

export async function loadWatchHistory(): Promise<WatchEntry[]> {
  const vbox = getVbox()
  if (!vbox) return []
  try {
    const raw = await vbox.storage.get(KEY)
    if (typeof raw !== 'string' || !raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(normalizeWatchEntry)
      .filter((item): item is WatchEntry => !!item)
      .slice(0, MAX_ITEMS)
  } catch {
    return []
  }
}

/** Mirror the latest progress into VBox unified history (library permission). */
function mirrorToHostHistory(entry: WatchEntry): void {
  const vbox = getVbox()
  const history = vbox?.history
  if (!history || typeof history.record !== 'function') return
  try {
    void history
      .record({
        id: entry.dramaId,
        name: entry.title,
        cover: entry.coverUrl || undefined,
        epIndex: Math.max(0, (entry.episodeNo || 1) - 1),
        epTitle: `第 ${entry.episodeNo || 1} 集`,
        positionSec: entry.positionSec,
        durationSec: entry.durationSec,
        updatedAt: entry.updatedAt || Date.now(),
      })
      .catch(() => {})
  } catch {
    // host library unavailable: local progress still works
  }
}

export async function saveWatchProgress(entry: WatchEntry): Promise<WatchEntry[]> {
  const list = await loadWatchHistory()
  const existing = list.find((item) => item.dramaId === entry.dramaId)
  const episodes: EpisodeProgress[] = existing?.episodes ? [...existing.episodes] : []
  if (entry.episodeSid) {
    const nextEpisode: EpisodeProgress = {
      episodeSid: entry.episodeSid,
      episodeNo: Math.max(1, Math.floor(entry.episodeNo || 1)),
      positionSec: Math.max(0, Math.floor(entry.positionSec)),
      durationSec: Math.max(0, Math.floor(entry.durationSec)),
      updatedAt: entry.updatedAt || Date.now(),
    }
    const index = episodes.findIndex((item) => item.episodeSid === entry.episodeSid)
    if (index >= 0) episodes[index] = nextEpisode
    else episodes.push(nextEpisode)
  }
  episodes.sort((a, b) => a.episodeNo - b.episodeNo || a.episodeSid.localeCompare(b.episodeSid))
  const merged: WatchEntry = {
    ...entry,
    episodeNo: Math.max(1, Math.floor(entry.episodeNo || 1)),
    episodes: episodes.slice(-MAX_EPISODES_PER_DRAMA),
  }
  const others = list.filter((item) => item.dramaId !== entry.dramaId)
  const next = [merged, ...others].slice(0, MAX_ITEMS)
  const vbox = getVbox()
  if (vbox) {
    try {
      await vbox.storage.set(KEY, JSON.stringify(next))
    } catch {
      // storage quota or permission failure degrades silently
    }
  }
  mirrorToHostHistory(merged)
  return next
}

function writeWatchHistory(list: WatchEntry[]): Promise<void> {
  const vbox = getVbox()
  if (!vbox) return Promise.resolve()
  try {
    return vbox.storage.set(KEY, JSON.stringify(list))
  } catch {
    return Promise.resolve()
  }
}

/** Merges newer cloud history entries into local watch history. */
export async function mergeWatchHistory(incoming: WatchEntry[]): Promise<WatchEntry[]> {
  const local = await loadWatchHistory()
  const map = new Map<string, WatchEntry>()
  for (const entry of local) map.set(entry.dramaId, entry)
  for (const raw of incoming) {
    const remote = normalizeWatchEntry(raw)
    if (!remote) continue
    const existing = map.get(remote.dramaId)
    if (!existing) {
      map.set(remote.dramaId, remote)
      continue
    }
    const episodes = [...(existing.episodes || [])]
    for (const item of remote.episodes || []) {
      const index = episodes.findIndex((row) => row.episodeSid === item.episodeSid)
      if (index >= 0) {
        if (item.updatedAt > episodes[index].updatedAt) episodes[index] = item
      } else {
        episodes.push(item)
      }
    }
    episodes.sort((a, b) => a.episodeNo - b.episodeNo || a.episodeSid.localeCompare(b.episodeSid))
    const remoteNewer = remote.updatedAt > existing.updatedAt
    const base = remoteNewer ? remote : existing
    const other = remoteNewer ? existing : remote
    map.set(remote.dramaId, {
      ...base,
      title: base.title || other.title,
      coverUrl: base.coverUrl || other.coverUrl,
      quality: base.quality || other.quality,
      positionSec: base.positionSec > 0 ? base.positionSec : other.positionSec,
      durationSec: base.durationSec > 0 ? base.durationSec : other.durationSec,
      updatedAt: Math.max(existing.updatedAt, remote.updatedAt),
      episodes: episodes.slice(-MAX_EPISODES_PER_DRAMA),
    })
  }
  const next = [...map.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_ITEMS)
    .map((entry) => normalizeWatchEntry(entry))
    .filter((entry): entry is WatchEntry => !!entry)
  await writeWatchHistory(next)
  return next
}

export async function removeWatchEntry(dramaId: string): Promise<WatchEntry[]> {
  const next = (await loadWatchHistory()).filter((item) => item.dramaId !== dramaId)
  const vbox = getVbox()
  if (vbox) {
    try {
      await vbox.storage.set(KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
    try {
      void vbox.history?.remove?.(dramaId).catch(() => {})
    } catch {
      // ignore
    }
  }
  return next
}

export async function clearWatchHistory(): Promise<void> {
  const vbox = getVbox()
  if (!vbox) return
  try {
    await vbox.storage.remove(KEY)
  } catch {
    // ignore
  }
  try {
    void vbox.history?.clear?.().catch(() => {})
  } catch {
    // ignore
  }
}

export function findWatchEntry(list: WatchEntry[], dramaId: string): WatchEntry | undefined {
  return list.find((item) => item.dramaId === dramaId)
}

export function progressPercent(entry: WatchEntry): number {
  if (entry.durationSec <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((entry.positionSec / entry.durationSec) * 100)))
}

export function episodeProgressMap(entry: WatchEntry | undefined): Record<string, EpisodeProgress> {
  const out: Record<string, EpisodeProgress> = {}
  if (!entry) return out
  for (const item of entry.episodes || []) {
    if (item.episodeSid) out[item.episodeSid] = item
  }
  return out
}

export function findEpisodeProgress(
  entry: WatchEntry | undefined,
  episodeSid: string,
): EpisodeProgress | undefined {
  if (!entry || !episodeSid) return undefined
  return (entry.episodes || []).find((item) => item.episodeSid === episodeSid)
}
