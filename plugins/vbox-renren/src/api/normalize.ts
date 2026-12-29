// SPDX-License-Identifier: GPL-3.0-only
// Pure normalization for Renren Video Web PC JSON payloads.
import {
  WEB_REFERER,
  USER_AGENT,
  cleanStrings,
  decryptPlayURL,
  firstNonEmpty,
  flexBool,
  flexNumber,
  flexString,
  normalizeImageURL,
  stripHTML,
} from '../protocol/crypto'
import type {
  Banner,
  Comment,
  CommentPage,
  Danmaku,
  Drama,
  DramaDetail,
  Episode,
  FilterRow,
  FlowPage,
  HomePage,
  HotSearchItem,
  InfoFlow,
  Page,
  Playback,
  QualityOption,
  RankContainer,
  Season,
  Section,
  Trailer,
} from '../protocol/types'

export type Raw = Record<string, unknown>

export function obj(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : flexString(value)
}

export function num(value: unknown): number {
  return flexNumber(value)
}

export function bool(value: unknown): boolean {
  return flexBool(value)
}

export function dramaTypeLabel(type: string): string {
  switch ((type || '').trim().toUpperCase()) {
    case 'TV':
      return '电视剧'
    case 'MOVIE':
      return '电影'
    case 'PLAYLET':
      return '短剧'
    case 'COMIC':
      return '动漫'
    case 'VARIETY':
      return '综艺'
    case 'DOCUMENTARY':
      return '纪录片'
    default:
      return type
  }
}

function classifyToDramaType(classify: string): string {
  switch ((classify || '').trim()) {
    case '电视剧':
      return 'TV'
    case '电影':
      return 'MOVIE'
    case '短剧':
      return 'PLAYLET'
    case '动漫':
      return 'COMIC'
    case '综艺':
      return 'VARIETY'
    case '纪录片':
      return 'DOCUMENTARY'
    default:
      return (classify || '').trim()
  }
}

function filterTypeLabel(type: string): string {
  switch (type) {
    case 'dramaType':
      return '类型'
    case 'area':
      return '地区'
    case 'plotType':
      return '剧情'
    case 'year':
      return '年代'
    case 'sort':
      return '排序'
    case 'contentLabel':
      return '标签'
    default:
      return type
  }
}

export function normalizeDrama(raw: unknown): Drama {
  const r = obj(raw) || {}
  const plotTypeList = cleanStrings(r.plotTypeList)
  const tags = cleanStrings(
    arr(r.specialTagList).length
      ? r.specialTagList
      : arr(r.specialLabelList).length
        ? r.specialLabelList
        : arr(r.specificTagList).length
          ? r.specificTagList
          : r.normalTagList,
  )
  const episodeTotal = num(r.episodeTotal) || num(r.episodeCount)
  return {
    id: firstNonEmpty(str(r.dramaId), str(r.id)),
    title: stripHTML(str(r.title)),
    enName: str(r.enName),
    subtitle: stripHTML(firstNonEmpty(str(r.subtitle), str(r.subTitle), str(r.shortDesc))),
    coverUrl: normalizeImageURL(
      firstNonEmpty(str(r.coverUrl), str(r.cover), str(r.verticalUrl), str(r.cover3Url)),
    ),
    dramaType: str(r.dramaType),
    area: str(r.area),
    year: str(r.year),
    score: str(r.score),
    statusText: str(r.playStatus),
    serialStatus: str(r.serialStatus),
    plotType: str(r.plotType) || plotTypeList.join('/'),
    feeMode: str(r.feeMode),
    cornerMark: str(r.cornerMark),
    brief: stripHTML(firstNonEmpty(str(r.brief), str(r.description))),
    actors: str(r.actor),
    director: str(r.director),
    episodeTotal,
    tags,
  }
}

function isAllDigits(s: string): boolean {
  return /^\d+$/.test(s)
}

function extractBannerDramaID(dramaId: string, targetUrl: string, redirectUrl: string, type: string): string {
  if (dramaId) return dramaId
  if (targetUrl && isAllDigits(targetUrl)) return targetUrl
  if (redirectUrl) {
    try {
      const u = new URL(redirectUrl)
      return firstNonEmpty(u.searchParams.get('seasonId') || '', u.searchParams.get('dramaId') || '')
    } catch {
      // ignore malformed redirect
    }
  }
  if (type.toLowerCase() === 'season' && targetUrl) return targetUrl
  return ''
}

