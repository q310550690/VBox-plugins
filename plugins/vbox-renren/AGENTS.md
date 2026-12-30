# vbox-renren 开发规范

本目录是 `VBox-plugins` 仓库下的独立应用型插件（插件 id `com.example.vbox-renren`，人人视频插件：支持免登录浏览与人人账号登录）。通用平台与 UI 规范见仓库根 `AGENTS.md`；以下是人人视频专属约定与踩坑记录。

## 上游参考与协议

- 人人 API 协议以当前 `src/protocol/`（签名 `sign.ts`、加解密 `crypto.ts`、传输层 `client.ts`）和 `src/api/normalize.ts`（字段归一化）为准；改端点、签名、解密、字段归一化前先用真实接口探活核对，不要凭旧记忆。
- 签名：`x-ca-sign = HMAC-SHA256(SIGN_SECRET, "METHOD\naliId:<deviceId>\nct:web_pc\ncv:1.0.0\nt:<ms>\n<path>?<sortedQuery>")`；query 用排序编码，与 Go `url.Values.Encode()` 对齐（`encodeSortedQuery`）。
- 响应：明文 JSON 直通；否则 Base64 + AES-128-ECB（`RESPONSE_AES_KEY`）+ PKCS#7 解密。播放 URL：AES-128-CBC key=`newSign[4:20]` + 固定 IV（`PLAY_URL_IV`）+ PKCS#7。
- 主机：`api.yichengwlkj.com` 主 + `api.rrmj.plus` 兜底；弹幕 CDN `static-dm.yichengwlkj.com` 主 + `static-dm.lequkeji.com` 兜底。所有 host 必须在 `plugin.json` 的 `net` 白名单里（含 `img.bwcgee.cn` / `*.bwcgee.cn` 图床和 `*.yichengwlkj.com` 播放域名）。
- 加密原语只用宿主 `vbox.crypto`（`src/protocol/host-crypto.ts` 门面）；`src/` 不引入 Node/第三方 crypto 库。`tests/node-host-crypto.ts` 是测试替身，其 `uuid()` 必须按 SDK 契约返回大写 UUID 字符串（不是 Buffer）。
- 登录与账号：人人 Web 登录态是 `localStorage.token = {"value":"...","exp":...}` 而非 Cookie；插件通过宿主 `vbox.auth`（SDK 1.14.0+ `auth.token`）完成登录：`src/services/auth.ts` 的 `loginWithHost()` 调用 `vbox.auth.openLogin({ url: 'https://mh.yichengwlkj.com/pc/', readyTokenKey: 'token', tokenStorage: 'local', tokenPath: 'value', windowWidth: 1280, windowHeight: 760, autoClickText: '登录', timeoutSecs: 180 })`，宿主登录窗口内完成扫码/手机号/滑块验证（不绕过任何验证），捕获 token 返回并由宿主持久化；启动时 `initAuth()` 通过 `vbox.auth.getToken()` 恢复 token 并后台 `profile()` 校验，1024/10032 调用 `vbox.auth.logout()` 清宿主登录态。token 通过 `RenrenClient.setToken()` 附加到所有请求的 `token` 请求头；`logout()` 先 `/m-station/user/logout` 再 `vbox.auth.logout()`。登录后启用账号收藏 `/m-station/user/behavior/page` 与 `/m-station/behavior/add|delete`（同时镜像宿主 `vbox.favorites`，登出后回退本地宿主收藏）与云观看记录 `/user/history/list`、`/user/history/save`（15s 节流上传；登录及“我的”页拉取合并，失败不阻塞本地记录）。评论与弹幕仍只读：上游无发表/点赞/发弹幕接口，登录后提交如实提示暂不支持；未登录触发 `@need-login` 直接打开宿主登录窗口。`plugin.json` 需 `sdk: ^1.14.0`、`auth` 权限。
- 本地存储键：账号展示资料缓存 `renren.account.v1`（昵称/头像/手机号/等级/VIP 到期等，不含 token，启动后仍会 profile 校验；旧版 `renren.auth.v1` 在 initAuth 时清理）；设备号 `renren.device.v1`；观看记录 `renren.watch.v1`（每剧最新进度 + `episodes[]` 分集进度，旧数据读取时自动迁移，并镜像到 `vbox.history.record`）；播放偏好 `renren.prefs.v1`（清晰度/循环/mini-progress/弹幕设置/片头片尾标记）；筛选记忆 `renren.filter.v1`；展示缓存 `renren.cache.v1.*`（分类/首页/榜单/筛选面板与结果，短 TTL，失败回退旧缓存，首页首屏用 `vbox.media.prefetch` 预热封面）。登录 token 与 Cookie 由宿主保存在 `extensions-data/<id>/auth-token.json` / `cookies.json`。
- 播放缓存 `src/services/playback-cache.ts`：优先走宿主 `vbox.player.cache`（SDK 1.12.0+，`vbox.supports('player.cache')` 检测；`detail:<dramaId>` 剧目详情 7 天、`play:<dramaId>|<episodeSid>|<quality>` 解析后的播放地址，写入时带 `ttlSec` 与提前 60s 的 `expiresAt`，同剧再次进入先用缓存详情与播放地址秒开，后台刷新详情/简介/其他季/相关推荐；缓存地址播放失败/过期自动失效并重新解析一次，不缓存 Cookie/账号/密钥）。旧宿主回退 `renren.detail-cache.v1` / `renren.play-cache.v1` 写入 `vbox.storage` 并在首次支持宿主缓存的宿主上自动迁移后清理旧键。
- 播放页接入宿主控制条已有能力：`intro`/`outro` 按钮与 `introSec/outroSec`（`set/clear-intro/outro` action，起播时按 `introSec ?? openingLengthSec` 跳过片头，`startingLengthSec` 作为起播偏移，进度到 `outroSec` 切下一集/循环）；`highlightPoints` 仅由当前集真实弹幕分布经 `src/control-highlights.ts` 生成，无弹幕返回空数组，不伪造章节；清晰度解析失败自动尝试其它 `canPlay` 清晰度；监听播放器 `error` 事件。`#/downloads` 为下载管理页（`DownloadPage.vue`），支持下载当前集/全集（附弹幕）以及暂停/继续/取消/重试；`authorityRestricted > 1` 的片源自动播放预告片，详情面板列出预告片与下载操作。

