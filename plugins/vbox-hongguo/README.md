# 红果短剧（VBox 插件）

VBox 应用型插件，插件 id：`com.example.vbox-hongguo`。提供与 VBox 主题统一的沉浸式短剧应用：打开即全屏播放随机推荐短剧，推荐页上下滑动 / 滚轮 / 拖拽 / 方向键切换推荐短剧；点击剧名/简介或按钮进入详情模式，只切换当前剧集的上一集/下一集，顶部提供「退出详情」、标题与右上角时钟/网速 HUD；左下选集条、选集弹窗、评论/弹幕抽屉、互动栏与宿主原版控制条完整接入。

协议算法与端点收集自公开上游客户端实现（见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)），以纯浏览器兼容 TypeScript 端口到插件中。全部网络请求通过 `window.vbox.net.request` 发出；哈希、AES-CBC、gzip、随机数、Buffer 与精确 JSON 解析等同步加密原语通过 VBox SDK 的 `window.vbox.crypto`（`vbox.supports('crypto')`）执行，插件运行包不再打包 `@noble/*`、`fflate`、`buffer` 等算法库。

## 功能

- **沉浸式首页（默认 `#/home`）**：视频通过 `vbox.player.play(source, { element })`（`player.embed`）铺满插件 iframe；顶部保留左上「搜索」、中间文字分类 `推荐 / 真人剧 / 漫剧 / AI剧`（四个真实频道，AI剧使用官方找剧 `ai_series` 分类封面墙与沉浸播放）、右侧「找剧」「榜单」「我的」入口；存在本地观看节点时显示多记录「继续观看」横向栏目（最多 6 部，封面进度 / 集数 / 时间，点击任一记录直达续播）；详情模式下顶部改为「退出详情」+ 剧名 + 右上角 HUD（宿主本地时间与实时网速两行，跟随控制条显隐）。
  - `推荐`：首次加载推荐流后随机打乱并从一部短剧开始自动播放；竖向 `scroll-snap` 视频流支持鼠标滚轮、按住拖拽、触屏滑动与键盘上下键切换下一部推荐短剧，接近末尾时自动加载下一页；边界回弹提示。
  - `真人剧 / 漫剧 / AI剧`：显示该分类剧情封面墙（封面经 `vbox.media.image` 代理并内存缓存，上游签名 `fqnovelpic.com` 的 `/novel-pic/` HEIC 封面规范化为 `p3-novel.byteimg.com` 公开 JPEG，未知 HEIC 丢弃）；点击封面进入同一套沉浸播放，上下滑继续切换该分类短剧；再次点击当前分类 tab 可回到封面墙。
  - **详情模式**：点击短剧标题/简介、集数链接或「剧集详情」进入；详情模式额外展示已解析的连载状态、分类、播放量、追剧数以及演职人员信息；提供「相关作品」「剧评」「追更」操作，相关作品按其他季 / 同IP作品 / 待上线 / 相关推荐分组并提供多季切换胶囊，待播剧本机预约并可同步账号云端；剧评使用 `/reading/ugc/novel_comment/book/v1/` 展示平均分、剧评列表与分页，支持登录后发布带评分剧评、点赞/取消点赞、回复/加载更多回复、删除自己的剧评以及关注剧评作者；上下滑/滚轮/拖拽/方向键只切换当前剧的上一集/下一集，首尾越界回弹并提示「已经是第一集」/「已经是最后一集」，不循环也不换剧；左上「退出详情」返回推荐切换。
  - **详情选集条**：位于进度条上方、宽 100%、无外层容器背景，每个按钮独立胶囊背景；首项为 `第N集 / 共M集`（点击打开选集弹窗），后接 `第N集` 或 `第N集 · 标题` 的剧集胶囊；鼠标悬停选集行时滚轮横向滚动剧集标签。
  - **选集弹窗**：沿用宿主控制栏弹窗同款圆角（`--radius-md`）、内边距（`--space-2`）、背景 `rgba(18,18,22,0.72)` 与 blur 14px，无横杠；显示每集本地进度并定位当前集，点击即切换播放。
  - 右侧互动栏：点赞、收藏、评论、弹幕开关；登录后调用账号接口并更新状态，未登录时引导到「我的」登录。
  - 评论与弹幕抽屉：左侧圆角抽屉，分为「评论」与「弹幕」；登录后加载当前分集评论（游标分页、加载更多、发布、点赞、关注评论作者）、发送弹幕（1–50 字，取当前播放位置并处理冷却）并读取弹幕窗口通过宿主 `vbox.danmaku` 叠加滚动弹幕；评论输入区合并为单行（Enter 提交）。
  - 宿主控制条：`vbox.player.controls` 渲染 VBox 原版 `PlayerControls`，插件声明 `episodesExternal: true`（点击「选集」改由插件打开自绘选集弹窗）、分辨率、弹幕设置、片头/片尾、mini-progress 等；红果接口没有章节/时间点数据，插件不合成 `chapters`；高能进度条 `highlightPoints` 仅按本集真实弹幕的时间分布（含点赞权重）平滑归一化生成曲线，无有效弹幕时不显示曲线，弹幕翻页/切集/进度更新后通过 `update()` 刷新（SDK 1.9.0，旧宿主自动忽略）；`hidden` 在打开评论/选集弹层或离开首页时让出底部交互区；`loading` 在加载详情/切集/起播阶段保持显示；自绘顶栏/信息区/互动栏通过 `data-vbox-controls-hover` 暂停自动隐藏；用 `vbox.player.controls.onVisibility` 同步 `.is-ui-hidden`。**控制条只在真正播放（有画面、未暂停、未缓冲）且鼠标不悬停在控制条/插件自绘 UI 上时才在空闲约 2.8 秒后自动隐藏；加载、切集、暂停、缓冲、播完时保持显示；切集/切推荐时即使之前已隐藏也会先重新显示。**
  - 播放控件：上一集/下一集、播放/暂停、进度条拖动跳转、静音、音量滑杆、清晰度切换、连播开关、片头/片尾标记、弹幕设置与画质增强浮层；默认优先 H.264 / 最高清晰度，已解析集数与地址做内存缓存。
  - 滤镜：接入宿主 `vbox.filters`（`list()` / `apply(packIds)` / `clear()`），列出已安装的 GLSL 着色器、FFmpeg lavfi 滤镜、组合包（按包名、类型、描述分组，禁用的包不可选），切换分集/清晰度后自动重新应用所选滤镜，离开页面时清理；宿主无 `filters` 能力或无滤镜包时显示说明，不伪造功能。
  - 续播：进入短剧默认从第 1 集开始；若本地观看记录 `hongguo.watch.v1`（含每集本地进度与 `Episode.description` 解析）或登录后的云端观看历史存在该剧的播放节点（集数与秒数），从历史节点继续播放；播放中约每 8 秒保存本地节点，暂停 / 切集 / 结束 / 离开时立即保存，登录后同时通过 `vbox.history`（`library` 权限）上报云端最近观看节点。
  - **多插件常驻与独立窗口**：宿主按插件 key 保活多个 iframe（主窗口最多 8 个），切换插件/设置时只隐藏并暂停播放、不重载会话；插件在状态变化/暂停时主动保存状态，恢复时重新同步。通过侧栏弹窗按钮可在独立 Tauri 窗口打开本插件（`vbox.app.windowKind === 'popup'`），主窗口把当前队列/详情/集/进度/详情模式写入共享 `vbox.storage` 的 `hongguo.handoff.v1`（带版本、时间戳、TTL 180s 与结构校验，不保存 URL/密钥/Cookie），独立窗口恢复并续播。
