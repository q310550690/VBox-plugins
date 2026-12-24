<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// 海报网格加载骨架：按当前网格列数铺满指定行数，避免加载时空出半行。
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    rows?: number
    label?: string
  }>(),
  { rows: 2, label: '正在加载' },
)

const gridRef = ref<HTMLElement | null>(null)
const count = ref(12)
let observer: ResizeObserver | null = null

function measure(): void {
  const grid = gridRef.value
  if (!grid) return
  const columns = getComputedStyle(grid).gridTemplateColumns
  const cols = columns && columns !== 'none' ? columns.split(' ').filter(Boolean).length : 0
  const next = Math.max(1, (cols || 6) * Math.max(1, props.rows))
  if (next !== count.value) count.value = next
}

function connect(): void {
  observer?.disconnect()
  observer = null
  const grid = gridRef.value
  if (!grid || typeof ResizeObserver === 'undefined') {
    measure()
    return
  }
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(grid)
}

watch(
  () => props.rows,
  () => nextTick(measure),
)

onMounted(() => {
  void nextTick(connect)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div ref="gridRef" class="vbox-poster-grid" aria-busy="true" :aria-label="label">
    <div v-for="n in count" :key="n" class="vbox-poster-skeleton">
      <div class="vbox-poster-skeleton__cover"></div>
      <div class="vbox-poster-skeleton__line"></div>
      <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
    </div>
  </div>
</template>
