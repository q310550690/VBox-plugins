import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    // 固定使用独立端口，避免与红果短剧插件的 15273 冲突
    host: '127.0.0.1',
    port: 15274,
    strictPort: true,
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
