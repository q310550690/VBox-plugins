<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// App shell: full-screen immersive home plus secondary search / mine / tool pages.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './components/AppIcon.vue'
import SubpageHeader from './components/SubpageHeader.vue'
import { scrollPageToTop } from './composables/usePageScroll'
import CalendarPage from './pages/CalendarPage.vue'
import DiscoverPage from './pages/DiscoverPage.vue'
import ActorPage from './pages/ActorPage.vue'
import HomePage from './pages/HomePage.vue'
import MinePage from './pages/MinePage.vue'
import ParsePage from './pages/ParsePage.vue'
import RankPage from './pages/RankPage.vue'
import SearchPage from './pages/SearchPage.vue'
import { getVbox } from './vbox-client'

const vbox = getVbox()

type Route = 'home' | 'search' | 'parse' | 'mine' | 'discover' | 'rank' | 'calendar' | 'actor'

interface LocationState {
  route: Route
  vid: string
  auto: boolean
  id: string
  q: string
  start: string
  key: string
  playId: string
  playVid: string
  playStart: string
  tab: string
  genre: string
  handoff: boolean
}

function parseLocation(): LocationState {
  const empty: LocationState = {
    route: 'home',
    vid: '',
    auto: false,
    id: '',
    q: '',
    start: '',
    key: '',
    playId: '',
    playVid: '',
    playStart: '',
    tab: '',
    genre: '',
    handoff: false,
  }
  if (typeof location === 'undefined') return empty
  const raw = location.hash.replace(/^#\/?/, '')
  const at = raw.indexOf('?')
  const path = (at >= 0 ? raw.slice(0, at) : raw).replace(/\/+$/, '').toLowerCase()
  const query = at >= 0 ? raw.slice(at + 1) : ''
  const params = new URLSearchParams(query)
  let route: Route = 'home'
  if (path === 'search') route = 'search'
  else if (path === 'mine') route = 'mine'
  else if (path === 'history') route = 'mine'
  else if (path === 'parse') route = 'parse'
  else if (path === 'discover' || path === 'category' || path === 'find') route = 'discover'
  else if (path === 'rank' || path === 'ranking' || path === 'ranks') route = 'rank'
  else if (path === 'calendar' || path === 'new' || path === 'upcoming') route = 'calendar'
  else if (path === 'actor' || path === 'celebrity' || path === 'person') route = 'actor'
  const id = params.get('id') || params.get('userId') || ''
  const isLegacyDetail = path === 'detail' || path === 'play'
  return {
    route: isLegacyDetail ? 'home' : route,
    vid: params.get('vid') || '',
    auto: params.get('auto') === '1',
    id,
    q: params.get('q') || '',
    start: params.get('start') || '',
    key: location.hash || '#/home',
    playId: isLegacyDetail
      ? id || params.get('play') || params.get('seriesId') || ''
      : params.get('play') || params.get('seriesId') || '',
    playVid: params.get('vid') || '',
    playStart: params.get('start') || '',
    tab: params.get('tab') || '',
    genre: params.get('genre') || '',
    handoff: params.get('handoff') === '1' || vbox?.app?.windowKind === 'popup',
  }
}

const available = !!vbox
const current = ref<LocationState>(parseLocation())
const isHome = computed(() => current.value.route === 'home')

watch(
  () => current.value.route,
  () => {
    scrollPageToTop()
  },
  { flush: 'post' },
)
const showSubpageTabs = computed(
  () =>
    current.value.route === 'search' ||
    current.value.route === 'mine' ||
    current.value.route === 'discover' ||
    current.value.route === 'rank' ||
    current.value.route === 'calendar',
)
const isFixedSubpage = computed(() => current.value.route === 'search')
const subpageTitle = computed(() => {
  if (current.value.route === 'search') return '搜索短剧'
  if (current.value.route === 'mine') return '我的'
  if (current.value.route === 'parse') return '解析工具'
  if (current.value.route === 'discover') return '找剧'
  if (current.value.route === 'rank') return '榜单'
  if (current.value.route === 'calendar') return '新剧日历'
  if (current.value.route === 'actor') return '演员主页'
  return ''
})

function onHashChange(): void {
  current.value = parseLocation()
}

function goBack(): void {
  if (typeof location === 'undefined') return
  if (current.value.route === 'parse') location.hash = '#/mine'
  else if (current.value.route === 'actor') location.hash = '#/rank'
  else location.hash = '#/home'
}

onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('hashchange', onHashChange)
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('hashchange', onHashChange)
})
</script>

<template>
  <div class="hg-app" :class="{ 'is-home': isHome }">
    <section v-if="!available" class="hg-no-host" role="alert">
      <span class="hg-no-host-mark" aria-hidden="true">
        <AppIcon name="clapperboard" :size="30" />
      </span>
      <h1>未检测到 VBox 宿主</h1>
      <p>请在 VBox 中通过插件管理安装并打开本插件，即可使用沉浸式短剧应用。</p>
    </section>

    <template v-else>
      <HomePage
        v-show="isHome"
        :page-active="isHome"
        :play-id="current.playId"
        :play-vid="current.playVid"
        :play-start="current.playStart"
        :initial-tab="current.tab"
        :request-key="current.key"
        :handoff="current.handoff"
      />

      <div v-if="!isHome" class="hg-subpage" :class="{ 'vbox-page-fixed': isFixedSubpage }">
        <template v-if="isFixedSubpage">
          <SubpageHeader
            :title="subpageTitle"
            :show-tabs="showSubpageTabs"
            is-search
            @back="goBack"
          />
          <div class="vbox-page-body">
            <SearchPage :initial-query="current.q" :request-key="current.key" />
          </div>
        </template>
        <ElScrollbar v-else class="hg-subpage-scroll vbox-page-scroll">
          <div class="vbox-page-content">
            <SubpageHeader
              :title="subpageTitle"
              :show-tabs="showSubpageTabs"
              @back="goBack"
            />
            <div class="vbox-page-body">
              <MinePage v-if="current.route === 'mine'" />
              <DiscoverPage v-else-if="current.route === 'discover'" :initial-genre="current.genre" />
              <CalendarPage v-else-if="current.route === 'calendar'" :initial-tab="current.tab" />
              <ActorPage v-else-if="current.route === 'actor'" :user-id="current.id" />
              <RankPage v-else-if="current.route === 'rank'" />
              <ParsePage
                v-else
                :initial-vid="current.vid"
                :auto-resolve="current.auto"
                :request-key="current.key"
              />
            </div>
          </div>
        </ElScrollbar>
      </div>
    </template>
  </div>
</template>
