import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    // 固定使用不常见的端口，避免与其它 Vite 项目默认的 5173 冲突
    host: '127.0.0.1',
    port: 15273,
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
