<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Thin alias over the shared UI Kit AppIcon so all video plugins use the
// same icon set and linear / line-duotone selected-state convention.
import { AppIcon as KitAppIcon } from '@vbox/ui-kit'

withDefaults(
  defineProps<{
    name: string
    size?: number | string
    strokeWidth?: number
    filled?: boolean
    weight?: 'linear' | 'line-duotone'
  }>(),
  { size: 20, strokeWidth: 1.5, filled: false, weight: 'linear' },
)
</script>

<template>
  <KitAppIcon
    :name="name"
    :size="size"
    :stroke-width="strokeWidth"
    :filled="filled"
    :weight="weight"
  />
</template>
