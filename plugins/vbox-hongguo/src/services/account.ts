// SPDX-License-Identifier: GPL-3.0-only
// Account, favorites and likes orchestration. All App API calls are signed
// with the anonymous device identity; the host browser injects any login
// cookies from its isolated jar via the manifest cookieBridge, never JS.
import {
  appProfileRequest,
  appStatsRequest,
  favoriteListRequest,
  favoriteUpdateRequest,
  likesRequest,
  multiDetailRequest,
  seriesLikeActionRequest,
  websiteProfileRequest,
} from '../api/endpoints'
import {
  enrichFavorites,
  parseAppProfile,
  parseFavorites,
  parseLikesPage,
  parseMultiDetailRows,
  parseUserStats,
  parseWebsiteProfile,
} from '../api/normalize'
import type {
  FavoriteItem,
  LikePage,
  SeriesLikeInput,
  UserProfile,
  UserStats,
} from '../api/types'
import type { HttpFn } from '../protocol/types'
import { decodeAppRoot, type ServiceError } from './app-response'
import { signedAppSpec, terminalHostFailure } from './app-request'

const REQUEST_TIMEOUT_MS = 12_000

export function isAuthExpiredError(error: unknown): boolean {
  const record = error as Partial<ServiceError> | null
  const business = String(record?.businessCode || '')
  if (business === '1003' || business === '103006') return true
  const message = String((error as { message?: unknown } | null)?.message || '')
  return /登录.*(失效|过期)|未登录|请先登录|not\s*login/i.test(message)
}

/** Load the signed-in user's App profile; fall back to the website profile endpoint. */
export async function loadProfile(http: HttpFn, now = Date.now()): Promise<UserProfile> {
  try {
    const root = await signedAppSpec(http, appProfileRequest(), now, '账号资料接口')
    return parseAppProfile(root)
  } catch (error) {
    if (terminalHostFailure(error)) throw error
    try {
      const spec = websiteProfileRequest()
      const result = await http(
        spec.method,
        spec.url,
        {
          ...(spec.headers || {}),
          Accept: 'application/json, text/javascript',
        },
        undefined,
        REQUEST_TIMEOUT_MS,
      )
      const root = decodeAppRoot(result, '账号资料接口')
      const web = parseWebsiteProfile(root)
      if (!web.nickname && !web.avatarUrl) throw error
      return { id: '', nickname: web.nickname || '红果用户', avatarUrl: web.avatarUrl }
    } catch (fallbackError) {
      if (terminalHostFailure(fallbackError)) throw fallbackError
      throw error
    }
  }
}

export async function loadStats(http: HttpFn, now = Date.now()): Promise<UserStats> {
  const root = await signedAppSpec(http, appStatsRequest(), now, '账号统计接口')
  return parseUserStats(root)
}

export interface ViewerIdentity {
  loggedIn: boolean
  /** Storage scope: `guest` or the numeric account id (fallback `account`). */
  owner: string
}

/** Resolve login state and account-scoped local storage owner from the host cookie container. */
export async function resolveViewer(
  http: HttpFn | null,
  auth: { status?: () => Promise<{ loggedIn?: boolean }> } | null | undefined,
): Promise<ViewerIdentity> {
  if (!auth || typeof auth.status !== 'function') return { loggedIn: false, owner: 'guest' }
  let loggedIn = false
  try {
    const status = await auth.status()
    loggedIn = !!status?.loggedIn
  } catch {
    loggedIn = false
  }
  if (!loggedIn) return { loggedIn: false, owner: 'guest' }
  if (!http) return { loggedIn: true, owner: 'account' }
  try {
    const profile = await loadProfile(http)
    const id = String(profile.id || '').trim()
    return { loggedIn: true, owner: /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : 'account' }
  } catch (error) {
    if (isAuthExpiredError(error)) return { loggedIn: false, owner: 'guest' }
    return { loggedIn: true, owner: 'account' }
  }
}

/** Load favorites; lightly-populated rows are enriched through multi-detail when possible. */
export async function loadFavorites(http: HttpFn, now = Date.now()): Promise<FavoriteItem[]> {
  const root = await signedAppSpec(http, favoriteListRequest(), now, '收藏列表接口')
  const items = parseFavorites(root)
  if (!items.length) return items
  const needsEnrichment = items.some(
    (item) => item.title.startsWith('剧集 ') || !item.cover || !item.description,
  )
  if (!needsEnrichment) return items
  try {
    const ids = items.slice(0, 50).map((item) => item.id)
    const detailRoot = await signedAppSpec(http, multiDetailRequest(ids), now, '收藏列表接口')
    return enrichFavorites(items, parseMultiDetailRows(detailRoot))
  } catch (error) {
    if (terminalHostFailure(error)) throw error
    return items
  }
}

/** Lightweight favorite-id lookup for reaction buttons. */
export async function loadFavoriteIds(http: HttpFn, now = Date.now()): Promise<Set<string>> {
  const root = await signedAppSpec(http, favoriteListRequest(), now, '收藏列表接口')
  return new Set(parseFavorites(root).map((item) => item.id))
}

export async function loadLikes(
  http: HttpFn,
  offset = 0,
  count = 50,
  now = Date.now(),
): Promise<LikePage> {
  const root = await signedAppSpec(http, likesRequest(offset, count), now, '点赞列表接口')
  return parseLikesPage(root)
}

export async function setFavorite(
  http: HttpFn,
  seriesId: string,
  add: boolean,
  now = Date.now(),
): Promise<void> {
  await signedAppSpec(http, favoriteUpdateRequest(seriesId, add, now), now, '收藏操作')
}

export async function setSeriesLike(
  http: HttpFn,
  input: SeriesLikeInput,
  now = Date.now(),
): Promise<void> {
  await signedAppSpec(http, seriesLikeActionRequest(input), now, '点赞操作')
}
