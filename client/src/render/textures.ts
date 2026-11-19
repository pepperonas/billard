import * as THREE from 'three'
import type { Quality } from './quality.ts'

/**
 * Surface textures made by tools/assets/build.mjs from CC0 sources (Poly Haven). `cloth` ships only a normal map
 * (fibre and nap), the colour comes from the material.
 */
export type TexName = 'wood' | 'cloth' | 'leather'
const HAS_COLOR: Record<TexName, boolean> = { wood: true, cloth: false, leather: true }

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
    normal: s.normals ? `assets/tex/${name}-${s.size}-n.webp` : null,
  }
}

const loader = new THREE.TextureLoader()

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
    map: f.map ? setup(loader.load(f.map), true) : null,
    normalMap: f.normal ? setup(loader.load(f.normal), false) : null,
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
  const w = q === 'low' ? 256 : 512
  const h = w / 2
  const [c, g] = canvas(w, h)
  const r = rand(kind === 'pool' ? 7 : 13)
  g.fillStyle = 'rgb(226,226,226)'
  g.fillRect(0, 0, w, h)
  // low-frequency unevenness of the dye and the stretch
  for (let i = 0; i < 70; i++) blob(g, r() * w, r() * h, w * (0.05 + r() * 0.12), h * (0.08 + r() * 0.2), r() < 0.5 ? 205 : 245, 0.18)
  // brushing streaks along the table (the nap runs from baulk to top)
  g.globalAlpha = 0.05
  for (let i = 0; i < 160; i++) {
    g.fillStyle = r() < 0.5 ? '#fff' : '#bdbdbd'
    g.fillRect(0, r() * h, w, 0.5 + r() * 1.5)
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
