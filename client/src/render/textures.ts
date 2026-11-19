import * as THREE from 'three'
import type { Quality } from './quality.ts'

/**
 * Surface textures made by tools/assets/build.mjs from CC0 sources (Poly Haven). `cloth` ships only a normal map
 * (fibre and nap), the colour comes from the material.
 */
export type TexName = 'wood' | 'cloth' | 'leather'
const HAS_COLOR: Record<TexName, boolean> = { wood: true, cloth: false, leather: true }
/** The lacquered wood's normal map is practically flat: it is not shipped (the clearcoat does the work). */
const HAS_NORMAL: Record<TexName, boolean> = { wood: false, cloth: true, leather: true }

/** What each level loads: the lowest takes small maps and no normal maps. */
export function texSpec(q: Quality): { size: 256 | 512 | 1024; normals: boolean; anisotropy: number } {
  if (q === 'low') return { size: 256, normals: false, anisotropy: 1 }
  if (q === 'medium') return { size: 512, normals: true, anisotropy: 4 }
  return { size: 1024, normals: true, anisotropy: 8 }
}

/** Paths (relative to the page) of the files a surface needs on a level; `null` where it has none. */
export function texFiles(name: TexName, q: Quality): { map: string | null; normal: string | null } {
  const s = texSpec(q)
  return {
    map: HAS_COLOR[name] ? `assets/tex/${name}-${s.size}.webp` : null,
    normal: s.normals && HAS_NORMAL[name] ? `assets/tex/${name}-${s.size}-n.webp` : null,
  }
}

const loader = new THREE.TextureLoader()

/**
 * Textures are shared between tables of the same kind and level (a rebuild after a quality change or a context loss
 * reuses them). `disposeTable` frees them and drops them from the cache, so the next build creates fresh ones.
 */
const cache = new Map<string, THREE.Texture>()
function cached<T extends THREE.Texture>(key: string, make: () => T): T {
  const hit = cache.get(key)
  if (hit) return hit as T
  const t = make()
  cache.set(key, t)
  return t
}
/** Forget a texture (after it was disposed). */
export function forgetTexture(t: THREE.Texture): void {
  for (const [k, v] of cache) if (v === t) cache.delete(k)
}
/** Number of cached textures (for tests). */
export const cachedTextureCount = (): number => cache.size

/**
 * A surface's colour map and (from medium up) normal map, `perMetre` tiles per metre of UV (all table geometry has
 * UVs in metres). The textures fill in when loaded; until then the material shows its plain colour.
 */
export function loadSurface(name: TexName, q: Quality, perMetre: number): { map: THREE.Texture | null; normalMap: THREE.Texture | null } {
  const f = texFiles(name, q)
  const s = texSpec(q)
  const setup = (t: THREE.Texture, color: boolean) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(perMetre, perMetre)
    t.anisotropy = s.anisotropy
    if (color) t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  return {
    map: f.map ? cached(`${f.map}@${perMetre}`, () => setup(loader.load(f.map!), true)) : null,
    normalMap: f.normal ? cached(`${f.normal}@${perMetre}`, () => setup(loader.load(f.normal!), false)) : null,
  }
}

/** Seeded so the table looks the same on every visit. */
function rand(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

/** A soft blob of the given grey and opacity. */
function blob(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, grey: number, a: number): void {
  g.save()
  g.translate(x, y)
  g.scale(1, ry / rx)
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx)
  grad.addColorStop(0, `rgba(${grey},${grey},${grey},${a})`)
  grad.addColorStop(1, `rgba(${grey},${grey},${grey},0)`)
  g.fillStyle = grad
  g.fillRect(-rx, -rx, 2 * rx, 2 * rx)
  g.restore()
}

/**
 * Wear of the cloth over the whole table (uv1 spans the table once: u along x, v along y). A slightly lighter haze
 * where balls are racked and broken, along the head string and in front of the pockets; faint brushing streaks along
 * the nap. The map multiplies the cloth colour: mostly ~0.9, worn places up to ~1.
 */
export function clothWearTexture(kind: 'pool' | 'snooker', q: Quality): THREE.CanvasTexture {
  return cached(`wear-${kind}-${q}`, () => makeWear(kind, q))
}

