<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Actor/creator profile page: signed profile metadata, follow action and works list.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import MediaCover from '../components/MediaCover.vue'
import PosterCard from '../components/PosterCard.vue'
import PosterGridSkeleton from '../components/PosterGridSkeleton.vue'
import { scrollPageToTop, usePageNearBottom } from '../composables/usePageScroll'
import type { PersonProfile, PersonWork, PersonWorksCursor } from '../api/types'
import { formatCount } from '../format'
import { resolveViewer } from '../services/account'
import { friendlyServiceError } from '../services/app-response'
import { loadFollowedUserIds, setUserFollowed } from '../services/follow'
import { loadPersonProfile, loadPersonWorksPage } from '../services/person'
import { createVboxHttp, getVbox } from '../vbox-client'
import type { HttpFn } from '../protocol/types'

const props = withDefaults(defineProps<{ userId?: string }>(), { userId: '' })

const vbox = getVbox()

function supports(capability: string): boolean {
  if (!vbox) return false
  try {
    return vbox.supports(capability)
  } catch {
    return false
  }
}

const caps = {
  net: !!vbox && supports('net'),
  crypto: !!vbox && !!vbox.crypto && supports('crypto'),
  auth: !!vbox && supports('auth.login') && !!vbox?.auth,
}
const http: HttpFn | null = vbox && caps.net ? createVboxHttp(vbox) : null
const ready = computed(() => !!http && caps.crypto)

const profile = ref<PersonProfile | null>(null)
const profileLoading = ref(false)
const profileError = ref('')
const works = ref<PersonWork[]>([])
const worksCursor = ref<PersonWorksCursor | null>(null)
const worksHasMore = ref(false)
const worksLoading = ref(false)
const worksMore = ref(false)
const worksLoaded = ref(false)
const worksError = ref('')
const worksMoreError = ref('')
const loggedIn = ref(false)
const followedIds = ref<Set<string>>(new Set())
const followBusy = ref(false)
const headerReady = ref(false)

const followed = computed(() => !!profile.value && followedIds.value.has(profile.value.userId))
const actorStatusText = computed(() => {
  if (profileLoading.value || worksLoading.value) return '正在加载演员主页'
  if (profileError.value && !profile.value) return '演员资料加载失败'
  if (worksError.value && !works.value.length) return '作品加载失败'
  if (worksMore.value) return '正在加载更多作品'
  if (!worksLoaded.value) return '演员主页'
  return `已加载 ${works.value.length} 部作品${worksHasMore.value ? ' · 继续下滑加载更多' : ''}`
})
let disposed = false
let profileToken = 0
let worksToken = 0

function toast(message: string, type: VBoxToastType = 'info'): void {
  try {
    window.vbox?.ui?.toast(message, { type, duration: 2400 })
  } catch {
    // Toast failure must never break the page.
  }
}

function openWork(work: PersonWork): void {
  if (typeof location !== 'undefined') {
    location.hash = `#/home?play=${encodeURIComponent(work.seriesId)}`
  }
}

function workSubtitle(work: PersonWork): string {
  const bits: string[] = []
  if (work.episodeCount > 0) bits.push(`全 ${work.episodeCount} 集`)
  if (work.plays > 0) bits.push(`播放 ${formatCount(work.plays)}`)
  else if (work.heat > 0) bits.push(`热度 ${formatCount(work.heat)}`)
  return bits.join(' · ') || '红果短剧'
}

async function loadProfile(): Promise<void> {
  const client = http
  const id = props.userId.trim()
  if (!client || !caps.crypto) return
  if (!/^[1-9][0-9]{0,29}$/.test(id)) {
    profileError.value = '演员编号无效'
    worksLoaded.value = true
    return
  }
  const token = ++profileToken
  profileLoading.value = true
  profileError.value = ''
  try {
    const data = await loadPersonProfile(client, id, Date.now())
    if (disposed || token !== profileToken) return
    profile.value = data
  } catch (failure) {
    if (disposed || token !== profileToken) return
    profileError.value = friendlyServiceError(failure, '演员资料加载失败，请稍后重试。')
  } finally {
    if (!disposed && token === profileToken) profileLoading.value = false
  }
}

