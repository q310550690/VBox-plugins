// SPDX-License-Identifier: GPL-3.0-only
// Offline tests for Renren account normalization, signed account APIs, token
// header propagation and the host `vbox.auth` token-login session flow.
import assert from 'node:assert/strict'
import { nodeHostCrypto } from './node-host-crypto.ts'
import { Buffer } from '../src/protocol/crypto.ts'
import { setHostCrypto } from '../src/protocol/host-crypto.ts'
import { RenrenClient, RRAPIError } from '../src/protocol/client.ts'
import { RenrenService } from '../src/services/rr.ts'
import {
  currentAccount,
  initAuth,
  isAuthError,
  isLoggedIn,
  loginWithHost,
  logout,
  refreshProfile,
} from '../src/services/auth.ts'
import type { HttpFn, HttpResult } from '../src/protocol/types.ts'
import { normalizeAccountData, normalizeHistoryPage } from '../src/api/normalize.ts'

setHostCrypto(nodeHostCrypto)

function jsonResult(body: unknown): HttpResult {
  return {
    status: 200,
    headers: {},
    data: Buffer.from(JSON.stringify(body), 'utf8'),
  }
}

// 1. account / cloud history payload normalization
{
  const nested = normalizeAccountData({
    token: 'tok-1',
    user: {
      id: '12345678901234567890',
      nickName: ' 星海旅人 ',
      headImgUrl: 'http://img.bwcgee.cn/avatar.jpg',
      mobile: '13800001234',
      level: '7',
      vipMedal: { isExpired: false, endTime: '1735689600000' },
    },
  })
  assert.deepEqual(nested, {
    id: '12345678901234567890',
    nickname: '星海旅人',
    avatar: 'https://img.bwcgee.cn/avatar.jpg',
    mobile: '13800001234',
    level: 7,
    isVip: true,
    vipEndAt: 1735689600000,
  })

  const flat = normalizeAccountData({
    id: 'u2',
    nickName: '普通用户',
    vipMedal: { isExpired: true, endTime: '0' },
  })
  assert.equal(flat?.isVip, false)
  assert.equal(flat?.vipEndAt, 0)
  assert.equal(normalizeAccountData(null), null)
  assert.equal(normalizeAccountData({}), null)

  const history = normalizeHistoryPage(
    {
      content: [
        {
          seasonId: 'd1',
          episodeSid: 'ep-2',
          episode: 2,
          title: '<b>云端剧集</b>',
          verticalCoverUrl: 'http://img.bwcgee.cn/poster.jpg',
          quality: 'HD',
          seekToPosition: 125000,
          totalLen: 3600,
          finish: false,
          localTime: 1700000000000,
        },
      ],
      total: 1,
      isEnd: true,
    },
    1,
    20,
  )
  assert.equal(history.items.length, 1)
  assert.equal(history.items[0].dramaId, 'd1')
  assert.equal(history.items[0].episodeSid, 'ep-2')
  assert.equal(history.items[0].episodeNo, 2)
  assert.equal(history.items[0].title, '云端剧集')
  assert.equal(history.items[0].coverUrl, 'https://img.bwcgee.cn/poster.jpg')
  assert.equal(history.items[0].positionSec, 125)
  assert.equal(history.items[0].durationSec, 3600)
  assert.equal(history.items[0].updatedAt, 1700000000000)
  assert.equal(history.hasMore, false)
}

