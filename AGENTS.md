# VBox-plugins 开发规范（所有插件通用）

本仓库是 VBox 应用型插件源码库。新增或修改任何插件前先读本文件；插件目录内若另有 `AGENTS.md`，同时遵守。**UI 与交互参考基准是 `plugins/vbox-hongguo`，不是自己发明一套。**

## 1. 硬性平台约束

- 插件运行在沙箱 iframe（`sandbox="allow-scripts"`，无同源、无 `localStorage`、无直接 `fetch`/XHR/WebSocket/EventSource/sendBeacon、无 `eval`/`new Function`/WASM/Worker）。
- 网络只用 `vbox.net.request`（经 `src/vbox-client.ts` 适配器）；图片只用 `vbox.media.image` / `vbox.media.prefetch`；播放只用 `vbox.player`；下载只用 `vbox.download`；持久化用 `vbox.storage`，详情/解析结果/短期播放地址等可重新获取的播放缓存优先用 `vbox.player.cache`（SDK 1.12.0+，独立文件不占 `storage` 配额），旧宿主用 `vbox.supports('player.cache')` 检测后回退 `vbox.storage` 并校验过期；登录只用 `vbox.auth`（宿主管理的 Web 登录窗口 + Cookie 容器；SDK 1.14.0+ 的 `auth.token` 支持 `readyTokenKey` / `tokenStorage` / `tokenPath` 捕获 Web Storage 登录令牌并用 `getToken()` 读取，适用于人人视频等 localStorage token 体系）。不得在插件内自建登录页、伪造 Cookie 或绕过验证码/风控。
- 不引入 Node.js/Python 后端或外部解析服务；签名/解析在插件内用 TypeScript + `vbox.crypto` 完成。
- HTTP 请求头、协议签名、加密常量等先核对上游参考实现或真实抓包，不要猜；不伪造登录、Cookie、点赞/评论成功提示。
- `src/vbox-api.d.ts` 必须与 `VBox/src/docs/plugins/vbox-api.d.ts` 保持一致，不要臆造 API；使用新能力前先 `vbox.supports()` / 方法存在性检测。
- 每个插件是独立项目，不跨插件 import；复用组件一律走 `packages/vbox-ui-kit`。
- 不自行升级 `plugin.json` 版本号或发布；`dist/` 可本地重建，根目录 `.vboxpkg` 仅在用户要求或确认本地验证流程后再重打包。禁止提交 `node_modules/`、`dist/`、`*.vboxpkg`。
- 含成人/限制级内容的插件必须在 `plugin.json` 声明 `"rating": "R18"`（未声明或 `G` 表示全年龄，默认全年龄）；VBox 插件中心提供单一「显示 R18 插件」开关，默认关闭，关闭时 R18 插件完全隐藏，开启需用户确认协议与法律法规提示；仅 R18 插件醒目标注 `R18`；不要用普通 `G` 逃避分级限制。
- 修改后至少运行 `npm test`、`npm run build`、`node tests/audit-dist.mjs`；汇报时写明已验证范围与未验证项（例如是否真机进过 VBox 宿主）。

## 2. UI 统一规范（最重要，违反视为未完成）

### 2.1 只使用宿主 UI Kit 与主题变量

