// SPDX-License-Identifier: GPL-3.0-only
// Transport contract: all network calls are injected by vbox-client.ts so the
// protocol layer never touches fetch/XHR or host globals directly.

export interface HttpResult {
  status: number
  headers: Record<string, string>
  data: Uint8Array
}

export type HttpFn = (
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: Uint8Array,
  timeoutMs?: number,
) => Promise<HttpResult>

export interface Channel {
  id: string
  name: string
  /** Web homepage position token, e.g. CHANNEL_INDEX */
  position: string
  target: string
}

export interface Banner {
  id: string
  dramaId: string
  title: string
  subtitle: string
  coverUrl: string
  score?: string
  year?: string
  area?: string
  plotType?: string
  brief?: string
  dramaType?: string
  statusText?: string
}

export interface Drama {
  id: string
  title: string
  enName: string
  subtitle: string
  coverUrl: string
  dramaType: string
  area: string
  year: string
  score: string
  statusText: string
  serialStatus: string
  plotType: string
  feeMode: string
  cornerMark: string
  brief: string
  actors: string
  director: string
  episodeTotal: number
  tags: string[]
}

export interface Section {
  id: string
  name: string
  items: Drama[]
}

export interface InfoFlow {
  componentId: string
  name: string
  playlet: boolean
}

export interface HomePage {
  banners: Banner[]
  sections: Section[]
  flow: InfoFlow | null
  page: number
  hasMore: boolean
}

export interface FlowPage {
  items: Drama[]
  next: number
  hasMore: boolean
}

export interface FilterOption {
  name: string
  value: string
}

export interface FilterRow {
  type: string
  name: string
  options: FilterOption[]
}

export interface FilterQuery {
  dramaType?: string
  area?: string
  year?: string
  plotType?: string
  sort?: string
  contentLabel?: string
  page?: number
  rows?: number
}

export interface RankBoard {
  id: string
  name: string
  type: string
  rules: string
}

export interface RankContainer {
  id: string
  name: string
  boards: RankBoard[]
}

export interface HotSearchItem {
  dramaId: string
  title: string
  coverUrl: string
  score: string
  cornerMark: string
  year: string
  tags: string[]
  heat: string
}

export interface Page<T> {
  items: T[]
  page: number
  total: number
  hasMore: boolean
  nextCursor?: string
}

export interface Episode {
  id: string
  sid: string
  episodeNo: number
  title: string
  text: string
  feeMode: string
}

export interface Season {
  dramaId: string
  label: string
  title: string
  coverUrl: string
  dramaType: string
}

export interface QualityOption {
  code: string
  label: string
  canPlay: boolean
  canShowLogin: boolean
  canShowVip: boolean
  initial: boolean
}

export interface Trailer {
  id: string
  title: string
  url: string
  coverUrl: string
  durationSec: number
}

export interface Playback {
  dramaId: string
  episodeSid: string
  quality: string
  qualityDesc: string
  url: string
  durationSec: number
  startingLengthSec: number
  openingLengthSec: number
  aspectRatio: number
  headers: Record<string, string>
  qualities: QualityOption[]
  fiveMinutePreview: boolean
  playRestricted: number
  expiresAt: number
}

export interface DramaDetail {
  drama: Drama
  intro: string
  episodes: Episode[]
  seasons: Season[]
  trailers: Trailer[]
  initialPlay: Playback | null
  authorityRestricted: number
  commentRestricted: boolean
}

export interface Danmaku {
  id: string
  /** Offset from episode start, in milliseconds. */
  offsetMs: number
  mode: number
  fontSize: number
  color: number
  text: string
  authorId: string
  likes: number
}

export interface Comment {
  id: string
  authorId: string
  author: string
  avatar: string
  content: string
  createdAt: number
  likes: number
  replyCount: number
  liked: boolean
  replies: Comment[]
}

export interface CommentPage {
  items: Comment[]
  page: number
  total: number
  hasMore: boolean
}

export interface Account {
  id: string
  nickname: string
  avatar: string
  mobile: string
  level: number
  isVip: boolean
  /** VIP 到期时间（毫秒时间戳；0 表示未知/未开通） */
  vipEndAt: number
}

export interface CloudHistoryItem {
  dramaId: string
  episodeSid: string
  episodeNo: number
  title: string
  coverUrl: string
  dramaType: string
  quality: string
  positionSec: number
  durationSec: number
  finished: boolean
  updatedAt: number
}