// 2. signed account endpoints + token header propagation
{
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body: string }> = []
  const http: HttpFn = async (method, url, headers, body) => {
    calls.push({
      method,
      url,
      headers,
      body: body ? Buffer.from(body).toString('utf8') : '',
    })
    if (url.includes('/m-station/user/profile')) {
      return jsonResult({
        code: '0000',
        data: {
          user: { id: 'u9', nickName: '资料用户', level: 3 },
          vipMedal: { isExpired: false, endTime: '1735689600000' },
        },
      })
    }
    if (url.includes('/m-station/user/logout')) {
      return jsonResult({ code: '0000', data: true })
    }
    if (url.includes('/m-station/user/behavior/page')) {
      return jsonResult({
        code: '0000',
        recordsTotal: 2,
        data: { results: [{ dramaId: 'fav-1', title: '收藏剧' }], total: 2, isEnd: false },
      })
    }
    if (url.includes('/m-station/behavior/add') || url.includes('/m-station/behavior/delete')) {
      return jsonResult({ code: '0000', data: true })
    }
    if (url.includes('/user/history/list')) {
      return jsonResult({
        code: '0000',
        data: {
          content: [{ seasonId: 'd2', title: '历史剧', episodeSid: 's1', episodeNo: 1 }],
          total: 1,
          isEnd: true,
        },
      })
    }
    if (url.includes('/user/history/save')) {
      return jsonResult({ code: '0000', data: true })
    }
    return jsonResult({ code: '0000', data: null })
  }
  const client = new RenrenClient(http, { deviceId: 'DEVICE-A' })
  const service = new RenrenService(client)

  client.setToken('TOKEN-LOGIN')
  client.setDeviceId('DEVICE-B')
  const profile = await service.profile()
  assert.equal(profile?.nickname, '资料用户')
  assert.equal(profile?.isVip, true)
  const profileCall = calls.find((c) => c.url.includes('/m-station/user/profile'))
  assert.equal(profileCall?.headers.token, 'TOKEN-LOGIN')
  assert.equal(profileCall?.headers.aliId, 'DEVICE-B')

  await service.logout()
  const logoutCall = calls.find((c) => c.url.includes('/m-station/user/logout'))
  assert.equal(logoutCall?.method, 'POST')
  assert.equal(logoutCall?.headers.token, 'TOKEN-LOGIN')

  const favorites = await service.favorites(1, 30)
  assert.equal(favorites.items[0].id, 'fav-1')
  assert.equal(favorites.total, 2)
  assert.equal(favorites.hasMore, true)

  await service.setFavorite('fav-1', true)
  await service.setFavorite('fav-1', false)
  const addCall = calls.find((c) => c.url.includes('/m-station/behavior/add'))
  const delCall = calls.find((c) => c.url.includes('/m-station/behavior/delete'))
  assert.equal(addCall?.method, 'POST')
  assert.equal(delCall?.method, 'DELETE')
  assert.equal(addCall?.url.includes('seasonId=fav-1'), true)
  assert.equal(delCall?.url.includes('seasonId=fav-1'), true)

  const history = await service.history(1, 20)
  assert.equal(history.items[0].dramaId, 'd2')
  await service.saveHistory({
    dramaId: 'd2',
    episodeSid: 's2',
    episodeNo: 2,
    title: '历史剧',
    coverUrl: 'https://img.bwcgee.cn/a.jpg',
    dramaType: 'TV',
    quality: 'HD',
    positionSec: 100,
    durationSec: 110,
    finished: false,
    updatedAt: 1700000000000,
  })
  const saveCall = calls.find((c) => c.url.includes('/user/history/save'))
  assert.equal(saveCall?.method, 'POST')
  const savedBody = JSON.parse(saveCall?.body || '[]')
  assert.equal(Array.isArray(savedBody), true)
  assert.equal(savedBody[0].seasonId, 'd2')
  assert.equal(savedBody[0].episodeId, 's2')
  assert.equal(savedBody[0].seekToPosition, 100000)
  assert.equal(savedBody[0].totalLen, 110000)
  assert.equal(savedBody[0].finish, true)
  assert.equal(savedBody[0].linkUrl, '/drama/d2?episodeNo=2')
  assert.equal(saveCall?.headers.token, 'TOKEN-LOGIN')
}

