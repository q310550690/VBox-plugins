# vbox-douyin 开发规范

本目录是 `VBox-plugins` 仓库下的独立应用型插件（插件 id `com.example.vbox-douyin`），参考 `vbox-hongguo` 的工程结构，但禁止跨插件 import。

## 基本约束

- 插件运行在沙箱 iframe（`sandbox="allow-scripts"`，无同源、`localStorage`、直接 `fetch`/`WebSocket`）；所有网络请求必须走 `vbox.net.request`，图片走 `vbox.media.image`，持久化走 `vbox.storage`。
- 不引入 Node.js/Python 后端或外部解析服务；协议签名在插件内用 TypeScript + `vbox.crypto` 完成。
- Cookie 由宿主隔离容器管理，插件不能读取/手动设置 Cookie；不要尝试设置 `Cookie` 头（宿主会剥离）。需要登录态时使用 `vbox.auth.openLogin({ url: 'https://www.douyin.com/', readyCookie: 'sessionid', autoClickText: '登录' })`（实际字段见 `src/vbox-api.d.ts`）。
- 不自行合成章节或数据：`chapters` 仅在接口返回 `chapter_list` 时透传（`timestamp` 为毫秒、`desc` 为标题、`url` 为章节封面）；`preview` 仅来自 `video.big_thumbs` 真实拼图；`highlightPoints` 仅在真实弹幕数据存在时由 `src/services/highlights.ts` 计算，无数据返回空数组。
- 涉及写操作（点赞/评论/发布）需要 dtrait 等额外签名，不要随意伪造成功提示；新增功能先只读验证接口可行性。
- `src/vbox-api.d.ts` 必须与宿主 `VBox/src/docs/plugins/vbox-api.d.ts` 保持一致，不要在此文件臆造 API。
- 所有局部滚动区统一使用 Element Plus `ElScrollbar`（评论/搜索/作者/合集信息/最近观看等），禁止给滚动容器写原生 `overflow-y: auto`；隐藏 `.el-scrollbar__wrap` 原生滚动条并统一 `.el-scrollbar__thumb` 深色样式；选集列表沿用红果的 translate3d 虚拟滚动 + 自绘滚动条。
- 能用 `vbox-ui-kit` 公开类名的元素优先使用（`.vbox-btn` / `.vbox-btn--primary` / `.vbox-icon-btn` / `.vbox-toolbar` / `.vbox-empty` / `.vbox-stat-grid` / `.vbox-card` / `.vbox-tag` 等）；视频深色玻璃覆盖层内用组合选择器覆盖主题色，保持暗色毛玻璃外观。
- 交互与布局尽量对齐红果短剧但保持精简：合集/作者作品详情顶栏左侧为「退出详情/退出作者作品 + 标题」（对齐红果详情，不再堆叠合集信息/作者主页/上一集/下一集按钮），右侧显示当前时间 + 实时网速 HUD（优先 `vbox.system.clock()`，缺失时回退本地时钟）。合集详情左下只保留一块信息：进入时默认展示合集视图（小字号标题可点击打开合集信息、合集简介、事实信息），选集条最前方为胶囊按钮切换为「本集信息」（作者名/简介/标签/数据）或切回「合集信息」，切换按钮后紧接「第 X 集 / 共 Y 集」选集按钮 + 横向选集条（当前项实心主题色），始终位于信息块最下方、紧贴进度条上方；支持底部 80% 宽 424px 高选集面板（112px 卡片、封面、本地观看进度、虚拟滚动 + 自绘滚动条）。不要将合集信息和本集/作者信息同时堆叠为两块，也不要移除或隐藏「第 X 集 / 共 Y 集」选集按钮。作者主页统计信息改为名称下方一行文本（不使用 4 个大卡片），下方 3 列封面网格展示公开作品，点击进入作者作品播放队列；热搜/搜索弹窗水平垂直居中；右侧抽屉统一 ElScrollbar。
- 不自行修改 `plugin.json` 版本号或打 `.vboxpkg` 包，除非用户明确要求；改完是否提交也以用户要求为准（默认先不提交）。
- **竖向视频流切换（固定挖空区 + 封面过渡）**：`.dy-home` 根节点固定 `ref="screenEl"`（`.dy-feed-screen`，`position:absolute; inset:0; z-index:0`），所有视频/切集/合集分集/作者作品队列/图文都复用该元素，禁止按 slide 渲染播放挖空层；卡片只渲染 `.dy-feed-poster`（当前及相邻 ±4 页）与 `.dy-feed-scrim`，视频封面 `object-fit: contain`、图文 `cover`。滚动/拖动/自动切换调用 `beginCoverHold()`；封面 `.dy-feed-poster` 与 `.is-hidden` 使用 `50ms`（`0.05s`）淡入淡出；新视频 `playing` 后通过 `scheduleCoverRelease(COVER_MIN_HOLD_MS = 100)` 保持 100ms 再淡出，`opening` 阶段不释放；当前页仅在 `!feedCoverHold && videoVisible` 时加 `.is-hidden`。
- 拖动未达到切换距离松手必须平滑回弹且不重开视频：`onFeedPointerUp` 在移除 `is-dragging` 前读取 `scrollTop`，`markFeedSnapping()` 关闭 `scroll-snap-type`，`snapFeedAfterDrag()` 用 `scrollend` + 480ms 超时兜底后再释放封面；回弹同页只 `scheduleCoverRelease`，跨页才 `syncSlideFromScroll` 启动下一条。暂停时不显示居中播放按钮。起播稳定后预热后续 3 条（线路缓存 + 封面/媒体预取）。
- 宿主不再提供滚动冻结帧：不要使用 `data-vbox-scroll-ignore` / `player.scroll` / `playerCaptureFrame`，也不要新增依赖宿主隐藏 mpv 的逻辑。
- 章节进度条与悬停画面预览（SDK 1.13.0）：`DouyinAweme.preview` 来自 `video.big_thumbs`，`chapters[].image` 来自 `chapter_list[].url`；`buildControlsPatch()` 同步传 `chapters`（起点/终点/标题/封面）与 `preview`（`intervalSec` + `sheets`），无数据显示空/`null`，不伪造。分享页 SSR 缺少章节/预览，由 `loadShareDetail` 调用 `/aweme/v1/web/aweme/detail/` 补充，失败不影响播放。

