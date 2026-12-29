// SPDX-License-Identifier: GPL-3.0-only
// Non-sensitive playback preferences persisted in vbox.storage.
const KEY = 'renren.prefs.v1'

export interface PlaybackPrefs {
  quality: string
  loop: boolean
  miniProgress: boolean
  danmakuEnabled: boolean
  danmakuOpacity: number
  danmakuSpeed: number
  danmakuFontSize: number
  danmakuArea: 'quarter' | 'half' | 'threeQuarter' | 'full'
  danmakuFontFamily: VBoxDanmakuFontFamily
  danmakuFontWeight: number
  danmakuColor: string
  introSec: number | null
  outroSec: number | null
}

export function defaultPlaybackPrefs(): PlaybackPrefs {
  return {
    quality: '',
    loop: false,
    miniProgress: true,
    danmakuEnabled: true,
    danmakuOpacity: 0.9,
    danmakuSpeed: 150,
    danmakuFontSize: 16,
    danmakuArea: 'quarter',
    danmakuFontFamily: 'default',
    danmakuFontWeight: 600,
    danmakuColor: '#ffffff',
    introSec: null,
    outroSec: null,
  }
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function validArea(value: unknown): PlaybackPrefs['danmakuArea'] {
  return value === 'quarter' || value === 'half' || value === 'threeQuarter' || value === 'full'
    ? value
    : 'quarter'
}

function validFamily(value: unknown): VBoxDanmakuFontFamily {
  return value === 'default' || value === 'sans' || value === 'serif' || value === 'kai' || value === 'round'
    ? value
    : 'default'
}

function normalizeMarker(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num)
}

function getVbox(): VBoxSdk | null {
  if (typeof window === 'undefined') return null
  return window.vbox ?? null
}

export async function loadPlaybackPrefs(): Promise<PlaybackPrefs> {
  const base = defaultPlaybackPrefs()
  const vbox = getVbox()
  if (!vbox) return base
  try {
    const raw = await vbox.storage.get<Record<string, unknown>>(KEY)
    if (!raw || typeof raw !== 'object') return base
    return {
      quality: typeof raw.quality === 'string' ? raw.quality.trim() : base.quality,
      loop: typeof raw.loop === 'boolean' ? raw.loop : base.loop,
      miniProgress: typeof raw.miniProgress === 'boolean' ? raw.miniProgress : base.miniProgress,
      danmakuEnabled:
        typeof raw.danmakuEnabled === 'boolean' ? raw.danmakuEnabled : base.danmakuEnabled,
      danmakuOpacity: clamp(raw.danmakuOpacity, 0.1, 1, base.danmakuOpacity),
      danmakuSpeed: Math.round(clamp(raw.danmakuSpeed, 60, 320, base.danmakuSpeed)),
      danmakuFontSize: Math.round(clamp(raw.danmakuFontSize, 12, 30, base.danmakuFontSize)),
      danmakuArea: validArea(raw.danmakuArea),
      danmakuFontFamily: validFamily(raw.danmakuFontFamily),
      danmakuFontWeight: Math.round(clamp(raw.danmakuFontWeight, 100, 900, base.danmakuFontWeight)),
      danmakuColor:
        typeof raw.danmakuColor === 'string' && raw.danmakuColor.trim()
          ? raw.danmakuColor.trim()
          : base.danmakuColor,
      introSec: normalizeMarker(raw.introSec),
      outroSec: normalizeMarker(raw.outroSec),
    }
  } catch {
    return base
  }
}

export async function savePlaybackPrefs(prefs: PlaybackPrefs): Promise<void> {
  const vbox = getVbox()
  if (!vbox) return
  try {
    await vbox.storage.set(KEY, prefs)
  } catch {
    // storage quota or permission failure degrades silently
  }
}
