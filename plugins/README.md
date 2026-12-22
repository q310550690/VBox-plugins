# plugins

插件目录名统一使用 `vbox-<名称>`（小写字母、数字和连字符，例如 `vbox-hongguo`）：

- 目录名：`plugins/vbox-hongguo/`
- Tag 前缀：`vbox-hongguo-v1.0.0`
- 包文件名：`vbox-hongguo-1.0.0.vboxpkg`
- `package.json` 的 `name`：`vbox-hongguo`

新增插件时：

1. 复制或新建 `plugins/<plugin-dir>/` 项目（包含 `plugin.json`、`package.json`、`src/`、`tests/`、`scripts/package.mjs`）。
2. 确保该目录 `npm ci && npm test && npm run build && npm run package` 能在干净环境跑通。
3. 提交到 `main` 后推送 tag `<plugin-dir>-v<version>`，等待 Release 工作流更新 `catalog/index.json`。