- 优先级：`packages/vbox-ui-kit` 组件 > 宿主 `.vbox-*` 公开类（`VBox/src/styles/vbox-ui-kit.css`）> VBox 主题变量（`--surface-*` / `--text-*` / `--accent*` / `--fs-*` / `--radius-*` / `--space-*` / `--shadow-*`）> Element Plus（仅限 `ElScrollbar` 等必要场景，并映射 `--el-*` 到 VBox token）。
- **能用的宿主类都用**：`.vbox-page-scroll` / `.vbox-page-content` / `.vbox-page-body` / `.vbox-page-fixed` / `.vbox-page-head.is-sticky` / `.vbox-page-header`（`__back--titled` / `__back-sep` / `__name`）/ `.vbox-toolbar` / `.vbox-segmented` / `.vbox-icon-btn` / `.vbox-btn` / `.vbox-empty` / `.vbox-notice` / `.vbox-input-wrap` / `.vbox-card` / `.vbox-panel` / `.vbox-poster-grid` / `.vbox-poster-card` / `.vbox-search-*` / `.vbox-video-*`。
- **禁止**再写一套 `.xx-btn` / `.xx-card` / `.xx-chip` / `.xx-sheet` / `.xx-drawer` 去复制宿主外观；自定义 CSS 只写布局和宿主没有的少量细节。
- 页面根节点保持透明，不使用远程字体/CDN/图片，不硬编码品牌主色（如 `#ff3b5c`）；图片上的深色/白色玻璃渐变可沿用红果的 `rgba(...)` 写法。
- **顶部栏不要自己加背景色**：首页顶部栏、二级页页头 / `PageHeader`、吸顶 `.vbox-page-head.is-sticky`、以及沉浸式播放页顶部栏，都不要给整条栏加背景色、渐变、半透明色块或 `backdrop-filter` 伪元素；只允许栏内的胶囊 / 按钮 / 分段器本身使用宿主自带底色。吸顶顶部栏应放进滚动内容中并用 `.is-sticky`，让内容从胶囊之间透出，而不是铺一层背景遮挡内容。
- **页面级空态必须垂直居中**：空列表 / 无数据 / 未登录提示等占满内容区的空态，要在剩余可用高度内垂直居中（如 `.vbox-page-body` 内给容器加 `.vbox-stack--fill`，空态用 `.vbox-empty.vbox-empty--plain.vbox-empty--fill`），不能贴在页面顶部。
- 图标一律 `AppIcon`（Solar Icons）；**选中 / 开启态统一 `weight="line-duotone"`**，普通态 `linear`。
- 列表/播放页的按钮、标签、输入框、空态、错误提示、骨架屏直接用宿主类和 UI Kit 组件，不要用 Element Plus 默认输入框/卡片/分页器另起炉灶。

### 2.2 滚动容器

- **所有纵向/局部滚动区域必须使用 Element Plus `<ElScrollbar>`**（整页滚动优先用 `@vbox/ui-kit` 的 `PageScroll`，它内部就是 `ElScrollbar`）；禁止给滚动容器写原生 `overflow-y: auto` / `overflow: auto` 自己搓滚动条。
- 整页滚动页面统一结构（`PageScroll` 已内置 `.vbox-page-scroll`、返回顶部按钮、平滑回顶与 `@scroll` 转发）：
  ```vue
  <div class="xx-subpage">
    <PageScroll>
      <div class="vbox-page-content">
        <!-- 浮动胶囊页头 -->
        <PageHeader ... />
        <div class="vbox-page-body">...</div>
      </div>
    </PageScroll>
  </div>
  ```
- **不要每页重复写滚动壳**：返回顶部按钮显隐、`scrollRef/showBackTop/onScroll/scrollToTop` 统一交给 `@vbox/ui-kit` 的 `PageScroll`；页面需要滚动事件用 `@scroll`，需要控制滚动用其暴露的 `scrollToTop` / `setScrollTop` / `scrollTo` / `setScrollLeft`。参考宿主 `VBox/src/components/PageScroll.vue` 时，只能把纯布局/纯展示组件迁移到 `packages/vbox-ui-kit`，不得把宿主 store、router、API 或业务逻辑复制进插件。
- 固定分割整屏页面（搜索页等）用 `.vbox-page-fixed` + `.vbox-page-body`，内部结果区/热搜/搜索历史各自用 `ElScrollbar`（需要返回顶部时也用 `PageScroll` 包结果滚动区）。
- 横向胶囊 Tab 只允许用宿主 `.vbox-segmented.is-scrollable` 自带视口；横向海报货架用 `VideoPosterShelf`（内部实现已统一），不要自己写 `overflow-x`。
- 播放页底部面板内的滚动也用 `ElScrollbar`；评论/选集面板用共享 `VideoCommentDrawer` / `VideoEpisodeSheet`，不要重写。

### 2.3 页面结构基准（对齐红果短剧）

