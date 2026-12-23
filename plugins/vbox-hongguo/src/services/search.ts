// SPDX-License-Identifier: GPL-3.0-only
// Search orchestration: signed App API search with unsigned web fallback,
// preserving the upstream passback/search_id cursor for pagination.
import {
  APP_HOST_A,
  PATHS,
  SEARCH_PAGE_SIZE,
  appSearchSuggestRequest,
  searchRequest,
} from '../api/endpoints'
import { parseSearchPage, parseSearchSuggestions } from '../api/normalize'
import type { SearchCursor, SearchItem, SearchPage } from '../api/types'
import { RECOMMEND_UNSIGNED_UA, signAppRequest } from '../protocol/recommend-sign'
import type { HttpFn } from '../protocol/types'
import { decodeAppRoot, serviceError, type ServiceError } from './app-response'
import { signedAppJson } from './app-request'
import { getRecommendIdentity } from './recommend'

export const MAX_SEARCH_PAGES = 12
export const MAX_SEARCH_QUERY_LENGTH = 200
export const SEARCH_TAB_SHORT = '11'
export const SEARCH_TAB_COMIC = '19'

export function searchTabType(kind: string): string {
  return kind === 'comic' ? SEARCH_TAB_COMIC : SEARCH_TAB_SHORT
}

export interface SearchState extends SearchCursor {
  query: string
  tabType: string
  /** Upstream `selected_items` filter tokens (content types / unread range). */
  selectedItems: string
  unsigned: boolean
  pageCount: number
  /** 已抓取但超出当前展示页的缓冲结果，下一页优先返回。 */
  pending: SearchItem[]
  /** 上游游标是否还能继续请求（不受本地展示页切分影响）。 */
  apiHasMore: boolean
}

export interface SearchLoadResult {
  page: SearchPage
  state: SearchState
}

export function createSearchState(
  query = '',
  tabType = SEARCH_TAB_SHORT,
  selectedItems = '',
): SearchState {
  return {
    query: query.trim(),
    tabType: tabType === SEARCH_TAB_COMIC ? SEARCH_TAB_COMIC : SEARCH_TAB_SHORT,
    selectedItems: selectedItems.trim(),
    offset: 0,
    passback: '',
    searchId: '',
    unsigned: false,
    pageCount: 0,
    pending: [],
    apiHasMore: true,
  }
}

function normalizeQuery(query: string): string {
  const keyword = String(query ?? '').trim()
  if (!keyword) throw serviceError('搜索关键词不能为空', { code: 'INVALID_SEARCH_QUERY' })
  if (keyword.length > MAX_SEARCH_QUERY_LENGTH) {
    throw serviceError(`搜索关键词过长（最多 ${MAX_SEARCH_QUERY_LENGTH} 字）`, {
      code: 'INVALID_SEARCH_QUERY',
    })
  }
  return keyword
}

