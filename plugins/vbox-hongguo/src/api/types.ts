// SPDX-License-Identifier: GPL-3.0-only
// Normalized API models shared by the Hongguo app plugin pages and tests.
// These types are intentionally independent from raw upstream JSON field names.

export type FeedTab = '16' | '39' | '36' | 'ai'

export type ApiMethod = 'GET' | 'POST'

/** A declarative request description consumed by vbox.net.request. */
export interface ApiRequestSpec {
  method: ApiMethod
  url: string
  headers?: Record<string, string>
  /** JSON (or raw) string body for POST requests. */
  body?: string
  /** Compress the request body with gzip and set Content-Encoding. */
  bodyGzip?: boolean
}

export interface SeriesSummary {
  id: string
  title: string
  cover: string
  description: string
  episodeCount: number
  badge: string
  tags: string[]
}

export interface FeedCard extends SeriesSummary {
  firstEpisodeVid: string
  recommendInfo: string
  contentType: number
  showType: number
  groupId: string
  filterInfo: string
}

export interface FeedFlow {
  cellId: string
  planId: string
  versionTag: string
}

export interface FeedCursor {
  sessionId: string
  offset: number
  flow: FeedFlow | null
  filterIds: string[]
  recentImprGids: string[]
  sessionUuid: string
  unsigned: boolean
}

export interface FeedPage {
  items: FeedCard[]
  sessionId: string
  served: number
  flow: FeedFlow | null
  filterIds: string[]
  hasMore: boolean
  nextOffset: number | null
}

export interface SearchItem extends SeriesSummary {
  score: string
  playCount: number
  hot: string
  copyright: string
  vid: string
  duration: number
  horizCover: string
}

export interface SearchCursor {
  offset: number
  passback: string
  searchId: string
}

export type SearchContentKind = 'short' | 'comic'

export interface SearchPage {
  items: SearchItem[]
  nextOffset: number
  passback: string
  searchId: string
  hasMore: boolean
}

export interface DiscoveryOption {
  id: string
  label: string
}

export interface DiscoveryGroup {
  type: string
  label: string
  options: DiscoveryOption[]
}

export interface DiscoveryItem extends SeriesSummary {
  vid: string
  score: string
  playCount: number
}

export interface DiscoveryCursor {
  offset: number
  sessionId: string
  page: number
}

export interface DiscoveryPage {
  items: DiscoveryItem[]
  groups: DiscoveryGroup[]
  next: DiscoveryCursor | null
}

export type RankBoardKey = 'all' | 'real' | 'comic' | 'ai' | 'subscribe'

export interface RankItem extends SeriesSummary {
  rank: number
  heat: string
  score: string
  favorite: string
  like: string
  topics: string[]
  statusTags: string[]
  reservationOnly: boolean
  expectedPublishText: string
  subscribeText: string
}

export interface RankPage {
  board: RankBoardKey
  items: RankItem[]
  page: number
  totalPages: number
  updatedText: string
  hasMore: boolean
}

export type ActorRankBoardKey = 'drama_stars' | 'starlight'

export interface ActorRankItem {
  id: string
  name: string
  avatar: string
  rank: number
  heat: string
  description: string
}

export interface ActorRankCursor {
  offset: number
  sessionId: string
}

export interface ActorRankPage {
  board: ActorRankBoardKey
  items: ActorRankItem[]
  next: ActorRankCursor | null
}

export interface SeriesReviewItem {
  id: string
  author: string
  authorId?: string
  avatarUrl?: string
  text: string
  /** Server timestamp in seconds; 0 when absent. */
  createdAt: number
  likes: number
  replyCount: number
  liked: boolean
  score: number
}

export interface SeriesReviewPage {
  items: SeriesReviewItem[]
  total: number | null
  averageScore: number
  bookName: string
  nextOffset: number
  hasMore: boolean
}

export interface RelatedWorkItem extends SeriesSummary {
  upcoming: boolean
  season: string
  seasonNumber: number
}

export interface HotSearchTopic {
  id: string
  title: string
  query: string
  heat: string
}

export interface HotSearchItem {
  position: number
  seriesId: string
  title: string
  coverUrl: string
  episodeCount: number
  contentType: number
  searchScore: string
  heat: string
  tag: string
}

export interface HotSearchBoard {
  name: string
  items: HotSearchItem[]
  topics: HotSearchTopic[]
}

export interface HotSearchData {
  guesses: HotSearchItem[]
  boards: HotSearchBoard[]
}

