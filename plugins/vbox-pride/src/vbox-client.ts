// SPDX-License-Identifier: GPL-3.0-only
// VBox host adapters. All remote requests go through vbox.net.json.
import type { HttpJsonClient, HttpJsonInit } from './api/types'

export function hasVbox(): boolean {
  return typeof window !== 'undefined' && !!window.vbox && typeof window.vbox === 'object'
}

export function getVbox(): VBoxSdk | null {
  return hasVbox() ? window.vbox : null
}

export function createVboxHttpJson(vbox: VBoxSdk): HttpJsonClient {
  return {
    async json<T>(url: string, init?: HttpJsonInit): Promise<T> {
      const request: VBoxRequest = {
        url,
        method: 'GET',
        headers: init?.headers,
        responseType: 'json',
        timeoutMs: init?.timeoutMs,
      }
      const response = await vbox.net.request<T>(request)
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`请求失败（HTTP ${response.status}）`)
      }
      return response.data
    },
    async text(url: string, init?: HttpJsonInit): Promise<string> {
      const request: VBoxRequest = {
        url,
        method: 'GET',
        headers: init?.headers,
        responseType: 'text',
        timeoutMs: init?.timeoutMs,
      }
      const response = await vbox.net.request<string>(request)
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`请求失败（HTTP ${response.status}）`)
      }
      return typeof response.data === 'string' ? response.data : String(response.data ?? '')
    },
  }
}

let cachedClientVbox: VBoxSdk | null = null
let cachedClient: HttpJsonClient | null = null

/** Returns a memoized vbox-backed HTTP client, or null outside the host. */
export function getHttpClient(): HttpJsonClient | null {
  const vbox = getVbox()
  if (!vbox) return null
  if (cachedClient && cachedClientVbox === vbox) return cachedClient
  cachedClientVbox = vbox
  cachedClient = createVboxHttpJson(vbox)
  return cachedClient
}

export function describeHostError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code
    if (code === 'E_NETWORK' || code === 'E_TIMEOUT') return '网络连接失败，请检查网络或代理设置后重试。'
    if (code === 'E_HTTP') return '服务暂时不可用，请稍后重试。'
    if (code === 'E_NOT_ALLOWED') return '请求被宿主网络策略拦截。'
    return error.message || '请求失败'
  }
  if (typeof error === 'string') return error
  return '未知错误'
}

export type OpenExternalResult = 'opened' | 'copied' | 'failed'

/** Open an official platform page in the system browser, with clipboard fallback. */
export async function openExternalUrl(url: string): Promise<OpenExternalResult> {
  const vbox = getVbox()
  if (!vbox || !/^https?:\/\//i.test(url)) return 'failed'
  const ui = vbox.ui
  if (ui && typeof ui.openUrl === 'function') {
    try {
      await ui.openUrl(url)
      return 'opened'
    } catch {
      // Fall through to clipboard copy.
    }
  }
  if (ui && typeof ui.copyText === 'function') {
    try {
      await ui.copyText(url)
      return 'copied'
    } catch {
      // Ignore clipboard failure.
    }
  }
  return 'failed'
}

export function showToast(vbox: VBoxSdk | null, message: string): void {
  if (!vbox || !vbox.ui || typeof vbox.ui.toast !== 'function') return
  try {
    vbox.ui.toast(message)
  } catch {
    // Toast failures never affect the page.
  }
}
