// SPDX-License-Identifier: GPL-3.0-only
// 二级页整页滚动辅助：使用 App 层 ElScrollbar 作为唯一滚动容器，页头在滚动区内 sticky。
import { onBeforeUnmount, onMounted } from 'vue'

export interface PageNearBottomOptions {
  threshold?: number
  enabled?: () => boolean
}

export function getPageScrollWrap(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.querySelector<HTMLElement>('.hg-subpage-scroll .el-scrollbar__wrap')
}

export function scrollPageToTop(): void {
  const wrap = getPageScrollWrap()
  if (wrap) {
    wrap.scrollTop = 0
    return
  }
  if (typeof window !== 'undefined') window.scrollTo(0, 0)
}

export function usePageNearBottom(
  onNearBottom: () => void,
  options: PageNearBottomOptions = {},
): void {
  const threshold = options.threshold ?? 240
  let wrap: HTMLElement | null = null
  let frame = 0
  let disposed = false

  function check(): void {
    frame = 0
    if (disposed) return
    if (options.enabled && !options.enabled()) return
    if (wrap) {
      if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight <= threshold) onNearBottom()
      return
    }
    const doc = document.documentElement
    const body = document.body
    if (!doc || !body) return
    const viewport = window.innerHeight || doc.clientHeight
    const scrollTop = window.scrollY || doc.scrollTop || body.scrollTop || 0
    const fullHeight = Math.max(doc.scrollHeight, body.scrollHeight)
    if (fullHeight - scrollTop - viewport <= threshold) onNearBottom()
  }

  function onScroll(): void {
    if (disposed || frame) return
    if (typeof window.requestAnimationFrame === 'function') {
      frame = window.requestAnimationFrame(check)
    } else {
      check()
    }
  }

  onMounted(() => {
    wrap = getPageScrollWrap()
    if (wrap) wrap.addEventListener('scroll', onScroll, { passive: true })
    else window.addEventListener('scroll', onScroll, { passive: true })
  })

  onBeforeUnmount(() => {
    disposed = true
    if (frame && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(frame)
    }
    if (wrap) wrap.removeEventListener('scroll', onScroll)
    else window.removeEventListener('scroll', onScroll)
  })
}
