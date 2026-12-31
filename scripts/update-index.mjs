// 把某个插件版本登记到 catalog/index.json（VBox 插件仓库 schemaVersion 1）。
//
// 用法：
//   node scripts/update-index.mjs --plugin plugins/vbox-hongguo \
//     --package plugins/vbox-hongguo/vbox-hongguo-1.0.0.vboxpkg \
//     --download https://github.com/q310550690/VBox-plugins/releases/download/vbox-hongguo-v1.0.0/vbox-hongguo-1.0.0.vboxpkg
// 也可以直接用 --sha256 与 --size 代替 --package（CI 发布时使用）。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INDEX_PATH = join(repoRoot, 'catalog', 'index.json')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) throw new Error(`未知参数: ${arg}`)
    const key = arg.slice(2)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`参数 ${arg} 缺少值`)
    out[key] = value
    i += 1
  }
  return out
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function hashFile(path) {
  const hash = createHash('sha256')
  hash.update(readFileSync(path))
  return hash.digest('hex')
}

function compareSemver(a, b) {
  const parse = (value) => {
    const [main] = value.split(/[-+]/, 1)
    return main.split('.').map((part) => Number.parseInt(part, 10) || 0)
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0)
  }
  return b.localeCompare(a)
}

let args
try {
  args = parseArgs(process.argv.slice(2))
} catch (error) {
  fail(error.message)
}

if (!args.plugin) fail('缺少 --plugin <插件目录>')
if (!args.download) fail('缺少 --download <HTTPS 下载地址>')
if (!/^https:\/\//i.test(args.download)) fail('--download 必须是 https:// 地址')

const pluginDir = resolve(process.cwd(), args.plugin)
const manifestPath = join(pluginDir, 'plugin.json')
if (!existsSync(manifestPath)) fail(`找不到插件清单: ${manifestPath}`)
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (!manifest.id || !manifest.version) fail('plugin.json 缺少 id 或 version')
if (!manifest.sdk) fail('plugin.json 缺少 sdk')

const SUPPORTED_RATINGS = new Set(['G', 'R18'])
function normalizeRating(raw) {
  const trimmed = String(raw ?? '').trim()
  const value = trimmed.toUpperCase()
  if (!value) return 'G'
  if (value === 'ALL' || trimmed === '全年龄') return 'G'
  if (SUPPORTED_RATINGS.has(value)) return value
  fail(`plugin.json 的 rating 不合法: ${raw}（仅支持 G（全年龄）/ R18）`)
}

let sha256 = args.sha256
let size = args.size ? Number.parseInt(args.size, 10) : null
if (args.package) {
  const packagePath = resolve(process.cwd(), args.package)
  if (!existsSync(packagePath)) fail(`找不到插件包: ${packagePath}`)
  if (!args.sha256) sha256 = hashFile(packagePath)
  if (size === null) size = statSync(packagePath).size
}
if (!sha256 || !/^[0-9a-f]{64}$/i.test(sha256)) fail('缺少有效的 --sha256（64 位十六进制）')
sha256 = sha256.toLowerCase()
if (!Number.isFinite(size) || size <= 0) fail('缺少有效的 --size 或 --package')

let index = { schemaVersion: 1, plugins: [] }
if (existsSync(INDEX_PATH)) {
  index = JSON.parse(readFileSync(INDEX_PATH, 'utf8'))
  if (index.schemaVersion !== 1) fail(`不支持的 catalog schemaVersion: ${index.schemaVersion}`)
  if (!Array.isArray(index.plugins)) fail('catalog/index.json 的 plugins 必须是数组')
}

const versionEntry = {
  version: manifest.version,
  sdk: manifest.sdk,
  download: args.download,
  sha256,
  size,
  publishedAt: new Date().toISOString(),
  rating: normalizeRating(manifest.rating),
  permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
  net: Array.isArray(manifest.net) ? manifest.net : [],
}

let pluginEntry = index.plugins.find((item) => item.id === manifest.id)
if (!pluginEntry) {
  pluginEntry = {
    id: manifest.id,
    name: manifest.name || manifest.id,
    summary: (manifest.description || manifest.name || manifest.id).slice(0, 300),
    versions: [],
  }
  index.plugins.push(pluginEntry)
}
pluginEntry.name = manifest.name || pluginEntry.name
if (manifest.description) pluginEntry.summary = manifest.description.slice(0, 300)
if (manifest.homepage) pluginEntry.homepage = manifest.homepage
if (!Array.isArray(pluginEntry.versions)) pluginEntry.versions = []
const existing = pluginEntry.versions.findIndex((item) => item.version === manifest.version)
if (existing >= 0) pluginEntry.versions[existing] = versionEntry
else pluginEntry.versions.push(versionEntry)
pluginEntry.versions.sort((a, b) => compareSemver(a.version, b.version))
// 保留索引中现有插件顺序：排序由条目的 order 字段控制（缺省 100），
// 新插件追加到末尾，不再按 id 重排。

writeFileSync(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`)
console.log(`updated ${INDEX_PATH}: ${manifest.id} v${manifest.version} sha256=${sha256} size=${size}`)
