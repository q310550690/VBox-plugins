// SPDX-License-Identifier: GPL-3.0-only
// Renren Video account session backed by the host `vbox.auth` login window:
// `openLogin({ readyTokenKey: 'token', tokenPath: 'value' })` captures the
// localStorage token written by the Renren web app, then the token is attached
// to signed API requests. Framework-agnostic so protocol tests can exercise it
// without Vue or the host runtime.
import { isAuthExpiredCode, isRRAPIError } from '../protocol/client'
import type { Account } from '../protocol/types'
import { getService } from './singleton'

/** 旧版插件自己保存 token 的键：升级到宿主 auth.token 后清理，避免残留凭据。 */
const LEGACY_AUTH_KEY = 'renren.auth.v1'
/** 账号展示资料缓存（昵称/头像/手机号/等级等，不含 token；启动后仍会用 profile 校验）。 */
const ACCOUNT_CACHE_KEY = 'renren.account.v1'
const DEVICE_KEY = 'renren.device.v1'

const LOGIN_URL = 'https://mh.yichengwlkj.com/pc/'
const LOGIN_TOKEN_KEY = 'token'
const LOGIN_TOKEN_PATH = 'value'

export interface AccountCacheRecord {
  account: Account
  savedAt: number
}

export interface AuthSnapshot {
  loggedIn: boolean
  account: Account | null
}

type AuthListener = (snapshot: AuthSnapshot) => void

let tokenValue = ''
let accountValue: Account | null = null
let initPromise: Promise<void> | null = null
const listeners = new Set<AuthListener>()

function getVbox(): VBoxSdk | null {
  if (typeof window === 'undefined') return null
  return window.vbox ?? null
}

function emptyAccount(): Account {
  return { id: '', nickname: '人人视频用户', avatar: '', mobile: '', level: 0, isVip: false, vipEndAt: 0 }
}

function normalizeAccount(raw: unknown): Account | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Partial<Account>
  const id = typeof row.id === 'string' ? row.id.trim() : ''
  const nickname = typeof row.nickname === 'string' ? row.nickname.trim() : ''
  if (!id && !nickname) return null
  return {
    id,
    nickname,
    avatar: typeof row.avatar === 'string' ? row.avatar.trim() : '',
    mobile: typeof row.mobile === 'string' ? row.mobile.trim() : '',
    level: Number.isFinite(Number(row.level)) ? Math.max(0, Math.floor(Number(row.level))) : 0,
    isVip: row.isVip === true,
    vipEndAt: Number.isFinite(Number(row.vipEndAt)) ? Math.max(0, Math.floor(Number(row.vipEndAt))) : 0,
  }
}

function supportsHostTokenAuth(vbox: VBoxSdk | null): boolean {
  if (!vbox) return false
  try {
    return (
      typeof vbox.supports === 'function' &&
      vbox.supports('auth.login') &&
      vbox.supports('auth.token') &&
      typeof vbox.auth?.openLogin === 'function' &&
      typeof vbox.auth?.getToken === 'function'
    )
  } catch {
    return false
  }
}

function snapshot(): AuthSnapshot {
  return {
    loggedIn: !!tokenValue,
    account: accountValue ? { ...accountValue } : null,
  }
}

function notify(): void {
  const current = snapshot()
  for (const listener of listeners) {
    try {
      listener(current)
    } catch {
      // A failing subscriber must never break auth state transitions.
    }
  }
}

export function getAuthSnapshot(): AuthSnapshot {
  return snapshot()
}

export function isLoggedIn(): boolean {
  return !!tokenValue
}

export function currentAccount(): Account | null {
  return accountValue ? { ...accountValue } : null
}

