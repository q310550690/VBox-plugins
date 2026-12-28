// SPDX-License-Identifier: GPL-3.0-only
import { PATHS } from '../api/endpoints'
import { parseHotSearch } from '../api/normalize'
import type { DouyinHotBoard } from '../api/types'
import { signedJson, standardWebParams, type DouyinRequest } from './http'

export async function loadHotBoard(request: DouyinRequest): Promise<DouyinHotBoard> {
  const json = await signedJson(request, PATHS.hotSearch, standardWebParams(), {
    referer: 'https://www.douyin.com/',
  })
  return parseHotSearch(json)
}
