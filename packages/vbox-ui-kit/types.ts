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