- **找剧（`#/discover`）**：接入官方 App 分类落地页 `POST /reading/distribution/category/landpage/v/`（签名请求），自动读取服务端返回的体裁（真人剧 / 漫剧 / AI剧）、主题、设定、背景、画风、排序、受众、上架时间、状态等筛选组；支持筛选面板、重置、分页与无限滚动，结果卡片点击直接进入沉浸播放。
- **榜单（`#/rank`）**：只读解析红果官网公开榜单页面（`hongguoduanju.com/rank/...` 的 `_ROUTER_DATA` 序列化数据，不执行脚本）：综合 / 真人剧 / 漫剧 / AI剧 / 预约榜，展示名次、热度、评分、收藏、点赞、题材等；支持题材筛选、刷新和分页加载，预约榜待播剧点击按剧名搜索；另接入 App 演员榜（剧星榜 / 星光榜，`/reading/bookapi/bookmall/cell/change/v`），点击演员进入 `#/actor?userId=<用户ID>` 演员主页查看资料、粉丝/获赞数、关注演员与参演作品分页。
- **新剧日历与预约追更（`#/calendar`）**：官方上新日历（`/reading/user/subscribe/list/v1/`，按日期切换已上线/待上线短剧并分页）、官方预约榜（待播剧可加入/取消本机预约，登录后同步红果账号云端预约）、我的预约（本机预约 + 账号云端预约合并展示，打开页面时检查是否上线并提示，支持取消云端条目）、我的追更（按账号作用域保存的追更列表，检查新增集数并自动结合本机/云端观看记录推进已看进度，仍可手动标记已看最新 / 取消追更）；数据保存在 `hongguo.reservations.v1` / `hongguo.following.v1`（登录账号使用 `hongguo.following.v1.<账号ID>`），仅存非敏感元数据。
- **搜索（`#/search`）**：使用匿名身份发起已签名 App 搜索请求（`/reading/bookapi/search/tab/v`，综合 `tab_type=11` 支持 `selected_items` 筛选真人剧 / 漫剧 / AI剧 / 影视剧 / 未看过，分页游标 `offset` / `passback` / `search_id`，最多 12 页），签名不可用、被拒或空响应时回退未签名 `reading.snssdk.com` 搜索；输入时调用已签名搜索联想接口 `/reading/bookapi/search/suggest/v` 并合并官方搜索提示 `/reading/bookapi/search/cue/v1/`；空搜索页展示签名官方热搜 `/reading/bookapi/plan/v1/`（猜你想搜、热搜榜、热点话题榜，失败回退实时综合榜与内置关键词）；结果以短剧卡片展示（封面、标题、标签、简介、集数、播放量），点击整张卡片直接进入 `#/home?play=<剧集 ID>` 全屏播放。
- **我的（`#/mine`）**：宿主 `vbox.auth.status()` 登录态、`openLogin` 登录窗口、资料 / 统计、收藏 / 点赞列表与取消操作、退出登录；页面顶部提供「去首页看短剧 / 历史与下载 / 解析工具」次级入口，旧历史与解析工具不再占据主导航。
- **历史与下载（`#/history`）**：本机解析历史（`hongguo.state.v1`）、云端观看记录（`read_progress/list` 失败回退 `read_history/list`，`multi-detail` 补全标题/封面，继续观看跳转 `#/home?play=<id>&vid=<vid>&start=<秒>` 从进度恢复）与 VBox 全局下载任务管理（暂停 / 继续 / 取消 / 重试）。
- **解析工具（`#/parse`）**：保留按视频 ID 解析、清晰度模式（`default` / `auto` / `software`）、内容类型（默认 `1004`）、结果卡片与复制地址 / 密钥 / 信息 / 全部结果，以及 CENC 下载；仍可作为 `#/parse?vid=<id>&auto=1` 被次级入口调用。
- **协议编排**：`videoTab` 与 `mobileV5` 使用当前官方 v5/Medusa 签名族（`x-khronos` / `x-helios` / `x-medusa`，完整设备画像 + `klink_egdi`，干净 device flags；旧 Argus/Ladon 签名现在只返回 HTTP 200 空响应）依次解析；`videoTab` 失败时回退 `mobileV5`（主/备用主机与 `videoTab` 恢复），随后是 `legacy`、`registeredSingle`、`oldSingle`；所有 provider 共用同一份匿名设备身份（由 `getRecommendIdentity` 注册、缓存并持久化），不再重复注册或调用 `log.snssdk.com`。匿名设备注册遇到宿主旧匿名 Cookie 导致 0 ID 时携带 `iid` 重试一次（不清空用户登录 Cookie），匿名身份持久化到 `hongguo.identity.v1`（仅 `deviceID` / `installID` / `cdid` / `egdi`，不含 Cookie / 令牌 / 播放地址 / 密钥），总超时约 30 秒。
- **播放与解密**：优先使用 `player.embed` 将 libmpv 画面嵌入 iframe 元素，DOM 浮层叠加在其上；宿主不支持 `player.embed` 时回退 `player.play(source)` 覆盖层播放。CENC 清晰度把解析出的 `Key` 作为 `decryptKey` 传给宿主，由宿主解密后播放 / 下载；不支持 HLS/DRM 加密流。
- **降级**：缺失 `window.vbox` 时显示宿主说明页；缺少 `net` / `crypto` / `player` / `download` / `storage` / `auth` / `filters` / `library` 能力或旧宿主无新字段时禁用对应操作、回退事件/本地存储并提示；复制失败、存储配额不足、宿主错误码均有提示。

