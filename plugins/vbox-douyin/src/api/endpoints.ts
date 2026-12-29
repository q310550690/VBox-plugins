// SPDX-License-Identifier: GPL-3.0-only
// Douyin Web endpoint contracts and query builders. All requests are issued
// through vbox.net.request by the service layer; this module only describes them.

export const DOUYIN_HOST = 'https://www.douyin.com'
export const IES_HOST = 'https://www.iesdouyin.com'

export const PATHS = {
  hotSearch: '/aweme/v1/web/hot/search/list/',
  related: '/aweme/v1/web/aweme/related/',
  channelFeed: '/aweme/v1/web/channel/feed/',
  followFeed: '/aweme/v1/web/follow/feed/',
  friendFeed: '/aweme/v1/web/familiar/feed/',
  webcastFeed: '/webcast/feed/',
  selfProfile: '/aweme/v1/web/user/profile/self/',
  commentList: '/aweme/v1/web/comment/list/',
  danmaku: '/aweme/v1/web/danmaku/get_v2/',
  generalSearch: '/aweme/v1/web/general/search/single/',
  userProfile: '/aweme/v1/web/user/profile/other/',
  userPosts: '/aweme/v1/web/aweme/post/',
  musicAweme: '/aweme/v1/web/music/aweme/',
  queryUser: '/aweme/v1/web/query/user/',
  commentReplies: '/aweme/v1/web/comment/list/reply/',
  digg: '/aweme/v1/web/commit/item/digg/',
  collect: '/aweme/v1/web/aweme/collect/',
  followUser: '/aweme/v1/web/commit/follow/user/',
  publishComment: '/aweme/v1/web/comment/publish',
  commentDigg: '/aweme/v1/web/comment/digg',
} as const

export const LOGIN_URL = `${DOUYIN_HOST}/`
export const LOGIN_READY_COOKIE = 'sessionid'

export function shareVideoUrl(awemeId: string): string {
  return `${IES_HOST}/share/video/${encodeURIComponent(awemeId)}/`
}

/** Convert a playwm URL (watermarked) into the public play endpoint. */
export function watermarkFreePlayUrl(rawUrl: string): string {
  return String(rawUrl || '').replace('/playwm/', '/play/')
}

/** Public play endpoint resolving a play_addr uri to a CDN redirect. */
export function uriPlayUrl(uri: string, ratio = '1080p'): string {
  return `${IES_HOST}/aweme/v1/play/?video_id=${encodeURIComponent(uri)}&ratio=${encodeURIComponent(ratio)}&line=0`
}

export const SHARE_HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9',
}

export const JSON_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Referer: `${DOUYIN_HOST}/`,
  'sec-ch-ua': '"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-origin',
}

export interface SearchFilterOptions {
  /** 0 综合 / 1 最多点赞 / 2 最新 */
  sortType?: string | number
  /** 0 不限 / 1 一天内 / 2 一周内 / 3 半年内 */
  publishTime?: string | number
  /** 0 不限 / 1 一分钟内 / 2 1-5 分钟 / 3 5 分钟以上 */
  duration?: string | number
}

export function buildSearchFilter(options: SearchFilterOptions = {}): string {
  const sortType = Number(options.sortType)
  const publishTime = Number(options.publishTime)
  const duration = Number(options.duration)
  return JSON.stringify({
    sort_type: [0, 1, 2].includes(sortType) ? String(sortType) : '0',
    publish_time: [0, 1, 2, 3].includes(publishTime) ? String(publishTime) : '0',
    filter_duration: [0, 1, 2, 3].includes(duration) && duration > 0 ? String(duration) : '',
    search_range: '',
    content_type: '',
  })
}

export const QUERY_DEFAULTS = {
  commentCount: 20,
  relatedCount: 10,
  searchCount: 15,
  searchVersionCode: '190600',
  searchVersionName: '19.6.0',
} as const

export function searchFilterSelected(options: SearchFilterOptions = {}): string {
  return buildSearchFilter(options)
}
