// SPDX-License-Identifier: GPL-3.0-only
// Shared data contracts for the VBox video-plugin UI Kit components.

export interface VideoComment {
  id: string
  author: string
  authorId?: string
  avatarUrl: string
  text: string
  /** Timestamp in milliseconds, when known. */
  createdAt?: number | null
  /** Preformatted timestamp label (takes priority over createdAt). */
  createdAtText?: string
  likes: number
  liked?: boolean
  followed?: boolean
  /** Number of replies shown under this top-level comment (optional). */
  replyCount?: number
  /** Set on replies when they belong to a top-level comment. */
  parentId?: string
}

export interface VideoCommentPage {
  items: VideoComment[]
  nextCursor: string | null
}

export interface VideoDanmaku {
  id: string
  /** Offset from the start of the current video, in milliseconds. */
  offsetMs: number
  text: string
  diggCount?: number
}

export interface VideoDanmakuPage {
  items: VideoDanmaku[]
  nextCursor: string | null
}

export interface VideoEpisode {
  id: string
  /** 1-based episode number shown to users; falls back to index + 1. */
  number?: number
  title?: string
  description?: string
  cover?: string
  durationSec?: number
}

export interface VideoEpisodeProgress {
  positionSec: number
  durationSec: number
}

export interface VideoPosterBadge {
  text: string
  /** progress = 播放进度胶囊（白字）；rating = 评分（金色） */
  tone?: 'progress' | 'rating'
}

/** 海报卡片 / 网格 / 货架共用的数据项。 */
export interface VideoPosterItem {
  id: string
  title: string
  cover?: string | null
  subtitle?: string
  description?: string
  badge?: string | VideoPosterBadge | null
  /** 封面底部进度条百分比 0-100（缺省/0 不显示） */
  progress?: number
  /** 防盗链图床封面请求头：交给 vbox.media.image() 的 referer / userAgent */
  coverReferer?: string
  coverUserAgent?: string
  hint?: string
  disabled?: boolean
  ariaLabel?: string
}
