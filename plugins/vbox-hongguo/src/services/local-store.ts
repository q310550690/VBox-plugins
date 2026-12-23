// SPDX-License-Identifier: GPL-3.0-only
// Small JSON storage helper for local plugin preferences/lists (vbox.storage only).
import { getVbox } from '../vbox-client'

export async function readLocalJson<T>(key: string): Promise<T | null> {
  const host = getVbox()
  const storage = host?.storage
  if (!storage || typeof storage.get !== 'function') return null
  try {
    const value = await storage.get<T>(key)
    return value === undefined ? null : value
  } catch {
    return null
  }
}

export async function writeLocalJson(key: string, value: unknown): Promise<boolean> {
  const host = getVbox()
  const storage = host?.storage
  if (!storage || typeof storage.set !== 'function') return false
  try {
    // Force a plain JSON object before handing it to the host bridge.
    await storage.set(key, JSON.parse(JSON.stringify(value)))
    return true
  } catch {
    return false
  }
}
