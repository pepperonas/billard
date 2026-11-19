// Fetches the CC0 sources listed in sources.json (Poly Haven), checks them against pinned SHA-256 sums and turns
// them into what the game loads, per quality level: client/public/assets/tex/<name>-<size>.webp (colour maps) and
// <name>-<size>-n.webp (normal maps, 512 and 1024 only; `low` does without). Needs ImageMagick (`magick`).
// Usage: node tools/assets/build.mjs. New sources print their sum once; copy it into sources.json so a changed file
// upstream is noticed (pattern: Netzroller tools/assets/build.mjs).
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const SRC = join(ROOT, 'temp/assets-src')
const OUT = join(ROOT, 'client/public/assets')
const cfg = JSON.parse(readFileSync(join(ROOT, 'tools/assets/sources.json'), 'utf8'))
for (const d of [SRC, join(OUT, 'tex')]) mkdirSync(d, { recursive: true })

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const unpinned = {}
async function fetchFile(url, file) {
  if (!existsSync(file)) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  const name = file.split('/').pop()
  const sum = sha(file)
  const pinned = cfg.sha256[name]
  if (!pinned) unpinned[name] = sum
  else if (pinned !== sum) throw new Error(`${name}: checksum changed (${sum}), refusing to use it`)
  return file
}
const api = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`)).json()
const magick = (...args) => execFileSync('magick', args, { stdio: 'pipe' }).toString().trim()

for (const t of cfg.textures) {
  const files = await api(t.id)
  const nor = await fetchFile(files.nor_gl['1k'].jpg.url, join(SRC, `${t.id}_nor_gl_1k.jpg`))
  const diff = t.detail === 'normal' ? null : await fetchFile(files.Diffuse['1k'].jpg.url, join(SRC, `${t.id}_diff_1k.jpg`))
  for (const size of [256, 512, 1024]) {
    if (diff) magick(diff, '-resize', `${size}x${size}`, '-quality', '82', join(OUT, 'tex', `${t.name}-${size}.webp`))
    if (size >= 512) magick(nor, '-resize', `${size}x${size}`, '-quality', size === 1024 ? '85' : '76', join(OUT, 'tex', `${t.name}-${size}-n.webp`))
  }
}
// The licence list ships with the assets.
const lic = [
  '# Grafik-Quellen / Asset sources',
  '',
  `Alle Dateien in \`tex/\` sind aus Quellen unter ${cfg.license} erzeugt (Verkleinerung, WebP).`,
  'Alles Übrige am Tisch (Netze, Abnutzung des Tuchs, Messing, Markierungen) entsteht zur Laufzeit prozedural.',
  '',
  '| Datei | Quelle | Verwendung |',
  '|---|---|---|',
  ...cfg.textures.map((t) => `| tex/${t.name}-* | https://polyhaven.com/a/${t.id} | ${t.use} |`),
  '',
]
writeFileSync(join(OUT, 'LICENSES.md'), lic.join('\n'))
if (Object.keys(unpinned).length) {
  console.log('New sources, pin these sums in tools/assets/sources.json:')
  console.log(JSON.stringify(unpinned, null, 2))
}
console.log('done')
