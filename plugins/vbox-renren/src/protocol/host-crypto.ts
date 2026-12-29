// SPDX-License-Identifier: GPL-3.0-only
// Access to the VBox host-injected synchronous crypto primitives (`vbox.crypto`).
// Node tests install a compatible provider through `setHostCrypto`.
let override: VBoxCrypto | null | undefined

function readWindowCrypto(): VBoxCrypto | null {
  if (typeof window === 'undefined') return null
  const vbox = window.vbox
  if (!vbox) return null
  try {
    if (typeof vbox.supports === 'function' && !vbox.supports('crypto')) return null
  } catch {
    return null
  }
  const crypto = vbox.crypto
  return crypto && typeof crypto === 'object' ? crypto : null
}

export function setHostCrypto(crypto: VBoxCrypto | null): void {
  override = crypto
}

export function resetHostCryptoOverride(): void {
  override = undefined
}

export function getHostCrypto(): VBoxCrypto {
  const crypto = override !== undefined ? override : readWindowCrypto()
  if (!crypto) {
    throw new Error('vbox.crypto 不可用：当前 VBox 宿主未提供 SDK 加密原语能力')
  }
  return crypto
}

/** 人人视频协议依赖 SDK 1.11.0 的 HMAC-SHA256 与 AES-ECB 原语。 */
export function getRenrenCrypto(): VBoxCrypto {
  const crypto = getHostCrypto()
  if (
    typeof crypto.hmacSha256 !== 'function' ||
    typeof crypto.aesEcbDecryptNoPad !== 'function' ||
    typeof crypto.aesCbcDecryptNoPad !== 'function'
  ) {
    throw new Error('当前 VBox 宿主 SDK 版本过低（需 1.11.0+）：缺少 HMAC-SHA256 / AES-ECB 加密原语，请升级 VBox')
  }
  return crypto
}

export function hasRenrenCrypto(): boolean {
  try {
    getRenrenCrypto()
    return true
  } catch {
    return false
  }
}
