// SPDX-License-Identifier: GPL-3.0-only
// Minimal accessors for the host-injected VBox SDK.
export function hasVbox(): boolean {
  return typeof window !== 'undefined' && !!window.vbox && typeof window.vbox === 'object'
}

export function getVbox(): VBoxSdk | null {
  return hasVbox() ? window.vbox : null
}
