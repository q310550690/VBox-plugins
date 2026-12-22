// SPDX-License-Identifier: GPL-3.0-only
// Mirror Hongguo watch history and favorites into VBox's unified library
// (vbox.history / vbox.favorites, requires the 'library' permission).
// All calls are best-effort: older hosts or missing permission must never
// break playback or account screens.
import { getVbox } from '../vbox-client'

export interface HostHistoryInput {
  id: string
  name: string
  cover?: string
  epIndex?: number
  epTitle?: string
  positionSec?: number
  durationSec?: number
  updatedAt?: number
}

export interface HostFavoriteInput {
  id: string
  name: string
  cover?: string
}

function hostVbox(): VBoxSdk | null {
  const vbox = getVbox()
  if (!vbox) return null
  try {
    if (!vbox.supports('history') && !vbox.supports('favorites')) return null
  } catch {
    return null
  }
  return vbox
}

export async function recordHostHistory(input: HostHistoryInput): Promise<void> {
  const vbox = hostVbox()
  if (!vbox || typeof vbox.history?.record !== 'function') return
  try {
    await vbox.history.record({
      id: input.id,
      name: input.name || input.id,
      cover: input.cover || undefined,
      epIndex: Math.max(0, Math.floor(input.epIndex ?? 0)),
      epTitle: input.epTitle || '',
      positionSec: Math.max(0, Math.floor(input.positionSec ?? 0)),
      durationSec: Math.max(0, Math.floor(input.durationSec ?? 0)),
      updatedAt: input.updatedAt || Date.now(),
    })
  } catch {
    // Best-effort mirror; ignore unsupported/denied host errors.
  }
}

export async function removeHostHistory(id: string): Promise<void> {
  const vbox = hostVbox()
  if (!vbox || typeof vbox.history?.remove !== 'function') return
  try {
    await vbox.history.remove(id)
  } catch {
    // ignore
  }
}

export async function setHostFavorite(input: HostFavoriteInput, add: boolean): Promise<void> {
  const vbox = hostVbox()
  if (!vbox || !input.id) return
  try {
    if (add) {
      if (typeof vbox.favorites?.add !== 'function') return
      await vbox.favorites.add({
        id: input.id,
        name: input.name || input.id,
        cover: input.cover || undefined,
      })
    } else if (typeof vbox.favorites?.remove === 'function') {
      await vbox.favorites.remove(input.id)
    }
  } catch {
    // ignore
  }
}

/** Replace the host's Hongguo favorites with the latest account favorites list. */
export async function syncHostFavorites(items: HostFavoriteInput[]): Promise<void> {
  const vbox = hostVbox()
  if (!vbox || typeof vbox.favorites?.list !== 'function') return
  try {
    const existing = await vbox.favorites.list()
    const nextIds = new Set(items.map((item) => item.id))
    for (const old of existing) {
      if (!nextIds.has(old.id) && typeof vbox.favorites.remove === 'function') {
        await vbox.favorites.remove(old.id)
      }
    }
    if (typeof vbox.favorites.add === 'function') {
      for (const item of items) {
        await vbox.favorites.add({
          id: item.id,
          name: item.name || item.id,
          cover: item.cover || undefined,
        })
      }
    }
  } catch {
    // ignore
  }
}
