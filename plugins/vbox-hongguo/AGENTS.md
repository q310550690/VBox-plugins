# 插件仓库 AI 规则

本仓库（`VBox-plugins/plugins/vbox-hongguo`）是 VBox 应用型插件 `com.example.vbox-hongguo`（红果短剧）。
VBox 宿主把插件作为静态 HTML 应用运行在沙箱 iframe（`sandbox="allow-scripts"`，不透明源）中。

## 必读

- `src/docs/plugins/spec.md`（VBox 仓库内，插件规范，最高优先级）
- `src/docs/plugins/vbox-api.d.ts`（唯一 API 类型来源，原样复制到 `src/vbox-api.d.ts`，不得手改）
- `src/docs/plugins/manual.md`（Vite / 主题 / 播放 / 下载 / 存储示例；第 14 节为沉浸式播放插件实战经验）
- `src/docs/plugins/ai-development.md`（完整开发规范、常见陷阱与本文件模板）
- 本目录的 `THIRD_PARTY_NOTICES.md`（上游 GPL-3.0-only 来源与端口说明）

如果这些文件不在仓库内，先向用户索要最新版本；不要凭记忆写 API。当前宿主 SDK 为 **1.13.0**（UI Kit 1.3.0）。

## 硬性规则

- 仅使用 `window.vbox` 的 API；禁止 `fetch` / XHR / WebSocket / EventSource / sendBeacon、`localStorage` / `sessionStorage` / IndexedDB / `document.cookie`、`eval` / `new Function` / WASM / Worker、远程 CDN / 字体 / 图片、`<iframe>` / `<embed>` / `<object>` 登录页。
- 网络只用 `vbox.net.request`（经 `src/vbox-client.ts` 适配器注入协议层）；不直接发 HTTP。协议层只发送业务必需的协议头，绝不发送 `Host` / `Cookie` / `Content-Length` / `Connection` / `Proxy-Authorization` / `Transfer-Encoding` / `Upgrade` 等禁止头。
- 协议加密原语只用宿主注入的同步 `window.vbox.crypto`（经 `src/protocol/crypto.ts` 门面）：`Buffer`、哈希、AES-CBC、gzip、随机数、base64/hex、`parseExactJSON`。`src/` 中禁止再引入 `buffer` / `@noble/*` / `fflate`；它们仅可作为 `tests/node-host-crypto.ts` 的测试依赖。
- 使用 `crypto` 能力前先用 `vbox.supports('crypto')` / `vbox.crypto` 判空；缺失时禁用解析并提示升级 VBox，不得静默退回 bundler 内加密库。
- 不读取、写入或伪造 Cookie / 令牌 / 密码（仅由宿主 `vbox.auth` 管理隔离 Cookie 容器并按清单受控桥接），不绕过登录、验证码、风控、DRM 或付费墙；匿名设备注册仅用于普通匿名解析。
- 下载只用 `vbox.download`；存储用 `vbox.storage`，播放详情/解析选项缓存优先 `vbox.player.cache`（SDK 1.12.0+，独立文件不占 `storage` 配额），旧宿主检测 `vbox.supports('player.cache')` 后回退 `vbox.storage`（`src/services/playback-cache.ts` 负责自动迁移并清理 `hongguo.detail-cache.v1` / `hongguo.options-cache.v1`）。`hongguo.state.v1` 只保存视频 ID、模式、清晰度摘要等非敏感元数据；`hongguo.identity.v1` 只保存匿名设备注册返回的 `deviceID` / `installID` / `cdid` / `egdi`；`hongguo.watch.v1` 只保存观看节点（短剧 ID、标题、封面、分集 ID/下标、位置与时长、分集进度）；`hongguo.handoff.v1` 只保存主窗口 → 独立窗口的状态接力快照；`hongguo.feed.v1` / `hongguo.prefs.v1` 只保存队列缓存与界面偏好；`hongguo.reservations.v1` / `hongguo.following.v1`（登录账号使用 `hongguo.following.v1.<账号ID>`）/ `hongguo.followed-users.v1` 只保存本机预约、按账号作用域的追更列表与已关注创作者 ID 缓存（短剧 ID、标题、封面、集数与发布时间提示）。任何存储都**不保存**播放地址、解密密钥、Cookie、登录令牌或密码。
- 宿主 SDK 已提供 `media.image` / `media.prefetch` / `media.stream`、`auth.openLogin/status/logout` 与清单 `auth.cookieBridge`、`files.pick*`、`player.tracks`、`player.cache`（详情/解析选项持久化）、`history` / `favorites`（`library` 权限）、`system.clock` 以及播放/下载的 CENC `decryptKey`；需要新能力时先在 VBox 宿主 SDK 补全并测试，不在插件中绕过。
- 不依赖 VBox 内部 CSS / 组件；UI 组件优先使用随包打包的 Element Plus（`src/main.ts` 引入 `element-plus/dist/index.css`，插件在 `:root` 用 VBox token 映射 `--el-*`），图标用自建内联 SVG（`src/components/AppIcon.vue`）；所有样式只用 VBox 主题 token（`--surface-*`、`--text-*`、`--accent*`、`--fs-*`、`--radius-*` 等），页面根节点保持透明，不使用远程字体 / CDN。
- 清单权限最小化：`net`、`media`、`player`、`download`、`filters`、`storage`、`auth`、`library`；`net` 逐主机列出，禁止裸 `*` 宽泛通配，CDN 仅用必要的子域通配并写明理由。
- 宿主能力（含 `player.embed` / `player.controls` / `danmaku` / `player.cache` / `media.stream` / `system.clock` / `ui.kit`）仍一律先用 `vbox.supports()` 或方法存在性检测并准备降级；`player.embed` 不支持时降级为 `vbox.player.play(source)` 覆盖层播放。滤镜使用宿主 `vbox.filters`（`list/apply/clear`），需先检测能力与已安装滤镜包，缺失时显示空态，不伪造滤镜。`decryptKey` 随播放源或下载请求传给宿主，用于 CENC（AES-128-CTR）加密 MP4 的本地解密；不要宣称支持 HLS/DRM 加密流。
- 使用 hash 路由与 `base: './'`；Vue 只用预编译 SFC（`<script setup lang="ts">`），不使用运行时模板编译。
- 所有监听 / 定时器 / 观察者 / 播放句柄 / 下载订阅 / 滤镜会话在页面卸载时清理（`HomePage.vue` 与各页面 `onBeforeUnmount`）。
- 不自行升级插件 `version`（当前 `1.0.2`）或发布包，除非用户明确要求。
- 交付前运行 `npm test`、`npm run build`、`node tests/audit-dist.mjs`，并按 `ai-development.md` 第 5 节自查；`.vboxpkg` 只包含根目录 `plugin.json` 与 `dist/`，不包含测试、fixture、mock、源码或 source map。
- 汇报时写明实际验证范围与未验证项（真实 VBox 宿主安装/运行）。