- **二级页页头**：统一用浮动胶囊页头 `PageHeader`：左侧 `.vbox-page-header__back--titled`（返回箭头 + 竖线 + 标题），中间可选 tabs/search，右侧 `.vbox-toolbar` 工具胶囊；不要再写 `rr-subpage-head` 之类自创大标题栏。
- **首页**：顶部栏保留（品牌胶囊 / 频道分段胶囊 / 右侧工具胶囊），主体直接是单一干净的 `VideoPosterGrid` 海报网格封面墙（参考红果分类 CoverWall）。**不要再堆**：轮播 Hero + 继续观看卡片 + 货架/网格切换 + 多段自定义货架混排，一眼乱。
- **搜索页**：套宿主 `.vbox-search-page`：`.vbox-search-top`（左热搜 `.vbox-search-hot` + 右历史 `.vbox-search-history` 或按宿主布局）+ `.vbox-search-results` + `ElScrollbar` + `VideoPosterGrid`；搜索框用 `.vbox-input-wrap.vbox-input`，热搜用 `.vbox-search-hot-tag`，历史用 `.vbox-search-chip`。
- **筛选 / 榜单页**：顶部 `PageHeader` + 状态/刷新 `.vbox-toolbar`；筛选条件放 `.vbox-panel` 内用 `.vbox-segmented.vbox-segmented--wrap.vbox-segmented--inset`；结果用 `VideoPosterGrid`；不要一堆手写 `.xx-chip`。
- **我的页**：`PageHeader` + `.vbox-card` 信息块 + `.vbox-btn` 快捷入口 + `VideoPosterGrid`（观看记录卡片带 `progress` 进度条和 hover actions）；空态用 `.vbox-empty`。
- **海报列表统一用 `VideoPosterGrid` / `VideoPosterShelf`**（自动骨架屏/空态/错误重试/触底加载），不要自己循环写海报卡片。

### 2.4 播放页规范（对齐红果沉浸式页）

- 顶部栏：精简玻璃胶囊返回 + 标题 + 右侧 HUD（宿主时钟 + 网速）；**不要在顶栏再堆详情/清晰度等重复入口**。
- **视频播放区域背景**：`.vbox-video-stage` 根节点必须保持 `transparent`，不得直接铺纯黑或背景色，否则会遮挡 libmpv 透明挖空区导致有声音无画面；加载 / 切集 / 错误等视频未出画阶段如需纯黑垫底，统一使用 UI Kit 的 `.vbox-video-blackout` 独立绝对定位垫层，并在视频可见（`playing` / `paused`）时移除或隐藏。
- 左下信息区：与红果同层级：`标题` + `第N集 / 共M集` 选集胶囊（打开 `VideoEpisodeSheet`）+ `剧集详情 ›`（打开信息面板）+ `简介`（两行截断）+ 标签。不要做成一大排动作按钮。
- 右侧互动栏：**最多 3–4 个紧凑圆形按钮**（参考红果：收藏/评论/分享等，图标 34–36px、下方小字标签），不要把弹幕、选集、滤镜、下载、点赞、收藏全塞进互动栏。选集放标题胶囊，清晰度/倍速/弹幕开关/弹幕设置/滤镜增强/下载/循环/mini-progress 全部交给宿主控制条 `vbox.player.controls`。
- 宿主控制条配置必须完整：`buttons`、`episodesExternal`、`episodes`、`activeEpisode`、`qualities`、`activeQuality`、`danmaku`、`danmakuInput: true`、`danmakuInputPlaceholder: '发一条友善的弹幕吧…'`、`danmakuSettings: true`、`danmaku*` 设置、`miniProgress`、`loading`、`hidden`。宿主派发的 `episodes` / `select-episode` / `select-quality` / `toggle-danmaku` / `send-danmaku` / `set-danmaku-*` / `download-current` / `toggle-loop` / `replay` 等 action 都要处理并回写 `syncControls()`。
- 弹幕发送区：开启宿主 `danmakuInput` + 评论抽屉内的弹幕输入区（共享 `VideoCommentDrawer` 已带）。上游接口不支持发送时不要伪造成功，提示“当前版本暂不支持发送弹幕”即可，但 UI 区域不要省。
- 播放源必须带 `headers` / `referer` / `userAgent`（很多 CDN 校验 Referer）；内嵌播放前先 `supports('player.embed')`，不支持降级为 `vbox.player.play(source)` 覆盖层。
- 共用面板：评论/弹幕用 `VideoCommentDrawer`（支持 `loadReplies` 时传入），选集用 `VideoEpisodeSheet`，加载胶囊用 `VideoBuffering`，信息面板用宿主 `.vbox-video-sheet-layer` / `.vbox-video-sheet` / `.vbox-video-sheet-backdrop` 过渡类。**禁止自写 `.xx-sheet` 和自写动画替代宿主面板**。
- 面板打开时的元素隐藏 / 动画必须与红果一致：
  - 页面根节点加 `vbox-video-stage`，`:class="{ 'is-ui-hidden': !controlsVisible, 'is-panel-open': !!sheet }"`；
  - 打开面板时通过 `syncControls({ hidden: true })` 隐藏宿主控制条（不要只 `v-if` 卸载）；
  - 宿主控制条 `onVisibility` 驱动 `controlsVisible`；`is-ui-hidden` 后由宿主 UI Kit 统一淡出/位移遮罩、左下信息和互动栏；
  - 顶部栏保持可见（`.is-panel-open .topbar { opacity: .92; pointer-events: auto; transform: none; }`），全屏时也保持；
  - 面板过渡统一走 `.vbox-video-drawer-slide` / `.vbox-video-episode-layer` / `.vbox-video-sheet-layer`，不要另写不同时长/方向的动画。
