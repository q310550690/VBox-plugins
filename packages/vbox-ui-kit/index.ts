// SPDX-License-Identifier: GPL-3.0-only
// VBox video-plugin UI Kit: shared Vue components backed by the public
// .vbox-video-* classes injected by the VBox host (<style id="vbox-ui-kit">).
export { default as AppIcon } from './AppIcon.vue'
export { default as BackTopButton } from './BackTopButton.vue'
export { default as MediaCover } from './MediaCover.vue'
export { default as PageScroll } from './PageScroll.vue'
export { default as TextTabs } from './TextTabs.vue'
export type { TextTabItem } from './TextTabs.vue'
export { default as VideoBuffering } from './VideoBuffering.vue'
export { default as VideoCommentDrawer } from './VideoCommentDrawer.vue'
export { default as VideoEpisodeSheet } from './VideoEpisodeSheet.vue'
export { default as VideoPosterCard } from './VideoPosterCard.vue'
export { default as VideoPosterGrid } from './VideoPosterGrid.vue'
export { default as VideoPosterShelf } from './VideoPosterShelf.vue'
export { VIDEO_EMOJI_OPTIONS } from './emoji'
export type {
  VideoComment,
  VideoCommentPage,
  VideoDanmaku,
  VideoDanmakuPage,
  VideoEpisode,
  VideoEpisodeProgress,
  VideoPosterBadge,
  VideoPosterItem,
} from './types'