## 协议与数据

- `src/protocol/abogus.ts` 移植自 `Evil0ctal/Douyin_TikTok_Download_API`（Apache-2.0）的 `abogus.py`；修改时保持结构校验一致，`tests/abogus.test.ts` 中的固定向量必须继续通过。
- 签名流程：业务参数（含 `msToken`）→ `pyQuotePlus` 编码 → `a_bogus` 计算 → `&a_bogus=<encodeURIComponent>` 作为完整 URL 传给宿主；不要再用 `URLSearchParams` 二次编码，否则签名会失效。
- Web 接口参数以 `src/api/endpoints.ts` 和宿主相关服务为准；需要新增接口时优先核对 Evil0ctal v5 与 cv-cat/DouYin_Spider 的字段和风控要求，再补解析和离线 fixture。
- 频道扩展接口：精选 `/aweme/v1/web/channel/feed/`（按 `refresh_index` 翻页）；关注 `/aweme/v1/web/follow/feed/`、朋友 `/aweme/v1/web/familiar/feed/`（登录态 + webSign，条目在 `data[].aweme`，按 `cursor` 翻页）；直播 `/webcast/feed/`（返回房间与 HLS 流，归一化为 `isLive` 合成作品，播放 CDN 需 `*.douyincdn.com`）；当前账号主页 `/aweme/v1/web/user/profile/self/`。
- 播放地址：部分 related 条目的 `bit_rate` 指向 `vN-web-prime.douyinvod.com`（实测 403），`selectPlaybackStream` 会自动改用 `playUri` 的 `/aweme/v1/play/?video_id=...` 线路；播放失败时 `selectFallbackStream` 会跳过同 CDN 主机或回退到该线路。
- 游客可用的接口：`hot/search/list`、`aweme/related`、`aweme/v1/web/aweme/post/`（需 webSign 签名，见下）、`aweme/v1/web/music/aweme/`（需 webSign 签名，按 `cursor` 分页）、`iesdouyin.com/share/video/<id>/`（SSR 详情），以及 `www.iesdouyin.com` 公开 legacy 接口（`aid=1128`）：`/aweme/v1/mix/detail/`、`/aweme/v1/mix/aweme/`、`/web/api/v2/comment/list/`、`/web/api/v2/user/info/`。分享页 SSR 缺少章节与 `big_thumbs`，`loadShareDetail` 会再调用签名 Web 详情接口 `/aweme/v1/web/aweme/detail/` 补充 `chapters` / `preview`，失败时静默保留 SSR 播放数据。
- 作者作品 webSign 方案：插件不能读 Cookie；先 POST `https://www.douyin.com/ttwid/register`（`{aid:6383,service:'www.douyin.com'}`）由宿主隔离容器写入 `ttwid`，并用响应头 `x-tt-trace-host` 作为 `uifid` 参与 `x-secsdk-web-signature`（`md5("{uifid}_{ts}_{盐}_{规范query}")`，盐值见 `src/services/websign.ts`）。`query/user`、`aweme/detail`、`mix/*` 等其余受保护接口不要绕过；游客翻页作品时可能收到裸 `{ status_code: 0 }`，应作为 `restricted` 认真实提示，不能伪造数据。
- legacy 接口成功码为数字 `0` 或 `{ StatusCode: 0 }`（`legacyGetJson` 已统一处理）；评论空响应仍视为 `restricted`，UI 提示重试/登录，不当作异常抛出。
- 写操作（评论发布/点赞、作品点赞、收藏、关注、私信）均需要客户端签名或 Web IM，不要伪造成功；作者作品列表可加载首屏真实数据，后续分页受游客风控限制时如实提示登录或前往抖音查看。
- 互动信息只在右侧互动栏展示（点赞/评论/分享），左下元信息不重复计数；分享按钮使用 `forward-right` 图标（`AppIcon` 的 `forward`），发送按钮使用 `plane-3` 图标（`send`）；右下配乐唱片悬停展示配乐名/作者，点击打开配乐抽屉展示使用该配乐的视频。
- 弹幕 `offset_time` 按毫秒解析（与请求窗口 `start_time/end_time` 一致）。