## 真实链路验证（必做）

- 改动 API/封面/播放/协议后必须跑真实探活：
  ```powershell
  npx tsx tests/live-probe.ts
  ```
  期望输出 `SUMMARY: 0 failure(s)`。探活覆盖：分类、首页 6 个货架、频道页、热搜、搜索/联想、榜单（9 容器/62 板）、筛选面板与筛选、登录页可达性与未登录态安全探活（`https://mh.yichengwlkj.com/pc/` 200、`profile`/`favorites` 未登录返回 1024）、详情、简介、其他季、相关推荐、评论与回复、`initialPlay` + `resolvePlay`（第一/二集）、封面与头像、弹幕请求。真实宿主登录窗口扫码登录及登录后的收藏/历史写接口需人工验证。
- 探活会抽样 8 部剧验证播放 URL。真实结果（2026-12）：解密后的地址为 `https://ali-cdn-play.bwcgee.cn/...-ld.mp4?...` 直链，带 `Referer`/`User-Agent` 返回 `HTTP 206 video/mp4`，`ffprobe` 显示 `h264` + `aac`、`960x540`，`ffmpeg` 解帧成功。播放源必须传 `headers`、`referer: WEB_REFERER`、`userAgent: USER_AGENT`。
- 可选人工复核：`RR_DUMP_STREAM=<path>` 环境变量会让探活把首个流地址与请求头写到文件，供 `ffprobe`/`ffmpeg` 使用。
- **封面防盗链（重要）**：`img.bwcgee.cn` 全部封面/头像/海报**必须带 `Referer: https://mh.yichengwlkj.com/`**，否则 `403`；带 Referer 返回 `206 image/jpeg|png|webp`。`vbox.media.image` 默认不会给非豆瓣图床加 Referer，所以：
  - `MediaCover` 必须传 `:referer="WEB_REFERER"`、`:user-agent="USER_AGENT"`；
  - `VideoPosterItem` 统一带 `coverReferer` / `coverUserAgent`（见 `src/poster.ts` 的 `toPoster`，包括首页/搜索/筛选/榜单/我的所有海报项）；
  - `VideoCommentDrawer` 传 `media-referer` / `media-user-agent`（评论与回复头像），`VideoEpisodeSheet` 传 `cover-referer` / `cover-user-agent`。
  - 所有 `img.bwcgee.cn` 图片在渲染边界用 `normalizeImageURL(url, true)` 追加 WebP 缩略查询，实测大图降到 20–40KB；不要把带 resize query 的地址写入 `renren.watch.v1`（存原始规范化地址）。