// 3. host-managed token login flow via vbox.auth (fake host)
async function sessionFlow(): Promise<void> {
  const storage = new Map<string, unknown>()
  const netCalls: Array<{ method: string; url: string; headers: Record<string, string> }> = []
  let hostToken: string | null = null
  let hostLogoutCount = 0
  let loginOptions: Record<string, unknown> | null = null
  let openLoginResult: { success: boolean; token?: string } = {
    success: true,
    token: 'TOKEN-HOST',
  }
  let profileExpired = false
  let supportsAuthToken = true
  storage.set('renren.auth.v1', { token: 'LEGACY-TOKEN' })

  const vbox = {
    supports(capability: string) {
      if (capability === 'auth.token' && !supportsAuthToken) return false
      return ['crypto', 'auth.login', 'auth.token'].includes(capability)
    },
    crypto: nodeHostCrypto,
    storage: {
      async get(key: string) {
        return storage.get(key)
      },
      async set(key: string, value: unknown) {
        storage.set(key, value)
      },
      async remove(key: string) {
        storage.delete(key)
      },
    },
    net: {
      async request(request: { method?: string; url: string; headers?: Record<string, string> }) {
        const headers = { ...(request.headers || {}) }
        netCalls.push({ method: request.method || 'GET', url: request.url, headers })
        if (request.url.includes('/m-station/user/profile')) {
          if (profileExpired || !headers.token) {
            return { status: 200, headers: {}, data: JSON.stringify({ code: '1024', msg: '账号未登录' }) }
          }
          return {
            status: 200,
            headers: {},
            data: JSON.stringify({
              code: '0000',
              data: {
                user: {
                  id: 'u1',
                  nickName: headers.token === 'TOKEN-HOST-2' ? '重新登录用户' : '宿主登录用户',
                  mobile: '13800138000',
                  level: 4,
                },
                vipMedal: { isExpired: false, endTime: '1735689600000' },
              },
            }),
          }
        }
        if (request.url.includes('/m-station/user/logout')) {
          return { status: 200, headers: {}, data: JSON.stringify({ code: '0000', data: true }) }
        }
        return { status: 200, headers: {}, data: JSON.stringify({ code: '0000', data: null }) }
      },
    },
    auth: {
      async openLogin(options: Record<string, unknown>) {
        loginOptions = options
        if (openLoginResult.success) hostToken = openLoginResult.token || null
        return openLoginResult
      },
      async getToken() {
        return hostToken
      },
      async logout() {
        hostLogoutCount += 1
        hostToken = null
      },
      async status() {
        return { loggedIn: !!hostToken }
      },
    },
  }
  ;(globalThis as unknown as { window: unknown }).window = { vbox }

  await initAuth()
  assert.equal(isLoggedIn(), false)
  assert.equal(typeof storage.get('renren.device.v1'), 'string')
  // Legacy plugin-stored token is cleaned up after migrating to host auth.
  assert.equal(storage.has('renren.auth.v1'), false)

  // Unsupported host without auth.token rejects with upgrade hint.
  supportsAuthToken = false
  await assert.rejects(() => loginWithHost(), /auth\.token|1\.14\.0/)
  supportsAuthToken = true

  // Successful host login: captures token from localStorage config and profile.
  const account = await loginWithHost()
  assert.equal(account?.nickname, '宿主登录用户')
  assert.equal(account?.isVip, true)
  assert.equal(loginOptions?.url, 'https://mh.yichengwlkj.com/pc/')
  assert.equal(loginOptions?.readyTokenKey, 'token')
  assert.equal(loginOptions?.tokenPath, 'value')
  assert.equal(loginOptions?.tokenStorage, 'local')
  assert.equal(loginOptions?.autoClickText, '登录')
  assert.equal(isLoggedIn(), true)
  assert.equal(currentAccount()?.nickname, '宿主登录用户')
  const profileCall = netCalls.find((call) => call.url.includes('/m-station/user/profile'))
  assert.equal(profileCall?.headers.token, 'TOKEN-HOST')
  const cacheText = JSON.stringify(storage.get('renren.account.v1'))
  assert.equal(cacheText.includes('宿主登录用户'), true)
  assert.equal(cacheText.includes('TOKEN-HOST'), false)

  // Profile refresh updates account and keeps token.
  const refreshed = await refreshProfile()
  assert.equal(refreshed?.nickname, '宿主登录用户')

  // Expired token clears host auth + cached account.
  profileExpired = true
  assert.equal(await refreshProfile(), null)
  assert.equal(isLoggedIn(), false)
  assert.equal(currentAccount(), null)
  assert.equal(hostToken, null)
  assert.equal(hostLogoutCount, 1)
  assert.equal(storage.has('renren.account.v1'), false)

  // Re-login with another token; explicit logout revokes server session + host auth.
  profileExpired = false
  openLoginResult = { success: true, token: 'TOKEN-HOST-2' }
  netCalls.length = 0
  const second = await loginWithHost()
  assert.equal(second?.nickname, '重新登录用户')
  assert.equal(hostToken, 'TOKEN-HOST-2')
  await logout()
  assert.equal(isLoggedIn(), false)
  assert.equal(hostToken, null)
  assert.equal(hostLogoutCount, 2)
  const serverLogout = netCalls.find((call) => call.url.includes('/m-station/user/logout'))
  assert.equal(serverLogout?.headers.token, 'TOKEN-HOST-2')

  // Cancel path returns null without changing logged-out state.
  openLoginResult = { success: false }
  assert.equal(await loginWithHost(), null)
  assert.equal(isLoggedIn(), false)

  // Token-mode success without any captured token is surfaced as an error.
  openLoginResult = { success: true }
  await assert.rejects(() => loginWithHost(), /未获取到登录令牌/)
  assert.equal(isLoggedIn(), false)
}

// isAuthError helper is pure and can be checked without a host.
{
  assert.equal(isAuthError(new RRAPIError('1024', '账号未登录')), true)
  assert.equal(isAuthError(new RRAPIError('10032', '失效')), true)
  assert.equal(isAuthError(new RRAPIError('2002', '过期')), false)
  assert.equal(isAuthError(new Error('x')), false)
}

sessionFlow()
  .then(() => console.log('auth tests passed'))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
