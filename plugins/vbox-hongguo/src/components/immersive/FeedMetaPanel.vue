<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Compact bottom-left drama metadata with episode-sheet trigger and the
// feed/detail mode toggle. In detail mode the action buttons and episode strip
// share one control row above the progress bar.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from '../AppIcon.vue'
import type { Episode } from '../../api/types'

const props = withDefaults(
  defineProps<{
    title: string
    description: string
    tags: string[]
    metaLine?: string
    castLine?: string
    following?: boolean
    followAvailable?: boolean
    episodeNumber: number
    episodeTotal?: number
    episodesAvailable?: boolean
    detailMode?: boolean
    episodes?: Episode[]
    activeEpisodeIndex?: number
  }>(),
  {
    metaLine: '',
    castLine: '',
    following: false,
    followAvailable: false,
    episodeTotal: 0,
    episodesAvailable: false,
    detailMode: false,
    episodes: () => [],
    activeEpisodeIndex: -1,
  },
)

const emit = defineEmits<{
  (e: 'open-episodes'): void
  (e: 'detail-toggle'): void
  (e: 'select-episode', index: number): void
  (e: 'open-related'): void
  (e: 'open-reviews'): void
  (e: 'open-info'): void
  (e: 'toggle-follow'): void
}>()

const EPISODE_CHIP_GAP = 8
const EPISODE_CHIP_CHROME = 21
const EPISODE_CHIP_MIN_WIDTH = 44
const EPISODE_CHIP_MAX_WIDTH = 190
// 预留前后各 16 个：快速滚轮/翻页滚动时过渡动画期间也不会露白
const STRIP_OVERSCAN = 16
const FALLBACK_CHIP_WIDTH = 64

const stripRef = ref<HTMLElement | null>(null)
const stripOffset = ref(0)
const stripViewportWidth = ref(0)
const stripAnimate = ref(false)
const chipWidths = ref<number[]>([])
const chipOffsets = ref<number[]>([])
const stripTotalWidth = ref(0)
let measureCtx: CanvasRenderingContext2D | null = null
let measureFont = ''
let stripResizeObserver: ResizeObserver | null = null
let stripAligned = false
let stripDetailActive = false

function episodeOrdinal(ep: Episode, index: number): number {
  return ep.index > 0 ? ep.index : index + 1
}

function episodeLabel(ep: Episode, index: number): string {
  const number = episodeOrdinal(ep, index)
  const base = `第${number}集`
  const raw = (ep.title || '').trim()
  if (!raw) return base
  const compact = raw.replace(/\s+/g, '')
  if (
    compact === String(number) ||
    compact === `${number}集` ||
    compact === `${number}话` ||
    compact === `第${number}集` ||
    compact === `第${number}话`
  ) {
    return base
  }
  return `${base} · ${raw}`
}

function onMetaInfoClick(event: MouseEvent): void {
  if (props.detailMode) return
  const target = event.target
  if (
    target instanceof Element &&
    target.closest('button, a, input, textarea, select, [role="button"]')
  ) {
    return
  }
  emit('detail-toggle')
}

function ensureMeasureContext(): CanvasRenderingContext2D | null {
  if (!measureCtx) {
    const canvas = document.createElement('canvas')
    measureCtx = canvas.getContext('2d')
  }
  if (!measureCtx) return null
  const source: Element = stripRef.value || document.body
  const styles = getComputedStyle(source)
  const rootStyles = getComputedStyle(document.documentElement)
  const fontSize =
    styles.getPropertyValue('--fs-meta').trim() ||
    rootStyles.getPropertyValue('--fs-meta').trim() ||
    '12px'
  const family = styles.fontFamily || 'sans-serif'
  const font = `600 ${fontSize} ${family}`
  if (measureFont !== font) {
    measureCtx.font = font
    measureFont = font
  }
  return measureCtx
}

/** 按文本计算胶囊宽度（不再固定 92px），并用同一份宽度缓存做虚拟列表前缀和。 */
function chipWidthForLabel(label: string): number {
  const ctx = ensureMeasureContext()
  let textWidth = 0
  if (ctx) {
    textWidth = ctx.measureText(label).width
  } else {
    textWidth = Array.from(label).reduce(
      (sum, ch) => sum + (/[\u0000-\u00ff]/.test(ch) ? 6.8 : 12),
      0,
    )
  }
  const width = Math.ceil(textWidth) + EPISODE_CHIP_CHROME
  return Math.max(EPISODE_CHIP_MIN_WIDTH, Math.min(EPISODE_CHIP_MAX_WIDTH, width))
}

function rebuildStripLayout(): void {
  const list = props.episodes
  const widths = new Array<number>(list.length)
  const offsets = new Array<number>(list.length)
  let cursor = 0
  for (let i = 0; i < list.length; i++) {
    const width = chipWidthForLabel(episodeLabel(list[i], i))
    widths[i] = width
    offsets[i] = cursor
    cursor += width + EPISODE_CHIP_GAP
  }
  chipWidths.value = widths
  chipOffsets.value = offsets
  stripTotalWidth.value = list.length ? cursor - EPISODE_CHIP_GAP : 0
}