async function loadWorks(reset: boolean): Promise<void> {
  const client = http
  const id = props.userId.trim()
  if (!client || !caps.crypto) {
    worksError.value = '当前 VBox 缺少网络或加密能力，无法读取演员作品。'
    worksLoaded.value = true
    return
  }
  if (!/^[1-9][0-9]{0,29}$/.test(id)) return
  if (!reset && (worksLoading.value || worksMore.value || !worksHasMore.value)) return
  const token = reset ? ++worksToken : worksToken
  if (reset) {
    worksLoading.value = true
    works.value = []
    worksCursor.value = null
    worksHasMore.value = false
    worksLoaded.value = false
    worksError.value = ''
    worksMoreError.value = ''
  } else {
    worksMore.value = true
    worksMoreError.value = ''
  }
  try {
    const page = await loadPersonWorksPage(client, id, reset ? null : worksCursor.value, Date.now())
    if (disposed || token !== worksToken || id !== props.userId.trim()) return
    if (reset) {
      works.value = page.items
    } else {
      const seen = new Set(works.value.map((item) => item.seriesId))
      for (const item of page.items) {
        if (seen.has(item.seriesId)) continue
        seen.add(item.seriesId)
        works.value.push(item)
      }
    }
    worksCursor.value = page.next
    worksHasMore.value = page.hasMore && !!page.next
    worksLoaded.value = true
  } catch (failure) {
    if (disposed || token !== worksToken) return
    if (reset) worksError.value = friendlyServiceError(failure, '演员作品加载失败，请稍后重试。')
    else worksMoreError.value = friendlyServiceError(failure, '加载更多作品失败，请稍后重试。')
    worksLoaded.value = true
  } finally {
    if (!disposed && token === worksToken) {
      worksLoading.value = false
      worksMore.value = false
    }
  }
}

async function refreshAccount(): Promise<void> {
  if (!vbox || !caps.auth) return
  try {
    const viewer = await resolveViewer(http, vbox.auth)
    if (!disposed) loggedIn.value = viewer.loggedIn
  } catch {
    if (!disposed) loggedIn.value = false
  }
  try {
    const ids = await loadFollowedUserIds()
    if (!disposed) followedIds.value = ids
  } catch {
    // Local follow cache failure only affects button labels.
  }
}

async function toggleFollow(): Promise<void> {
  const target = profile.value
  const client = http
  if (!target || !client || followBusy.value) return
  if (!loggedIn.value) {
    toast('请先登录后再关注演员', 'warning')
    if (typeof location !== 'undefined') location.hash = '#/mine'
    return
  }
  const next = !followed.value
  followBusy.value = true
  try {
    await setUserFollowed(client, target.userId, next, Date.now())
    if (disposed) return
    const ids = new Set(followedIds.value)
    if (next) ids.add(target.userId)
    else ids.delete(target.userId)
    followedIds.value = ids
    toast(next ? '已关注该演员' : '已取消关注', 'success')
  } catch (failure) {
    if (!disposed) toast(`关注失败：${friendlyServiceError(failure, '请稍后重试')}`, 'error')
  } finally {
    if (!disposed) followBusy.value = false
  }
}

function loadAll(): void {
  profile.value = null
  works.value = []
  worksCursor.value = null
  worksHasMore.value = false
  void loadProfile()
  void loadWorks(true)
  void refreshAccount()
}

function refreshActor(): void {
  if (profileLoading.value || worksLoading.value || worksMore.value) return
  void loadProfile()
  void loadWorks(true)
}

usePageNearBottom(
  () => {
    if (worksLoading.value || worksMore.value || !worksLoaded.value || !worksHasMore.value) return
    if (worksError.value || worksMoreError.value) return
    void loadWorks(false)
  },
  { threshold: 220 },
)

watch(
  () => props.userId,
  () => {
    worksToken += 1
    profileToken += 1
    scrollPageToTop()
    loadAll()
  },
)

onMounted(() => {
  headerReady.value = true
  loadAll()
})

onBeforeUnmount(() => {
  disposed = true
  profileToken += 1
  worksToken += 1
})
</script>

