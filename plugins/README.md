# plugins

> 新增/修改插件前必读仓库根目录 `AGENTS.md`（UI / 滚动 / 播放页 / 真实探活统一规范）以及目标插件目录内的 `AGENTS.md`。

插件目录名统一使用 `vbox-<名称>`（小写字母、数字和连字符，例如 `vbox-hongguo`）：

- 目录名：`plugins/vbox-hongguo/`
- Tag 前缀：`vbox-hongguo-v1.0.0`
- 包文件名：`vbox-hongguo-1.0.0.vboxpkg`
- `package.json` 的 `name`：`vbox-hongguo`

当前插件：

| 目录 | 说明 | 最低宿主 SDK |
| --- | --- | --- |
| `vbox-hello` | 能力演示 | — |
| `vbox-hongguo` | 红果短剧 | `^1.7.0` |
| `vbox-douyin` | 抖音 | 见插件清单 |
| `vbox-renren` | 人人视频（免登录，海报封面墙首页 + 红果式沉浸播放页） | `^1.11.0` |
| `vbox-pride` | 彩虹剧场（GagaOOLala / Viki 目录聚合 + 官方 YouTube 免费视频站内播放/下载 + Jellyfin / 直链媒体库） | `^1.14.0` |

播放类插件缓存剧目详情与解析后的播放地址时，优先使用宿主 `vbox.player.cache`（SDK 1.12.0+，独立缓存文件、支持 `ttlSec`/`expiresAt`，不占 `vbox.storage` 配额）；通过 `vbox.supports('player.cache')` 检测，旧宿主回退 `vbox.storage` 并自行校验过期。不要缓存 Cookie、账号密码等长期凭据，播放失败/过期时自动失效重解析。

新增插件时：

1. 复制或新建 `plugins/<plugin-dir>/` 项目（包含 `plugin.json`、`package.json`、`src/`、`tests/`、`scripts/package.mjs`）。
2. 确保该目录 `npm ci && npm test && npm run build && npm run package` 能在干净环境跑通。
3. 提交到 `main` 后推送 tag `<plugin-dir>-v<version>`，等待 Release 工作流更新 `catalog/index.json`。