export function normalizeHomePage(data: unknown, pageNum = 1): HomePage {
  const payload = obj(data) || {}
  const banners: Banner[] = []
  for (const item of arr(payload.bannerTop)) {
    const b = obj(item) || {}
    const dramaId = extractBannerDramaID(
      str(b.dramaId),
      str(b.targetUrl),
      str(b.redirectUrl),
      str(b.type),
    )
    const title = firstNonEmpty(str(b.name), str(b.filmTitle), str(b.title))
    const subtitle =
      str(b.title) && str(b.title) !== title ? str(b.title) : str(b.filmSubtitle)
    const coverUrl = normalizeImageURL(
      firstNonEmpty(str(b.webImgUrl), str(b.imgUrl), str(b.cover), str(b.mobileImgUrl)),
    )
    if (!title && !coverUrl) continue
    banners.push({
      id: str(b.id),
      dramaId,
      title,
      subtitle,
      coverUrl,
    })
  }

  let flow: InfoFlow | null = null
  const sections: Section[] = []
  for (const item of arr(payload.sections)) {
    const s = obj(item) || {}
    const sectionType = str(s.sectionType)
    if (sectionType === 'INFO_FLOW' || sectionType === 'PLAYLET_INFO_FLOW') {
      flow = {
        componentId: str(s.id),
        name: str(s.name),
        playlet: sectionType === 'PLAYLET_INFO_FLOW',
      }
      continue
    }
    const seen = new Set<string>()
    const items: Drama[] = []
    const add = (raw: unknown): void => {
      const d = normalizeDrama(raw)
      if (!d.id || !d.title || seen.has(d.id)) return
      seen.add(d.id)
      items.push(d)
    }
    for (const content of arr(s.sectionContents)) {
      const nested = obj(content)
      if (nested && arr(nested.series).length > 0) {
        for (const d of arr(nested.series)) add(d)
        continue
      }
      add(content)
    }
    for (const content of [...arr(s.content), ...arr(s.dramaList)]) add(content)
    if (items.length) {
      sections.push({ id: str(s.id), name: str(s.name), items })
    }
  }
  return {
    banners,
    sections,
    flow,
    page: pageNum,
    hasMore: !bool(payload.isEnd) && sections.length > 0,
  }
}

export function normalizeRecommendFlow(data: unknown, position: number, pageSize = 20): FlowPage {
  const payload = obj(data) || {}
  const items: Drama[] = []
  for (const item of arr(payload.content)) {
    const it = obj(item) || {}
    const recType = str(it.recommendType)
    if (recType && recType !== 'DRAMA') continue
    const d = normalizeDrama(it.recommendContent)
    if (d.id && d.title) items.push(d)
  }
  const next = payload.nextPosition !== undefined && payload.nextPosition !== null
    ? num(payload.nextPosition)
    : position + pageSize
  const hasMoreRaw = payload.hasMore === undefined || payload.hasMore === null
    ? true
    : bool(payload.hasMore)
  return {
    items,
    next,
    hasMore: items.length > 0 && !bool(payload.end) && hasMoreRaw && next > position,
  }
}

export function normalizeFilterPanel(data: unknown): FilterRow[] {
  return arr(data)
    .map((item) => {
      const row = obj(item) || {}
      const type = str(row.filterType)
      const options = arr(row.dramaFilterItemList)
        .map((opt) => {
          const o = obj(opt) || {}
          return { name: str(o.displayName), value: str(o.value) }
        })
        .filter((o) => o.name)
      return { type, name: filterTypeLabel(type), options }
    })
    .filter((row) => row.type)
}

export function normalizeRankHome(data: unknown): RankContainer[] {
  const payload = obj(data) || {}
  return arr(payload.containerList)
    .map((item) => {
      const ct = obj(item) || {}
      const boards = arr(ct.topList)
        .map((b) => {
          const board = obj(b) || {}
          return {
            id: str(board.id),
            name: str(board.name),
            type: str(board.type),
            rules: str(board.showRules),
          }
        })
        .filter((b) => b.id)
      return { id: str(ct.id), name: str(ct.name), boards }
    })
    .filter((ct) => ct.id)
}

