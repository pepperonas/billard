// Fetches the CC0 furniture listed in props.json (Poly Haven, glTF), checks every file against its pinned SHA-256 sum
// and turns each into what the game loads: client/public/assets/prop/<name>/<name>.gltf + .bin (simplified, quantized)
// and its textures as <n>-<size>.webp, plus the half size for the medium level. No decoder is needed at run time (the
// page's CSP allows no wasm). Usage: node tools/assets/props.mjs [--pin] [name ...]
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const SRC = join(ROOT, 'temp/props-src')
const OUT = join(ROOT, 'client/public/assets/prop')
const FILE = join(ROOT, 'tools/assets/props.json')
const cfg = JSON.parse(readFileSync(FILE, 'utf8'))
const PIN = process.argv.includes('--pin')
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const unpinned = {}

async function get(url, file, key) {
  if (!existsSync(file)) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  const sum = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (!cfg.sha256[key]) unpinned[key] = sum
  else if (cfg.sha256[key] !== sum) throw new Error(`${key}: checksum changed (${sum}), refusing to use it`)
}
const cli = (...args) => execFileSync('npx', ['--yes', cfg.cli, ...args], { stdio: 'pipe', cwd: ROOT })
const magick = (...args) => execFileSync('magick', args, { stdio: 'pipe' })
const trisOf = (g) => g.meshes.flatMap((m) => m.primitives).reduce((s, p) => s + g.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0)

for (const p of cfg.props) {
  if (only.length && !only.includes(p.name)) continue
  const res = p.size > 512 ? '2k' : '1k'
  const files = await (await fetch(`https://api.polyhaven.com/files/${p.id}`)).json()
  const g = files.gltf[res].gltf
  const dir = join(SRC, p.id)
  const main = join(dir, `${p.id}.gltf`)
  await get(g.url, main, `${p.id}/${p.id}.gltf`)
  for (const [rel, f] of Object.entries(g.include)) {
    if (rel.includes('..') || rel.startsWith('/')) throw new Error(`${p.id}: suspicious path ${rel}`)
    await get(f.url, join(dir, rel), `${p.id}/${rel}`)
  }
  const work = join(SRC, `${p.id}-work`)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const step = (n) => join(work, `${n}.glb`)
  cli('weld', main, step(1))
  const tris = trisOf(JSON.parse(readFileSync(main, 'utf8')))
  const ratio = Math.min(1, p.tris / tris)
  if (ratio < 0.98) cli('simplify', step(1), step(2), '--ratio', ratio.toFixed(4), '--error', String(p.error ?? 0.01))
  cli('prune', existsSync(step(2)) ? step(2) : step(1), step(3))
  cli('quantize', step(3), step(4), '--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '12')
  const flat = join(work, 'out', `${p.name}.gltf`)
  mkdirSync(dirname(flat))
  cli('copy', step(4), flat)
  // textures to webp in two sizes, the glTF points at the large one
  const out = join(OUT, p.name)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const doc = JSON.parse(readFileSync(flat, 'utf8'))
  const normals = new Set((doc.materials ?? []).flatMap((m) => (m.normalTexture ? [doc.textures[m.normalTexture.index].source] : [])))
  const colours = new Set((doc.materials ?? []).flatMap((m) => (m.pbrMetallicRoughness?.baseColorTexture ? [doc.textures[m.pbrMetallicRoughness.baseColorTexture.index].source] : [])))
  ;(doc.images ?? []).forEach((im, i) => {
    let src = join(dirname(flat), decodeURIComponent(im.uri))
    if (p.dye && colours.has(i)) {
      // the near-black hide takes the colour, the wood beside it (clearly redder than green) keeps its own
      const dyed = join(work, 'out', `dyed-${i}.png`)
      const wood = 'min(1,max(0,(u.r-u.g-0.03)*22))'
      magick(src, '-resize', `${p.size}x${p.size}`, '-channel', 'RGB', '-colorspace', 'sRGB',
        ...['R', 'G', 'B'].flatMap((c, k) => ['-channel', c, '-fx', `(${wood})*u+(1-(${wood}))*(0.16+2.4*u.g)*${p.dye[k]}`]), dyed)
      src = dyed
    }
    for (const s of [p.size, p.size / 2])
      magick(src, '-resize', `${s}x${s}`, '-quality', normals.has(i) ? '84' : '80', '-define', 'webp:method=6', join(out, `${i}-${s}.webp`))
    im.uri = `${i}-${p.size}.webp`
    im.mimeType = 'image/webp'
    delete im.name
  })
  for (const t of doc.textures ?? []) {
    t.extensions = { EXT_texture_webp: { source: t.source } }
    delete t.source
  }
  if (doc.textures?.length) for (const k of ['extensionsUsed', 'extensionsRequired']) doc[k] = [...new Set([...(doc[k] ?? []), 'EXT_texture_webp'])]
  const bin = doc.buffers[0].uri
  writeFileSync(join(out, `${p.name}.bin`), readFileSync(join(dirname(flat), bin)))
  doc.buffers[0].uri = `${p.name}.bin`
  writeFileSync(join(out, `${p.name}.gltf`), JSON.stringify(doc))
  const kb = readdirSync(out).reduce((s, f) => s + readFileSync(join(out, f)).length, 0) / 1024
  console.log(`${p.name}: ${Math.round(tris)} → ${Math.round(trisOf(doc))} triangles, ${doc.materials.length} materials, ${Math.round(kb)} KB`)
}
if (Object.keys(unpinned).length) {
  if (!PIN) {
    console.error(`${Object.keys(unpinned).length} unpinned sources (run with --pin after checking them)`)
    process.exit(1)
  }
  // several runs may pin at once: read the file again before writing
  const now = JSON.parse(readFileSync(FILE, 'utf8'))
  now.sha256 = Object.fromEntries(Object.entries({ ...now.sha256, ...unpinned }).sort(([a], [b]) => (a < b ? -1 : 1)))
  writeFileSync(FILE, JSON.stringify(now, null, 2) + '\n')
}