export function subscribeAuth(listener: AuthListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function isAuthError(error: unknown): boolean {
  return isRRAPIError(error) && isAuthExpiredCode(error.code)
}

async function saveAccountCache(account: Account): Promise<void> {
  const vbox = getVbox()
  if (!vbox) return
  const record: AccountCacheRecord = { account, savedAt: Date.now() }
  try {
    await vbox.storage.set(ACCOUNT_CACHE_KEY, record)
  } catch {
    // Storage quota/permission failure only loses the instant profile cache.
  }
}

async function loadAccountCache(): Promise<Account | null> {
  const vbox = getVbox()
  if (!vbox) return null
  try {
    const raw = await vbox.storage.get<AccountCacheRecord>(ACCOUNT_CACHE_KEY)
    if (!raw || typeof raw !== 'object') return null
    return normalizeAccount((raw as AccountCacheRecord).account)
  } catch {
    return null
  }
}

async function readHostToken(vbox: VBoxSdk | null): Promise<string> {
  if (!supportsHostTokenAuth(vbox)) return ''
  try {
    const token = await vbox!.auth.getToken()
    return typeof token === 'string' ? token.trim() : ''
  } catch {
    return ''
  }
}

/**
 * 清空本地登录态，并同步清空宿主为该插件保存的令牌与 Cookie 容器。
 * 服务端令牌失效（1024/10032）与主动退出都走这里。
 */
export async function clearAuthSession(): Promise<void> {
  tokenValue = ''
  accountValue = null
  try {
    getService().client.setToken('')
  } catch {
    // Host service may be unavailable during teardown.
  }
  const vbox = getVbox()
  if (vbox) {
    try {
      if (typeof vbox.auth?.logout === 'function') await vbox.auth.logout()
    } catch {
      // ignore host logout failures while clearing
    }
    try {
      await vbox.storage.remove(ACCOUNT_CACHE_KEY)
    } catch {
      // ignore storage failures while clearing
    }
  }
  notify()
}

/**
 * Restores the persisted device id and host-managed login token before the
 * first page renders. Profile validation runs in the background and clears an
 * invalid token without blocking startup.
 */
export function initAuth(): Promise<void> {
  if (initPromise) return initPromise
  initPromise = (async () => {
    const vbox = getVbox()
    if (!vbox) return
    const service = getService()
    try {
      const storedDevice = await vbox.storage.get<string>(DEVICE_KEY)
      if (typeof storedDevice === 'string' && storedDevice.trim()) {
        service.client.setDeviceId(storedDevice)
      } else {
        await vbox.storage.set(DEVICE_KEY, service.client.deviceId)
      }
    } catch {
      // Device id persistence is best-effort.
    }
    try {
      // 迁移清理：旧版本把 token 存在插件 storage 里，现在统一交给宿主 auth 管理。
      await vbox.storage.remove(LEGACY_AUTH_KEY)
    } catch {
      // ignore cleanup failure
    }
    const token = await readHostToken(vbox)
    if (!token) return
    tokenValue = token
    service.client.setToken(token)
    const cached = await loadAccountCache()
    if (cached) accountValue = cached
    notify()
    void refreshProfile().catch(() => {})
  })()
  return initPromise
}

/** Validates the stored token via `/m-station/user/profile`. */
export async function refreshProfile(): Promise<Account | null> {
  const requestToken = tokenValue
  if (!requestToken) {
    if (accountValue) {
      accountValue = null
      notify()
    }
    return null
  }
  const service = getService()
  try {
    const next = await service.profile()
    // A logout or re-login happened while the request was in flight.
    if (tokenValue !== requestToken) return currentAccount()
    if (!next) {
      await clearAuthSession()
      return null
    }
    accountValue = next
    await saveAccountCache(next)
    notify()
    return { ...next }
  } catch (error) {
    if (tokenValue !== requestToken) return currentAccount()
    if (isAuthError(error)) {
      await clearAuthSession()
      return null
    }
    throw error
  }
}

/**
 * Opens the host-managed login window on the Renren PC site. The web app stores
 * its token in `localStorage.token = {"value": "...", "exp": ...}`; the host
 * captures `value` and returns/persists it via the `auth.token` capability.
 * Returns null when the user closes the window without logging in.
 */
export async function loginWithHost(): Promise<Account | null> {
  const vbox = getVbox()
  if (!vbox) throw new Error('未检测到 VBox 宿主')
  if (!supportsHostTokenAuth(vbox)) {
    throw new Error('当前 VBox 宿主不支持账号令牌登录（需 SDK 1.14.0+ 的 auth.token 能力），请升级 VBox')
  }
  const result = await vbox.auth.openLogin({
    url: LOGIN_URL,
    readyTokenKey: LOGIN_TOKEN_KEY,
    tokenStorage: 'local',
    tokenPath: LOGIN_TOKEN_PATH,
    timeoutSecs: 180,
    windowWidth: 1280,
    windowHeight: 760,
    autoClickText: '登录',
  })
  if (!result || !result.success) return null
  let token = typeof result.token === 'string' ? result.token.trim() : ''
  if (!token) {
    try {
      const saved = await vbox.auth.getToken()
      token = typeof saved === 'string' ? saved.trim() : ''
    } catch {
      token = ''
    }
  }
  if (!token) throw new Error('登录成功但未获取到登录令牌，请确认 VBox 宿主支持 auth.token')
  tokenValue = token
  accountValue = null
  getService().client.setToken(token)
  notify()
  let account: Account | null = null
  try {
    account = await refreshProfile()
  } catch (error) {
    if (isAuthError(error)) throw new Error('登录令牌无效，请重新登录')
    // Network failure after a successful host login: keep the token and show a
    // placeholder profile; the next refresh will fill in account details.
    account = emptyAccount()
    accountValue = account
    notify()
  }
  if (!account) throw new Error('登录令牌无效，请重新登录')
  return { ...account }
}

export async function logout(): Promise<void> {
  try {
    if (tokenValue) await getService().logout()
  } catch {
    // Logout is best-effort; local credentials are always cleared.
  }
  await clearAuthSession()
}

/** Clears the session if the error is an expired/invalid token response. */
export async function handleAuthError(error: unknown): Promise<boolean> {
  if (!isAuthError(error)) return false
  await clearAuthSession()
  return true
}
