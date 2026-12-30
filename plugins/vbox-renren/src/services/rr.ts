// SPDX-License-Identifier: GPL-3.0-only
// High-level Renren Video service layer: endpoint composition and normalization.
import { RenrenClient } from '../protocol/client'
import type {
  Account,
  Banner,
  Channel,
  CloudHistoryItem,
  CommentPage,
  Danmaku,
  Drama,
  DramaDetail,
  FilterQuery,
  FilterRow,
  FlowPage,
  HomePage,
  HotSearchItem,
  InfoFlow,
  Page,
  Playback,
  RankContainer,
  Season,
} from '../protocol/types'
import {
  arr,
  normalizeAccountData,
  normalizeCommentPage,
  normalizeDramaIntro,
  normalizeDramaListPage,
  normalizeDramaPage,
  normalizeDramaRecommend,
  normalizeDramaSecondary,
  normalizeFilterPanel,
  normalizeHistoryPage,
  normalizeHomePage,
  normalizeHotSearch,
  normalizeRankHome,
  normalizeRecommendFlow,
  normalizeResolvePlay,
  normalizeSearch,
  normalizeSuggest,
  obj,
  parseDanmakuJSON,
  str,
} from '../api/normalize'

export class RenrenService {
  readonly client: RenrenClient

  constructor(client: RenrenClient) {
    this.client = client
  }

  private now(): number {
    return Date.now()
  }

  async categories(): Promise<Channel[]> {
    const env = await this.client.api<unknown>('GET', '/m-station/app/category')
    return arr(env.data)
      .map((item) => {
        const c = obj(item) || {}
        const target = str(c.target)
        return {
          id: str(c.id),
          name: str(c.name),
          target,
          position: target || 'CHANNEL_INDEX',
        }
      })
      .filter((c) => c.name)
  }

  async homePage(position = 'CHANNEL_INDEX', pageNum = 1): Promise<HomePage> {
    const env = await this.client.api<unknown>('GET', '/m-station/app/page', {
      position: position || 'CHANNEL_INDEX',
      pageNum: String(Math.max(1, pageNum)),
      personalRecommend: '0',
    })
    return normalizeHomePage(env.data, pageNum)
  }

  async recommendFlow(flow: InfoFlow, position: number): Promise<FlowPage> {
    const query: Record<string, string> = {
      position: String(Math.max(0, position)),
      pageSize: '20',
      componentId: flow.componentId,
    }
    if (flow.playlet) query.componentType = 'PLAYLET_INFO_FLOW'
    else query.onlyDrama = 'true'
    const env = await this.client.api<unknown>('GET', '/m-station/group/recommend', query)
    return normalizeRecommendFlow(env.data, position)
  }

  async filterPanel(): Promise<FilterRow[]> {
    const env = await this.client.api<unknown>('GET', '/m-station/drama/get_drama_filter')
    return normalizeFilterPanel(env.data)
  }

  async filterSearch(q: FilterQuery = {}): Promise<Page<Drama>> {
    const page = Math.max(1, q.page || 1)
    const rows = Math.max(1, q.rows || 30)
    const env = await this.client.api<unknown>('POST', '/m-station/drama/drama_filter_search', undefined, {
      area: q.area || '',
      sort: q.sort || 'hot',
      year: q.year || '',
      dramaType: q.dramaType || '',
      plotType: q.plotType || '',
      contentLabel: q.contentLabel || '',
      page,
      rows,
    })
    return normalizeDramaListPage(
      env.data,
      page,
      rows,
      (raw) => arr(raw),
      () => undefined,
      (raw) => Number(env.recordsTotal || (Array.isArray(raw) ? raw.length : 0)),
    )
  }

  async rankHome(): Promise<RankContainer[]> {
    const env = await this.client.api<unknown>('GET', '/m-station/top/home')
    return normalizeRankHome(env.data)
  }