export function normalizeDramaPage(
  data: unknown,
  fallbackId: string,
  nowMs: number,
  mediaHeaders: Record<string, string>,
): DramaDetail {
  const payload = obj(data) || {}
  const drama = normalizeDrama(payload.dramaInfo)
  if (!drama.id) drama.id = fallbackId
  const authority = obj(payload.authorityInfo) || {}

  const episodes: Episode[] = arr(payload.episodeList).map((item, index) => {
    const ep = obj(item) || {}
    const sid = firstNonEmpty(str(ep.sid), str(ep.id))
    return {
      id: firstNonEmpty(str(ep.id), sid),
      sid,
      episodeNo: num(ep.episodeNo) || index + 1,
      title: str(ep.title),
      text: str(ep.text),
      feeMode: str(ep.feeMode),
    }
  })

  const newSign = firstNonEmpty(
    str(payload.newSign),
    str(obj(payload.watchInfo)?.newSign),
  )
  const trailers: Trailer[] = arr(payload.trailerList).map((item) => {
    const tr = obj(item) || {}
    let url = firstNonEmpty(str(tr.url), str(tr.playUrl), str(tr.videoPlayLink))
    if (url && !/^https?:\/\//i.test(url) && newSign) {
      try {
        url = decryptPlayURL(url, newSign)
      } catch {
        // keep raw value; UI will ignore invalid trailers
      }
    }
    return {
      id: str(tr.id),
      title: firstNonEmpty(str(tr.title), str(tr.name)),
      url,
      coverUrl: normalizeImageURL(firstNonEmpty(str(tr.coverUrl), str(tr.cover), str(tr.imgUrl))),
      durationSec: num(tr.duration),
    }
  })

  const watchInfo = obj(payload.watchInfo)
  const rawQualities = arr(watchInfo && arr(watchInfo.sortedItems).length ? watchInfo.sortedItems : payload.sortedItems)
  const qualities = toQualityOptions(rawQualities)
  const m3u8 = obj(watchInfo?.m3u8) || {}
  const fiveMinute = obj(payload.fiveMinutePlayInfo)
  let rawPlayUrl = str(m3u8.url)
  let fiveMinutePreview = false
  // Guest sessions on non-PLAYLET dramas play the 5-minute preview URL.
  if (drama.dramaType.toUpperCase() !== 'PLAYLET' && fiveMinute) {
    const previewUrl = str(fiveMinute.fiveMinutePlayUrl)
    if (previewUrl) {
      fiveMinutePreview = true
      rawPlayUrl = previewUrl
      if (str(fiveMinute.currentQuality)) m3u8.currentQuality = str(fiveMinute.currentQuality)
      if (num(fiveMinute.startingLength)) m3u8.startingLength = num(fiveMinute.startingLength)
      if (num(fiveMinute.duration)) m3u8.mainDuration = num(fiveMinute.duration)
    }
  }

  const initialPlay = rawPlayUrl
    ? buildPlayback(
        fallbackId,
        firstNonEmpty(str(m3u8.episodeSid), episodes[0]?.sid || ''),
        rawPlayUrl,
        newSign,
        firstNonEmpty(str(m3u8.currentQuality), str(fiveMinute?.currentQuality)),
        num(m3u8.mainDuration) || num(fiveMinute?.duration),
        num(m3u8.startingLength) || num(fiveMinute?.startingLength),
        num(m3u8.openingLength),
        num(m3u8.aspectRatio),
        qualities,
        mediaHeaders,
        nowMs,
        fiveMinutePreview,
        num(authority.playRestricted),
      )
    : null

  return {
    drama,
    intro: '',
    episodes,
    seasons: [],
    trailers,
    initialPlay,
    authorityRestricted: num(authority.playRestricted),
    commentRestricted: bool(authority.commentRestricted),
  }
}

export function toQualityOptions(raw: unknown[]): QualityOption[] {
  const out: QualityOption[] = []
  for (const item of raw) {
    const q = obj(item) || {}
    const code = str(q.qualityCode)
    if (!code) continue
    out.push({
      code,
      label: str(q.qualityDescription),
      canPlay: bool(q.canPlay),
      canShowLogin: bool(q.canShowLogin),
      canShowVip: bool(q.canShowVip),
      initial: bool(q.initialQuality),
    })
  }
  return out
}

export function qualityDescFor(code: string, opts: QualityOption[]): string {
  const found = opts.find((o) => o.code.toLowerCase() === (code || '').toLowerCase() && o.label)
  if (found) return found.label
  switch ((code || '').toUpperCase()) {
    case 'AI4K':
    case 'UHD4K':
      return 'AI 4K'
    case 'AI_OD':
    case 'OD':
      return '原画'
    case 'HD':
      return '高清'
    case 'SD':
      return '标清'
    default:
      return code
  }
}

