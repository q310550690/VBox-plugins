// vbox-hello 是静态 HTML 插件，无需编译；构建/测试阶段校验清单与运行文件齐全。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'))
const required = ['plugin.json', 'index.html', 'app.js', 'styles.css', 'media']
for (const rel of required) {
  if (!existsSync(join(root, rel))) throw new Error(`missing required file: ${rel}`)
}
if (manifest.manifestVersion !== 1) throw new Error('unsupported manifestVersion')
if (!manifest.id || !manifest.version || !manifest.entry) throw new Error('incomplete plugin.json')
if (manifest.entry !== 'index.html') throw new Error(`unexpected entry: ${manifest.entry}`)
console.log(`vbox-hello ${manifest.version} ok (${manifest.id})`)
