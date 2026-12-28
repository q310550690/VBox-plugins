# Third-party notices

本项目（`vbox-douyin`）基于 GPL-3.0-only 许可发布，包含或参考了以下第三方工作：

- **`Evil0ctal/Douyin_TikTok_Download_API` v5**（Apache License 2.0）
  - `src/protocol/abogus.ts` 移植自其 `src/dtk/signing/native/abogus.py`（从抖音 `bdms.js` 1.0.1.19-fix.01 逆向的 a_bogus 实现）。
  - 接口路径、参数与响应字段参考了其 `src/dtk/platforms/douyin/` 与 `src/dtk/signing/`。
  - 许可证：https://www.apache.org/licenses/LICENSE-2.0

- **`cv-cat/DouYin_Spider`**（未声明许可证）
  - 仅用于核对抖音 Web 接口参数、Cookie/UIFID 风控行为与 `x-secsdk-web-signature` 预映像规则；未复制其源代码。

- **`yt-dlp/yt-dlp` PR #17826**（Unlicense）
  - 参考了其用 `x-tt-trace-host` 响应头作为 uifid 免读 UIFID Cookie 的思路；`src/services/websign.ts` 为独立 TypeScript 实现。

- **`margbug01/MyDouyin`**（Apache License 2.0）
  - 用于核对抖音与红果客户端的功能范围和产品形态；未复制其源代码。

- **`VBox-plugins/plugins/vbox-hongguo`**（GPL-3.0-only）
  - 复用了相同的 VBox 插件工程约定、`src/vbox-api.d.ts` 类型副本、宿主 crypto 适配模式、图标与封面组件以及构建/审计脚本模板。

- **`@solar-icons/vue`**（MIT 等，遵循其许可证）
  - 界面图标组件。