export interface NewReleaseItem {
  seriesId: string
  title: string
  description: string
  coverUrl: string
  episodeCount: number
  online: boolean
  publishAt: number
  categories: string[]
  heat: string
  note: string
}

export interface NewReleaseCursor {
  offset: number
  sessionId: string
  date: string
}

export interface NewReleasePage {
  date: string
  dates: string[]
  currentDate: string
  items: NewReleaseItem[]
  next: NewReleaseCursor | null
}

export interface PersonProfile {
  userId: string
  name: string
  description: string
  avatarUrl: string
  tags: string[]
  labels: string[]
  followers: number
  likes: number
}

export interface PersonWork {
  seriesId: string
  title: string
  description: string
  coverUrl: string
  episodeCount: number
  tags: string[]
  heat: number
  plays: number
}

export interface PersonWorksCursor {
  cursor: string
  tab: number
  sub: number
}

export interface PersonWorksPage {
  items: PersonWork[]
  hasMore: boolean
  next: PersonWorksCursor | null
}

export interface CloudReservation {
  /** seriesId when playable, or `reservation:<itemId>` for an unpublished flat item. */
  key: string
  seriesId: string
  title: string
  cover: string
  description: string
  online: boolean
  publishAt: number
  publishText: string
  itemId: string
  itemType: number | null
  episodeCount: number
}

export interface SeriesReviewReply {
  id: string
  author: string
  authorId?: string
  text: string
  createdAt: number
  likes: number
  replyTo?: string
}

export interface Episode {
  vid: string
  /** 1-based episode index reported by the server. */
  index: number
  title: string
  /** Optional per-episode synopsis; UI falls back to the series description. */
  description?: string
  duration: number
  cover: string
  commentCount: number
  diggCount: number
}

export interface Celebrity {
  name: string
  role: string
  avatar: string
  intro: string
}

export interface VideoDetail {
  series: SeriesSummary
  status: string
  playCount: number
  followedCount: number
  createTime: number
  copyright: string
  episodes: Episode[]
  celebrities: Celebrity[]
  categories: string[]
}

export interface WebsiteProfile {
  nickname: string
  avatarUrl: string
}

export interface UserProfile {
  id: string
  nickname: string
  avatarUrl: string
}

export interface UserStats {
  follows: number | null
  fans: number | null
  likes: number | null
  signature: string
}

export interface HistoryEntry {
  seriesId: string
  seriesTitle: string
  cover: string
  episodeId: string
  /** 0-based episode index. */
  episodeIndex: number
  episodeCount: number
  positionMs: number
  durationMs: number
  updatedAt: number
}

export interface FavoriteItem extends SeriesSummary {
  collectedAt: number
}

export interface LikeItem extends SeriesSummary {
  likedAt: number
}

export interface LikePage {
  items: LikeItem[]
  hasMore: boolean
  nextOffset: number
}

export interface CommentItem {
  id: string
  author: string
  authorId?: string
  avatarUrl: string
  text: string
  createdAt: number | null
  likes: number
}

export interface CommentPage {
  comments: CommentItem[]
  nextCursor: string | null
}

export interface DanmakuItem {
  id: string
  offsetMs: number
  text: string
  diggCount: number
}

export interface DanmakuPage {
  items: DanmakuItem[]
  nextStartMs: number
  cursor: string
  hasMore: boolean
}

export interface SeriesLikeInput {
  seriesId: string
  videoId?: string
  liked: boolean
}

export interface PublishReplyTarget {
  commentId?: string
  replyId?: string
  userId?: string
}

export interface PublishInput {
  kind: 'comments' | 'danmaku' | 'replies' | 'danmaku-replies'
  seriesId: string
  videoId: string
  text: string
  offsetMs?: number
  durationMs?: number
  replyTarget?: PublishReplyTarget
}

export interface CommentLikeInput {
  kind?: 'comments' | 'danmaku'
  commentId: string
  videoId?: string
  liked: boolean
}

export interface CommentDeleteInput {
  kind?: 'comments' | 'replies' | 'danmaku'
  commentId: string
}

export interface FollowUserInput {
  userId: string
  following: boolean
}

export interface ProgressUploadEntry {
  seriesId: string
  episodeId: string
  /** 0-based episode index; uploaded as `vid_index + 1`. */
  episodeIndex: number
  episodeCount: number
  positionMs: number
  durationMs: number
  updatedAtMs: number
}
