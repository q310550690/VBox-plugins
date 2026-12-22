// 打包 vbox-hello（静态 HTML 插件）：只把插件运行所需文件打进 .vboxpkg 根目录。
// Usage: node scripts/package.mjs [output-file]
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifestRaw = readFileSync(join(root, 'plugin.json'))
const manifest = JSON.parse(manifestRaw.toString('utf8'))
if (!manifest.id || !manifest.version) throw new Error('plugin.json lacks id/version')
if (manifest.entry !== 'index.html') throw new Error(`unexpected entry: ${manifest.entry}`)

const entries = {}
entries['plugin.json'] = new Uint8Array(manifestRaw)

function addFile(rel) {
  const full = join(root, rel)
  if (!existsSync(full)) throw new Error(`missing plugin file: ${rel}`)
  entries[rel] = new Uint8Array(readFileSync(full))
}

function addDir(relDir) {
  const fullDir = join(root, relDir)
  for (const name of readdirSync(fullDir).sort()) {
    const rel = posix.join(relDir, name)
    const full = join(fullDir, name)
    if (statSync(full).isDirectory()) addDir(rel)
    else addFile(rel)
  }
}

for (const file of ['index.html', 'app.js', 'styles.css']) addFile(file)
addDir('media')

const outName = process.argv[2] || `vbox-hello-${manifest.version}.vboxpkg`
const outPath = join(root, outName)
const zipped = zipSync(entries, { level: 9 })
writeFileSync(outPath, zipped)
const hash = createHash('sha256').update(zipped).digest('hex')
console.log(`package: ${outPath}`)
console.log(`entries: ${Object.keys(entries).sort().join(', ')}`)
console.log(`bytes: ${zipped.length}`)
console.log(`sha256: ${hash}`)
