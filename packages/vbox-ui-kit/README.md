# VBox Video Plugin UI Kit

可跨视频插件复用的 Vue 组件包，样式来自 VBox 宿主注入的公开 UI Kit（`VBox/src/styles/vbox-ui-kit.css` 的 `.vbox-video-*` 类），因此 `vbox-hongguo`、`vbox-douyin` 及后续视频插件共用同一份评论面板 / 选集面板结构与视觉。

## 组件

- `VideoCommentDrawer`：右侧评论 + 弹幕抽屉，含分页加载、自动触底加载、发表评论、评论点赞、关注作者、发送弹幕、错误与空态。
- `VideoEpisodeSheet`：底部虚拟化选集面板（固定 112px 卡片、`translate3d` 窗口、覆盖式滚动条、当前集对齐第一位、进度条、加载更多）。
- `VideoBuffering`：居中玻璃胶囊加载提示（统一红果短剧的「正在打开视频…」样式）。
- `MediaCover`：经 `vbox.media.image` 代理并缓存远程封面。
- `AppIcon`：Solar Icons 图标封装，支持 `weight="linear"`（默认）和 `weight="line-duotone"`。**选中 / 开启态统一使用 `line-duotone`**（如已点赞 `heart`、已收藏 `star`、已追更 `bell-ring`、已预约 `star/check`、已关注 `userCheck`、当前评论/弹幕 Tab 与开启的弹幕），普通态保持 `linear`；红果 / 抖音插件内的 `AppIcon.vue` 只是此组件的薄封装。
- 类型：`VideoComment`、`VideoCommentPage`、`VideoDanmaku`、`VideoDanmakuPage`、`VideoEpisode`、`VideoEpisodeProgress`。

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