function normalizePending(raw: SearchItem[] | undefined): SearchItem[] {
  const out: SearchItem[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

function queryParams(keyword: string, state: SearchState): Record<string, string> {
  const offset = Math.max(0, Math.floor(Number(state.offset) || 0))
  const params: Record<string, string> = {
    query: keyword,
    tab_name: 'feed',
    tab_type: state.tabType,
    search_source: '1',
    offset: String(offset),
    count: String(SEARCH_PAGE_SIZE),
    use_correct: 'true',
    passback: state.passback || '',
    search_id: state.searchId || '',
  }
  if (state.selectedItems) params.selected_items = state.selectedItems
  return params
}

async function requestSigned(
  http: HttpFn,
  keyword: string,
  state: SearchState,
  now: number,
): Promise<SearchPage> {
  const identity = await getRecommendIdentity(http)
  const signed = signAppRequest(
    `${APP_HOST_A}${PATHS.searchTab}`,
    identity,
    queryParams(keyword, state),
    '',
    now,
  )
  const result = await http('GET', signed.url, signed.headers, undefined, 12_000)
  return parseSearchPage(decodeAppRoot(result, '搜索接口'), state.tabType)
}

async function requestUnsigned(
  http: HttpFn,
  keyword: string,
  state: SearchState,
): Promise<SearchPage> {
  const spec = searchRequest(
    keyword,
    {
      offset: state.offset,
      passback: state.passback,
      searchId: state.searchId,
    },
    state.tabType,
    state.selectedItems,
  )
  const result = await http(
    'GET',
    spec.url,
    {
      'User-Agent': RECOMMEND_UNSIGNED_UA,
      Accept: 'application/json; charset=utf-8',
    },
    undefined,
    12_000,
  )
  return parseSearchPage(decodeAppRoot(result, '搜索接口'), state.tabType)
}

/** Signed App search-suggestion feed; UI debounces and treats failures as empty. */
export async function loadSearchSuggestions(
  http: HttpFn,
  query: string,
  now = Date.now(),
): Promise<string[]> {
  const keyword = String(query ?? '').trim()
  if (!keyword) return []
  if (keyword.length > MAX_SEARCH_QUERY_LENGTH) return []
  const root = await signedAppJson(http, appSearchSuggestRequest(keyword), now, '搜索联想接口')
  return parseSearchSuggestions(root)
}

function terminalHostFailure(error: unknown): boolean {
  const code = (error as Partial<ServiceError> | null)?.code
  return code === 'E_PERMISSION_DENIED' || code === 'E_NOT_ALLOWED'
}

/**
 * Load one display page of search results (up to SEARCH_PAGE_SIZE = 30 items).
 * The upstream feed may return fewer items per request (notably on the first
 * page), so page continuously consumes cursor pages until 30 unique items are
 * collected or the upstream is exhausted. Overflow items are kept in state and
 * served first on the next call.
 */
export async function loadSearchPage(
  http: HttpFn,
  query: string,
  state?: SearchState,
  now = Date.now(),
  tabType = SEARCH_TAB_SHORT,
  selectedItems = '',
): Promise<SearchLoadResult> {
  const keyword = normalizeQuery(query)
  const wantedTab =
    state?.tabType ||
    (tabType === SEARCH_TAB_COMIC || tabType === 'comic' ? SEARCH_TAB_COMIC : SEARCH_TAB_SHORT)
  const wantedSelected = (state?.selectedItems || selectedItems || '').trim()
  const initial: SearchState = state
    ? {
        ...createSearchState(keyword, state.tabType, state.selectedItems || wantedSelected),
        ...state,
        query: keyword,
        tabType: wantedTab,
        selectedItems: wantedSelected,
        pending: normalizePending(state.pending),
        apiHasMore: state.apiHasMore !== false,
      }
    : createSearchState(keyword, wantedTab, wantedSelected)
  const initialPending = normalizePending(initial.pending)
  if (initial.pageCount >= MAX_SEARCH_PAGES && initialPending.length === 0) {
    throw serviceError('已展示全部搜索结果，请更换关键词后重试。', { code: 'SEARCH_PAGE_LIMIT' })
  }

  const pageItems: SearchItem[] = []
  const seen = new Set<string>()
  const pendingQueue = initialPending.slice()
  while (pendingQueue.length && pageItems.length < SEARCH_PAGE_SIZE) {
    const item = pendingQueue.shift()!
    if (seen.has(item.id)) continue
    seen.add(item.id)
    pageItems.push(item)
  }

  let offset = Math.max(0, Math.floor(Number(initial.offset) || 0))
  let passback = initial.passback
  let searchId = initial.searchId
  let unsigned = initial.unsigned
  let pageCount = initial.pageCount
  let apiHasMore = initial.apiHasMore

  while (pageItems.length < SEARCH_PAGE_SIZE && apiHasMore && pageCount < MAX_SEARCH_PAGES) {
    const beforeOffset = offset
    const cursor: SearchState = {
      query: keyword,
      tabType: initial.tabType,
      selectedItems: initial.selectedItems,
      offset,
      passback,
      searchId,
      unsigned,
      pageCount,
      pending: [],
      apiHasMore,
    }

    let page: SearchPage | null = null
    if (!unsigned) {
      try {
        page = await requestSigned(http, keyword, cursor, now)
      } catch (error) {
        if (terminalHostFailure(error)) throw error
        page = null
      }
    }
    if (!page) {
      // Signed registration / request failed or was refused: use the unsigned web search endpoint.
      unsigned = true
      page = await requestUnsigned(http, keyword, cursor)
    }

    pageCount += 1
    const nextOffset = Math.max(0, Math.floor(Number(page.nextOffset) || 0))
    passback = page.passback || passback
    searchId = page.searchId || searchId
    for (const item of page.items) {
      if (!item.id || seen.has(item.id)) continue
      seen.add(item.id)
      pageItems.push(item)
    }
    const advanced = nextOffset > beforeOffset
    if (advanced) offset = nextOffset
    apiHasMore = page.hasMore && page.items.length > 0 && advanced
  }

  const items = pageItems.slice(0, SEARCH_PAGE_SIZE)
  const pending = pendingQueue.length
    ? pageItems.slice(SEARCH_PAGE_SIZE).concat(pendingQueue)
    : pageItems.slice(SEARCH_PAGE_SIZE)
  const hasMore = pending.length > 0 || (apiHasMore && pageCount < MAX_SEARCH_PAGES)
  const nextState: SearchState = {
    query: keyword,
    tabType: initial.tabType,
    selectedItems: initial.selectedItems,
    offset,
    passback,
    searchId,
    unsigned,
    pageCount,
    pending,
    apiHasMore,
  }
  return {
    page: {
      items,
      nextOffset: offset,
      passback,
      searchId,
      hasMore,
    },
    state: nextState,
  }
}