## 本项目经验与约定（2026-12 更新）

### 控制条与自绘 UI 显隐（最重要）

- **不要自建控制条隐藏计时器**：控制条由宿主 `PluginPlayerControls` 渲染，只有真正播放（`playing` 且 `videoReady`、未暂停、未缓冲）后才会在鼠标空闲约 2.8 秒自动隐藏；加载、切集、暂停、缓冲、播完、悬停时保持可见。
- `HomePage.vue` 调 `vbox.player.controls.mount()` 后同步声明式配置；切集/加载详情/解析片源期间 `buildControlsPatch()` 必须带 `loading: detailLoading || episodeLoading || playState === 'opening'`，开始播放后才关闭。切集先调用 `syncPlayerControls()` 让宿主重新显示控制条（即使此前已自动隐藏），再开始播放。
- 自绘 UI（顶栏/左下信息与选集区/右侧互动栏）跟随宿主控制条显隐：用 `vbox.player.controls.onVisibility(...)`（旧宿主自动退回 `vbox:controls-visible` 事件）驱动 `HomePage` 的 `controlsVisible` → `.is-ui-hidden`。SDK 同时维护 `<html data-player-controls="visible|hidden">` 与 `data-player-fullscreen`。
- 鼠标悬停暂停隐藏：在 `FeedTopBar` / `FeedMetaPanel` / `ImmersiveActionRail` 组件调用处加 `data-vbox-controls-hover` 属性，SDK 自动跟踪并更新 `hovering`；不要再写全局 `pointermove` + `getBoundingClientRect()` 矩形判断（旧实现已移除）。手动 `controls.update({ hovering })` 仍可用（与自动值取或）。
- 打开评论抽屉 / 选集弹窗时通过 `hidden` 让出控制条，不要卸载控制条或销毁播放句柄。
- 进度条扩展：`buildControlsPatch()` 只传 `highlightPoints`（纯函数在 `src/control-highlights.ts`，有离线单测）。红果接口（剧集详情 / 弹幕 / 播放地址 / 网页端分集摘要）均不带章节时间点或高能曲线数据，因此**不要合成/猜测章节**，也不传 `chapters`；高能曲线仅用当前集真实弹幕分布（时间 + 点赞权重）平滑并归一化，没有有效弹幕时返回空数组，不伪造基线。弹幕分页更新后也要调用 `syncPlayerControls()`；旧宿主会忽略该字段。

