// SPDX-License-Identifier: GPL-3.0-only
// Normalized Douyin models shared by services and UI.

export interface DouyinAuthor {
  secUid: string
  uid: string
  nickname: string
  uniqueId: string
  signature: string
  avatar: string
  followerCount: number
  awemeCount: number
  followingCount: number
  totalFavorited: number
  verify: string
  /** Server reports the current logged-in user follows this author. */
  following?: boolean
}

export interface DouyinStream {
  id: string
  label: string
  detail?: string
  url: string
  width: number
  height: number
  bitrate: number
  codec: string
}

export interface DouyinChapter {
  startSec: number
  endSec?: number
  title: string
  /** 章节封面图（来自 chapter_list[].url） */
  image?: string
}

/** 进度条悬停预览拼图（来自 video.big_thumbs） */
export interface DouyinPreviewSheet {
  url: string
  cols: number
  rows: number
  cellWidth: number
  cellHeight: number
  startSec?: number
  frameCount?: number
}

export interface DouyinPreview {
  intervalSec: number
  sheets: DouyinPreviewSheet[]
}

export interface DouyinImage {
  url: string
  width: number
  height: number
}

export interface DouyinMusic {
  id: string
  title: string
  author: string
  cover: string
  url: string
}

export interface DouyinStats {
  diggCount: number
  commentCount: number
  shareCount: number
  collectCount: number
}

export interface DouyinMix {
  id: string
  name: string
  desc: string
  cover: string
  /** Total/updated episode count exposed by Douyin (0 when unknown). */
  episodeCount: number
  shareUrl: string
}

export interface DouyinMixDetail {
  mix: DouyinMix
  author: DouyinAuthor | null
  playCount: number
  collectCount: number
  /** Highest episode number announced by the mix detail payload. */
  updatedEpisode: number
}

export interface DouyinAweme {
  id: string
  desc: string
  createTime: number
  author: DouyinAuthor
  durationSec: number
  width: number
  height: number
  cover: string
  /** Playable variants, best quality first. Empty for image albums. */
  streams: DouyinStream[]
  playUri: string
  images: DouyinImage[]
  music: DouyinMusic | null
  stats: DouyinStats
  hashtags: string[]
  chapters: DouyinChapter[]
  /** 进度条悬停画面预览（video.big_thumbs 拼图），无数据时为 null */
  preview: DouyinPreview | null
  mix: DouyinMix | null
  /** 1-based episode number inside its mix when exposed by the mix endpoint. */
  episodeInMix: number
  shareUrl: string
  isImage: boolean
  /** Current logged-in user has liked / collected this aweme (when returned by API). */
  userDigged: boolean
  userCollected: boolean
  /** Where this object was parsed from (related feed, SSR share page or author posts). */
  source: 'related' | 'share' | 'post'
  /** Live room entry synthesized from the webcast feed (not a regular aweme). */
  isLive?: boolean
}

export interface DouyinMixAwemePage {
  items: DouyinAweme[]
  cursor: number
  hasMore: boolean
}

export interface DouyinAuthorPostPage {
  items: DouyinAweme[]
  cursor: number
  hasMore: boolean
  /**
   * True when the server returned a bare `{ status_code: 0 }` without
   * `aweme_list` — Douyin does this for later pages when guest access is
   * restricted instead of returning an error code.
   */
  restricted: boolean
}

export interface DouyinAuthorPlayback {
  author: DouyinAuthor
  posts: DouyinAweme[]
  index: number
  cursor: number
  hasMore: boolean
}

export interface DouyinMusicPostPage {
  items: DouyinAweme[]
  cursor: number
  hasMore: boolean
  /** Bare `{ status_code: 0 }` without `aweme_list` when guest access is cut off. */
  restricted: boolean
}

export interface DouyinComment {
  id: string
  text: string
  authorName: string
  authorSecUid: string
  authorUid: string
  authorUniqueId: string
  avatar: string
  createdAt: number
  likes: number
  replyCount: number
  ipLabel: string
}

export interface DouyinCommentPage {
  items: DouyinComment[]
  cursor: string
  hasMore: boolean
}

export interface DouyinHotItem {
  word: string
  sentenceId: string
  hotValue: number
  rank: number
  tag: string
  cover: string
}

export interface DouyinHotBoard {
  items: DouyinHotItem[]
  updatedAt: number
}

export interface DouyinSearchPage {
  items: DouyinAweme[]
  cursor: number
  hasMore: boolean
  searchId: string
}

export interface DouyinDanmakuItem {
  id: string
  offsetMs: number
  text: string
  diggCount: number
}

export interface DouyinDanmakuPage {
  items: DouyinDanmakuItem[]
  total: number
}