- 页面不要自建控制条隐藏计时器；显隐一律跟宿主 `onVisibility`。

### 2.4.1 竖向视频流切换规范（固定挖空区 + 封面过渡）

- **固定挖空区**：`vbox.player.play(source, { element })` / `vbox.player.surface` 的透明元素必须放在页面根节点，不能挂在会随列表滚动的卡片里；同一插件的推荐流、详情切集、自动下一集全部复用同一个根级元素。
- **封面滑动过渡**：推荐/短剧信息流卡片层只渲染封面（`MediaCover`）与信息/交互层；拖动、滚轮或自动切换时，上下卡片的封面随滚动滑动，封面默认 `opacity: 1`、淡入/淡出统一使用 `50ms`（`0.05s`）过渡，固定视频层本身不移动。若产品要求详情/剧集页直接切集（如红果详情页），详情模式应关闭封面过渡并直接复用固定视频层切源，不引入冻结帧。
- **切后保持与揭幕**：切换/起播前先把封面状态设为 hold；新视频 `state === 'playing'` 后再至少保持 `100ms`（`COVER_MIN_HOLD_MS = 100`）才允许封面 50ms 淡出；`opening` 阶段禁止提前释放封面。封面只在当前片可见播放且未 hold 时加 `.is-hidden`（`opacity: 0`）。
- **回弹不重开**：鼠标拖动未达到切换距离松手时必须平滑动画回弹到原视频，不重新调用播放器/不重开视频，进度保持连续；通过关闭 `scroll-snap-type` 的 `.is-snapping` 类在移除 `.is-dragging` 前记录 `scrollTop`，并用 `scrollend` + 超时兜底后再释放封面。
- **预加载**：当前视频稳定起播后预热后续 3 条（解析线路缓存 + 封面预取），不要抢占当前视频打开带宽。
- **宿主不再提供滚动冻结帧**：不要使用 `data-vbox-scroll-ignore`、`player.scroll` 或依赖宿主暂停/截图/隐藏 mpv；冻结帧方案已彻底移除，滚动期间宿主保持固定挖空区不动，由插件封面过渡负责遮挡。

### 2.5 禁止的“丑 UI”反模式