### 独立窗口状态接力

- 侧栏弹窗按钮通过宿主 `pluginWindowOpen` 打开真正的独立 Tauri 窗口（`#/plugin-window/...`）；宿主在 iframe URL 上附加 `?vbox_window=popup`，插件用 `vbox.app.windowKind === 'popup'` 识别（同时兼容旧宿主 hash 里的 `?handoff=1`，见 `App.vue`）。
- 独立窗口是新的 iframe 会话，不与主窗口共享内存，但共享同一插件的 `vbox.storage` 与 Cookie 容器。`HomePage.vue` 用 `hongguo.handoff.v1` 保存/恢复：
  - 快照含 `version: 1`、`savedAt`、当前 tab/推荐或分类队列与下标、详情、集下标、进度、详情模式；
  - 恢复校验版本、字段结构、队列/详情匹配、集下标范围，并拒绝超过 `HANDOFF_MAX_AGE_MS`（180s）的快照；
  - 写入防抖（状态变化约 260ms、切集 120ms、播放进度每秒最多一次），失败静默降级；
  - 恢复后 `startEpisode(episodeIndex, timeSec)` 从保存进度续播并设定 `detailMode`；失败则走普通本地恢复。
- 历史和进度 key：`hongguo.state.v1`、`hongguo.identity.v1`、`hongguo.watch.v1`、`hongguo.feed.v1`、`hongguo.prefs.v1`、`hongguo.handoff.v1`、`hongguo.reservations.v1`、`hongguo.following.v1`（账号作用域 `hongguo.following.v1.<账号ID>`）、`hongguo.followed-users.v1`。存储值必须 JSON 可序列化、带版本、裁剪体积；绝不存播放 URL/密钥/Cookie。
- 主窗口多插件常驻（宿主按插件 key 保活最多 8 个 iframe）：切到其它插件只隐藏并暂停播放，不触发卸载；重要状态要在状态变化/暂停/`pagehide` 时保存，不能只依赖 `onBeforeUnmount`。切回后宿主恢复控制条显隐并续播；插件侧保持幂等（重新 `syncPlayerControls` / `syncDanmaku*`）。

### 播放与 HUD

