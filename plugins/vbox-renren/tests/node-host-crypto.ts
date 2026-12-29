// SPDX-License-Identifier: GPL-3.0-only
// Node-side implementation matching the VBox SDK 1.11.0 `vbox.crypto` contract.
// Test-only: never bundled into dist/.
import { createDecipheriv, createHmac, randomBytes as nodeRandomBytes } from 'node:crypto'

type HostBuffer = VBoxCryptoBuffer

function asBytes(value: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return Buffer.from(String(value), 'utf8')
}

function toBuffer(data: Uint8Array): HostBuffer {
  return Buffer.from(data) as unknown as HostBuffer
}

/** Replaces 16+ digit integers with strings to preserve exact IDs. */
function parseExactJSON<T = unknown>(text: string): T {
  return JSON.parse(
    String(text).replace(
      /"(?:[^"\\]|\\[\s\S])*"|-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/g,
      (token) => (/^-?[0-9]{16,}$/.test(token) ? `"${token}"` : token),
    ),
  ) as T
}

export const nodeHostCrypto = {
  Buffer: Buffer as unknown as VBoxCryptoBufferConstructor,
  hmacSha256(key: Uint8Array | ArrayBuffer | string, data: Uint8Array | ArrayBuffer | string): HostBuffer {
    return toBuffer(createHmac('sha256', asBytes(key)).update(asBytes(data)).digest())
  },
  aesEcbDecryptNoPad(key: Uint8Array, data: Uint8Array): HostBuffer {
    const decipher = createDecipheriv('aes-128-ecb', asBytes(key), null)
    decipher.setAutoPadding(false)
    return toBuffer(Buffer.concat([decipher.update(asBytes(data)), decipher.final()]))
  },
  aesCbcDecryptNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): HostBuffer {
    const decipher = createDecipheriv('aes-128-cbc', asBytes(key), asBytes(iv))
    decipher.setAutoPadding(false)
    return toBuffer(Buffer.concat([decipher.update(asBytes(data)), decipher.final()]))
  },
  base64Encode(data: Uint8Array | ArrayBuffer | string): string {
    return Buffer.from(asBytes(data)).toString('base64')
  },
  base64Decode(text: string): HostBuffer {
    return toBuffer(Buffer.from(String(text ?? ''), 'base64'))
  },
  uuid(): string {
    const b = nodeRandomBytes(16)
    b[6] = (b[6] & 15) | 64
    b[8] = (b[8] & 63) | 128
    const hex = b.toString('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toUpperCase()
  },
  parseExactJSON,
} as unknown as VBoxCrypto
