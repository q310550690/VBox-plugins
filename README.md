# VBox 插件源码库

所有 VBox 应用型插件（`.vboxpkg`）的源码集中在这个仓库。VBox 设置 → 插件 → 插件仓库会读取本仓库 `main` 分支的索引：

```text
https://raw.githubusercontent.com/q310550690/VBox-plugins/main/catalog/index.json
```

## 目录结构

```text
VBox-plugins/
├─ .github/workflows/
│  └─ release.yml              # 打 tag 时构建、创建 Release 并更新 catalog/index.json
├─ plugins/
│  ├─ README.md
│  ├─ vbox-hello/              # 能力演示静态插件
│  ├─ vbox-hongguo/            # 红果短剧插件
│  ├─ vbox-douyin/             # 抖音插件
│  └─ vbox-renren/             # 人人视频插件（免登录 MVP）
├─ catalog/
│  └─ index.json               # 插件仓库索引（VBox schemaVersion 1），由发布流程自动更新
├─ scripts/
│  ├─ resolve-tag.mjs          # 从 <plugin>-v<version> tag 解析插件与版本
│  └─ update-index.mjs         # 把新版本登记到 catalog/index.json
├─ .gitignore
└─ README.md
```

## 新增或迁移插件

插件目录名统一使用 `vbox-<名称>`（小写字母、数字和连字符，例如 `vbox-hongguo`）；发布 tag、`.vboxpkg` 文件名与 `package.json` 的 `name` 都沿用同一个目录名。

把插件目录放到 `plugins/<plugin-dir>/`，至少包含：

```text
plugins/<plugin-dir>/
├─ plugin.json                 # 插件清单（id / version / sdk / rating / permissions / net ...）
├─ package.json                # dev / build / test / package 脚本
├─ package-lock.json
├─ src/
├─ tests/
└─ scripts/package.mjs         # 生成 <plugin-dir>-<version>.vboxpkg 并打印 sha256
```

每个插件是独立项目，不要跨插件 import。VBox 要求的包内容是根目录 `plugin.json` 和 `dist/`；`node_modules/`、`dist/`、`*.vboxpkg` 不提交到 git。

VBox 插件开发文档与 SDK 类型声明来自 VBox 主仓库 `src/docs/plugins/`。

### 视频插件共享 UI Kit

`packages/vbox-ui-kit/` 提供可跨视频插件复用的 Vue 组件（`VideoCommentDrawer` 评论/回复/弹幕抽屉、`VideoEpisodeSheet` 虚拟化选集面板、`VideoBuffering` 加载胶囊、`VideoPosterCard` / `VideoPosterGrid` / `VideoPosterShelf` 海报卡片、网格与横向货架、`MediaCover`、`AppIcon`），视觉样式与覆盖层动画由 VBox 宿主注入的 `.vbox-video-*` / `.vbox-poster-*` 公共类提供（`VBox/src/styles/vbox-ui-kit.css`）。UI Kit 1.3.0 起 `VideoCommentDrawer` 支持传入 `loadReplies` / `submitReply` 回调展开、分页加载与发表评论回复；UI Kit 1.4.0 补齐海报货架/网格布局，包含骨架屏、空态、错误重试与触底加载更多。

新视频插件复用方式：在 `vite.config.ts` 中把 `@vbox/ui-kit` 指向 `../../packages/vbox-ui-kit/index.ts`，并在 `tsconfig.json` 的 `paths` 中添加 `"@vbox/ui-kit": ["../../packages/vbox-ui-kit/index.ts"]`；样式不要另写一套，直接使用宿主 UI Kit 的 `.vbox-video-*` / `.vbox-poster-*` 类。参考 `plugins/vbox-renren/src/pages/HomePage.vue` 的货架 + 网格首页，与 `plugins/vbox-hongguo/src/components/EpisodeSheet.vue`、`CommentDrawer.vue`。

## 发布插件

```bash
# 1. 修改插件源码并同步 plugin.json 与 package.json 的 version
# 2. 提交后从 main 创建并推送 tag：<plugin-dir>-v<version>
git tag vbox-hongguo-v1.0.0
git push origin vbox-hongguo-v1.0.0
```

推送 `*-v*` tag 后，`.github/workflows/release.yml` 会：

1. 校验 tag 与 `plugins/<plugin-dir>/plugin.json` 的版本一致；
2. 在插件目录执行 `npm ci`、`npm test`、`npm run build`、`tests/audit-dist.mjs`、`npm run package`；
3. 创建 GitHub Release 并上传 `plugins/<plugin-dir>/<plugin-dir>-<version>.vboxpkg`；
4. 运行 `scripts/update-index.mjs` 更新 `catalog/index.json` 并推回 `main`。

VBox 之后刷新插件仓库列表就能看到新版本；已安装旧版本的用户会看到「可更新至 vX」。

本地也可以手动更新索引：

```bash
cd plugins/vbox-hongguo
npm ci && npm test && npm run build && node tests/audit-dist.mjs && npm run package
cd ../..
node scripts/update-index.mjs \
  --plugin plugins/vbox-hongguo \
  --package plugins/vbox-hongguo/vbox-hongguo-1.0.0.vboxpkg \
  --download "https://github.com/q310550690/VBox-plugins/releases/download/vbox-hongguo-v1.0.0/vbox-hongguo-1.0.0.vboxpkg"
```

## 索引格式

`catalog/index.json` 使用 VBox 规范第 9.2 节的 `schemaVersion: 1`，由脚本生成，请勿手改版本字段。每个版本至少包含：

- `version`：semver
- `sdk`：兼容的 VBox SDK 范围（如 `^1.1.0`）
- `download`：`.vboxpkg` 的 HTTPS 地址（GitHub Release 附件）
- `sha256`：包的 SHA-256（VBox 下载后校验）
- `size`：包大小（字节）
- `rating`：插件分级（`G` 全年龄 / `R18`，省略按默认 `G`），由 `plugin.json` 的 `rating` 同步，用于插件市场展示；R18 插件仅在 VBox 开启「显示 R18 插件」后显示，安装后仍以包内 `plugin.json` 为准
- `permissions` / `net`：列表预览用，安装时仍以包内 `plugin.json` 为准
- `order`：插件条目可选排序值（升序；缺省 `100`，同值保持索引中的先后顺序）
- `icon`：插件条目可选图标 HTTPS 地址（建议 256×256 PNG / WebP / JPG），用于设置页插件列表展示
- `hidden`：插件条目可选隐藏标记；为 `true` 时不在 VBox 插件市场列表展示，但仍参与版本更新检测与安装（`vbox-hello` 能力演示通过开发者模式入口安装）