  async rankList(topId: string, pageNum = 1, pageSize = 20): Promise<Page<Drama>> {
    const page = Math.max(1, pageNum)
    const size = Math.max(1, pageSize)
    const env = await this.client.api<unknown>('GET', '/m-station/top/drama/list', {
      topId: String(topId),
      pageNum: String(page),
      pageSize: String(size),
    })
    return normalizeDramaListPage(
      env.data,
      page,
      size,
      (raw) => arr(obj(raw)?.content),
      (raw) => {
        const p = obj(raw) || {}
        if (p.isEnd !== undefined && p.isEnd !== null) return Boolean(p.isEnd)
        if (p.end !== undefined && p.end !== null) return Boolean(p.end)
        return undefined
      },
      (raw) => Number(obj(raw)?.total || 0),
    )
  }

  async hotSearch(): Promise<HotSearchItem[]> {
    const env = await this.client.api<unknown>('GET', '/m-station/top/hot/search')
    return normalizeHotSearch(env.data)
  }

  async search(keyword: string, searchAfter = '', size = 20): Promise<Page<Drama>> {
    const query: Record<string, string> = {
      keywords: keyword.trim(),
      size: String(size),
      order: 'match',
      isExecuteVipActivity: 'true',
    }
    if (searchAfter.trim()) query.search_after = searchAfter.trim()
    const env = await this.client.api<unknown>('GET', '/m-station/search/drama', query)
    return normalizeSearch(env.data, size, searchAfter)
  }

  async suggest(prefix: string): Promise<string[]> {
    if (!prefix.trim()) return []
    const env = await this.client.api<unknown>('GET', '/m-station/search/lenovo', {
      keywords: prefix.trim(),
    })
    return normalizeSuggest(env.data)
  }

  async dramaDetail(dramaId: string, quality = 'AI4K'): Promise<DramaDetail> {
    const env = await this.client.api<unknown>(
      'GET',
      '/m-station/drama/page',
      {
        dramaId,
        hsdrOpen: '0',
        isAgeLimit: '0',
        hevcOpen: this.client.allowHEVC ? '1' : '0',
        quality,
        tria4k: '0',
        ...(this.client.preferAliCDN ? { retryFlag: '3' } : {}),
      },
      undefined,
      { pacePlay: true },
    )
    return normalizeDramaPage(env.data, dramaId, this.now(), this.client.mediaHeaders())
  }

  async dramaIntro(dramaId: string): Promise<string> {
    const env = await this.client.api<unknown>('GET', '/m-station/drama/intro', { dramaId })
    return normalizeDramaIntro(env.data)
  }

  async dramaSecondary(dramaId: string): Promise<{ seasons: Season[]; favorite: boolean; likeCount: number }> {
    const env = await this.client.api<unknown>('GET', '/m-station/drama/secondary', { dramaId })
    const p = obj(env.data) || {}
    const status = str(p.favoriteStatus)
    const favorite = Boolean(p.favorite) || status.toUpperCase() === 'FAVORITE' || (status !== '' && status.toUpperCase() !== 'NONE')
    return {
      seasons: normalizeDramaSecondary(env.data),
      favorite,
      likeCount: Number(p.likeCount || 0),
    }
  }

  async dramaRecommend(dramaId: string): Promise<Drama[]> {
    const env = await this.client.api<unknown>('GET', '/m-station/drama/recommend', { dramaId })
    return normalizeDramaRecommend(env.data)
  }

  async resolvePlay(dramaId: string, episodeSid: string, quality = 'AI4K'): Promise<Playback> {
    const env = await this.client.api<unknown>(
      'GET',
      '/m-station/drama/play',
      {
        dramaId,
        episodeSid,
        quality,
        hsdrOpen: '0',
        hevcOpen: this.client.allowHEVC ? '1' : '0',
        tria4k: '0',
        ...(this.client.preferAliCDN ? { retryFlag: '3' } : {}),
      },
      undefined,
      { pacePlay: true },
    )
    return normalizeResolvePlay(env.data, dramaId, episodeSid, this.now(), this.client.mediaHeaders())
  }

  async comments(dramaId: string, page = 1, rows = 20, sortBy = 'likeCount'): Promise<CommentPage> {
    const env = await this.client.api<unknown>('GET', '/m-station/comment/list', {
      type: 'DRAMA',
      typeId: dramaId,
      page: String(Math.max(1, page)),
      rows: String(Math.max(1, rows)),
      sort: sortBy || 'likeCount',
    })
    return normalizeCommentPage(env.data, page, rows)
  }

