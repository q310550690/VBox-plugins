<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Full series metadata sheet: cover, status, counts, author/copyright,
// categories, synopsis and cast list.
import { computed, onBeforeUnmount, watch } from 'vue'
import { ElScrollbar } from 'element-plus'
import AppIcon from './AppIcon.vue'
import MediaCover from './MediaCover.vue'
import type { VideoDetail } from '../api/types'
import { formatCount, formatTime } from '../format'

const props = withDefaults(
  defineProps<{
    open: boolean
    detail: VideoDetail | null
    fallbackTitle?: string
    fallbackCover?: string
    fallbackDescription?: string
    following?: boolean
  }>(),
  {
    fallbackTitle: '',
    fallbackCover: '',
    fallbackDescription: '',
    following: false,
  },
)

const emit = defineEmits<{
  (e: 'close'): void
}>()

const title = computed(
  () => props.detail?.series.title || props.fallbackTitle || '红果短剧',
)
const cover = computed(() => props.detail?.series.cover || props.fallbackCover || '')
const description = computed(
  () => props.detail?.series.description || props.fallbackDescription || '暂无剧情简介。',
)

const tags = computed(() => {
  const out: string[] = []
  const push = (value: string) => {
    const text = value.trim()
    if (text && !out.includes(text)) out.push(text)
  }
  for (const tag of props.detail?.series.tags || []) push(tag)
  for (const category of props.detail?.categories || []) push(category)
  return out
})

const episodeCount = computed(() => {
  const detail = props.detail
  if (!detail) return 0
  return Math.max(detail.series.episodeCount || 0, detail.episodes.length)
})

function formattedCreateTime(raw: number): string {
  if (!Number.isFinite(raw) || raw <= 0) return ''
  const timestamp = raw < 1_000_000_000_000 ? raw * 1000 : raw
  const text = formatTime(timestamp)
  return text === '—' ? '' : text
}

const facts = computed(() => {
  const detail = props.detail
  if (!detail) return []
  const rows: Array<{ label: string; value: string; wide?: boolean }> = []
  if (detail.status) rows.push({ label: '状态', value: detail.status })
  if (episodeCount.value > 0) rows.push({ label: '集数', value: `全 ${episodeCount.value} 集` })
  if (detail.playCount > 0) rows.push({ label: '播放', value: formatCount(detail.playCount) })
  if (detail.followedCount > 0) rows.push({ label: '追剧', value: formatCount(detail.followedCount) })
  rows.push({ label: '作者 / 版权', value: detail.copyright || '红果短剧' })
  const created = formattedCreateTime(detail.createTime)
  if (created) rows.push({ label: '上架时间', value: created })
  if (detail.series.id) rows.push({ label: '剧集 ID', value: detail.series.id })
  return rows
})

const cast = computed(() => props.detail?.celebrities || [])

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (typeof window === 'undefined') return
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Transition name="hg-episode-layer">
    <div v-if="open" class="hg-episode-layer">
      <div class="hg-episode-backdrop" @click="emit('close')"></div>
      <section
        class="hg-episode-sheet hg-series-info-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="剧集完整信息"
        @click.stop
        @wheel.stop
      >
        <header class="hg-episode-head">
          <div class="hg-episode-head-main">
            <div class="hg-sheet-title">
              <AppIcon name="info" :size="16" />
              <span>剧集完整信息</span>
              <small v-if="title">{{ title }}</small>
            </div>
          </div>
          <button type="button" class="hg-icon-btn" aria-label="关闭剧集信息" @click="emit('close')">
            <AppIcon name="close" :size="16" />
          </button>
        </header>

        <ElScrollbar class="hg-episode-scroll">
          <div class="hg-series-info">
            <div class="hg-series-info-hero">
              <div class="hg-series-info-cover">
                <MediaCover :src="cover" :alt="`${title} 封面`" fill icon="clapperboard" />
              </div>
              <div class="hg-series-info-head">
                <h2 class="hg-series-info-title">{{ title }}</h2>
                <div v-if="detail" class="hg-series-info-chips">
                  <span v-if="detail.status" class="hg-series-info-chip is-strong">
                    {{ detail.status }}
                  </span>
                  <span v-if="episodeCount > 0" class="hg-series-info-chip">
                    全 {{ episodeCount }} 集
                  </span>
                  <span v-if="following" class="hg-series-info-chip is-accent">
                    已追更
                  </span>
                </div>
                <div v-if="tags.length" class="hg-series-info-tags">
                  <span v-for="tag in tags" :key="tag">{{ tag }}</span>
                </div>
                <dl v-if="facts.length" class="hg-series-info-facts">
                  <div
                    v-for="row in facts"
                    :key="row.label"
                    class="hg-series-info-fact"
                    :class="{ 'is-wide': row.wide }"
                  >
                    <dt>{{ row.label }}</dt>
                    <dd :title="row.value">{{ row.value }}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <section class="hg-series-info-section" aria-label="剧情简介">
              <h3 class="hg-series-info-section-title">
                <AppIcon name="clapperboard" :size="14" />
                <span>剧情简介</span>
              </h3>
              <p class="hg-series-info-desc">{{ description }}</p>
            </section>

            <section class="hg-series-info-section" aria-label="演职人员">
              <h3 class="hg-series-info-section-title">
                <AppIcon name="users" :size="14" />
                <span>演职人员</span>
                <small v-if="cast.length">{{ cast.length }} 人</small>
              </h3>
              <div v-if="cast.length" class="hg-series-info-cast">
                <div
                  v-for="(person, index) in cast"
                  :key="`${person.name}|${person.role}|${index}`"
                  class="hg-series-info-person"
                >
                  <span class="hg-series-info-avatar">
                    <MediaCover
                      :src="person.avatar"
                      :alt="`${person.name || '演职人员'} 头像`"
                      fill
                      icon="user"
                      :fallback-text="(person.name || '演').slice(0, 1)"
                    />
                  </span>
                  <span class="hg-series-info-person-body">
                    <span class="hg-series-info-person-top">
                      <strong>{{ person.name || '未署名' }}</strong>
                      <span v-if="person.role" class="hg-series-info-role">{{ person.role }}</span>
                    </span>
                    <span v-if="person.intro" class="hg-series-info-intro">{{ person.intro }}</span>
                  </span>
                </div>
              </div>
              <p v-else class="hg-series-info-empty">暂无演职人员信息</p>
            </section>
          </div>
        </ElScrollbar>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.hg-series-info-sheet {
  width: min(760px, 100vw);
  height: min(76vh, 760px);
  max-height: 76vh;
}

