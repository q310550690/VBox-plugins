// SPDX-License-Identifier: GPL-3.0-only
// Local playback / danmaku preferences stored through vbox.storage.
export interface DouyinDanmakuStyle {
  speed: number
  fontSize: number
  opacity: number
  area: 'quarter' | 'half' | 'threeQuarter' | 'full'
  fontFamily: VBoxDanmakuFontFamily
  fontWeight: number
  color: string
}

export type DouyinFeedTab = 'recommend' | 'featured' | 'follow' | 'friend' | 'live'

export const FEED_TAB_KEYS: ReadonlyArray<DouyinFeedTab> = [
  'recommend',
  'featured',
  'follow',
  'friend',
  'live',
]

export function defaultFeedTabOrder(): DouyinFeedTab[] {
  return [...FEED_TAB_KEYS]
}

export interface DouyinPrefs {
  danmaku: boolean
  miniProgress: boolean
  muted: boolean
  volume: number
  /** Playback rate (0.25–4), applied via SDK 1.10.0 player.play options.rate. */
  rate: number
  qualityId: string
  danmakuStyle: DouyinDanmakuStyle
  /** 顶部频道 tab 的展示顺序（可拖动调整并持久化）。 */
  feedTabOrder: DouyinFeedTab[]
}

export const PREFS_KEY = 'douyin.prefs.v2'

const DANMAKU_AREAS: ReadonlyArray<DouyinDanmakuStyle['area']> = [
  'quarter',
  'half',
  'threeQuarter',
  'full',
]
const DANMAKU_FAMILIES: ReadonlyArray<VBoxDanmakuFontFamily> = [
  'default',
  'sans',
  'serif',
  'kai',
  'round',
]

export function defaultDanmakuStyle(): DouyinDanmakuStyle {
  return {
    speed: 150,
    fontSize: 18,
    opacity: 0.9,
    area: 'quarter',
    fontFamily: 'default',
    fontWeight: 600,
    color: '#ffffff',
  }
}

export function defaultPrefs(): DouyinPrefs {
  return {
    danmaku: true,
    miniProgress: true,
    muted: false,
    volume: 100,
    rate: 1,
    qualityId: '',
    danmakuStyle: defaultDanmakuStyle(),
    feedTabOrder: defaultFeedTabOrder(),
  }
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function normalizeArea(value: unknown): DouyinDanmakuStyle['area'] {
  return DANMAKU_AREAS.includes(value as DouyinDanmakuStyle['area'])
    ? (value as DouyinDanmakuStyle['area'])
    : 'quarter'
}

function normalizeFamily(value: unknown): VBoxDanmakuFontFamily {
  return DANMAKU_FAMILIES.includes(value as VBoxDanmakuFontFamily)
    ? (value as VBoxDanmakuFontFamily)
    : 'default'
}

function normalizeColor(value: unknown): string {
  if (typeof value !== 'string') return '#ffffff'
  const text = value.trim()
  return /^#[0-9a-fA-F]{3,8}$/.test(text) || /^rgba?\(/i.test(text) ? text : '#ffffff'
}

export function normalizeDanmakuStyle(raw: unknown): DouyinDanmakuStyle {
  const base = defaultDanmakuStyle()
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    speed: clamp(value.speed, 60, 320, base.speed),
    fontSize: clamp(value.fontSize, 12, 30, base.fontSize),
    opacity: clamp(value.opacity, 0.1, 1, base.opacity),
    area: normalizeArea(value.area),
    fontFamily: normalizeFamily(value.fontFamily),
    fontWeight: clamp(value.fontWeight, 100, 900, base.fontWeight),
    color: normalizeColor(value.color),
  }
}

function normalizeFeedTabOrder(value: unknown): DouyinFeedTab[] {
  const out: DouyinFeedTab[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (
        typeof item === 'string' &&
        FEED_TAB_KEYS.includes(item as DouyinFeedTab) &&
        !out.includes(item as DouyinFeedTab)
      ) {
        out.push(item as DouyinFeedTab)
      }
    }
  }
  for (const key of FEED_TAB_KEYS) {
    if (!out.includes(key)) out.push(key)
  }
  return out
}

export function normalizePrefs(raw: unknown): DouyinPrefs {
  const base = defaultPrefs()
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    danmaku: typeof value.danmaku === 'boolean' ? value.danmaku : base.danmaku,
    miniProgress: typeof value.miniProgress === 'boolean' ? value.miniProgress : base.miniProgress,
    muted: typeof value.muted === 'boolean' ? value.muted : base.muted,
    volume: Math.round(clamp(value.volume, 0, 100, base.volume)),
    rate: Math.round(clamp(value.rate, 0.25, 4, base.rate) * 100) / 100,
    qualityId: typeof value.qualityId === 'string' ? value.qualityId.trim().slice(0, 60) : '',
    danmakuStyle: normalizeDanmakuStyle(value.danmakuStyle),
    feedTabOrder: normalizeFeedTabOrder(value.feedTabOrder),
  }
}

function storage(): VBoxStorage | null {
  if (typeof window === 'undefined') return null
  try {
    const candidate = window.vbox?.storage
    return candidate && typeof candidate.get === 'function' && typeof candidate.set === 'function'
      ? candidate
      : null
  } catch {
    return null
  }
}

export async function loadPrefs(): Promise<DouyinPrefs> {
  const store = storage()
  if (!store) return defaultPrefs()
  try {
    const raw = await store.get<unknown>(PREFS_KEY)
    if (!raw || typeof raw !== 'object') return defaultPrefs()
    return normalizePrefs(raw)
  } catch {
    return defaultPrefs()
  }
}

export async function savePrefs(prefs: DouyinPrefs): Promise<void> {
  const store = storage()
  if (!store) return
  try {
    await store.set(PREFS_KEY, normalizePrefs(prefs))
  } catch {
    // Persistence is best effort.
  }
}