## 页面

- `#/home`（默认）：沉浸式垂直视频流；无可用数据时显示加载 / 空态 / 错误重试；无 `window.vbox` 时显示说明页。
- `#/home?play=<剧集 ID>&vid=<可选分集>&start=<可选秒数>`：直接进入某部短剧的沉浸播放；`#/detail` 与 `#/play` 作为旧入口在路由层重定向到该播放流程。
- `#/search`：短剧搜索页，`?q=<关键词>` 自动搜索，支持官方热搜、搜索提示、搜索联想、内容类型/未看过筛选，结果点击直接播放。
- `#/discover`：找剧分类筛选页（`#/category`、`#/find` 为别名，`?genre=ai_series` 可直达 AI 剧）。
- `#/rank`：红果公开榜单与演员榜页（`#/ranking` 为别名）。
- `#/actor`：演员主页（`?userId=<用户ID>`，展示资料、粉丝/获赞、关注与参演作品分页；`#/celebrity`、`#/person` 为别名）。
- `#/calendar`：新剧日历、预约榜、我的预约与我的追更（`?tab=upcoming|reserved|following` 直达）。
- `#/history`：历史与下载页；`#/parse`：解析工具；`#/mine`：账号中心与工具箱入口。

## 权限与 `net` 白名单

权限按实际调用最小化声明：