<template>
  <section class="hg-actor-page" aria-label="演员主页">
    <Teleport v-if="headerReady" to="#hg-subpage-actions">
      <div class="vbox-toolbar hg-actor-head-tools" role="status" aria-live="polite">
        <span class="hg-actor-status-meta" :title="actorStatusText">
          <AppIcon
            v-if="profileLoading || worksLoading || worksMore"
            name="loader"
            :size="12"
            class="hg-spin"
          />
          <AppIcon v-else-if="profileError || worksError" name="alert" :size="12" />
          <AppIcon v-else-if="worksLoaded" name="check" :size="12" />
          <AppIcon v-else name="info" :size="12" />
          <span class="hg-actor-status-text">{{ actorStatusText }}</span>
        </span>
        <span class="vbox-toolbar__sep" aria-hidden="true"></span>
        <button
          type="button"
          class="vbox-icon-btn hg-actor-refresh"
          :disabled="profileLoading || worksLoading || worksMore"
          aria-label="刷新演员主页"
          title="刷新演员主页"
          @click="refreshActor"
        >
          <AppIcon
            name="refresh"
            :size="15"
            :class="{ 'hg-spin': profileLoading || worksLoading || worksMore }"
          />
        </button>
      </div>
    </Teleport>

    <div v-if="!ready" class="hg-actor-gate vbox-empty vbox-empty--plain" role="alert">
      <span class="vbox-empty__icon" aria-hidden="true">
        <AppIcon name="alert" :size="24" />
      </span>
      <h2 class="vbox-empty__title">缺少网络或加密能力</h2>
      <p class="vbox-empty__desc">演员主页依赖宿主 net 与 crypto 能力读取红果公开资料。</p>
    </div>

    <div v-else class="hg-actor-scroll">
      <div class="hg-actor-body">
        <div v-if="profileLoading && !profile" class="hg-actor-hero is-loading" aria-busy="true">
          <div class="hg-actor-avatar-skeleton"></div>
          <div class="hg-actor-lines">
            <div class="vbox-poster-skeleton__line"></div>
            <div class="vbox-poster-skeleton__line vbox-poster-skeleton__line--short"></div>
            <div class="vbox-poster-skeleton__line"></div>
          </div>
        </div>
        <div v-else-if="profileError && !profile" class="hg-actor-state vbox-empty vbox-empty--plain" role="alert">
          <span class="vbox-empty__icon" aria-hidden="true">
            <AppIcon name="alert" :size="24" />
          </span>
          <h2 class="vbox-empty__title">演员资料加载失败</h2>
          <p class="vbox-empty__desc">{{ profileError }}</p>
          <div class="vbox-empty__actions">
            <button type="button" class="vbox-btn vbox-btn--primary" @click="loadProfile">重试</button>
          </div>
        </div>
        <section v-else-if="profile" class="hg-actor-hero" aria-label="演员资料">
          <span class="hg-actor-avatar">
            <MediaCover :src="profile.avatarUrl" :alt="`${profile.name} 头像`" ratio="1 / 1" icon="user" fill />
          </span>
          <div class="hg-actor-main">
            <div class="hg-actor-title-row">
              <h1 class="hg-actor-name">{{ profile.name }}</h1>
              <button
                type="button"
                class="hg-actor-follow"
                :class="{ 'is-active': followed }"
                :disabled="followBusy"
                @click="toggleFollow"
              >
                <AppIcon
                  :name="followed ? 'userCheck' : 'user'"
                  :size="14"
                  :weight="followed ? 'line-duotone' : 'linear'"
                />
                <span>{{ followed ? '已关注' : '关注' }}</span>
              </button>
            </div>
            <div v-if="profile.tags.length || profile.labels.length" class="hg-actor-tags">
              <span v-for="tag in profile.tags" :key="`tag-${tag}`" class="hg-actor-tag is-primary">{{ tag }}</span>
              <span v-for="label in profile.labels" :key="`label-${label}`" class="hg-actor-tag">{{ label }}</span>
            </div>
            <div class="hg-actor-stats">
              <span class="hg-actor-stat">
                <strong>{{ formatCount(profile.followers) }}</strong>
                <small>粉丝</small>
              </span>
              <span class="hg-actor-stat">
                <strong>{{ formatCount(profile.likes) }}</strong>
                <small>获赞</small>
              </span>
              <span class="hg-actor-stat">
                <strong>{{ works.length }}{{ worksHasMore ? '+' : '' }}</strong>
                <small>作品</small>
              </span>
            </div>
            <p v-if="profile.description" class="hg-actor-desc">{{ profile.description }}</p>
          </div>
        </section>

        <section class="hg-actor-works" aria-label="参演作品">
          <PosterGridSkeleton v-if="worksLoading" label="正在加载演员作品" />
          <div v-else-if="worksError" class="hg-actor-state vbox-empty vbox-empty--plain" role="alert">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="alert" :size="24" />
            </span>
            <h2 class="vbox-empty__title">作品加载失败</h2>
            <p class="vbox-empty__desc">{{ worksError }}</p>
            <div class="vbox-empty__actions">
              <button type="button" class="vbox-btn vbox-btn--primary" @click="loadWorks(true)">重试</button>
            </div>
          </div>
          <div v-else-if="worksLoaded && !works.length" class="hg-actor-state vbox-empty vbox-empty--plain">
            <span class="vbox-empty__icon" aria-hidden="true">
              <AppIcon name="clapperboard" :size="24" />
            </span>
            <h2 class="vbox-empty__title">暂无公开作品</h2>
            <p class="vbox-empty__desc">该演员可能尚未公开参演短剧。</p>
          </div>
          <template v-else-if="works.length">
            <div class="vbox-poster-grid">
              <PosterCard
                v-for="work in works"
                :key="work.seriesId"
                :title="work.title"
                :cover="work.coverUrl"
                :badge="work.episodeCount > 0 ? { text: `全 ${work.episodeCount} 集` } : null"
                :subtitle="workSubtitle(work)"
                :description="work.description || work.tags.join(' · ') || '点击播放'"
                :aria-label="`播放 ${work.title}`"
                @open="openWork(work)"
              >
                <template #actions>
                  <button
                    type="button"
                    class="vbox-poster-card__action"
                    :aria-label="`播放 ${work.title}`"
                    @click.stop="openWork(work)"
                  >
                    <AppIcon name="play" :size="15" filled />
                  </button>
                </template>
              </PosterCard>
            </div>
            <div class="hg-actor-footer">
              <template v-if="worksMoreError">
                <p class="hg-actor-more-error">{{ worksMoreError }}</p>
                <button type="button" class="vbox-btn vbox-btn--sm" @click="loadWorks(false)">重试加载</button>
              </template>
              <p v-else-if="worksMore" class="hg-actor-hint">正在加载更多作品…</p>
              <button
                v-else-if="worksHasMore"
                type="button"
                class="vbox-btn vbox-btn--sm"
                @click="loadWorks(false)"
              >
                加载更多作品
              </button>
              <p v-else class="hg-actor-hint">已展示全部作品</p>
            </div>
          </template>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.hg-actor-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  width: 100%;
}