const stripMaxOffset = computed(() =>
  Math.max(0, stripTotalWidth.value - Math.max(0, stripViewportWidth.value)),
)

watch(
  () => props.episodes,
  () => {
    rebuildStripLayout()
    stripOffset.value = Math.max(0, Math.min(stripMaxOffset.value, stripOffset.value))
  },
  { immediate: true },
)

function indexAtOffset(px: number): number {
  const offsets = chipOffsets.value
  if (!offsets.length) return 0
  let lo = 0
  let hi = offsets.length - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (offsets[mid] <= px) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

function countBeforeOffset(px: number): number {
  const offsets = chipOffsets.value
  let lo = 0
  let hi = offsets.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (offsets[mid] < px) lo = mid + 1
    else hi = mid
  }
  return lo
}

const stripWindow = computed(() => {
  const count = props.episodes.length
  if (count <= 0 || !chipOffsets.value.length) return { start: 0, end: 0 }
  const viewportWidth = Math.max(1, stripViewportWidth.value)
  const first = indexAtOffset(stripOffset.value)
  const last = countBeforeOffset(stripOffset.value + viewportWidth)
  const start = Math.max(0, first - STRIP_OVERSCAN)
  const end = Math.min(count, Math.max(first + 1, last) + STRIP_OVERSCAN)
  return { start, end }
})

const visibleEpisodes = computed(() => {
  const { start, end } = stripWindow.value
  return props.episodes.slice(start, end).map((episode, offset) => ({
    episode,
    index: start + offset,
  }))
})

const leadingSpacerWidth = computed(() => {
  const start = stripWindow.value.start
  if (start <= 0 || !chipOffsets.value.length) return 0
  return Math.max(0, chipOffsets.value[start] - EPISODE_CHIP_GAP)
})

const trailingSpacerWidth = computed(() => {
  const end = stripWindow.value.end
  if (end >= chipOffsets.value.length) return 0
  return Math.max(0, stripTotalWidth.value - chipOffsets.value[end])
})

function clampStripOffset(value: number): number {
  return Math.max(0, Math.min(stripMaxOffset.value, value))
}

/** 用 transform 平移代替原生 scrollLeft，避免横向滚轮触发原生滚动与布局抖动。 */
function onEpisodeRowWheel(event: WheelEvent): void {
  const strip = stripRef.value
  if (!strip) return
  event.preventDefault()
  event.stopPropagation()
  if (stripMaxOffset.value <= 1) return
  const useX = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  let delta = useX ? event.deltaX : event.deltaY
  if (!delta) return
  if (event.deltaMode === 1) delta *= 16
  else if (event.deltaMode === 2) delta *= Math.max(1, strip.clientWidth)
  stripAnimate.value = true
  stripOffset.value = clampStripOffset(stripOffset.value + delta)
}

function setStripOffset(next: number, animate: boolean): void {
  const clamped = clampStripOffset(next)
  if (animate) {
    stripAnimate.value = true
    stripOffset.value = clamped
    return
  }
  stripAnimate.value = false
  stripOffset.value = clamped
  // 等瞬移结果绘制完成后再启用过渡，避免首次进入详情从第 1 集一路滑过去
  requestAnimationFrame(() => {
    if (stripDetailActive) stripAnimate.value = true
  })
}

/** 当前播放集对齐到集数条最左侧（不是居中），切换集数后同样重新定位到第一位。 */
function alignActiveEpisodeToStart(forceSnap = false): void {
  if (chipWidths.value.length !== props.episodes.length) rebuildStripLayout()
  const targetIndex = props.activeEpisodeIndex >= 0 ? props.activeEpisodeIndex : 0
  const target = chipOffsets.value[targetIndex] ?? 0
  const next = clampStripOffset(target)
  const jump = Math.abs(next - stripOffset.value) > Math.max(stripViewportWidth.value, 240)
  setStripOffset(next, !(forceSnap || jump))
  stripAligned = true
}

function observeStripResize(): void {
  stripResizeObserver?.disconnect()
  stripResizeObserver = null
  const strip = stripRef.value
  if (!strip) return
  stripViewportWidth.value = strip.clientWidth
  if (typeof ResizeObserver === 'undefined') return
  stripResizeObserver = new ResizeObserver(() => {
    const current = stripRef.value
    if (!current) return
    stripViewportWidth.value = current.clientWidth
    if (!stripAligned) alignActiveEpisodeToStart()
    else stripOffset.value = clampStripOffset(stripOffset.value)
  })
  stripResizeObserver.observe(strip)
}

watch(
  () => [props.detailMode, props.activeEpisodeIndex, props.episodes.length] as const,
  ([detailMode]) => {
    stripAligned = false
    if (!detailMode) {
      stripDetailActive = false
      stripAnimate.value = false
      stripOffset.value = 0
      stripResizeObserver?.disconnect()
      stripResizeObserver = null
      return
    }
    const entered = !stripDetailActive
    stripDetailActive = true
    if (entered) stripAnimate.value = false
    void nextTick(() => {
      observeStripResize()
      alignActiveEpisodeToStart(entered)
    })
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  stripResizeObserver?.disconnect()
  stripResizeObserver = null
})
</script>

