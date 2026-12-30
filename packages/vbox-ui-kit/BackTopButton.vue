<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Floating back-to-top button backed by host UI Kit .vbox-back-top classes.
import AppIcon from './AppIcon.vue'

withDefaults(
  defineProps<{
    visible?: boolean
    label?: string
  }>(),
  {
    visible: false,
    label: '返回顶部',
  },
)

const emit = defineEmits<{
  (e: 'click'): void
}>()
</script>

<template>
  <button
    type="button"
    class="vbox-back-top"
    :class="{ 'is-visible': visible }"
    :aria-label="label"
    :title="label"
    :aria-hidden="!visible"
    :tabindex="visible ? 0 : -1"
    @click="emit('click')"
  >
    <AppIcon name="alt-arrow-up" :size="18" />
  </button>
</template>
