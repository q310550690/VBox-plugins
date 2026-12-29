// SPDX-License-Identifier: GPL-3.0-only
// Renren Web PC x-ca-sign request signature.
import { CLIENT_TYPE, CLIENT_VERSION, SIGN_SECRET, base64Encode, hmacSha256 } from './crypto'

export type QueryValue = string | number | boolean | null | undefined

/** Lexicographically sorted query string, byte-identical to transport URL. */
export function encodeSortedQuery(query: Record<string, QueryValue> | undefined | null): string {
  if (!query) return ''
  const params = new URLSearchParams()
  const keys = Object.keys(query).filter((key) => query[key] !== undefined && query[key] !== null).sort()
  for (const key of keys) {
    const value = query[key]
    if (value === undefined || value === null) continue
    params.append(key, String(value))
  }
  return params.toString()
}

export function signRequest(
  method: string,
  aliId: string,
  timestamp: string,
  path: string,
  sortedQuery: string,
): string {
  const signPath = sortedQuery ? `${path}?${sortedQuery}` : path
  const message = [
    method.toUpperCase(),
    `aliId:${aliId}`,
    `ct:${CLIENT_TYPE}`,
    `cv:${CLIENT_VERSION}`,
    `t:${timestamp}`,
    signPath,
  ].join('\n')
  return base64Encode(hmacSha256(SIGN_SECRET, message))
}
