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
  mix: DouyinMix | null
  isImage: boolean
  /** Where this object was parsed from (related feed or SSR share page). */
  source: 'related' | 'share'
}

export interface DouyinComment {
  id: string
  text: string
  authorName: string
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
