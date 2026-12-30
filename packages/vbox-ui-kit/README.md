# VBox Video Plugin UI Kit

可跨视频插件复用的 Vue 组件包，样式来自 VBox 宿主注入的公开 UI Kit（`VBox/src/styles/vbox-ui-kit.css` 的 `.vbox-video-*` 类），因此 `vbox-hongguo`、`vbox-douyin` 及后续视频插件共用同一份评论面板 / 选集面板结构与视觉。

## 组件

- `VideoCommentDrawer`：右侧评论 + 弹幕抽屉，含分页加载、自动触底加载、发表评论、评论点赞、关注作者、发送弹幕、错误与空态；传入 `loadReplies(comment, cursor)` / `submitReply(comment, text, replyTo)` 后支持展开评论回复、回复分页加载更多与回复某条评论（UI Kit 1.3.0）。
- `VideoEpisodeSheet`：底部虚拟化选集面板（固定 112px 卡片、`translate3d` 窗口、覆盖式滚动条、当前集对齐第一位、进度条、加载更多）。
- `VideoBuffering`：居中玻璃胶囊加载提示（统一红果短剧的「正在打开视频…」样式）。
- `VideoPosterCard`：基于宿主 `.vbox-poster-card` 的海报卡片（封面、角标、进度、标题/副标题/简介、`actions` 插槽、键盘可访问），通过 `open` 事件回传点击。
- `VideoPosterGrid`：基于宿主 `.vbox-poster-grid` 的响应式海报网格，内置按列数自适应的骨架、空态、错误重试、分页加载更多与自动触底加载（UI Kit 1.4.0）。
- `VideoPosterShelf`：基于宿主 `.vbox-video-shelf-*` 的横向海报货架，含标题/更多、左右滚动箭头与滚轮横滑（UI Kit 1.4.0）。
- `TextTabs`：基于宿主 `.vbox-text-tabs*` 的横向可滚动文字标签（二级 Tab），支持滚轮横滚、左右边界箭头点击滚动与当前项自动滚入视野。
- `BackTopButton`：基于宿主 `.vbox-back-top` 的右下角返回顶部浮动按钮，由页面根据滚动位置传入 `visible` 控制显隐。
- `PageScroll`：基于 `ElScrollbar` + `.vbox-page-scroll` / `.vbox-back-top` 的页面级滚动壳，统一处理整页滚动、返回顶部按钮显示与平滑滚动；支持 `fill` / `backTop` / `backTopThreshold`、转发 `@scroll`，并暴露 `scrollToTop` / `setScrollTop` / `setScrollLeft` / `scrollTo` / `update`。整页滚动页面优先使用它，不要每页重复写 `scrollRef` 与返回顶部逻辑。
- `MediaCover`：经 `vbox.media.image` 代理并缓存远程封面。
- `AppIcon`：Solar Icons 图标封装，支持 `weight="linear"`（默认）和 `weight="line-duotone"`。**选中 / 开启态统一使用 `line-duotone`**（如已点赞 `heart`、已收藏 `star`、已追更 `bell-ring`、已预约 `star/check`、已关注 `userCheck`、当前评论/弹幕 Tab 与开启的弹幕），普通态保持 `linear`；红果 / 抖音插件内的 `AppIcon.vue` 只是此组件的薄封装。
- 类型：`VideoComment`、`VideoCommentPage`、`VideoDanmaku`、`VideoDanmakuPage`、`VideoEpisode`、`VideoEpisodeProgress`、`VideoPosterBadge`、`VideoPosterItem`。`VideoComment` 可选 `replyCount`（一级评论下的回复数）与 `parentId`（回复所属的一级评论）；`VideoCommentPage.nextCursor` 为空时视为没有更多回复。
- 防盗链图床：`MediaCover` 支持 `referer` / `userAgent` 透传给 `vbox.media.image()`；`VideoPosterGrid` / `VideoPosterShelf` / `VideoPosterCard` / `VideoEpisodeSheet` 支持 `coverReferer` / `coverUserAgent`（`VideoPosterItem` 也可带同名字段，单条优先）；`VideoCommentDrawer` 支持 `mediaReferer` / `mediaUserAgent` 用于评论与回复头像。

## 评论回复（UI Kit 1.3.0）

```ts
const loadReplies = async (comment: VideoComment, cursor: string | null) => {
  // 返回 { items, nextCursor }；items 为回复列表，nextCursor 为 null 表示已加载完
}

const submitReply = async (comment: VideoComment, text: string, replyTo?: VideoComment) => {
  // 发送回复；返回新回复对象（自动追加到列表）或 void（随后重新加载该评论回复）
}
```

两个回调都可省略；未提供时 `VideoCommentDrawer` 保持一级评论展示，不渲染回复入口，兼容旧插件。回复区样式由宿主注入的 `.vbox-video-comment-actions` / `.vbox-video-comment-replies` / `.vbox-video-comment-reply*` 提供，组件内不写额外面板 CSS。

## 海报网格与货架（UI Kit 1.4.0）

```ts
const posters: VideoPosterItem[] = dramas.map((d) => ({
  id: d.id,
  title: d.title,
  cover: d.coverUrl,
  subtitle: `${d.episodeTotal}集 · ${d.score || d.year}`,
  badge: d.score ? { text: d.score, tone: 'rating' } : null,
}))
```

```vue
<VideoPosterShelf title="热播推荐" :items="posters.slice(0, 12)" @open="openDetail" @more="goLibrary" />
<VideoPosterGrid :items="posters" :has-more="hasMore" :loading="loading" @open="openDetail" @load-more="loadMore" />
```

网格与货架复用宿主注入的 `.vbox-poster-grid` / `.vbox-poster-card` / `.vbox-poster-skeleton` / `.vbox-video-shelf-*` 类，插件不另写一套卡片与货架视觉。

## 接入

`vite.config.ts`：

```ts
import { fileURLToPath, URL } from 'node:url'

const uiKitRoot = fileURLToPath(new URL('../../packages/vbox-ui-kit', import.meta.url))
// resolve.alias: [{ find: /^@vbox\/ui-kit$/, replacement: path.join(uiKitRoot, 'index.ts') }]
// server.fs.allow: 包含仓库根目录，避免 Vite 拒绝读取包外源码
```

`tsconfig.json`：

```json
{
  "compilerOptions": {
    "paths": {
      "@vbox/ui-kit": ["../../packages/vbox-ui-kit/index.ts"]
    }
  }
}
```

组件只用宿主 UI Kit 样式，不要再写一份 `.dy-*` / `.hg-*` 面板 CSS。数据由插件通过回调和插槽注入，写法参考：

- `plugins/vbox-hongguo/src/components/CommentDrawer.vue`、`EpisodeSheet.vue`
- `plugins/vbox-douyin/src/components/CommentDrawer.vue`、`EpisodeSheet.vue`