- 测试/探活脚本不进入 `.vboxpkg`；`npx tsx tests/live-probe.ts` 会访问公网。

## UI 结构与规范（按 2026-12 重构后的最终稿，不要回退）

- 整体必须复用根 `AGENTS.md` 的 UI 规范：`@vbox/ui-kit` 组件 + 宿主 `.vbox-*` 类 + VBox 主题 token；**所有滚动区域用 `ElScrollbar`**；不写另一套自定义按钮/卡片/弹窗视觉。
- **首页 `src/pages/HomePage.vue`**：
  - 顶部保留浮动栏 `.vbox-page-header`：品牌胶囊 `.vbox-page-header__title` + 频道 `.vbox-segmented.is-scrollable` + 右侧 `.vbox-toolbar`（搜索/筛选/榜单/我的）。
  - 主体是单一干净封面墙：`ElScrollbar.vbox-page-scroll > .vbox-page-content > VideoPosterGrid`，自动触底加载；频道切换重置滚动条。
  - **不要再加** Hero 轮播、继续观看卡片、货架/网格切换、多段 `VideoPosterShelf` 混排（原布局已被用户明确否定）。
- **播放页 `src/pages/PlayPage.vue`**：
  - 顶部栏精简：返回胶囊 + 标题 + 右上 HUD（宿主时钟 `HH:mm:ss` + 网速 `↓ x KB/s`），不要再放详情/清晰度按钮。
  - 左下 meta 对齐红果：标题行 = 标题 + `第N集 / 共M集` 选集胶囊（`list` 图标）+ `剧集详情 ›`；下面 `简介`（两行截断）+ 标签。不要做成一大排 action 胶囊。
  - 右侧互动栏只保留 **收藏 / 评论 / 分享** 三个紧凑圆形按钮（图标 34px、下方小字；收藏激活态 `star` 用 `line-duotone`）；选集走标题胶囊，弹幕/清晰度/倍速/增强滤镜/下载/循环/mini-progress 全部交给宿主控制条。
  - 宿主控制条必须配置：`buttons`（`prev/play/next/replay/loop/episodes/danmaku/mini-progress/enhance/quality/rate/volume/fullscreen` + 支持时 `download`）、`episodesExternal`、`episodes`、`activeEpisode`、`qualities`、`activeQuality`、`loop`、`danmaku`、`danmakuInput: true`、`danmakuInputPlaceholder: '发一条友善的弹幕吧…'`、`danmakuSettings: true`、`danmakuOpacity/Speed/FontSize/Area/FontFamily/FontWeight/Color`、`miniProgress`、`loading`、`hidden`。宿主 action（`episodes/select-episode/select-quality/toggle-danmaku/send-danmaku/set-danmaku-*/toggle-mini-progress/toggle-loop/replay/download-current`）全部处理并 `syncControls()`。
  - 面板：评论/弹幕 = 共享 `VideoCommentDrawer`（传入 `loadComments`、`loadReplies`、`loadDanmaku`、`media-referer/user-agent`、`@need-login`），选集 = 共享 `VideoEpisodeSheet`（`cover-referer/user-agent`、进度映射），详情 = 宿主 `.vbox-video-sheet-layer`/`.vbox-video-sheet`/`.vbox-video-sheet-backdrop` 过渡 + `ElScrollbar`，布局按红果 SeriesInfo（封面 132px、标签、剧情简介区块、其他季、相关推荐列表行）。
  - 面板显隐/动画必须与红果一致：根节点 `vbox-video-stage`，`:class="{ 'is-ui-hidden': !controlsVisible, 'is-panel-open': !!sheet }"`；`setSheet` 调 `syncControls({ hidden: next !== '' })`；`controlsVisible` 由 `onVisibility` 驱动；`is-ui-hidden` 时宿主自动淡出/位移遮罩、meta、rail，顶部栏保持可见（`.is-panel-open` + 全屏规则）；不要自建 `.rr-sheet*` 样式或自定义动画。
  - 内嵌播放前检测 `supports('player.embed')`，不支持时 `vbox.player.play(source)` 降级覆盖层；`setSheet` 禁止卸载播放句柄。
