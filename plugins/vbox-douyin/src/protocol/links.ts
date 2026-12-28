// SPDX-License-Identifier: GPL-3.0-only
// Pure parsing of Douyin share captions, URLs and raw aweme IDs.

export interface ParsedDouyinInput {
  /** Canonical 15-25 digit aweme id when already present in the input. */
  awemeId: string
  /** First http(s) URL found in the input. */
  url: string
  /** True when the URL is an expandable short link (v.douyin.com etc.). */
  short: boolean
}

const URL_RE = /https?:\/\/[^\s<>"'，。！？、；：）】》]+/i
const ID_RE = /^\d{15,25}$/
const SHORT_HOSTS = ['v.douyin.com', 'v.iesdouyin.com', 'v.douyin.com.cn']

export function extractUrl(input: string): string {
  const match = String(input || '').match(URL_RE)
  if (!match) return ''
  return match[0].replace(/[).,;!?'"”’】》]+$/g, '')
}

export function extractAwemeIdFromUrl(rawUrl: string): string {
  const url = String(rawUrl || '').trim()
  if (!url) return ''
  const patterns = [
    /\/video\/(\d{15,25})/i,
    /\/note\/(\d{15,25})/i,
    /\/share\/video\/(\d{15,25})/i,
    /\/share\/note\/(\d{15,25})/i,
    /[?&#](?:modal_id|aweme_id|item_id|itemId|group_id|groupInstanceId)=(\d{15,25})/i,
  ]
  for (const pattern of patterns) {
    const match = url.match(pattern)
    if (match) return match[1]
  }
  return ''
}

export function isShortDouyinUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return SHORT_HOSTS.some((item) => host === item || host.endsWith(`.${item}`))
  } catch {
    return false
  }
}

/** Parse arbitrary share text, a URL or a bare aweme id. */
export function parseDouyinInput(input: string): ParsedDouyinInput {
  const text = String(input || '').trim()
  if (!text) return { awemeId: '', url: '', short: false }
  if (ID_RE.test(text)) return { awemeId: text, url: '', short: false }
  const url = extractUrl(text)
  if (!url) {
    const loose = text.match(/(\d{15,25})/)
    return { awemeId: loose ? loose[1] : '', url: '', short: false }
  }
  const awemeId = extractAwemeIdFromUrl(url)
  return { awemeId, url, short: !awemeId && isShortDouyinUrl(url) }
}

/** Extract a video/image id from a short-link redirect Location. */
export function resolveRedirectTarget(location: string, baseUrl: string): string {
  if (!location) return ''
  try {
    return new URL(location, baseUrl || 'https://www.douyin.com').toString()
  } catch {
    return location
  }
}

export function isDouyinHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host.endsWith('.iesdouyin.com') ||
      host.endsWith('.snssdk.com')
    )
  } catch {
    return false
  }
}
