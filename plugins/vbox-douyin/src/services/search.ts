// SPDX-License-Identifier: GPL-3.0-only
import {
  PATHS,
  QUERY_DEFAULTS,
  searchFilterSelected,
  type SearchFilterOptions,
} from '../api/endpoints'
import { parseSearchResponse } from '../api/normalize'
import type { DouyinSearchPage } from '../api/types'
import { DouyinError, signedJson, standardWebParams, type DouyinRequest } from './http'

export async function searchAwemes(
  request: DouyinRequest,
  keyword: string,
  offset = 0,
  searchId = '',
  filters: SearchFilterOptions = {},
): Promise<DouyinSearchPage> {
  const query = String(keyword || '').trim()
  if (!query) throw new DouyinError('请输入搜索关键词', 'INVALID_INPUT')
  if (query.length > 100) throw new DouyinError('搜索关键词过长', 'INVALID_INPUT')
  const pageOffset = Math.max(0, Math.floor(Number(offset) || 0))
  const params = standardWebParams({
    device_platform: 'webapp',
    aid: '6383',
    channel: 'channel_pc_web',
    search_channel: 'aweme_general',
    enable_history: '1',
    filter_selected: searchFilterSelected(filters),
    keyword: query,
    search_source: 'tab_search',
    query_correct_type: '1',
    is_filter_search: '0',
    from_group_id: '',
    disable_rs: '0',
    offset: String(pageOffset),
    count: String(QUERY_DEFAULTS.searchCount),
    need_filter_settings: pageOffset === 0 ? '1' : '0',
    list_type: 'single',
    pc_search_top_1_params: '{"enable_ai_search_top_1":1}',
    search_id: searchId,
    version_code: QUERY_DEFAULTS.searchVersionCode,
    version_name: QUERY_DEFAULTS.searchVersionName,
  })
  const json = await signedJson(request, PATHS.generalSearch, params, {
    referer: `https://www.douyin.com/search/${encodeURIComponent(query)}?aid=6383&type=general`,
  })
  return parseSearchResponse(json)
}