.hg-actor-head-tools {
  padding-left: var(--space-2);
}

.hg-actor-status-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.hg-actor-status-meta > :first-child {
  flex: none;
  color: var(--text-faint);
}

.hg-actor-status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-actor-refresh {
  flex: none;
}

.hg-actor-gate {
  flex: 1;
  justify-content: center;
}

.hg-actor-scroll {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.hg-actor-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding-bottom: var(--space-4);
}

.hg-actor-hero {
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
  padding: var(--space-4);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg);
  background: var(--surface-card, var(--surface-2));
}

.hg-actor-avatar,
.hg-actor-avatar-skeleton {
  flex: none;
  width: 72px;
  height: 72px;
  overflow: hidden;
  border-radius: 50%;
  background: var(--surface-inset);
}

.hg-actor-avatar-skeleton {
  background: var(--surface-2, rgba(255, 255, 255, 0.08));
}

.hg-actor-main,
.hg-actor-lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.hg-actor-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.hg-actor-name {
  margin: 0;
  overflow: hidden;
  color: var(--text);
  font-size: var(--fs-title);
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-actor-follow {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  height: 28px;
  padding: 0 var(--space-3);
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background: var(--accent, #fff);
  color: var(--text-on-accent, #0b0f17);
  font-size: var(--fs-meta);
  font-weight: 600;
  cursor: pointer;
}

.hg-actor-follow.is-active {
  border-color: var(--border-light);
  background: var(--surface-2, rgba(255, 255, 255, 0.05));
  color: var(--text-muted);
}

.hg-actor-follow:disabled {
  opacity: 0.6;
}

.hg-actor-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.hg-actor-tag {
  padding: calc(var(--space-1) / 4) var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--surface-2, rgba(255, 255, 255, 0.06));
  color: var(--text-muted);
  font-size: calc(var(--fs-meta) * 0.85);
}

.hg-actor-tag.is-primary {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
}

.hg-actor-stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-top: calc(var(--space-1) / 2);
}

.hg-actor-stat {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--text-muted);
  font-size: calc(var(--fs-meta) * 0.95);
}

.hg-actor-stat strong {
  color: var(--text);
  font-size: var(--fs-body);
}

.hg-actor-desc {
  margin: calc(var(--space-1) / 2) 0 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  line-height: 1.55;
  white-space: pre-wrap;
}

.hg-actor-state {
  flex: 1;
  justify-content: center;
}

.hg-actor-works {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
}

.hg-actor-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

.hg-actor-hint {
  margin: 0;
  color: var(--text-faint, var(--text-muted));
  font-size: var(--fs-meta);
}

.hg-actor-more-error {
  margin: 0;
  color: var(--danger, #ff6b6b);
  font-size: var(--fs-meta);
}

@media (max-width: 760px) {
  .hg-actor-status-text {
    max-width: 150px;
  }
}

@media (max-width: 560px) {
  .hg-actor-hero {
    gap: var(--space-3);
    padding: var(--space-3);
  }

  .hg-actor-avatar,
  .hg-actor-avatar-skeleton {
    width: 56px;
    height: 56px;
  }
}
</style>