- 内嵌播放用 `vbox.player.play(source, { element })`（`player.embed`），不支持时回退覆盖层；卡片切换前递增播放令牌并 `stop()` 旧句柄，忽略旧句柄迟到事件。
- **竖向切换采用固定挖空区 + 封面过渡**：页面根节点固定一个不随 feed/详情滚动的 `ref="screenEl"`（`.hg-feed-screen`，`position:absolute; inset:0; z-index:0`），推荐流切换、详情切集、自动下一集、重播全部复用它，禁止再按卡片 `registerScreen` 或把 `hg-feed-screen` 放进 `.hg-feed-slide`。卡片只渲染 `.hg-feed-poster`（`MediaCover`）与 `.hg-feed-scrim`；`onFeedScroll` / 拖动 / `goToSlide` / 切集前统一 `beginCoverHold()`，`state === 'playing'` 后 `scheduleCoverRelease(COVER_MIN_HOLD_MS = 100)`，`opening` 阶段不释放；封面 `.hg-feed-poster` 与 `.is-hidden` 使用 `50ms`（`0.05s`）透明度过渡，当前卡片在 `!feedCoverHold && videoVisible` 时加 `.is-hidden`。
- **拖动回弹**：`onFeedPointerDown` 清除滚动/吸附计时并移除 `.is-snapping`；`onFeedPointerMove` 进入拖动即 `beginCoverHold()`；`onFeedPointerUp` 必须在移除 `.is-dragging` 前记录 `scrollTop`，通过 `markFeedSnapping()` 关闭 `scroll-snap-type`，用 `snapFeedAfterDrag()` 平滑动画回弹/切页；回弹到原视频时 `syncSlideFromScroll()` 只安排封面淡出，不重新打开视频，进度连续；`scrollend` + 480ms 超时兜底后再 settle。
- **详情模式**：`detailMode` 下仍复用根级固定 `screenEl`，但**不显示封面、不做封面过渡**（详情模板不渲染 `.hg-feed-poster`，`beginCoverHold()` 在 `detailMode` 下直接清空 hold）；上下切换只切当前短剧的上一集/下一集，首尾只回弹提示，`switchEpisode` 复用同一个 mpv 句柄且只 `detachHandleOnly()`，不重设推荐流 `scrollTop`。详情模式**禁止鼠标按住上下拖动切集**（不注册 detail pointer 手势、不做 pull 位移），切集入口只保留：宿主控制栏上一集/下一集、信息区选集条与选集面板、滚轮上下滚动（含选集条横向滚轮）、方向键。`stepEpisodeByGesture` / `onFeedWheel` / `onFeedKeydown` / `onDetailMetaWheel` 的锁与防重保持不变。
- **禁止冻结帧依赖**：宿主已移除滚动冻结帧、`player.scroll`、`data-vbox-scroll-ignore` 和 `playerCaptureFrame`，不要再依赖宿主隐藏 mpv/截图/恢复；局部横向滚动用 transform 平移即可，不需要任何冻结标记。
- 详情页右上角 HUD：`vbox.system.clock()` 取宿主时间（缺失时回退 `Date`），`progress.bufferSpeedBps` 取网速（0 也显示 `0 KB/s`）；仅在详情模式且 feed 可见时显示，并跟随控制条显隐。
- 详情模式选集条在进度条上方、宽 100%、无外层容器背景、按钮独立胶囊；首项为 `第N集 / 共M集` 按钮打开选集弹窗；滚轮悬停选集行时横向滚动；首尾集切换只回弹并提示 `已经是第一集` / `已经是最后一集`，不循环不换剧。
- 观看记录：`src/services/watch-history.ts` 维护 `hongguo.watch.v1`（每集本地进度 + `Episode.description` 解析），云端 `vbox.history` 仅作最近节点同步（`library` 权限，失败静默降级）。

### 开发与验证

- 插件 Vite dev server：`http://127.0.0.1:15273`（`npm run dev`，端口已在 `vite.config.ts` 固定）；宿主 VBox：`npm run tauri`，前端 `http://localhost:1420`。开发者模式登记插件目录 + dev server 地址可走 HMR。
- **Vite 可能缓存旧 CSS/JS transform**：改完样式/导入后若界面未更新，先重启插件 Vite 服务与 VBox 宿主，再做真实验证。
- 修改 `src/vbox-api.d.ts` 时从 VBox 主仓 `src/docs/plugins/vbox-api.d.ts` 原样复制；新增 SDK 能力同时更新宿主 `src-tauri/src/plugin_sdk.js`、`SDK_VERSION`、`app_plugins.rs` 测试、`src/api/index.ts` 回退版本以及 `spec.md` / `manual.md` / `ai-development.md` / `README.md`。
- 工作区存在 `.workbuddy/`（VBox）与 `.openidea/`（VBox-plugins）未跟踪目录，不要删除或提交。插件包 `vbox-hongguo-1.0.2.vboxpkg` 如需重打包仅在明确要求时执行。

## 本地命令

```powershell
npm test                    # 离线单测（协议 / UI 与适配 / API 契约 / 推荐 / 搜索与详情 / 找剧与榜单 / 扩展能力 / 第二批扩展能力 / 账号 / 观看历史 / 评论与弹幕 / 观看节点与续播 / 控制条高能进度条；全部离线，不访问网络）
npm run build               # vue-tsc 类型检查 + Vite 构建到 dist/
node tests/audit-dist.mjs   # 构建产物安全审计（禁用 API / 远程资源 / 绝对路径 / source map）
npm run package             # 生成仅含 plugin.json + dist/ 的 vbox-hongguo-1.0.2.vboxpkg
npx tsx tests/live-probe.ts # 可选：真实上游接口探活，会访问公网并触发匿名注册，勿频繁运行
```

## 目录说明

