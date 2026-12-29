# 抖音（VBox 插件）

VBox 应用型插件，插件 id：`com.example.vbox-douyin`。基于红果短剧插件的架构与 VBox SDK 能力实现的沉浸式抖音视频流：无需登录即可浏览相关推荐、播放视频、解析分享链接、查看合集/评论/作者公开资料；登录后可继续使用需要会话的搜索功能。

## 功能

- **顶部频道与多信息流**：顶栏左侧提供 推荐 / 精选 / 关注 / 朋友 / 直播 五个频道 tab（顺序可拖动调整并持久化到偏好；点击当前 tab 即刷新该频道，不再单设刷新按钮）。推荐走 `/aweme/v1/web/aweme/related/`；精选走 `/aweme/v1/web/channel/feed/`；关注 / 朋友分别走 `/aweme/v1/web/follow/feed/`、`/aweme/v1/web/familiar/feed/`（需登录）；直播走 `/webcast/feed/`，展示真实直播间并支持 HLS 播放（`isLive`，隐藏评论/收藏/弹幕等普通视频能力）。上下滚轮 / 拖拽 / 方向键切换内容，自动分页并去重；支持视频与图文作品。
- **宿主原生播放**：使用 `vbox.player.play` + `element`（`player.embed`）内嵌 libmpv 播放，跟随 VBox 原版 `vbox.player.controls` 控制条（上一个/下一个视频、播放、清晰度、倍速、滤镜、下载、mini-progress、弹幕、弹幕输入框、音量、全屏）；通过 SDK 1.10.0 的 `options.rate` / `rate` action 持久化播放倍速；抖音直链为明文 MP4，不需要 CENC 解密；若后续遇到加密源可沿用红果的 `decryptKey` 方案。支持清晰度偏好持久化、下一条视频预加载、切走页面暂停并在回到页面时自动续播。部分相关推荐条目的 `bit_rate` 地址指向 `vN-web-prime.douyinvod.com`（实测 403），播放时自动改用 `playUri` 的 `/aweme/v1/play/` 兼容线路，失败时再回退其它清晰度。
- **滤镜与下载**：通过 `vbox.player.controls` 的 `enhance` 按钮接入宿主会话滤镜（需插件清单 `filters` 权限）；通过 `vbox.download` 支持下载当前视频/合集全部已加载分集、暂停/继续，并同步控制条下载状态（需 `download` 权限）。
- **本地收藏、最近观看与继续观看**：右侧互动栏收藏按钮位于评论下方，可收藏/取消收藏当前视频（始终写入 VBox 收藏库 `vbox.favorites`；已登录时同步抖音收藏接口，同步失败保留本地收藏并如实提示）；顶栏历史入口打开「最近观看与收藏」弹窗，使用宿主 `vbox-segmented` 与 `VideoPosterGrid` 海报网格展示进度、封面和操作。首页加载时按红果样式自动弹出一次「继续观看」横向胶囊栏，5 秒后自动隐藏，不随视频切换反复弹出。
- **我的主页**：点击顶栏「我的」图标进入自己的抖音主页二级页（`/aweme/v1/web/user/profile/self/`），展示头像、昵称、@ 抖音号、简介、关注/粉丝/获赞/作品统计，并提供「我的作品」海报网格（`aweme/post` 分页）与「我的收藏」；未登录时显示登录入口。
- **合集 / 短剧式详情**：通过公开 legacy 接口 `/aweme/v1/mix/detail/` 与 `/aweme/v1/mix/aweme/` 获取合集信息与分集（`aid=1128`，无需登录）；点击合集标签进入详情模式，顶栏左侧为退出按钮与「剧集详情 ·《标题》」，右侧显示宿主当前时间与实时网速 HUD（对齐红果详情）；左下默认只显示合集信息块（紧凑的合集标题可点击打开合集信息、合集简介、播放/收藏事实信息）与紧贴进度条上方的横向选集条；选集条最前方为胶囊切换按钮（「本集信息」/「合集信息」），紧接「第 X 集 / 共 Y 集」选集按钮与横向选集条，两种视图只显示一块信息；点击作者名打开作者主页，支持底部选集面板与加载更多分集。
- **清晰度选择**：从作品 `video.bit_rate` 解析实际清晰度（按分辨率/编码去重），默认优先最高分辨率的 H.264；分享页仅有 `play_addr` 时提供转换后的无水印默认清晰度。
- **分享链接解析**：支持粘贴抖音分享文案、短链（`v.douyin.com`）、视频/图文链接或作品 ID；短链按 Location 逐跳解析，详情从公开分享页 SSR（`_ROUTER_DATA`）解析，无需登录。
- **搜索与热榜**：热榜来自 `/aweme/v1/web/hot/search/list/`（无需登录，按 30 分钟 TTL 缓存到 `vbox.storage`）；搜索使用 `/aweme/v1/web/general/search/single/`，抖音要求登录后搜索，未登录时会提示去登录（`vbox.auth.openLogin`）；支持排序（综合/最多点赞/最新发布）、发布时间与时长筛选；本地保存搜索历史（最多 12 条，可清空/点击重搜/返回热榜）；已登录时可退出登录并清空宿主隔离 Cookie。
- **评论与作者主页**：调用公开 legacy 接口 `/web/api/v2/comment/list/` 与 `/web/api/v2/user/info/`，无需登录即可展示真实热门评论、评论作者与作者资料；登录后支持发表评论、评论点赞、关注评论作者，并基于 UI Kit 1.3.0 展开评论回复、加载更多回复与回复评论（`loadReplies` / `submitReply`）；抽屉弹幕标签可浏览当前作品弹幕列表；作者主页在名称下方一行展示关注/粉丝/获赞/作品数，下方 3 列封面网格展示作者公开作品，点击作品进入作者作品播放队列（上下切换、退出返回推荐）；登录后可关注/取消关注作者；点击评论作者可打开作者资料抽屉。
- **登录与互动写操作**：参考红果插件接入宿主 `vbox.auth.openLogin`（1280×760 登录窗口、`sessionid` 就绪 Cookie、自动点击“登录”），并通过 `plugin.json` 的 `auth.cookieBridge` 把 `www.douyin.com` 的登录 Cookie 受控转发给 `www.iesdouyin.com` / `m.douyin.com`；登录后支持作品点赞/取消点赞、收藏/取消收藏（同时镜像到 VBox 收藏）、关注/取消关注作者、发表评论/评论点赞。所有写操作走 `a_bogus` 签名 POST，只有服务端 `status_code=0` 后才更新 UI，不伪造成功。
- **配乐与同配乐视频**：右下角旋转唱片悬停显示配乐标题/作者，点击打开配乐抽屉，通过签名 Web 接口 `/aweme/v1/web/music/aweme/` 分页展示使用该配乐的视频（3 列封面网格，点击即可播放）；右侧互动栏承担点赞/评论/分享，左下元信息不再重复显示互动数字。
- **弹幕与弹幕输入框**：尝试从 `/aweme/v1/web/danmaku/get_v2/` 读取弹幕并通过宿主 `vbox.danmaku` 叠加；控制条弹幕设置（透明度/速度/字号/显示区域/字体/字重/颜色）全部同步到弹幕叠加层并持久化到 `vbox.storage`；底部控制条提供抖音风格弹幕输入框，提交后通过 `send-danmaku` action 回调插件。由于抖音写接口需要客户端签名，当前版本仅支持弹幕浏览并给出诚实提示。
- **进度条章节与画面预览**：高能进度条 `highlightPoints` 仅由真实弹幕分布计算，无有效弹幕时为空；章节 `chapters` 仅在作品接口返回 `chapter_list` 时解析透传（兼容 `desc` / `detail` / `timestamp` 毫秒 / `url` 章节封面），绝不合成章节；`video.big_thumbs` 解析为 `preview` 时间轴雪碧图（`intervalSec` + `sheets`），通过宿主 `player.controls`（SDK 1.13.0）在进度条悬停时显示对应缩略帧、时间与章节名，无帧拼图时退回章节封面或紧凑文字提示。分享页 SSR 不含章节与预览，解析分享链接/最近观看/收藏打开时通过签名 Web 详情接口 `/aweme/v1/web/aweme/detail/` 补充（失败不阻塞播放）。
- **图文作品交互**：图文作品支持左右按钮、键盘左右方向键与横向滑动切图。
- **最近观看**：本地记录写入 `vbox.storage`（`douyin.watch.v1`，最多 24 条，不存敏感信息），并同步调用 `vbox.history.record`；最近观看面板可直接恢复作品与进度，支持单条删除；首页顶部提供「继续观看」快捷条。

