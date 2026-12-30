<script setup lang="ts">
// SPDX-License-Identifier: GPL-3.0-only
// Shared icon facade backed by the same @solar-icons/vue set used by VBox.
// Selected/active controls use weight="line-duotone" (unified with VBox host).
import { computed } from 'vue'
import { ArrowLeftIcon } from '@solar-icons/vue/linear/arrow-left'
import { ArrowLeftIcon as ArrowLeftDuotoneIcon } from '@solar-icons/vue/line-duotone/arrow-left'
import { ArrowRightIcon } from '@solar-icons/vue/linear/arrow-right'
import { ArrowRightIcon as ArrowRightDuotoneIcon } from '@solar-icons/vue/line-duotone/arrow-right'
import { AltArrowLeftIcon } from '@solar-icons/vue/linear/alt-arrow-left'
import { AltArrowLeftIcon as AltArrowLeftDuotoneIcon } from '@solar-icons/vue/line-duotone/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/vue/linear/alt-arrow-right'
import { AltArrowRightIcon as AltArrowRightDuotoneIcon } from '@solar-icons/vue/line-duotone/alt-arrow-right'
import { AltArrowUpIcon } from '@solar-icons/vue/linear/alt-arrow-up'
import { AltArrowUpIcon as AltArrowUpDuotoneIcon } from '@solar-icons/vue/line-duotone/alt-arrow-up'
import { BellRingIcon } from '@solar-icons/vue/linear/bell-ring'
import { BellRingIcon as BellRingDuotoneIcon } from '@solar-icons/vue/line-duotone/bell-ring'
import { CalendarIcon } from '@solar-icons/vue/linear/calendar'
import { CalendarIcon as CalendarDuotoneIcon } from '@solar-icons/vue/line-duotone/calendar'
import { ChatSquareDotsIcon } from '@solar-icons/vue/linear/chat-square-dots'
import { ChatSquareDotsIcon as ChatSquareDotsDuotoneIcon } from '@solar-icons/vue/line-duotone/chat-square-dots'
import { ChatSquareLineIcon } from '@solar-icons/vue/linear/chat-square-line'
import { ChatSquareLineIcon as ChatSquareLineDuotoneIcon } from '@solar-icons/vue/line-duotone/chat-square-line'
import { CheckCircleIcon } from '@solar-icons/vue/linear/check-circle'
import { CheckCircleIcon as CheckCircleDuotoneIcon } from '@solar-icons/vue/line-duotone/check-circle'
import { ClapperboardIcon } from '@solar-icons/vue/linear/clapperboard'
import { ClapperboardIcon as ClapperboardDuotoneIcon } from '@solar-icons/vue/line-duotone/clapperboard'
import { CloseIcon } from '@solar-icons/vue/linear/close'
import { CloseIcon as CloseDuotoneIcon } from '@solar-icons/vue/line-duotone/close'
import { CompassIcon } from '@solar-icons/vue/linear/compass'
import { CompassIcon as CompassDuotoneIcon } from '@solar-icons/vue/line-duotone/compass'
import { CopyIcon } from '@solar-icons/vue/linear/copy'
import { CopyIcon as CopyDuotoneIcon } from '@solar-icons/vue/line-duotone/copy'
import { DangerTriangleIcon } from '@solar-icons/vue/linear/danger-triangle'
import { DangerTriangleIcon as DangerTriangleDuotoneIcon } from '@solar-icons/vue/line-duotone/danger-triangle'
import { DownloadIcon } from '@solar-icons/vue/linear/download'
import { DownloadIcon as DownloadDuotoneIcon } from '@solar-icons/vue/line-duotone/download'
import { FlameIcon } from '@solar-icons/vue/linear/flame'
import { FlameIcon as FlameDuotoneIcon } from '@solar-icons/vue/line-duotone/flame'
import { ForwardRightIcon } from '@solar-icons/vue/linear/forward-right'
import { ForwardRightIcon as ForwardRightDuotoneIcon } from '@solar-icons/vue/line-duotone/forward-right'
import { HeartIcon } from '@solar-icons/vue/linear/heart'
import { HeartIcon as HeartDuotoneIcon } from '@solar-icons/vue/line-duotone/heart'
import { HighQualityIcon } from '@solar-icons/vue/linear/high-quality'
import { HighQualityIcon as HighQualityDuotoneIcon } from '@solar-icons/vue/line-duotone/high-quality'
import { HistoryIcon } from '@solar-icons/vue/linear/history'
import { HistoryIcon as HistoryDuotoneIcon } from '@solar-icons/vue/line-duotone/history'
import { HomeIcon } from '@solar-icons/vue/linear/home'
import { HomeIcon as HomeDuotoneIcon } from '@solar-icons/vue/line-duotone/home'
import { InfoCircleIcon } from '@solar-icons/vue/linear/info-circle'
import { InfoCircleIcon as InfoCircleDuotoneIcon } from '@solar-icons/vue/line-duotone/info-circle'
import { LinkRoundIcon } from '@solar-icons/vue/linear/link-round'
import { LinkRoundIcon as LinkRoundDuotoneIcon } from '@solar-icons/vue/line-duotone/link-round'
import { LoaderIcon } from '@solar-icons/vue/linear/loader'
import { LoaderIcon as LoaderDuotoneIcon } from '@solar-icons/vue/line-duotone/loader'
import { LogoutIcon } from '@solar-icons/vue/linear/logout'
import { LogoutIcon as LogoutDuotoneIcon } from '@solar-icons/vue/line-duotone/logout'
import { MagicWandIcon } from '@solar-icons/vue/linear/magic-wand'
import { MagicWandIcon as MagicWandDuotoneIcon } from '@solar-icons/vue/line-duotone/magic-wand'
import { MagnifierIcon } from '@solar-icons/vue/linear/magnifier'
import { MagnifierIcon as MagnifierDuotoneIcon } from '@solar-icons/vue/line-duotone/magnifier'
import { MenuDotsIcon } from '@solar-icons/vue/linear/menu-dots'
import { MenuDotsIcon as MenuDotsDuotoneIcon } from '@solar-icons/vue/line-duotone/menu-dots'
import { PauseIcon } from '@solar-icons/vue/linear/pause'
import { PauseIcon as PauseDuotoneIcon } from '@solar-icons/vue/line-duotone/pause'
import { Plane3Icon } from '@solar-icons/vue/linear/plane-3'
import { Plane3Icon as Plane3DuotoneIcon } from '@solar-icons/vue/line-duotone/plane-3'
import { PlayIcon } from '@solar-icons/vue/linear/play'
import { PlayIcon as PlayDuotoneIcon } from '@solar-icons/vue/line-duotone/play'
import { PlaylistIcon } from '@solar-icons/vue/linear/playlist'
import { PlaylistIcon as PlaylistDuotoneIcon } from '@solar-icons/vue/line-duotone/playlist'
import { RankingIcon } from '@solar-icons/vue/linear/ranking'
import { RankingIcon as RankingDuotoneIcon } from '@solar-icons/vue/line-duotone/ranking'
import { RefreshIcon } from '@solar-icons/vue/linear/refresh'
import { RefreshIcon as RefreshDuotoneIcon } from '@solar-icons/vue/line-duotone/refresh'
import { RepeatIcon } from '@solar-icons/vue/linear/repeat'
import { RepeatIcon as RepeatDuotoneIcon } from '@solar-icons/vue/line-duotone/repeat'
import { SkipNextIcon } from '@solar-icons/vue/linear/skip-next'
import { SkipNextIcon as SkipNextDuotoneIcon } from '@solar-icons/vue/line-duotone/skip-next'
import { SkipPreviousIcon } from '@solar-icons/vue/linear/skip-previous'
import { SkipPreviousIcon as SkipPreviousDuotoneIcon } from '@solar-icons/vue/line-duotone/skip-previous'
import { SmileCircleIcon } from '@solar-icons/vue/linear/smile-circle'
import { SmileCircleIcon as SmileCircleDuotoneIcon } from '@solar-icons/vue/line-duotone/smile-circle'
import { SparklesIcon } from '@solar-icons/vue/linear/sparkles'
import { SparklesIcon as SparklesDuotoneIcon } from '@solar-icons/vue/line-duotone/sparkles'
import { StarIcon } from '@solar-icons/vue/linear/star'
import { StarIcon as StarDuotoneIcon } from '@solar-icons/vue/line-duotone/star'
import { TuningIcon } from '@solar-icons/vue/linear/tuning'
import { TuningIcon as TuningDuotoneIcon } from '@solar-icons/vue/line-duotone/tuning'
import { UserIcon } from '@solar-icons/vue/linear/user'
import { UserIcon as UserDuotoneIcon } from '@solar-icons/vue/line-duotone/user'
import { UserCheckRoundedIcon } from '@solar-icons/vue/linear/user-check-rounded'
import { UserCheckRoundedIcon as UserCheckRoundedDuotoneIcon } from '@solar-icons/vue/line-duotone/user-check-rounded'
import { UserPlusRoundedIcon } from '@solar-icons/vue/linear/user-plus-rounded'
import { UserPlusRoundedIcon as UserPlusRoundedDuotoneIcon } from '@solar-icons/vue/line-duotone/user-plus-rounded'
import { UsersGroupRoundedIcon } from '@solar-icons/vue/linear/users-group-rounded'
import { UsersGroupRoundedIcon as UsersGroupRoundedDuotoneIcon } from '@solar-icons/vue/line-duotone/users-group-rounded'
import { VideocameraIcon } from '@solar-icons/vue/linear/videocamera'
import { VideocameraIcon as VideocameraDuotoneIcon } from '@solar-icons/vue/line-duotone/videocamera'
import { VolumeCrossIcon } from '@solar-icons/vue/linear/volume-cross'
import { VolumeCrossIcon as VolumeCrossDuotoneIcon } from '@solar-icons/vue/line-duotone/volume-cross'
import { VolumeLoudIcon } from '@solar-icons/vue/linear/volume-loud'
import { VolumeLoudIcon as VolumeLoudDuotoneIcon } from '@solar-icons/vue/line-duotone/volume-loud'