function makeWear(kind: 'pool' | 'snooker', q: Quality): THREE.CanvasTexture {
  const w = q === 'low' ? 512 : 1024
  const h = w / 2
  const [c, g] = canvas(w, h)
  const r = rand(kind === 'pool' ? 7 : 13)
  g.fillStyle = 'rgb(226,226,226)'
  g.fillRect(0, 0, w, h)
  // low-frequency unevenness of the dye and the stretch
  for (let i = 0; i < 70; i++) blob(g, r() * w, r() * h, w * (0.05 + r() * 0.12), h * (0.08 + r() * 0.2), r() < 0.5 ? 205 : 245, 0.18)
  // the nap: long soft streaks along the table (brushed from baulk to top) and shorter dashes of fibre direction
  for (let i = 0; i < 90; i++) blob(g, r() * w, r() * h, w * (0.15 + r() * 0.35), h * (0.004 + r() * 0.012), r() < 0.5 ? 255 : 200, 0.22)
  g.globalAlpha = 0.07
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < 0.5 ? '#fff' : '#a8a8a8'
    g.fillRect(r() * w, r() * h, 6 + r() * 40, 0.6 + r() * 0.8)
  }
  g.globalAlpha = 1
  // play wear: racking/break area at the foot (pool) or the reds (snooker), the head/baulk area, the pocket fronts
  const fx = kind === 'pool' ? 0.75 : 0.7
  blob(g, fx * w, 0.5 * h, 0.09 * w, 0.18 * h, 255, 0.55)
  blob(g, 0.25 * w, 0.5 * h, 0.1 * w, 0.32 * h, 255, 0.35)
  for (const [px, py] of [[0.03, 0.06], [0.5, 0.03], [0.97, 0.06], [0.03, 0.94], [0.5, 0.97], [0.97, 0.94]])
    blob(g, px! * w, py! * h, 0.05 * w, 0.1 * h, 255, 0.4)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.channel = 1
  t.anisotropy = texSpec(q).anisotropy
  return t
}

/** Pocket net: a diamond lattice of dark cord on transparent ground (used with alphaTest), `perMetre` cells. */
export function netTexture(perMetre: number): THREE.CanvasTexture {
  return cached(`net-${perMetre}`, () => makeNet(perMetre))
}

function makeNet(perMetre: number): THREE.CanvasTexture {
  const s = 64
  const [c, g] = canvas(s, s)
  g.clearRect(0, 0, s, s)
  g.strokeStyle = 'rgb(255,255,255)'
  g.lineWidth = 5
  g.lineCap = 'round'
  g.beginPath()
  g.moveTo(0, 0)
  g.lineTo(s, s)
  g.moveTo(s, 0)
  g.lineTo(0, s)
  g.stroke()
  // knots
  g.fillStyle = 'rgb(255,255,255)'
  for (const [x, y] of [[0, 0], [s, 0], [0, s], [s, s], [s / 2, s / 2]]) {
    g.beginPath()
    g.arc(x!, y!, 4.5, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(perMetre, perMetre)
  return t
}

/**
 * Roughness for metal fittings: brushed along u with faint scratches and a few polished spots (green channel is
 * read by three.js), so edges and flats catch highlights unevenly.
 */
export function brushedTexture(): THREE.CanvasTexture {
  return cached('brushed', () => {
    const s = 256
    const [c, g] = canvas(s, s)
    const r = rand(29)
    g.fillStyle = 'rgb(84,84,84)'
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 900; i++) {
      const v = 60 + Math.floor(r() * 70)
      g.fillStyle = `rgba(${v},${v},${v},0.35)`
      g.fillRect(r() * s, r() * s, 20 + r() * 120, 0.7)
    }
    for (let i = 0; i < 14; i++) blob(g, r() * s, r() * s, 10 + r() * 30, 10 + r() * 30, 40, 0.5)
    const t = new THREE.CanvasTexture(c)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(12, 12)
    return t
  })
}

/**
 * Floor boards (colour map, multiplied with the floor colour): planks 0.14 m wide and 0.55–1.35 m long along u,
 * staggered, each with its own tone and faint grain, dark seams between. One tile = 1 m × 1 m.
 */
export function plankTexture(q: Quality): THREE.CanvasTexture {
  return cached(`planks-${q}`, () => {
    const s = q === 'low' ? 256 : 512
    const [c, g] = canvas(s, s)
    const r = rand(41)
    const rows = 7 // 1 m / 7 ≈ 0.14 m per board
    const h = s / rows
    for (let row = 0; row < rows; row++) {
      let x = -r() * s
      while (x < s) {
        const len = s * (0.55 + r() * 0.8)
        const tone = 178 + Math.floor(r() * 34)
        const paint = (ox: number) => {
          g.fillStyle = `rgb(${tone},${tone},${tone})`
          g.fillRect(x + ox, row * h, len, h)
          // grain: thin lighter/darker streaks along the board
          for (let i = 0; i < 14; i++) {
            const v = tone + Math.floor((r() - 0.5) * 50)
            g.fillStyle = `rgba(${v},${v},${v},0.5)`
            g.fillRect(x + ox, row * h + r() * h, len, 0.6 + r() * 1.2)
          }
          // seams: the board's end and its long edge
          g.fillStyle = 'rgb(40,40,40)'
          g.fillRect(x + ox, row * h, 1.5, h)
          g.fillRect(x + ox, row * h, len, 1.2)
        }
        paint(0)
        if (x + len > s) paint(-s) // wrap so the tile repeats seamlessly
        x += len
      }
    }
    const t = new THREE.CanvasTexture(c)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = texSpec(q).anisotropy
    return t
  })
}