## 登录与限制

- 插件通过 `vbox.auth.openLogin` 打开 `https://www.douyin.com/` 登录窗口（1280×760，`sessionid` 就绪 Cookie，自动点击“登录”），Cookie 由宿主按插件隔离容器管理并自动附带，插件无法读取或手动设置 Cookie；`plugin.json` 通过 `auth.cookieBridge` 将 `www.douyin.com` 的登录 Cookie 受控转发给 `www.iesdouyin.com` / `m.douyin.com`。
- 不依赖 Node.js / Python / 外部解析服务，全部网络请求通过 `vbox.net.request` 发出。
- 直播频道使用宿主播放器播放 HLS 直播流（清晰度/弹幕/评论/收藏等普通视频操作在直播条目上隐藏）；私信等实时会话仍不支持。发送弹幕写接口尚未完成真实登录态签名验证，继续只读提示；点赞/收藏/关注/评论发布/评论点赞已接入 `a_bogus` 签名 POST，只有服务端 `status_code=0` 后才更新 UI，若接口风控或票据变化会如实提示登录失效/风控错误，不伪造成功。
- 作者作品列表使用 `/aweme/v1/web/aweme/post/`：插件先请求公开的 `/ttwid/register` 让宿主隔离 Cookie 容器写入 `ttwid`，再用响应头 `x-tt-trace-host` 作为访客标识计算 `x-secsdk-web-signature`（插件不读取或设置 Cookie）；游客态翻页时抖音可能只返回 `{ status_code: 0 }`，此时 UI 会如实提示更多作品需登录抖音或在抖音 App 查看（登录后使用宿主会话继续尝试翻页）。
- 抖音接口风控与签名算法可能变化；`a_bogus` 实现来自 Evil0ctal v5（2026-09 逆向版本），`x-secsdk-web-signature` 使用 webSign 固定盐值；如果接口失效需要同步更新签名层。