| 权限 | 用途 |
| --- | --- |
| `net` | `vbox.net.request` 匿名设备注册 / 推荐 / 找剧分类筛选 / 搜索与联想 / 榜单页面 / 详情 / 评论 / 弹幕 / 账号接口；`vbox.player` / `vbox.download` 加载白名单内媒体地址也需要 |
| `media` | 封面 / 头像图片宿主代理（`vbox.media.image`）；CENC 媒体流由宿主在 `player.play` / `download.create` 内调度 |
| `player` | `vbox.player.play`（`player.embed` 内嵌播放或覆盖层回退）、`vbox.player.controls`、`vbox.danmaku`、`vbox.player.cache`（SDK 1.12.0+ 详情/解析选项持久化，旧宿主回退 `vbox.storage`） |
| `download` | `vbox.download.create/list/pause/resume/cancel/retry/onChange` |
| `filters` | `vbox.filters.list/apply/clear` 应用宿主已安装的 GLSL 着色器 / FFmpeg lavfi 滤镜包 |
| `storage` | `vbox.storage.get/set/remove` 保存历史与偏好（`hongguo.state.v1`）、匿名身份（`hongguo.identity.v1`）、观看节点（`hongguo.watch.v1`）、推荐流状态（`hongguo.feed.v1`）、偏好（`hongguo.prefs.v1`）、本机预约（`hongguo.reservations.v1`）、按账号作用域的追更（`hongguo.following.v1` 或 `hongguo.following.v1.<账号ID>`）、已关注创作者缓存（`hongguo.followed-users.v1`）与独立窗口接力快照（`hongguo.handoff.v1`）；旧宿主上的详情/解析选项缓存 `hongguo.detail-cache.v1` / `hongguo.options-cache.v1` 会在支持 `player.cache` 后自动迁移并清理 |
| `auth` | 「我的」页的 `vbox.auth.openLogin/status/logout` 与宿主受控 Cookie 桥接 |
| `library` | `vbox.history.record/list/remove` 等云端观看历史同步（失败静默降级） |

`net` 白名单（主机均来自协议常量与参考客户端端点，重定向在 `net.request` 内逐跳校验）：