const props = withDefaults(
  defineProps<{
    name: string
    size?: number | string
    strokeWidth?: number
    filled?: boolean
    weight?: 'linear' | 'line-duotone'
  }>(),
  { size: 20, strokeWidth: 1.5, filled: false, weight: 'linear' },
)

const ICONS = {
  home: { linear: HomeIcon, lineDuotone: HomeDuotoneIcon },
  search: { linear: MagnifierIcon, lineDuotone: MagnifierDuotoneIcon },
  compass: { linear: CompassIcon, lineDuotone: CompassDuotoneIcon },
  ranking: { linear: RankingIcon, lineDuotone: RankingDuotoneIcon },
  calendar: { linear: CalendarIcon, lineDuotone: CalendarDuotoneIcon },
  wand: { linear: MagicWandIcon, lineDuotone: MagicWandDuotoneIcon },
  history: { linear: HistoryIcon, lineDuotone: HistoryDuotoneIcon },
  user: { linear: UserIcon, lineDuotone: UserDuotoneIcon },
  userCheck: { linear: UserCheckRoundedIcon, lineDuotone: UserCheckRoundedDuotoneIcon },
  userPlus: { linear: UserPlusRoundedIcon, lineDuotone: UserPlusRoundedDuotoneIcon },
  users: { linear: UsersGroupRoundedIcon, lineDuotone: UsersGroupRoundedDuotoneIcon },
  play: { linear: PlayIcon, lineDuotone: PlayDuotoneIcon },
  pause: { linear: PauseIcon, lineDuotone: PauseDuotoneIcon },
  heart: { linear: HeartIcon, lineDuotone: HeartDuotoneIcon },
  bellRing: { linear: BellRingIcon, lineDuotone: BellRingDuotoneIcon },
  'bell-ring': { linear: BellRingIcon, lineDuotone: BellRingDuotoneIcon },
  forward: { linear: ForwardRightIcon, lineDuotone: ForwardRightDuotoneIcon },
  'forward-right': { linear: ForwardRightIcon, lineDuotone: ForwardRightDuotoneIcon },
  flame: { linear: FlameIcon, lineDuotone: FlameDuotoneIcon },
  star: { linear: StarIcon, lineDuotone: StarDuotoneIcon },
  copy: { linear: CopyIcon, lineDuotone: CopyDuotoneIcon },
  link: { linear: LinkRoundIcon, lineDuotone: LinkRoundDuotoneIcon },
  send: { linear: Plane3Icon, lineDuotone: Plane3DuotoneIcon },
  plane3: { linear: Plane3Icon, lineDuotone: Plane3DuotoneIcon },
  refresh: { linear: RefreshIcon, lineDuotone: RefreshDuotoneIcon },
  clapperboard: { linear: ClapperboardIcon, lineDuotone: ClapperboardDuotoneIcon },
  film: { linear: VideocameraIcon, lineDuotone: VideocameraDuotoneIcon },
  alert: { linear: DangerTriangleIcon, lineDuotone: DangerTriangleDuotoneIcon },
  info: { linear: InfoCircleIcon, lineDuotone: InfoCircleDuotoneIcon },
  sparkles: { linear: SparklesIcon, lineDuotone: SparklesDuotoneIcon },
  arrowRight: { linear: ArrowRightIcon, lineDuotone: ArrowRightDuotoneIcon },
  arrowLeft: { linear: ArrowLeftIcon, lineDuotone: ArrowLeftDuotoneIcon },
  altArrowLeft: { linear: AltArrowLeftIcon, lineDuotone: AltArrowLeftDuotoneIcon },
  altArrowRight: { linear: AltArrowRightIcon, lineDuotone: AltArrowRightDuotoneIcon },
  altArrowUp: { linear: AltArrowUpIcon, lineDuotone: AltArrowUpDuotoneIcon },
  'alt-arrow-left': { linear: AltArrowLeftIcon, lineDuotone: AltArrowLeftDuotoneIcon },
  'alt-arrow-right': { linear: AltArrowRightIcon, lineDuotone: AltArrowRightDuotoneIcon },
  'alt-arrow-up': { linear: AltArrowUpIcon, lineDuotone: AltArrowUpDuotoneIcon },
  check: { linear: CheckCircleIcon, lineDuotone: CheckCircleDuotoneIcon },
  close: { linear: CloseIcon, lineDuotone: CloseDuotoneIcon },
  message: { linear: ChatSquareDotsIcon, lineDuotone: ChatSquareDotsDuotoneIcon },
  comment: { linear: ChatSquareDotsIcon, lineDuotone: ChatSquareDotsDuotoneIcon },
  'chat-square-dots': { linear: ChatSquareDotsIcon, lineDuotone: ChatSquareDotsDuotoneIcon },
  danmaku: { linear: ChatSquareLineIcon, lineDuotone: ChatSquareLineDuotoneIcon },
  'chat-square-line': { linear: ChatSquareLineIcon, lineDuotone: ChatSquareLineDuotoneIcon },
  smileCircle: { linear: SmileCircleIcon, lineDuotone: SmileCircleDuotoneIcon },
  'smile-circle': { linear: SmileCircleIcon, lineDuotone: SmileCircleDuotoneIcon },
  more: { linear: MenuDotsIcon, lineDuotone: MenuDotsDuotoneIcon },
  volume: { linear: VolumeLoudIcon, lineDuotone: VolumeLoudDuotoneIcon },
  mute: { linear: VolumeCrossIcon, lineDuotone: VolumeCrossDuotoneIcon },
  filter: { linear: TuningIcon, lineDuotone: TuningDuotoneIcon },
  skipBack: { linear: SkipPreviousIcon, lineDuotone: SkipPreviousDuotoneIcon },
  skipForward: { linear: SkipNextIcon, lineDuotone: SkipNextDuotoneIcon },
  download: { linear: DownloadIcon, lineDuotone: DownloadDuotoneIcon },
  list: { linear: PlaylistIcon, lineDuotone: PlaylistDuotoneIcon },
  loader: { linear: LoaderIcon, lineDuotone: LoaderDuotoneIcon },
  quality: { linear: HighQualityIcon, lineDuotone: HighQualityDuotoneIcon },
  repeat: { linear: RepeatIcon, lineDuotone: RepeatDuotoneIcon },
  logout: { linear: LogoutIcon, lineDuotone: LogoutDuotoneIcon },
} as const

const fallback = { linear: InfoCircleIcon, lineDuotone: InfoCircleDuotoneIcon }

const icon = computed(() => {
  const entry = ICONS[props.name as keyof typeof ICONS] ?? fallback
  return props.weight === 'line-duotone' ? entry.lineDuotone : entry.linear
})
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