<template>
  <div class="hg-meta-area vbox-video-meta" data-feed-click="ignore">
    <div
      class="hg-meta-info"
      :class="{ 'is-detail-entry': !detailMode }"
      @click.stop="onMetaInfoClick"
    >
      <div class="hg-title-row">
        <h1 class="hg-title">{{ title }}</h1>
        <button
          v-if="episodeNumber > 0 && !detailMode"
          type="button"
          class="hg-title-episode hg-episode-link"
          :disabled="!episodesAvailable"
          :aria-label="`打开选集，当前第 ${episodeNumber} 集`"
          title="打开选集"
          @click="emit('open-episodes')"
        >
          <span>
            第{{ episodeNumber }}集<template v-if="episodeTotal > 0">
              / 共{{ episodeTotal }}集</template
            >
          </span>
          <AppIcon name="list" :size="12" />
        </button>
        <button
          v-if="!detailMode"
          type="button"
          class="hg-detail-toggle"
          :disabled="!episodesAvailable"
          @click="emit('detail-toggle')"
        >
          剧集详情 ›
        </button>
      </div>
      <p class="hg-desc">{{ description }}</p>
      <div v-if="tags.length" class="hg-tags">
        <span v-for="tag in tags" :key="tag">{{ tag }}</span>
      </div>
      <p v-if="metaLine" class="hg-detail-facts">{{ metaLine }}</p>

      <div
        class="hg-detail-expand"
        :class="{ 'is-open': detailMode }"
        :inert="!detailMode"
        :aria-hidden="detailMode ? 'false' : 'true'"
      >
        <div class="hg-detail-expand-inner">
          <p v-if="castLine" class="hg-detail-cast">{{ castLine }}</p>

          <div class="hg-detail-controls">
            <div class="hg-detail-actions" role="group" aria-label="剧集操作">
              <button type="button" class="hg-detail-action" @click="emit('open-info')">
                <AppIcon name="info" :size="12" />
                <span>完整信息</span>
              </button>
              <button type="button" class="hg-detail-action" @click="emit('open-related')">
                <AppIcon name="list" :size="12" />
                <span>相关作品</span>
              </button>
              <button type="button" class="hg-detail-action" @click="emit('open-reviews')">
                <AppIcon name="message" :size="12" />
                <span>剧评</span>
              </button>
              <button
                v-if="followAvailable"
                type="button"
                class="hg-detail-action"
                :class="{ 'is-active': following }"
                @click="emit('toggle-follow')"
              >
                <AppIcon
                  name="bell-ring"
                  :size="12"
                  :weight="following ? 'line-duotone' : 'linear'"
                />
                <span>{{ following ? '已追更' : '追更' }}</span>
              </button>
            </div>

            <div
              v-if="episodes.length"
              class="hg-detail-episode-row"
              role="group"
              aria-label="选集"
              @wheel="onEpisodeRowWheel"
            >
              <button
                v-if="episodeNumber > 0"
                type="button"
                class="hg-detail-episode-count"
                :disabled="!episodesAvailable"
                :aria-label="`打开选集，当前第 ${episodeNumber} 集`"
                title="打开选集"
                @click="emit('open-episodes')"
              >
                <span>
                  第{{ episodeNumber }}集<template v-if="episodeTotal > 0">
                    / 共{{ episodeTotal }}集</template
                  >
                </span>
                <AppIcon name="list" :size="12" />
              </button>
              <div ref="stripRef" class="hg-detail-episode-strip">
                <div
                  class="hg-detail-episode-track"
                  :class="{ 'is-animating': stripAnimate }"
                  :style="{ transform: `translate3d(${-stripOffset}px, 0, 0)` }"
                >
                  <span
                    v-if="leadingSpacerWidth > 0"
                    class="hg-detail-episode-spacer"
                    :style="{ width: `${leadingSpacerWidth}px` }"
                    aria-hidden="true"
                  ></span>
                  <button
                    v-for="entry in visibleEpisodes"
                    :key="entry.episode.vid || entry.index"
                    type="button"
                    class="hg-detail-episode-chip"
                    :class="{ 'is-active': entry.index === activeEpisodeIndex }"
                    :style="{ width: `${chipWidths[entry.index] || FALLBACK_CHIP_WIDTH}px` }"
                    :aria-current="entry.index === activeEpisodeIndex ? 'true' : undefined"
                    :aria-label="episodeLabel(entry.episode, entry.index)"
                    :title="episodeLabel(entry.episode, entry.index)"
                    @click="emit('select-episode', entry.index)"
                  >
                    <span class="hg-detail-episode-chip-text">
                      {{ episodeLabel(entry.episode, entry.index) }}
                    </span>
                  </button>
                  <span
                    v-if="trailingSpacerWidth > 0"
                    class="hg-detail-episode-spacer"
                    :style="{ width: `${trailingSpacerWidth}px` }"
                    aria-hidden="true"
                  ></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