  async commentReplies(commentId: string, page = 1, rows = 20): Promise<CommentPage> {
    const env = await this.client.api<unknown>('GET', '/m-station/comment/replies', {
      id: commentId,
      page: String(Math.max(1, page)),
      rows: String(Math.max(1, rows)),
    })
    return normalizeCommentPage(env.data, page, rows)
  }

  async danmaku(episodeSid: string, choiceOnly = false): Promise<Danmaku[]> {
    const text = await this.client.danmuRaw(episodeSid, choiceOnly)
    return parseDanmakuJSON(text)
  }

  /* ---------------- account ---------------- */

  /** Fetches the signed-in account profile; null means the token is no longer valid. */
  async profile(): Promise<Account | null> {
    const env = await this.client.api<unknown>('GET', '/m-station/user/profile')
    return normalizeAccountData(env.data)
  }

  async logout(): Promise<void> {
    await this.client.api('POST', '/m-station/user/logout')
  }

  async favorites(pageNum = 1, pageSize = 30): Promise<Page<Drama>> {
    const page = Math.max(1, pageNum)
    const rows = Math.max(1, pageSize)
    const env = await this.client.api<unknown>('GET', '/m-station/user/behavior/page', {
      order: 'DESC',
      page: String(page),
      rows: String(rows),
      sort: 'CreateTime',
    })
    return normalizeDramaListPage(
      env.data,
      page,
      rows,
      (raw) => {
        const payload = obj(raw) || {}
        const results = arr(payload.results)
        return results.length ? results : arr(payload.content)
      },
      (raw) => {
        const p = obj(raw) || {}
        if (p.isEnd !== undefined && p.isEnd !== null) return Boolean(p.isEnd)
        return undefined
      },
      (raw) => Number(obj(raw)?.total || 0) || Number(env.recordsTotal || 0),
    )
  }

  async setFavorite(dramaId: string, favorite: boolean): Promise<void> {
    const id = (dramaId || '').trim()
    if (!id) throw new Error('剧集 ID 为空')
    await this.client.api(favorite ? 'POST' : 'DELETE', favorite ? '/m-station/behavior/add' : '/m-station/behavior/delete', {
      seasonId: id,
    })
  }

  /** Fetches cloud watch history for the signed-in account. */
  async history(pageNum = 1, pageSize = 20): Promise<Page<CloudHistoryItem>> {
    const page = Math.max(1, pageNum)
    const size = Math.max(1, pageSize)
    const env = await this.client.api<unknown>('GET', '/user/history/list', {
      pageNum: String(page),
      pageSize: String(size),
    })
    return normalizeHistoryPage(env.data, page, size)
  }

  /** Uploads one watch progress record to `/user/history/save` (array payload). */
  async saveHistory(item: CloudHistoryItem): Promise<void> {
    const dramaId = (item.dramaId || '').trim()
    if (!dramaId) return
    const nowMs = item.updatedAt > 0 ? Math.floor(item.updatedAt) : this.now()
    const positionMs = Math.max(0, Math.floor(item.positionSec * 1000))
    const durationMs = Math.max(0, Math.floor(item.durationSec * 1000))
    const episodeNo = item.episodeNo > 0 ? Math.floor(item.episodeNo) : 1
    const finished = item.finished || (durationMs > 0 && durationMs - positionMs < 30_000)
    const entry: Record<string, unknown> = {
      title: (item.title || '').trim(),
      seasonId: dramaId,
      episodeId: (item.episodeSid || '').trim(),
      episode: episodeNo,
      coverUrl: (item.coverUrl || '').trim(),
      totalLen: durationMs,
      seekToPosition: positionMs,
      closeMovieTime: nowMs,
      quality: (item.quality || '').trim(),
      type: 1,
      localTime: nowMs,
      finish: finished,
      realPlayTime: positionMs,
      linkUrl: `/drama/${dramaId}?episodeNo=${episodeNo}`,
    }
    const dramaType = (item.dramaType || '').trim()
    if (dramaType) entry.dramaType = dramaType
    await this.client.api('POST', '/user/history/save', undefined, [entry])
  }
}

export type { Banner }