- `src/protocol/`：协议端口（签名、推荐 / 通用 App 签名 `recommend-sign.ts`、设备注册、模型解析、降级编排）；不直接操作 DOM，网络与加密原语分别经注入的 `HttpFn` 与 `host-crypto.ts` 读取宿主能力。
- `src/api/`：业务接口契约层（首页推荐 / 续刷、搜索与联想 / 官方热搜 / 搜索提示、找剧分类、日期上新日历、榜单与演员榜 / 演员主页与作品、详情、剧评读写与回复、相关作品、账号云端预约、账号、历史、收藏 / 点赞、评论 / 弹幕、推荐曝光统计与写操作）；只构造请求描述与归一化解析，不直接发请求。
- `src/services/`：`recommend.ts`（首页推荐编排与匿名身份持久化）、`recommend-report.ts`（推荐曝光尽力上报）、`search.ts` / `search-extras.ts`（搜索与官方热搜/搜索提示）、`detail.ts`（剧集详情）、`discover.ts` / `rank.ts` / `actors.ts` / `person.ts`（找剧、榜单、演员榜与演员主页作品）、`reviews.ts` / `related.ts`（剧评读写/回复与相关作品）、`releases.ts` / `reservations.ts` / `cloud-reservations.ts`（官方日期上新日历、本机预约与账号云端预约同步）、`following.ts`（账号作用域追更与基于本机/云端观看记录的自动已看进度）、`follow.ts`（关注创作者与本地缓存）、`account.ts`（账号资料 / 身份解析、统计、收藏、点赞与写操作）、`app-request.ts`（App 端点签名请求公共封装，支持 gzip 请求体）、`history-sync.ts`（云端观看历史与播放进度上报）、`watch-history.ts`（本地观看节点 `hongguo.watch.v1`、最近多条记录、本地/云端续播节点解析与进度持久化）、`comments.ts` / `danmaku.ts`（分集评论 / 弹幕窗口与发布）、`app-response.ts`（响应校验与友好错误）。
- `src/vbox-client.ts`：`window.vbox.net.request` → 协议层 `HttpFn` 适配器与错误码映射；`Buffer` 来自 `src/protocol/crypto.ts` 的宿主 SDK 门面。
- `src/App.vue`：应用壳（hash 路由与 `handoff` 入口参数解析；`#/detail` / `#/play` 重定向到 `#/home?play=`；非首页页面提供返回栏，含 `#/actor?userId=` 演员主页）；`src/pages/HomePage.vue` 为沉浸式垂直视频流首页（推荐 / 真人剧 / 漫剧 / AI剧 四频道；详情模式只切当前剧上一集/下一集；顶部/左下信息与选集、悬停控件、多记录继续观看栏、评论/弹幕抽屉、滤镜面板、分类封面墙、HUD 与控制条显隐同步）；`src/pages/ActorPage.vue` 演员主页与参演作品；`src/pages/CalendarPage.vue` 日期上新日历/云预约/追更；`src/pages/SearchPage.vue` 官方热搜/提示/筛选；`src/components/` 含 `AppIcon` 内联 SVG、`MediaCover` 图片代理、`EpisodeSheet` 选集面板、`CommentDrawer` 评论/弹幕抽屉、`DetailExtrasSheet` 相关作品分组与剧评互动、`ContinueWatchingRail` 多条续播栏、`immersive/FeedTopBar` / `FeedMetaPanel` / `ImmersiveActionRail` / `CoverWall`。
- `src/control-highlights.ts`：控制条高能进度条曲线（当前集弹幕时间 + 点赞权重）的纯函数推导，无 Vue/宿主依赖；不包含章节合成。
- `src/styles.css` / `src/immersive.css` / `src/history.ts` / `src/format.ts`：VBox 主题 token 样式（含 Element Plus 变量映射）、沉浸式播放器与抽屉样式、本机历史与展示辅助。
- `src/vbox-api.d.ts`：VBox SDK 类型声明副本（必须与宿主 `src/docs/plugins/vbox-api.d.ts` 保持一致，不可在此文件臆造 API）。
- `tests/`：离线协议 / UI 与适配 / API 契约 / 推荐 / 搜索与详情 / 扩展能力 / 第二批扩展能力 / 账号 / 观看历史 / 评论与弹幕 / 观看节点与续播 / 控制条高能进度条服务测试、`node-host-crypto.ts`（Node 侧 `vbox.crypto` 测试实现）、fixture（含 `fixtures/api/`）、可选真实探活、dist 审计脚本；不会进入 `.vboxpkg`。
- `plugin.json`：VBox 插件清单；`.vboxpkg` 根目录同时包含它和 `dist/`。