## 开发与验证

```powershell
cd plugins/vbox-douyin
npm ci
npm test                  # 离线单测：a_bogus / 链接解析 / 归一化 / 推荐队列 / 高能进度条 / 合集与 legacy 接口 / 作者作品与 webSign
npm run build             # vue-tsc 类型检查 + Vite 构建
node tests/audit-dist.mjs # 构建产物审计
npm run package           # 生成 vbox-douyin-1.0.0.vboxpkg
npm run dev               # 本地开发服务 http://127.0.0.1:15274
```

## 目录结构

- `src/protocol/`：`abogus.ts`（a_bogus 纯 TS 实现，使用 `vbox.crypto.sm3`）、`device.ts`（浏览器指纹、`msToken`、`verifyFp`、查询编码）、`links.ts`（分享文案/链接/ID 解析）。
- `src/api/`：`endpoints.ts`（接口路径与 URL 工具）、`normalize.ts`（分享页 SSR、推荐、评论、弹幕、热榜、搜索解析）、`types.ts`。
- `src/services/`：`http.ts`（宿主网络适配与签名请求）、`websign.ts`（webSign 签名与 `x-tt-trace-host` 获取）、`legacy.ts`（公开 legacy 接口请求）、`feed.ts`（相关推荐链式队列）、`detail.ts`（短链与分享页详情）、`mix.ts`（合集详情与分集）、`users.ts`（作者公开资料与作品列表）、`hot.ts`、`search.ts`、`comments.ts`、`danmaku.ts`、`highlights.ts`、`watch.ts`。
- `src/pages/HomePage.vue`：沉浸式播放、合集详情/选集、控制条、弹幕、搜索/评论/作者/解析/最近观看浮层。
- `src/components/`：`AppIcon`、`MediaCover`、`CommentDrawer`、`AuthorSheet`、`EpisodeSheet`、`MixInfoSheet`、`SearchPanel`。
- `tests/`：离线单测（含 `author-posts.test.ts`）、Node 侧 `vbox.crypto` 实现、`audit-dist.mjs`。

## 许可

GPL-3.0-only。第三方参考与许可说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