.hg-series-info {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: calc(var(--space-1) / 2) var(--space-1) var(--space-3) 0;
}

.hg-series-info-hero {
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
}

.hg-series-info-cover {
  flex: none;
  width: 132px;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.06);
}

.hg-series-info-head {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.hg-series-info-title {
  margin: 0;
  color: rgba(255, 255, 255, 0.94);
  font-size: var(--fs-title);
  font-weight: 650;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.hg-series-info-chips,
.hg-series-info-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.hg-series-info-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.76);
  font-size: calc(var(--fs-meta) * 0.9);
  font-weight: 600;
}

.hg-series-info-chip.is-strong {
  background: rgba(255, 255, 255, 0.14);
  color: rgba(255, 255, 255, 0.92);
}

.hg-series-info-chip.is-accent {
  border-color: color-mix(in srgb, var(--accent, #8ab4ff) 50%, transparent);
  background: color-mix(in srgb, var(--accent, #8ab4ff) 18%, transparent);
  color: color-mix(in srgb, var(--accent, #8ab4ff) 60%, #fff);
}

.hg-series-info-tags span {
  padding: 1px var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(255, 255, 255, 0.56);
  font-size: calc(var(--fs-meta) * 0.85);
}

.hg-series-info-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-1) var(--space-3);
  margin: var(--space-1) 0 0;
}

.hg-series-info-fact {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  min-width: 0;
  font-size: calc(var(--fs-meta) * 0.95);
  line-height: 1.45;
}

.hg-series-info-fact dt {
  flex: none;
  color: rgba(255, 255, 255, 0.42);
}

.hg-series-info-fact dd {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.8);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-series-info-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.04);
}

.hg-series-info-section-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: rgba(255, 255, 255, 0.86);
  font-size: var(--fs-body);
  font-weight: 600;
}

.hg-series-info-section-title small {
  color: rgba(255, 255, 255, 0.4);
  font-size: calc(var(--fs-meta) * 0.85);
  font-weight: 500;
}

.hg-series-info-desc {
  margin: 0;
  color: rgba(255, 255, 255, 0.72);
  font-size: var(--fs-body);
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hg-series-info-cast {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.hg-series-info-person {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.04);
}

.hg-series-info-avatar {
  flex: none;
  width: 42px;
  height: 42px;
  overflow: hidden;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
}

.hg-series-info-person-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.hg-series-info-person-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.hg-series-info-person-top strong {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.9);
  font-size: var(--fs-meta);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hg-series-info-role {
  flex: none;
  padding: 1px var(--space-2);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.62);
  font-size: calc(var(--fs-meta) * 0.78);
}

.hg-series-info-intro {
  display: -webkit-box;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.46);
  font-size: calc(var(--fs-meta) * 0.9);
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.hg-series-info-empty {
  margin: 0;
  padding: var(--space-3) 0;
  color: rgba(255, 255, 255, 0.46);
  font-size: var(--fs-meta);
  text-align: center;
}

@media (max-width: 640px) {
  .hg-series-info-hero {
    flex-direction: column;
  }

  .hg-series-info-cover {
    width: 104px;
  }

  .hg-series-info-cast {
    grid-template-columns: 1fr;
  }
}
</style>
