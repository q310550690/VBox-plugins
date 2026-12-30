<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppIcon } from '@vbox/ui-kit'
import HomePage from './pages/HomePage.vue'
import PlayPage from './pages/PlayPage.vue'
import SearchPage from './pages/SearchPage.vue'
import FilterPage from './pages/FilterPage.vue'
import RankPage from './pages/RankPage.vue'
import MinePage from './pages/MinePage.vue'
import DownloadPage from './pages/DownloadPage.vue'
import { getVbox } from './vbox-client'
import { hasRenrenCrypto } from './protocol/host-crypto'
import { initAuth } from './services/auth'

type Route = 'home' | 'play' | 'search' | 'filter' | 'rank' | 'mine' | 'downloads'

interface LocationState {
  route: Route
  id: string
  episodeSid: string
  start: number
  quality: string
  query: string
}

function parseLocation(): LocationState {
  const raw = typeof location === 'undefined' ? '' : location.hash.replace(/^#\/?/, '')
  const at = raw.indexOf('?')
  const path = (at >= 0 ? raw.slice(0, at) : raw).replace(/\/+$/, '').toLowerCase()
  const params = new URLSearchParams(at >= 0 ? raw.slice(at + 1) : '')
  let route: Route = 'home'
  if (path === 'play') route = 'play'
  else if (path === 'search') route = 'search'
  else if (path === 'filter' || path === 'library') route = 'filter'
  else if (path === 'rank' || path === 'ranking') route = 'rank'
  else if (path === 'mine' || path === 'history') route = 'mine'
  else if (path === 'downloads' || path === 'download') route = 'downloads'
  return {
    route,
    id: params.get('id') || params.get('dramaId') || '',
    episodeSid: params.get('ep') || params.get('sid') || '',
    start: Math.max(0, Number(params.get('start') || 0) || 0),
    quality: params.get('quality') || 'AI4K',
    query: params.get('q') || '',
  }
}

const vbox = getVbox()
const cryptoReady = (() => {
  if (!vbox) return false
  try {
    return hasRenrenCrypto()
  } catch {
    return false
  }
})()
const current = ref<LocationState>(parseLocation())
const route = computed(() => current.value.route)
const authReady = ref(false)

function onHashChange(): void {
  current.value = parseLocation()
}

onMounted(async () => {
  window.addEventListener('hashchange', onHashChange)
  if (vbox && cryptoReady) {
    try {
      await initAuth()
    } catch {
      // Auth init failures fall back to logged-out browsing.
    }
  }
  authReady.value = true
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange)
})
</script>

<template>
  <div class="rr-app">
    <section v-if="!vbox" class="rr-no-host vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="clapperboard" :size="28" />
      </span>
      <h1 class="vbox-empty__title">未检测到 VBox 宿主</h1>
      <p class="vbox-empty__desc">请在 VBox 中通过插件管理安装并打开「人人视频」插件。</p>
    </section>

    <section v-else-if="!cryptoReady" class="rr-no-host vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="alert" :size="28" />
      </span>
      <h1 class="vbox-empty__title">需要升级 VBox</h1>
      <p class="vbox-empty__desc">
        人人视频插件依赖宿主 SDK 1.11.0 的 HMAC-SHA256 与 AES-ECB 加密原语，请升级 VBox 后重试。
      </p>
    </section>

    <template v-else-if="authReady">
      <PlayPage
        v-if="route === 'play'"
        :drama-id="current.id"
        :episode-sid="current.episodeSid"
        :start-sec="current.start"
        :quality="current.quality"
      />
      <HomePage v-else-if="route === 'home'" />
      <SearchPage v-else-if="route === 'search'" :initial-query="current.query" />
      <FilterPage v-else-if="route === 'filter'" />
      <RankPage v-else-if="route === 'rank'" />
      <DownloadPage v-else-if="route === 'downloads'" />
      <MinePage v-else />
    </template>
  </div>
</template>
