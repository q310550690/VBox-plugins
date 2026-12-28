# vbox-douyin 开发规范

本目录是 `VBox-plugins` 仓库下的独立应用型插件（插件 id `com.example.vbox-douyin`），参考 `vbox-hongguo` 的工程结构，但禁止跨插件 import。

## 基本约束

- 插件运行在沙箱 iframe（`sandbox="allow-scripts"`，无同源、`localStorage`、直接 `fetch`/`WebSocket`）；所有网络请求必须走 `vbox.net.request`，图片走 `vbox.media.image`，持久化走 `vbox.storage`。
- 不引入 Node.js/Python 后端或外部解析服务；协议签名在插件内用 TypeScript + `vbox.crypto` 完成。
- Cookie 由宿主隔离容器管理，插件不能读取/手动设置 Cookie；不要尝试设置 `Cookie` 头（宿主会剥离）。需要登录态时使用 `vbox.auth.openLogin({ url: 'https://www.douyin.com/', readyCookie: 'sessionid', autoClickText: '登录' })`（实际字段见 `src/vbox-api.d.ts`）。
- 不自行合成章节或数据：`chapters` 仅在接口返回 `chapter_list` 时透传；`highlightPoints` 仅在真实弹幕数据存在时由 `src/services/highlights.ts` 计算，无数据返回空数组。
- 涉及写操作（点赞/评论/发布）需要 dtrait 等额外签名，不要随意伪造成功提示；新增功能先只读验证接口可行性。
- `src/vbox-api.d.ts` 必须与宿主 `VBox/src/docs/plugins/vbox-api.d.ts` 保持一致，不要在此文件臆造 API。
- 不自行修改 `plugin.json` 版本号或打 `.vboxpkg` 包，除非用户明确要求；改完是否提交也以用户要求为准（默认先不提交）。

## 协议与数据

- `src/protocol/abogus.ts` 移植自 `Evil0ctal/Douyin_TikTok_Download_API`（Apache-2.0）的 `abogus.py`；修改时保持结构校验一致，`tests/abogus.test.ts` 中的固定向量必须继续通过。
- 签名流程：业务参数（含 `msToken`）→ `pyQuotePlus` 编码 → `a_bogus` 计算 → `&a_bogus=<encodeURIComponent>` 作为完整 URL 传给宿主；不要再用 `URLSearchParams` 二次编码，否则签名会失效。
- Web 接口参数以 `src/api/endpoints.ts` 和宿主相关服务为准；需要新增接口时优先核对 Evil0ctal v5 与 cv-cat/DouYin_Spider 的字段和风控要求，再补解析和离线 fixture。
- 游客可用的接口：`hot/search/list`、`aweme/related`、`iesdouyin.com/share/video/<id>/`（SSR 详情）；`query/user`、`aweme/detail`、`aweme/post`、`mix/*` 等受签名/登录保护，不要直接依赖。
- 评论接口空响应视为 `restricted`，UI 提示登录，不当作异常抛出。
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
- `src/services/`：宿主网络与签名请求（`http.ts`）、相关推荐队列（`feed.ts`）、分享页详情（`detail.ts`）、热榜/搜索/评论/弹幕（`hot.ts`/`search.ts`/`comments.ts`/`danmaku.ts`）、高能进度条（`highlights.ts`）、本机最近观看（`watch.ts`）。
- `src/pages/HomePage.vue`：主页面；`src/components/`：图标/封面/评论抽屉/搜索面板。
- `tests/`：`abogus`、`links`、`normalize`、`feed`、`control-highlights` 离线测试与 `audit-dist.mjs`。
