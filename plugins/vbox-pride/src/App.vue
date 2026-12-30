<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppIcon } from '@vbox/ui-kit'
import HomePage from './pages/HomePage.vue'
import SearchPage from './pages/SearchPage.vue'
import FilterPage from './pages/FilterPage.vue'
import DetailPage from './pages/DetailPage.vue'
import MinePage from './pages/MinePage.vue'
import LibraryPage from './pages/LibraryPage.vue'
import { getVbox } from './vbox-client'

type Route = 'home' | 'search' | 'filter' | 'detail' | 'mine' | 'library'

interface LocationState {
  route: Route
  source: string
  id: string
  slug: string
  query: string
}

function parseLocation(): LocationState {
  const raw = typeof location === 'undefined' ? '' : location.hash.replace(/^#\/?/, '')
  const at = raw.indexOf('?')
  const path = (at >= 0 ? raw.slice(0, at) : raw).replace(/\/+$/, '').toLowerCase()
  const params = new URLSearchParams(at >= 0 ? raw.slice(at + 1) : '')
  let route: Route = 'home'
  if (path === 'search') route = 'search'
  else if (path === 'filter' || path === 'library' || path === 'categories') route = 'filter'
  else if (path === 'detail' || path === 'drama' || path === 'video') route = 'detail'
  else if (path === 'mine' || path === 'favorites' || path === 'history') route = 'mine'
  else if (path === 'library' || path === 'sources' || path === 'media') route = 'library'
  return {
    route,
    source: params.get('source') || 'gaga',
    id: params.get('id') || '',
    slug: params.get('slug') || '',
    query: params.get('q') || '',
  }
}

const vbox = getVbox()
const current = ref<LocationState>(parseLocation())
const route = computed(() => current.value.route)

function onHashChange(): void {
  current.value = parseLocation()
}

onMounted(() => {
  window.addEventListener('hashchange', onHashChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange)
})
</script>

<template>
  <div class="pride-app">
    <section v-if="!vbox" class="pride-no-host vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="heart" :size="28" />
      </span>
      <h1 class="vbox-empty__title">未检测到 VBox 宿主</h1>
      <p class="vbox-empty__desc">请在 VBox 中通过插件管理安装并打开「彩虹剧场」插件。</p>
    </section>

    <template v-else>
      <DetailPage
        v-if="route === 'detail'"
        :key="`${current.source}:${current.id}:${current.slug}`"
        :source="current.source"
        :source-id="current.id"
        :slug="current.slug"
      />
      <SearchPage v-else-if="route === 'search'" :initial-query="current.query" />
      <FilterPage v-else-if="route === 'filter'" />
      <MinePage v-else-if="route === 'mine'" />
      <LibraryPage v-else-if="route === 'library'" />
      <HomePage v-else />
    </template>
  </div>
</template>