## 代码与验证

- 纯函数（解析/签名/队列）放在 `protocol`、`api`、`services`，不依赖 Vue/DOM，便于离线测试；测试和 fixture 不进入 `.vboxpkg`。
- 修改后必须运行：
  ```powershell
  npm test
  npm run build
  node tests/audit-dist.mjs
  ```
- 汇报时写明实际验证范围（离线测试/构建/产物审计）与未验证项（真实 VBox 宿主手动验证、登录后搜索/评论）。
- Vite dev server 固定端口 `15274`（红果插件使用 `15273`，不要冲突）；`npm run package` 输出 `vbox-douyin-<version>.vboxpkg`。
- 不能在插件里用 `fetch`/`XMLHttpRequest`/`WebSocket`/`localStorage`/`eval` 等；`tests/audit-dist.mjs` 会检查产物。

## 目录速查

- `src/protocol/`：签名（`abogus.ts`）、设备参数与查询编码（`device.ts`）、链接解析（`links.ts`）、宿主 crypto 适配（`host-crypto.ts`/`crypto.ts`）。
- `src/api/`：接口路径（`endpoints.ts`）、响应解析（`normalize.ts`）、类型（`types.ts`）。
- `src/services/`：宿主网络与签名请求（`http.ts`）、写操作与评论回复（`interactions.ts`）、webSign 与访客标识（`websign.ts`）、公开 legacy 请求（`legacy.ts`）、相关推荐队列（`feed.ts`）、分享页详情（`detail.ts`）、合集（`mix.ts`）、作者资料与作品列表（`users.ts`）、配乐视频列表（`music.ts`）、热榜/搜索/评论/弹幕（`hot.ts`/`search.ts`/`comments.ts`/`danmaku.ts`）、高能进度条（`highlights.ts`）、本机偏好/搜索历史/最近观看（`prefs.ts`/`local-state.ts`/`watch.ts`）、清晰度选择（`quality.ts`）。
- `src/pages/HomePage.vue`：主页面；`src/components/`：图标/封面/评论抽屉/作者主页/配乐抽屉/选集面板/合集信息/搜索面板。
- `tests/`：`abogus`、`links`、`normalize`、`feed`、`control-highlights`、`mix-legacy`、`author-posts`、`prefs-quality`、`interactions` 离线测试与 `audit-dist.mjs`。
