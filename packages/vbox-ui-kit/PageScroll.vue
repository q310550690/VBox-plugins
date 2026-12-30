<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Page-level scroll shell backed by ElScrollbar + host UI Kit .vbox-back-top:
// handles vertical scroll, back-to-top visibility and smooth scroll-to-top.
import { ref } from 'vue'
import { ElScrollbar } from 'element-plus'
import BackTopButton from './BackTopButton.vue'

defineOptions({ name: 'VboxPageScroll', inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    /** 页面内容不足一屏时也撑满滚动视口 */
    fill?: boolean
    /** 是否显示返回顶部按钮 */
    backTop?: boolean
    /** 显示返回顶部按钮的 scrollTop 阈值 */
    backTopThreshold?: number
  }>(),
  {
    fill: false,
    backTop: true,
    backTopThreshold: 360,
  },
)

const emit = defineEmits<{
  (e: 'scroll', payload: { scrollTop: number; scrollLeft: number }): void
}>()

const scrollbarRef = ref<InstanceType<typeof ElScrollbar> | null>(null)
const showBackTop = ref(false)

function onScroll(payload: { scrollTop: number; scrollLeft: number }): void {
  if (props.backTop) showBackTop.value = payload.scrollTop > props.backTopThreshold
  emit('scroll', payload)
}

function scrollToTop(): void {
  const smooth =
    typeof window !== 'undefined' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  scrollbarRef.value?.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' })
  showBackTop.value = false
}

function setScrollTop(value: number): void {
  scrollbarRef.value?.setScrollTop(value)
  if (value <= props.backTopThreshold) showBackTop.value = false
}

function setScrollLeft(value: number): void {
  scrollbarRef.value?.setScrollLeft(value)
}

function scrollTo(target: ScrollToOptions | number, y?: number): void {
  if (typeof target === 'number') {
    scrollbarRef.value?.scrollTo({ left: target, top: y ?? 0 })
    return
  }
  scrollbarRef.value?.scrollTo(target)
  if ((target.top ?? 0) <= props.backTopThreshold) showBackTop.value = false
}

function update(): void {
  scrollbarRef.value?.update()
}

defineExpose({ scrollToTop, setScrollTop, setScrollLeft, scrollTo, update })
</script>

<template>
  <ElScrollbar
    ref="scrollbarRef"
    v-bind="$attrs"
    class="vbox-page-scroll"
    :class="{ 'vbox-page-scroll--fill': fill }"
    @scroll="onScroll"
  >
    <slot />
  </ElScrollbar>
  <BackTopButton
    v-if="backTop"
    :visible="showBackTop"
    @click="scrollToTop"
  />
</template>
