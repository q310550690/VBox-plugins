<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared icon facade backed by the same @solar-icons/vue set used by VBox.
import { computed } from 'vue'
import { ArrowLeftIcon } from '@solar-icons/vue/linear/arrow-left'
import { ArrowRightIcon } from '@solar-icons/vue/linear/arrow-right'
import { CalendarIcon } from '@solar-icons/vue/linear/calendar'
import { ChatSquareDotsIcon } from '@solar-icons/vue/linear/chat-square-dots'
import { ChatSquareLineIcon } from '@solar-icons/vue/linear/chat-square-line'
import { CheckCircleIcon } from '@solar-icons/vue/linear/check-circle'
import { ClapperboardIcon } from '@solar-icons/vue/linear/clapperboard'
import { CloseIcon } from '@solar-icons/vue/linear/close'
import { CompassIcon } from '@solar-icons/vue/linear/compass'
import { CopyIcon } from '@solar-icons/vue/linear/copy'
import { DangerTriangleIcon } from '@solar-icons/vue/linear/danger-triangle'
import { FlameIcon } from '@solar-icons/vue/linear/flame'
import { HeartIcon } from '@solar-icons/vue/linear/heart'
import { HighQualityIcon } from '@solar-icons/vue/linear/high-quality'
import { HistoryIcon } from '@solar-icons/vue/linear/history'
import { HomeIcon } from '@solar-icons/vue/linear/home'
import { InfoCircleIcon } from '@solar-icons/vue/linear/info-circle'
import { LinkRoundIcon } from '@solar-icons/vue/linear/link-round'
import { LoaderIcon } from '@solar-icons/vue/linear/loader'
import { LogoutIcon } from '@solar-icons/vue/linear/logout'
import { MagicWandIcon } from '@solar-icons/vue/linear/magic-wand'
import { MagnifierIcon } from '@solar-icons/vue/linear/magnifier'
import { MenuDotsIcon } from '@solar-icons/vue/linear/menu-dots'
import { ForwardRightIcon } from '@solar-icons/vue/linear/forward-right'
import { PauseIcon } from '@solar-icons/vue/linear/pause'
import { Plane3Icon } from '@solar-icons/vue/linear/plane-3'
import { PlayIcon } from '@solar-icons/vue/linear/play'
import { PlaylistIcon } from '@solar-icons/vue/linear/playlist'
import { RankingIcon } from '@solar-icons/vue/linear/ranking'
import { RefreshIcon } from '@solar-icons/vue/linear/refresh'
import { RepeatIcon } from '@solar-icons/vue/linear/repeat'
import { SkipNextIcon } from '@solar-icons/vue/linear/skip-next'
import { SkipPreviousIcon } from '@solar-icons/vue/linear/skip-previous'
import { SmileCircleIcon } from '@solar-icons/vue/linear/smile-circle'
import { SparklesIcon } from '@solar-icons/vue/linear/sparkles'
import { StarIcon } from '@solar-icons/vue/linear/star'
import { TuningIcon } from '@solar-icons/vue/linear/tuning'
import { UserIcon } from '@solar-icons/vue/linear/user'
import { UserCheckRoundedIcon } from '@solar-icons/vue/linear/user-check-rounded'
import { UserPlusRoundedIcon } from '@solar-icons/vue/linear/user-plus-rounded'
import { UsersGroupRoundedIcon } from '@solar-icons/vue/linear/users-group-rounded'
import { VideocameraIcon } from '@solar-icons/vue/linear/videocamera'
import { VolumeCrossIcon } from '@solar-icons/vue/linear/volume-cross'
import { VolumeLoudIcon } from '@solar-icons/vue/linear/volume-loud'

const props = withDefaults(
  defineProps<{
    name: string
    size?: number | string
    strokeWidth?: number
    filled?: boolean
  }>(),
  { size: 20, strokeWidth: 1.5, filled: false },
)

const ICONS = {
  home: HomeIcon,
  search: MagnifierIcon,
  compass: CompassIcon,
  ranking: RankingIcon,
  calendar: CalendarIcon,
  wand: MagicWandIcon,
  history: HistoryIcon,
  user: UserIcon,
  userCheck: UserCheckRoundedIcon,
  userPlus: UserPlusRoundedIcon,
  users: UsersGroupRoundedIcon,
  play: PlayIcon,
  pause: PauseIcon,
  heart: HeartIcon,
  forward: ForwardRightIcon,
  'forward-right': ForwardRightIcon,
  flame: FlameIcon,
  star: StarIcon,
  copy: CopyIcon,
  link: LinkRoundIcon,
  send: Plane3Icon,
  plane3: Plane3Icon,
  refresh: RefreshIcon,
  clapperboard: ClapperboardIcon,
  film: VideocameraIcon,
  alert: DangerTriangleIcon,
  info: InfoCircleIcon,
  sparkles: SparklesIcon,
  arrowRight: ArrowRightIcon,
  arrowLeft: ArrowLeftIcon,
  check: CheckCircleIcon,
  close: CloseIcon,
  message: ChatSquareDotsIcon,
  comment: ChatSquareDotsIcon,
  'chat-square-dots': ChatSquareDotsIcon,
  danmaku: ChatSquareLineIcon,
  'chat-square-line': ChatSquareLineIcon,
  smileCircle: SmileCircleIcon,
  'smile-circle': SmileCircleIcon,
  more: MenuDotsIcon,
  volume: VolumeLoudIcon,
  mute: VolumeCrossIcon,
  filter: TuningIcon,
  skipBack: SkipPreviousIcon,
  skipForward: SkipNextIcon,
  list: PlaylistIcon,
  loader: LoaderIcon,
  quality: HighQualityIcon,
  repeat: RepeatIcon,
  logout: LogoutIcon,
} as const

const icon = computed(() => ICONS[props.name as keyof typeof ICONS] ?? InfoCircleIcon)
</script>

<template>
  <component
    :is="icon"
    class="app-icon solar-icon"
    :size="size"
    :stroke-width="strokeWidth"
    :alt="filled ? '' : undefined"
  />
</template>