- `api5-normal-sinfonlinea.fqnovel.com`、`api5-normal-sinfonlineb.fqnovel.com`、`api5-normal-sinfonlinec.fqnovel.com`、`api5-normal-hl.fqnovel.com`：`video_tab` / `multi_video_model` / `video_model` / `legacy` 播放解析接口、搜索 / 搜索联想 / 搜索提示 / 官方热搜（`/reading/bookapi/search/tab/v`、`/reading/bookapi/search/suggest/v`、`/reading/bookapi/search/cue/v1/`、`/reading/bookapi/plan/v1/`）、找剧分类（`/reading/distribution/category/landpage/v/`）、剧集详情（`/novel/player/multi_video_detail/v1`）、演员榜 / 演员主页与作品 / 剧评与回复写操作 / 相关作品（`/reading/bookapi/bookmall/cell/change/v`、`/reading/user/profile/get/v1/`、`/novel/commentapi/user/profile/{id}/v1`、`/reading/ugc/novel_comment/book/v1/`、`/reading/ugc/novel_comment/add|digg|del/v1/`、`/reading/ugc/general/follow/v1/`、`/reading/bookapi/plan/v:version/`）、上新日历与账号云端预约（`/reading/user/subscribe/list/v1/`、`/reading/user/subscribe/list/v0/`、`/reading/bookapi/search/uncover_subscribe/v1/` gzip、`/reading/user/subscribe/delete/v0/`）以及 App 账号 / 收藏 / 历史 / 评论 / 弹幕 / 推荐曝光统计接口。
- `api5-normal-lf.fqnovel.com`：书城首页推荐备用主机与相关作品备用主机。
- `reading.snssdk.com`：官方搜索（`/reading/bookapi/search/tab/v`、`suggest`、`cue`）未签名回退入口。
- `hongguoduanju.com`：登录窗口页面与官网账号资料接口（`/passport/account/info/v2/`），以及公开只读榜单页（`/rank/hot-drama`、`/rank/hot-real-drama`、`/rank/hot-comic-drama`、`/rank/hot-ai-drama`、`/rank/subscribe-drama`）；登录 Cookie 由宿主容器保存，并通过清单 `auth.cookieBridge` 仅向 `api5-normal-sinfonlinea/b.fqnovel.com` 转发指定会话 Cookie 名。
- `log.snssdk.com`：旧版单条匿名注册接口，当前解析已复用 `log5-applog-lf.fqnovel.com` 的单一身份，不再调用该主机或桥接其匿名 Cookie，白名单中仅保留历史协议常量。
- `log5-applog-lf.fqnovel.com`、`log5-applog-lq.fqnovel.com`：官方匿名设备注册（`/service/2/device_register/`、`app_alert_check`）与旧单条注册常量。
- `vas-lf-x.snssdk.com`：`fallback_api` 备用视频接口。
- `*.qznovelvod.com`：最终媒体播放地址所在 CDN 主机（不同清晰度分布在不同 `v5-*.qznovelvod.com` 子域，使用子域通配；仅匹配子域，不匹配裸域）。
- `*.byteimg.com`、`*.fqnovelpic.com`、`*.douyinpic.com`、`*.pstatp.com`：封面 / 头像图床子域通配，仅用于 `media.image` / 图片代理，不匹配裸域。

宿主 SDK 能力说明（当前宿主 SDK 1.13.0）：`player.surface`、`player.tracks`、`player.cache`、`player.controls`（含 `episodesExternal` / `loading` / `hovering` / `onVisibility` / `data-vbox-controls-hover`，以及进度条章节 `chapters`（含可选封面 `image`）/ 高能 `highlightPoints` / 悬停画面预览 `preview`）、`danmaku`、`media.prefetch` / `media.stream`、`files.pick`、`history` / `favorites`、`system.clock`、`ui.kit`、`app.windowKind` 均已由宿主实现；本插件当前按需使用 `player.embed` / `player.controls` / `player.cache` / `danmaku` / `media.image` / `filters` / `crypto` / `history` / `system.clock` / `storage` / `auth`，调用前均用 `vbox.supports()` 或方法存在性检测并准备降级。`vbox.filters` 仅在宿主实现且已安装滤镜包时提供可用项，缺失时显示空态。

> SDK 要求：`plugin.json` 声明 `"sdk": "^1.7.0"`（VBox SDK 最低 1.7.0；低于该版本的宿主会拒绝安装/加载，因为缺失控件显隐同步、独立窗口角色与 UI Kit 等能力会导致功能不完整；`player.cache` 在旧宿主上自动回退 `vbox.storage`）。