- 禁止首页：轮播 + 继续观看 + 布局切换 + 货架/网格混排堆叠；顶部栏外再套一大块自定义标题/吸顶栏。
- 禁止播放页互动栏塞 5 个以上按钮；禁止把选集、滤镜、下载、弹幕开关和评论混在一起。
- 禁止自写底部弹窗/抽屉视觉与动画（`.rr-sheet*`、`.dy-sheet*` 等），必须用共享组件或宿主 `.vbox-video-*` 类。
- 禁止手写 `.xx-chip` 胶囊筛选、手写 `.xx-empty` 空态、手写 `.xx-input` 输入框去复制宿主外观。
- 禁止一切原生滚动条视觉；禁止在播放覆盖层用 `backdrop-filter`（背景视频会闪烁，宿主覆盖层类已处理）。
- 禁止把当前 `VBox-plugins/packages/vbox-ui-kit` 和 `VBox/src/styles/vbox-ui-kit.css` 已提供的能力再实现一遍。

## 3. 媒体与真实网络验证（踩过的坑）

- **防盗链图床**：`vbox.media.image` 默认不会给非豆瓣图床加 Referer。图片域名需要 Referer 时必须传 `referer`（和必要时 `userAgent`）；共享 `MediaCover` / `VideoPosterCard` / `VideoPosterGrid` / `VideoPosterShelf` / `VideoEpisodeSheet` / `VideoCommentDrawer` 已支持透传，新插件直接用对应 props。参考人人视频：`img.bwcgee.cn` 无 Referer 直接 `403`，必须 `Referer: https://mh.yichengwlkj.com/`。
- 很多图床支持 `imageMogr2/thumbnail/400x/strip/quality/70/format/webp` 缩略图；封面/头像在渲染边界统一加 WebP 缩略参数，避免 1MB 大图拖慢首页。
- **不要只跑离线单测就说“能播”**：新接入或改动 API/视频插件必须做真实链路探活（可保留 `tests/live-probe.ts`，不要打进产物）：
  1. 分类 / 首页 / 搜索 / 榜单 / 筛选 / 详情 / 播放解析 / 评论 等接口逐个打印数量与异常；
  2. 随机抽样多部剧（至少覆盖首页、搜索、榜单），验证 `initialPlay` + `resolvePlay` + 第一集/第二集；
  3. 视频 URL 用真实 HTTP `Range bytes=0-8191` 校验 `200/206` + `video/mp4` 或 m3u8 清单/分片；尽量用 `ffprobe` 看 codec/分辨率，用 `ffmpeg` 解一帧确认不是只拿到 200；
  4. 封面 / 头像 / 海报 URL 各抽多张，分别验证“带 Referer”和（如相关）“不带 Referer”的状态码与图片魔数；缩略图 URL 也要测；
  5. 逐条确认插件的 `plugin.json` `net` 白名单覆盖所有实际用到的 host（图片、API、CDN、弹幕、播放域名）。
- 新插件接入上游时先用真实接口探活与抓包核对端点/签名/解密，不要凭旧代码或猜测实现。

## 4. 工程与验证

- 纯函数解析、签名、协议放在 `src/protocol` / `src/api` / `src/services`，不依赖 Vue/DOM；离线单测覆盖边界与固定向量；测试和 fixture 不进 `.vboxpkg`。
- `vite.config.ts` 中 `@vbox/ui-kit` alias 指向 `../../packages/vbox-ui-kit/index.ts`，`server.fs.allow` 包含仓库根目录；`tsconfig.json` 配对应 `paths`。
- 共享 `packages/vbox-ui-kit` 改动必须向后兼容（新增可选 prop/字段优先），不得破坏红果/抖音/人人现有调用；改了组件同步更新 `packages/vbox-ui-kit/README.md`。
- 交付前跑：
  ```powershell
  npm test
  npm run build
  node tests/audit-dist.mjs
  # 有真实接口的插件再跑：npx tsx tests/live-probe.ts
  # 用户明确需要本地包时：npm run package
  ```
- 禁止 `fetch` / `XMLHttpRequest` / `WebSocket` / `localStorage` / `document.cookie` / `eval` / `new Function` / 远程资源 / sourcemap；`tests/audit-dist.mjs` 会审计 `dist/`。
- 目录速查与脚手架结构见仓库 `README.md`、`plugins/README.md`；参考实现优先看 `plugins/vbox-hongguo`（最完整）、`plugins/vbox-douyin`（工程/滚动/互动栏规范）、`plugins/vbox-renren`（免登录视频插件 + 真实探活脚本）。
