import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
const uiKitRoot = fileURLToPath(new URL('../../packages/vbox-ui-kit', import.meta.url))
const dep = (subpath: string): string => path.join(root, 'node_modules', subpath)

/**
 * 开发者模式（Vite 模式）下，宿主会请求 `dev.url` 的 `dist/index.html` 并注入
 * `<base href="http://127.0.0.1:15275/">`。如果 dist 已构建过，Vite 会把它当静态
 * 文件原样返回，里面的 `./assets/*.js` 在 dev server 下落到 SPA fallback 的 HTML，
 * 模块 MIME 不匹配导致白屏。这里把 `/dist/index.html` 改写到根 `/`，让 Vite 返回
 * 带 `/src/main.ts` 与 `/@vite/client` 的开发入口 HTML。
 */
function devEntryRewrite(): Plugin {
  return {
    name: 'vbox-dev-entry-rewrite',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const raw = req.url || ''
        const queryAt = raw.indexOf('?')
        const pathname = queryAt >= 0 ? raw.slice(0, queryAt) : raw
        const query = queryAt >= 0 ? raw.slice(queryAt) : ''
        if (pathname === '/dist/index.html' || pathname === '/dist/' || pathname === '/dist') {
          req.url = `/${query}`
        }
        next()
      })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [devEntryRewrite(), vue()],
  resolve: {
    alias: [
      { find: /^@vbox\/ui-kit$/, replacement: path.join(uiKitRoot, 'index.ts') },
      { find: /^vue$/, replacement: dep('vue/dist/vue.runtime.esm-bundler.js') },
      { find: /^element-plus$/, replacement: dep('element-plus/es/index.mjs') },
      {
        find: /^@solar-icons\/vue\/(.*)$/,
        replacement: `${dep('@solar-icons/vue/dist/icons')}/$1.mjs`,
      },
    ],
  },
  server: {
    host: '127.0.0.1',
    port: 15275,
    strictPort: true,
    fs: { allow: [root, repoRoot] },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    emptyOutDir: true,
    target: 'es2020',
    modulePreload: false,
  },
})
