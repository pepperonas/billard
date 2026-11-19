// Fetches the CC0 sources listed in sources.json (Poly Haven), checks them against pinned SHA-256 sums and turns
// them into what the game loads, per quality level: client/public/assets/tex/<name>-<size>.webp (colour maps) and
// <name>-<size>-n.webp (normal maps, 512 and 1024 only; `low` does without), <name>-<size>-r.webp (roughness, where
// listed; `max` caps the sizes), and the room HDRI
// client/public/assets/env/<name>-512.hdr (Radiance, downscaled from the 1k file). Needs ImageMagick with HDRI.
// Usage: node tools/assets/build.mjs [--pin]. Every source must have a pinned sum in sources.json; an unpinned or
// changed file stops the build. `--pin` writes the sums of new sources into sources.json (review them first).
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const SRC = join(ROOT, 'temp/assets-src')
const OUT = join(ROOT, 'client/public/assets')
const cfg = JSON.parse(readFileSync(join(ROOT, 'tools/assets/sources.json'), 'utf8'))
for (const d of [SRC, join(OUT, 'tex'), join(OUT, 'env')]) mkdirSync(d, { recursive: true })

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const PIN = process.argv.includes('--pin')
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
  const nor = t.normals === false ? null : await fetchFile(files.nor_gl['1k'].jpg.url, join(SRC, `${t.id}_nor_gl_1k.jpg`))
  const diff = t.detail === 'normal' ? null : await fetchFile(files.Diffuse['1k'].jpg.url, join(SRC, `${t.id}_diff_1k.jpg`))
  const rough = t.rough ? await fetchFile(files.Rough['1k'].jpg.url, join(SRC, `${t.id}_rough_1k.jpg`)) : null
  for (const size of [256, 512, 1024].filter((s) => s <= (t.max ?? 1024))) {
    if (diff) magick(diff, '-resize', `${size}x${size}`, '-quality', '82', join(OUT, 'tex', `${t.name}-${size}.webp`))
    if (size >= 512 && nor) magick(nor, '-resize', `${size}x${size}`, '-quality', size === 1024 ? '85' : '76', join(OUT, 'tex', `${t.name}-${size}-n.webp`))
    // roughness maps (512 up, single channel kept as grey)
    if (size >= 512 && rough) magick(rough, '-resize', `${size}x${size}`, '-colorspace', 'Gray', '-quality', '80', join(OUT, 'tex', `${t.name}-${size}-r.webp`))
  }
}
for (const h of cfg.hdris ?? []) {
  const files = await api(h.id)
  const src = await fetchFile(files.hdri['1k'].hdr.url, join(SRC, `${h.id}_1k.hdr`))
  magick(src, '-resize', h.size, join(OUT, 'env', `${h.name}-512.hdr`))
}
// The licence list ships with the assets.
const lic = [
  '# Grafik-Quellen / Asset sources',
  '',
  `Alle Dateien in \`tex/\` und \`env/\` sind aus Quellen unter ${cfg.license} erzeugt (Verkleinerung, WebP bzw. Radiance-HDR).`,
  'Alles Übrige am Tisch (Netze, Abnutzung des Tuchs, Messing, Markierungen) und der ganze Raum (Lampe, Wände, Bar) entsteht zur Laufzeit prozedural.',
  '',
  '| Datei | Quelle | Verwendung |',
  '|---|---|---|',
  ...cfg.textures.map((t) => `| tex/${t.name}-* | https://polyhaven.com/a/${t.id} | ${t.use} |`),
  ...(cfg.hdris ?? []).map((h) => `| env/${h.name}-512.hdr | https://polyhaven.com/a/${h.id} | ${h.use} |`),
  '',
]
writeFileSync(join(OUT, 'LICENSES.md'), lic.join('\n'))
if (Object.keys(unpinned).length) {
  if (!PIN) {
    console.error('Unpinned sources (run with --pin after checking them):')
    console.error(JSON.stringify(unpinned, null, 2))
    process.exit(1)
  }
  cfg.sha256 = { ...cfg.sha256, ...unpinned }
  writeFileSync(join(ROOT, 'tools/assets/sources.json'), JSON.stringify(cfg, null, 2) + '\n')
  console.log('Pinned:', Object.keys(unpinned).join(', '))
}
console.log('done')