function extractURLExpiry(rawUrl: string, nowMs: number): number {
  try {
    const authKey = new URL(rawUrl).searchParams.get('auth_key') || ''
    const first = authKey.split('-')[0]
    const sec = Number(first)
    if (sec > 0) return sec * 1000
  } catch {
    // ignore
  }
  return nowMs + 3 * 60 * 60 * 1000
}

function buildPlayback(
  dramaId: string,
  episodeSid: string,
  rawUrl: string,
  newSign: string,
  quality: string,
  durationSec: number,
  startingLength: number,
  openingLength: number,
  aspectRatio: number,
  qualities: QualityOption[],
  headers: Record<string, string>,
  nowMs: number,
  fiveMinutePreview: boolean,
  playRestricted: number,
): Playback {
  const url = decryptPlayURL(rawUrl, newSign)
  return {
    dramaId,
    episodeSid,
    quality,
    qualityDesc: qualityDescFor(quality, qualities),
    url,
    durationSec,
    startingLengthSec: startingLength / 1000,
    openingLengthSec: openingLength / 1000,
    aspectRatio,
    headers,
    qualities,
    fiveMinutePreview,
    playRestricted,
    expiresAt: extractURLExpiry(url, nowMs),
  }
}

export function normalizeResolvePlay(
  data: unknown,
  dramaId: string,
  episodeSid: string,
  nowMs: number,
  mediaHeaders: Record<string, string>,
): Playback {
  const payload = obj(data) || {}
  const qualities = toQualityOptions(arr(payload.sortedItems))
  const m3u8 = obj(payload.m3u8) || {}
  const rawUrl = str(m3u8.url)
  if (!rawUrl) {
    throw new Error('rr: 当前清晰度不可用或需要登录/会员')
  }
  return buildPlayback(
    dramaId,
    firstNonEmpty(str(m3u8.episodeSid), episodeSid),
    rawUrl,
    str(payload.newSign),
    str(m3u8.currentQuality),
    num(m3u8.mainDuration),
    num(m3u8.startingLength),
    num(m3u8.openingLength),
    num(m3u8.aspectRatio),
    qualities,
    mediaHeaders,
    nowMs,
    false,
    0,
  )
}

export function normalizeDramaIntro(data: unknown): string {
  const p = obj(data)
  if (!p) return ''
  return stripHTML(str(p.intro))
}

export function normalizeDramaSecondary(data: unknown): Season[] {
  const p = obj(data) || {}
  const out: Season[] = []
  for (const item of arr(p.dramaSeriesList)) {
    const s = obj(item) || {}
    const dramaId = str(s.dramaId)
    if (!dramaId) continue
    out.push({
      dramaId,
      label: str(s.seriesName),
      title: str(s.name),
      coverUrl: normalizeImageURL(firstNonEmpty(str(s.coverUrl), str(s.cover))),
      dramaType: str(s.dramaType),
    })
  }
  return out
}

export function normalizeDramaRecommend(data: unknown): Drama[] {
  const p = obj(data) || {}
  const list = arr(p.content)
  const seen = new Set<string>()
  const out: Drama[] = []
  for (const item of list) {
    const d = normalizeDrama(item)
    if (d.id && !seen.has(d.id)) {
      seen.add(d.id)
      out.push(d)
    }
  }
  return out
}

export function normalizeDramaListPage(
  data: unknown,
  page: number,
  rows: number,
  extractItems: (raw: unknown) => unknown[],
  extractEnd: (raw: unknown) => boolean | undefined,
  extractTotal: (raw: unknown) => number,
): Page<Drama> {
  const items = extractItems(data)
    .map((raw) => normalizeDrama(raw))
    .filter((d) => d.id)
  const total = extractTotal(data)
  const end = extractEnd(data)
  const hasMore = end !== undefined ? !end && items.length > 0 : items.length >= rows && (total === 0 || page * rows < total)
  return { items, page, total, hasMore }
}

export function normalizeHotSearch(data: unknown): HotSearchItem[] {
  const payload = obj(data) || {}
  return arr(payload.content)
    .map((item) => {
      const it = obj(item) || {}
      return {
        dramaId: str(it.dramaId),
        title: stripHTML(str(it.title)),
        coverUrl: normalizeImageURL(firstNonEmpty(str(it.cover), str(it.coverUrl))),
        score: str(it.score),
        cornerMark: str(it.cornerMark),
        year: str(it.year),
        tags: cleanStrings(it.specialTagList),
        heat: str(it.sortValue),
      }
    })
    .filter((it) => it.dramaId || it.title)
}

