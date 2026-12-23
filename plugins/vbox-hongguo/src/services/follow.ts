// SPDX-License-Identifier: GPL-3.0-only
// Creator follow/unfollow actions with a small local followed-id cache for UI state.
import { followCreatorRequest, followUserRequest } from '../api/endpoints'
import type { HttpFn } from '../protocol/types'
import { isAuthExpiredError } from './account'
import { assertActionAccepted, serviceError } from './app-response'
import { signedAppJson, terminalHostFailure } from './app-request'
import { readLocalJson, writeLocalJson } from './local-store'

export const FOLLOWED_USERS_STORAGE_KEY = 'hongguo.followed-users.v1'
const MAX_FOLLOWED = 500

function normalizeIds(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).userIds)
      ? ((raw as Record<string, unknown>).userIds as unknown[])
      : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const value of list) {
    const id = typeof value === 'string' ? value.trim() : ''
    if (!/^[1-9][0-9]{0,29}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_FOLLOWED) break
  }
  return out
}

export async function loadFollowedUserIds(): Promise<Set<string>> {
  return new Set(normalizeIds(await readLocalJson<unknown>(FOLLOWED_USERS_STORAGE_KEY)))
}

export async function saveFollowedUserIds(ids: Iterable<string>): Promise<boolean> {
  return writeLocalJson(FOLLOWED_USERS_STORAGE_KEY, {
    version: 1,
    userIds: normalizeIds(Array.from(ids)),
  })
}

/**
 * Follow or unfollow a creator/actor. Tries the dedicated general-follow
 * endpoint first, then the comment-action follow protocol as a fallback.
 * Only updates the local UI cache after the upstream acknowledges the action.
 */
export async function setUserFollowed(
  http: HttpFn,
  userId: string,
  following: boolean,
  now = Date.now(),
): Promise<void> {
  const id = String(userId ?? '').trim()
  const label = following ? '关注' : '取消关注'
  if (!/^[1-9][0-9]{0,29}$/.test(id)) throw serviceError('创作者编号无效')
  const specs = [
    followCreatorRequest(id, following),
    followUserRequest({ userId: id, following }),
  ]
  let lastError: unknown = null
  for (const spec of specs) {
    try {
      const root = await signedAppJson(http, spec, now, label)
      assertActionAccepted(root, label)
      const ids = await loadFollowedUserIds()
      if (following) ids.add(id)
      else ids.delete(id)
      await saveFollowedUserIds(ids)
      return
    } catch (error) {
      lastError = error
      if (isAuthExpiredError(error) || terminalHostFailure(error)) throw error
    }
  }
  throw lastError instanceof Error ? lastError : serviceError(`${label}失败，请稍后重试`)
}
