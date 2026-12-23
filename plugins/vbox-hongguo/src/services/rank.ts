// SPDX-License-Identifier: GPL-3.0-only
// Public Hongguo website rank pages. Uses host net.request, follows at most
// three same-site redirects and parses the serialized page payload only.
import { getRankBoard, parseRankPage } from '../api/rank'
import type { RankPage } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { serviceError } from './app-response'

const RANK_ORIGIN = 'https://hongguoduanju.com'
const RANK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const REQUEST_TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 3

function rankUrl(boardKey: string, page: number): string {
  const board = getRankBoard(boardKey)
  // The site redirects page=1 to the bare path; use the bare path directly.
  const query = page > 1 ? `?page=${page}` : ''
  return `${RANK_ORIGIN}/rank/${board.route}${query}`
}

function sameSiteRedirect(base: string, location: string): string | null {
  if (!location) return null
  try {
    const target = new URL(location, base)
    if (target.origin !== RANK_ORIGIN) return null
    if (target.protocol !== 'https:') return null
    return target.toString()
  } catch {
    return null
  }
}

export async function loadRankPage(
  http: HttpFn,
  boardKey: string,
  page: number,
): Promise<RankPage> {
  const wanted = Math.max(1, Math.floor(Number(page) || 1))
  let target = rankUrl(boardKey, wanted)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const result = await http(
      'GET',
      target,
      {
        'User-Agent': RANK_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      undefined,
      REQUEST_TIMEOUT_MS,
    )
    if ([301, 302, 303, 307, 308].includes(result.status)) {
      const next = sameSiteRedirect(target, result.location || result.headers?.location || '')
      if (!next || hop === MAX_REDIRECTS) {
        throw serviceError('榜单页面重定向异常', { code: 'RANK_REDIRECT' })
      }
      target = next
      continue
    }
    if (result.status !== 200) {
      throw serviceError(`榜单页面返回 HTTP ${result.status}`, { httpStatus: result.status })
    }
    const html = result.body ? result.body.toString('utf8') : ''
    if (!html.trim()) throw serviceError('榜单页面返回空响应', { empty: true })
    try {
      return parseRankPage(html, boardKey, wanted)
    } catch (error) {
      throw serviceError(error instanceof Error ? error.message : '榜单解析失败')
    }
  }
  throw serviceError('榜单页面重定向次数过多', { code: 'RANK_REDIRECT' })
}
