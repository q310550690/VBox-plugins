// 从发布 tag `<plugin-dir>-v<version>` 解析插件目录与版本，并校验 plugin.json。
// Usage: node scripts/resolve-tag.mjs <tag>
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const tag = process.argv[2] || ''
const match = /^(.+)-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/.exec(tag)
if (!match) {
  console.error(`无效 tag: ${tag || '(空)'}；应为 <plugin-dir>-v<semver>，例如 vbox-hongguo-v1.0.0`)
  process.exit(1)
}
const [, plugin, version] = match
const manifestPath = resolve('plugins', plugin, 'plugin.json')
if (!existsSync(manifestPath)) {
  console.error(`找不到插件清单: ${manifestPath}`)
  process.exit(1)
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (manifest.version !== version) {
  console.error(`tag 版本 ${version} 与 ${manifestPath} 的 version ${manifest.version} 不一致`)
  process.exit(1)
}
console.log(`plugin=${plugin}`)
console.log(`version=${version}`)
console.log(`tag=${tag}`)
console.log(`package=${plugin}-${version}.vboxpkg`)
