import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
const uiKitRoot = fileURLToPath(new URL('../../packages/vbox-ui-kit', import.meta.url))
const dep = (subpath: string): string => path.join(root, 'node_modules', subpath)

export default defineConfig({
  base: './',
  plugins: [vue()],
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
    // 固定使用不常见的端口，避免与其它 Vite 项目默认的 5173 冲突
    host: '127.0.0.1',
    port: 15273,
    strictPort: true,
    fs: { allow: [root, repoRoot] },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    emptyOutDir: true,
    target: 'es2020',
    // No modulepreload links are emitted for this single-entry bundle, and the
    // polyfill would inject a global `fetch()` call (forbidden in the sandbox).
    modulePreload: false,
  },
})