## 开发与构建

要求 Node.js（已验证 v22）与 npm。插件源码位于 `VBox-plugins/plugins/vbox-hongguo/`；宿主源码位于 `VBox/`，插件不修改 VBox 源码。

```powershell
npm install
npm test                    # 离线单测（协议 / UI 与适配 / API 契约 / 推荐 / 搜索与详情 / 找剧与榜单 / 演员榜·剧评·相关作品·预约追更 / 第二批扩展能力（官方热搜/日历/演员/云预约/关注/追更自动已看/剧评互动） / 账号 / 观看历史 / 评论与弹幕 / 观看节点与续播；全部离线，不访问网络）
npm run build               # vue-tsc --noEmit && vite build → dist/
node tests/audit-dist.mjs   # 构建产物审计
npx tsx tests/live-probe.ts # 可选：真实上游接口探活（访问公网，勿频繁运行）
```

`npm test` 全部离线运行、不访问网络；宿主侧 `media_crypto`、Cookie 桥接与 CENC 下载另由 Rust 单测覆盖。

- `vite.config.ts` 使用 `base: './'`、`sourcemap: false`、`modulePreload: false`（避免 Vite polyfill 注入全局 `fetch()`）。
- 产物为 `dist/index.html` + `dist/assets/index-*.js` + `dist/assets/index-*.css`，无 mock、无测试、无 source map；运行包打包 Vue 3 与 Element Plus 2.11（MIT，含其按需引入的运行时依赖）以及插件代码，协议加密原语全部来自宿主注入的 `vbox.crypto`。
- 离线测试通过 `tests/node-host-crypto.ts` 向 `src/protocol/host-crypto.ts` 注入与 `vbox.crypto` 同契约的 Node 实现；`@noble/*`、`fflate`、`buffer` 仅作为测试用 devDependencies，不进入 `dist/`。
- Vue 3 仅使用预编译 SFC（`<script setup lang="ts">`）；`src/main.ts` 引入 Element Plus 样式与 `immersive.css`，插件在 `:root` 用 VBox token 映射 `--el-*` 变量，图标使用自建内联 SVG（`src/components/AppIcon.vue`），不加载远程字体或 CDN；所有颜色 / 圆角 / 字号 / 间距来自 VBox 主题 token，全屏视频区域使用暗色渐变保证浮层可读。
- 开发调试：插件 dev server 用 `npm run dev`（端口固定为 `15273`，`http://127.0.0.1:15273`）；宿主 VBox 用 `npm run tauri`（前端 `http://localhost:1420`），并在 VBox 开发者模式登记本插件目录与 dev server 地址。**若修改 CSS/样式后界面仍是旧的，先重启插件 Vite 服务与 VBox 宿主**（Vite 可能缓存旧 transform），再验证控制条显隐、切集/切推荐、独立窗口接力与多插件切换。

## 打包与安装

```powershell
npm run package
```

产物为插件根目录下的 `vbox-hongguo-1.0.2.vboxpkg`，只包含根目录 `plugin.json` 与 `dist/`：

```text
vbox-hongguo-1.0.2.vboxpkg
├─ plugin.json
└─ dist/
   ├─ index.html
   └─ assets/
      ├─ index-*.js
      └─ index-*.css
```

安装：在 VBox 插件管理中选择本地 `.vboxpkg` 文件，确认权限（`net`、`media`、`player`、`download`、`filters`、`storage`、`auth`、`library`）、`net` 主机白名单与 `auth.cookieBridge` 范围后即可从侧栏「红果短剧」打开。开发模式修改后如需打包产物，重新构建并刷新 VBox 扩展页面。

## 本次开发经验（SDK 使用与踩坑）

