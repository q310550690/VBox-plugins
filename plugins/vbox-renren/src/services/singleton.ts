// SPDX-License-Identifier: GPL-3.0-only
import { createService } from '../vbox-client'
import type { RenrenService } from './rr'

let singleton: RenrenService | null = null

export function getService(): RenrenService {
  if (!singleton) {
    const vbox = typeof window !== 'undefined' ? window.vbox : null
    if (!vbox) throw new Error('未检测到 VBox 宿主')
    singleton = createService(vbox)
  }
  return singleton
}