- **搜索页**：`PageHeader` 的 `#search` 插槽放 `.vbox-input-wrap` 搜索框 + 圆形主按钮；`.vbox-page-fixed` + `.vbox-search-page`；`.vbox-search-top` 左热搜右历史，各用 `ElScrollbar`；结果 `ElScrollbar > VideoPosterGrid`；联想下拉用 `ElScrollbar max-height`；本地搜索历史存 `renren.search.v1`。
- **筛选/榜单页**：`ElScrollbar.vbox-page-scroll > .vbox-page-content` + `PageHeader`（右侧 `.vbox-toolbar` 状态 + 重置/刷新）+ `.vbox-panel` 内 `.vbox-segmented--wrap.vbox-segmented--inset` 选项 + `VideoPosterGrid`；不要手写 `.rr-chip`。
- **我的页**：`PageHeader` + `.vbox-card` 应用信息 + `.vbox-btn` 快捷入口 + `VideoPosterGrid` 观看记录（`progress` 进度条、hover 播放/删除 action）；清空前用 `vbox.ui.confirm`；本地记录 key `renren.watch.v1`。
- `src/styles.css` 只保留公共 reset、Element Plus token 映射、页面壳/页头/搜索头部/筛选/我的等少量布局样式；`src/immersive.css` 只保留播放页布局与少量玻璃覆盖层细节，面板/抽屉/选集视觉全部来自宿主 UI Kit。

## 目录与验证

- `src/protocol/`：签名 `sign.ts`、加解密 `crypto.ts`、`RenrenClient` 传输层 `client.ts`（主备切换、429 重试、播放限速、时钟同步）。
- `src/api/normalize.ts`：响应归一化；`src/services/rr.ts`：业务接口；`src/services/auth.ts`：宿主登录窗口接入（`auth.token`）、会话恢复、资料刷新与登出；`src/services/cloud-history.ts`：账号云观看记录同步；`src/services/watch-history.ts`：本地观看记录；`src/vbox-client.ts`：宿主适配。
- `src/poster.ts`：`toPoster` 统一附带封面 Referer/UA 与 WebP 缩略地址；`openDrama` 路由。
- `src/components/PageHeader.vue`：浮动胶囊页头；评论/选集直接复用 `@vbox/ui-kit`。
- `tests/live-probe.ts`：真实链路探活；`tests/audit-dist.mjs`：产物安全审计。
- 交付前必跑：`npm test`、`npm run build`、`node tests/audit-dist.mjs`；涉及接口/封面/播放的改动加跑 `npx tsx tests/live-probe.ts`。汇报需注明是否实际进 VBox 宿主用 mpv 手动验证。
