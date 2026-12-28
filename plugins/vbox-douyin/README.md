# 抖音（VBox 插件）

VBox 应用型插件，插件 id：`com.example.vbox-douyin`。基于红果短剧插件的架构与 VBox SDK 能力实现的沉浸式抖音视频流：无需登录即可浏览相关推荐、播放视频、解析分享链接；登录后可继续使用搜索、评论等需要会话的功能。

## 功能

- **沉浸式推荐视频流**：通过公开的 `/aweme/v1/web/aweme/related/` 接口获取推荐作品（`a_bogus` + `msToken` 签名，无需登录），上下滚轮 / 拖拽 / 方向键切换视频，自动链式加载更多并去重；支持视频与图文作品。
- **宿主原生播放**：使用 `vbox.player.play` + `element`（`player.embed`）内嵌 libmpv 播放，跟随 VBox 原版 `vbox.player.controls` 控制条（播放、清晰度、mini-progress、弹幕、音量、全屏）；抖音直链为明文 MP4，不需要 CENC 解密；若后续遇到加密源可沿用红果的 `decryptKey` 方案。
- **清晰度选择**：从作品 `video.bit_rate` 解析实际清晰度（按分辨率/编码去重），默认优先最高分辨率的 H.264；分享页仅有 `play_addr` 时提供转换后的无水印默认清晰度。
- **分享链接解析**：支持粘贴抖音分享文案、短链（`v.douyin.com`）、视频/图文链接或作品 ID；短链按 Location 逐跳解析，详情从公开分享页 SSR（`_ROUTER_DATA`）解析，无需登录。
- **搜索与热榜**：热榜来自 `/aweme/v1/web/hot/search/list/`（无需登录）；搜索使用 `/aweme/v1/web/general/search/single/`，抖音要求登录后搜索，未登录时会提示去登录（`vbox.auth.openLogin`）。
- **评论抽屉**：调用 `/aweme/v1/web/comment/list/`，只读展示评论与点赞/回复数；评论接口在游客或风控状态下可能返回空响应，此时显示需要登录的提示而不是报错。
- **弹幕**：尝试从 `/aweme/v1/web/danmaku/get_v2/` 读取弹幕并通过宿主 `vbox.danmaku` 叠加；接口没有返回数据时不绘制弹幕与高能曲线。
- **进度条扩展**：高能进度条 `highlightPoints` 仅由真实弹幕分布计算，无有效弹幕时为空；章节 `chapters` 仅在作品接口返回 `chapter_list` 时解析透传，绝不合成章节。
- **最近观看**：本地记录写入 `vbox.storage`（`douyin.watch.v1`，最多 24 条，不存敏感信息），并同步调用 `vbox.history.record`；最近观看面板可直接恢复作品与进度。

## 登录与限制

- 插件通过 `vbox.auth.openLogin` 打开 `https://www.douyin.com/` 登录窗口，Cookie 由宿主按插件隔离容器管理并自动附带，插件无法读取或手动设置 Cookie。
- 不依赖 Node.js / Python / 外部解析服务，全部网络请求通过 `vbox.net.request` 发出。
- VBox SDK 当前没有 WebSocket 能力，因此**不提供**直播监听、私信等实时功能；写操作（点赞/评论/收藏）也未接入。
- 抖音接口风控与签名算法可能变化；`a_bogus` 实现来自 Evil0ctal v5（2026-09 逆向版本），如果接口失效需要同步更新签名层。

## 开发与验证

```powershell
cd plugins/vbox-douyin
npm ci
npm test                  # 离线单测：a_bogus / 链接解析 / 归一化 / 推荐队列 / 高能进度条
npm run build             # vue-tsc 类型检查 + Vite 构建
node tests/audit-dist.mjs # 构建产物审计
npm run package           # 生成 vbox-douyin-1.0.0.vboxpkg
npm run dev               # 本地开发服务 http://127.0.0.1:15274
```

## 目录结构

- `src/protocol/`：`abogus.ts`（a_bogus 纯 TS 实现，使用 `vbox.crypto.sm3`）、`device.ts`（浏览器指纹、`msToken`、`verifyFp`、查询编码）、`links.ts`（分享文案/链接/ID 解析）。
- `src/api/`：`endpoints.ts`（接口路径与 URL 工具）、`normalize.ts`（分享页 SSR、推荐、评论、弹幕、热榜、搜索解析）、`types.ts`。
- `src/services/`：`http.ts`（宿主网络适配与签名请求）、`feed.ts`（相关推荐链式队列）、`detail.ts`（短链与分享页详情）、`hot.ts`、`search.ts`、`comments.ts`、`danmaku.ts`、`highlights.ts`、`watch.ts`。
- `src/pages/HomePage.vue`：沉浸式播放、控制条、弹幕、搜索/评论/解析/最近观看浮层。
- `src/components/`：`AppIcon`、`MediaCover`、`CommentDrawer`、`SearchPanel`。
- `tests/`：离线单测、Node 侧 `vbox.crypto` 实现、`audit-dist.mjs`。

## 许可

GPL-3.0-only。第三方参考与许可说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