- **控制条显隐由宿主统一**：不要在插件里复制一套隐藏计时器；通过 `loading` 告诉宿主加载/切集阶段，通过 `onVisibility` 镜像宿主控制条显隐，自绘 UI 容器加 `data-vbox-controls-hover` 让 SDK 自动同步悬停。切集前先同步配置让控制条重新显示，开始真正播放后宿主才启动 2.8 秒自动隐藏倒计时。
- **独立窗口接力走共享 `vbox.storage`**：用 `vbox.app.windowKind === 'popup'` 识别独立窗口（兼容旧 `?handoff=1`），快照必须带版本、`savedAt`、TTL 与结构校验，只存非敏感元数据；恢复后从保存秒数续播。不通过 URL/内存共享大状态，不存播放地址/密钥/Cookie。
- **宿主保活**：多插件切换不会卸载 iframe，切走只暂停并隐藏控制条；重要状态要在变化/暂停时主动保存，真正的卸载再完整清理所有监听、定时器、播放句柄、弹幕与滤镜。
- **HUD 与历史**：时间优先 `vbox.system.clock()`（缺失回退 `Date`），网速用 `progress.bufferSpeedBps`（0 也显示 `0 KB/s`）；每集本地进度存 `hongguo.watch.v1`（裁剪、带版本），云端 `vbox.history` 只做最近节点同步。
- **文档与类型同步**：`src/vbox-api.d.ts` 必须从 VBox `src/docs/plugins/vbox-api.d.ts` 原样复制；SDK 新增字段/事件时同步宿主 `plugin_sdk.js`、`SDK_VERSION`、测试与 `spec.md` / `manual.md` / `ai-development.md` / `README.md`。

## 已知限制与风险

- 需要宿主支持 `vbox.crypto` 同步加密原语能力与 `player.embed`；旧版 VBox 缺失时页面会提示或回退覆盖层播放，沉浸式浮层体验受限。
- 视频滤镜依赖宿主已实现 `vbox.filters` 能力与已安装的 GLSL / FFmpeg 滤镜包；宿主未提供或未安装时滤镜面板显示空态，不影响基础播放。
- 新控制条显隐/悬停/加载字段（`onVisibility` / `loading` / `hovering` / `data-vbox-controls-hover`）与独立窗口角色 `windowKind` 依赖宿主 SDK 1.7.0；旧宿主上插件已做事件/参数降级（独立窗口接力会退回普通恢复）。高能进度条 `highlightPoints` 依赖宿主 SDK 1.9.0，旧宿主会忽略该字段；红果接口（剧集详情 / 弹幕 / 播放地址 / 网页端分集摘要）没有章节时间点或高能曲线数据，因此插件不传 `chapters`、不猜测章节，高能曲线仅由当前集弹幕分布计算，无弹幕时不绘制。
- 云端收藏/历史同步依赖 `library` 权限与宿主能力；未授权或失败时使用本地 `vbox.storage` 降级。
- 账号云端预约、关注创作者、发布/点赞/删除/回复剧评均需先在「我的」完成红果登录（宿主 Cookie 容器注入登录态），未登录时以友好登录提示降级为本机预约/只读展示；公开剧评回复接口对部分未登录请求可能返回空列表，界面仍保留回复入口与错误提示。
- 红果官方客户端未公开云端「追更」接口（上游参考实现只按 owner 在本机保存追更列表）：本插件按账号作用域保存追更列表，并在登录时结合云端观看记录与本地观看记录自动推进已看进度；不会把追更列表写入红果收藏以免污染账号数据。
- 上游接口、签名算法、设备注册流程与请求头可能随客户端更新而变化；接口也可能按视频、地区或风控策略返回业务错误或空数据。错误以错误码与阶段展示，可稍后重试或切换清晰度。
- 解析出的媒体地址通常有时效并由第三方 CDN 提供；不托管或代理视频内容，历史记录不保存播放地址与密钥。部分清晰度为 CENC 加密 MP4，播放 / 下载时把 `Key` 作为 `decryptKey` 传给宿主由宿主本地解密；HLS/DRM 等其它加密形态不支持；H.265 / `bytevc1` 能否播放取决于宿主解码能力。
- 真实 VBox 宿主内的安装、权限确认、真实 libmpv 画面渲染、滤镜包加载、宿主登录窗口、下载与云端进度端到端仍以实际 VBox 运行为准；开发环境已通过离线测试、类型检查、构建产物审计与真实 VBox 冒烟验证。
- 仅用于学习与个人合法用途，遵守目标站点服务条款与版权法律。

## 许可

GPL-3.0-only。上游来源与第三方库许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