export function normalizeSearch(data: unknown, size: number, previousCursor = ''): Page<Drama> {
  const payload = obj(data) || {}
  const items: Drama[] = []
  let nextCursor = ''
  for (const item of arr(payload.searchDramaList)) {
    const it = obj(item) || {}
    const id = firstNonEmpty(str(it.id), str(it.dramaId))
    if (!id) continue
    const cur = str(it.search_after)
    if (cur) nextCursor = cur
    const dt = str(it.dramaType) || classifyToDramaType(str(it.classify))
    const tags = cleanStrings(arr(it.tag_special).map((t) => obj(t)?.name))
    items.push({
      ...normalizeDrama(it),
      id,
      title: stripHTML(str(it.title)),
      subtitle: stripHTML(str(it.subtitle)),
      coverUrl: normalizeImageURL(firstNonEmpty(str(it.cover), str(it.cover3))),
      dramaType: dt,
      plotType: str(it.cat),
      brief: stripHTML(str(it.brief)),
      actors: str(it.actor),
      director: str(it.director),
      tags,
    })
  }
  return {
    items,
    page: 1,
    total: 0,
    hasMore: items.length >= size && !!nextCursor && nextCursor !== previousCursor,
    nextCursor,
  }
}

export function normalizeSuggest(data: unknown): string[] {
  const payload = obj(data) || {}
  return arr(payload.searchTips)
    .map((item) => stripHTML(str(obj(item)?.title)))
    .filter((title) => title.length > 0)
}

function normalizeComment(raw: unknown): Comment {
  const r = obj(raw) || {}
  const author = obj(r.author)
  const createdSeconds = num(r.createTime)
  return {
    id: str(r.id),
    authorId: firstNonEmpty(str(author?.id), str(r.authorId)),
    author: firstNonEmpty(str(author?.nickName), str(r.authorName)),
    avatar: normalizeImageURL(str(author?.headImgUrl)),
    content: str(r.content),
    createdAt: createdSeconds >= 1e12 ? createdSeconds : createdSeconds * 1000,
    likes: num(r.likeCount),
    replyCount: num(r.replyCount),
    liked: bool(r.liked),
    replies: arr(r.replies).map((sub) => normalizeComment(sub)),
  }
}

export function normalizeCommentPage(data: unknown, page: number, rows: number): CommentPage {
  const payload = obj(data) || {}
  const items = arr(payload.content)
    .map((item) => normalizeComment(item))
    .filter((c) => c.id || c.content)
  const total = num(payload.total)
  const end = payload.isEnd !== undefined && payload.isEnd !== null
    ? bool(payload.isEnd)
    : payload.end !== undefined && payload.end !== null
      ? bool(payload.end)
      : undefined
  return {
    items,
    page,
    total,
    hasMore: end !== undefined ? !end && items.length > 0 : items.length >= rows,
  }
}

export function parseDanmakuJSON(text: string): Danmaku[] {
  const trimmed = (text || '').trim()
  if (!trimmed || trimmed === 'null' || /Document not found/i.test(trimmed)) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: Danmaku[] = []
  for (const raw of parsed) {
    const item = obj(raw) || {}
    const content = str(item.d)
    if (!content) continue
    const attrs = parseDanmuAttrs(str(item.p))
    out.push({ ...attrs, text: content })
  }
  return out.sort((a, b) => a.offsetMs - b.offsetMs)
}

export function parseDanmuAttrs(p: string): Danmaku {
  const parts = p.split(',')
  const sec = Number(parts[0])
  const mode = Number(parts[1])
  const fontSize = Number(parts[2])
  return {
    id: str(parts[7]),
    offsetMs: Number.isFinite(sec) && sec >= 0 ? Math.round(sec * 1000) : 0,
    mode: Number.isFinite(mode) && mode > 0 ? mode : 1,
    fontSize: Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 25,
    color: parseDanmuColor(parts[3] || ''),
    text: '',
    authorId: str(parts[6]),
    likes: Number.isFinite(Number(parts[10])) ? Math.max(0, Number(parts[10])) : 0,
  }
}

export function parseDanmuColor(s: string): number {
  const raw = s.trim()
  if (!raw) return 0xffffff
  if (raw.startsWith('#')) {
    let hex = raw.slice(1)
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
    const v = Number.parseInt(hex, 16)
    return Number.isFinite(v) ? v : 0xffffff
  }
  const v = Number(raw)
  return Number.isFinite(v) ? v : 0xffffff
}

export const MEDIA_REFERER = WEB_REFERER
export const MEDIA_USER_AGENT = USER_AGENT
