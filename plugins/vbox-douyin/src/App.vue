<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
import AppIcon from './components/AppIcon.vue'
import HomePage from './pages/HomePage.vue'
import { getVbox } from './vbox-client'

const vbox = getVbox()
const available = !!vbox
</script>

<template>
  <div class="dy-app">
    <section v-if="!available" class="dy-no-host" role="alert">
      <span class="dy-no-host-mark" aria-hidden="true">
        <AppIcon name="clapperboard" :size="30" />
      </span>
      <h1>未检测到 VBox 宿主</h1>
      <p>请在 VBox 中通过插件管理安装并打开本插件，即可使用抖音沉浸式视频流。</p>
    </section>
    <HomePage v-else :page-active="true" />
  </div>
</template>
