import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { loadProp, type PropLoader } from './props.ts'
import { buildClubRoom } from './room-club.ts'
import { loadSurface, type TexName } from './textures.ts'
import { buildMiamiRoom } from './room-miami.ts'
import { buildDiveRoom } from './room-dive.ts'

export const LOCATIONS = ['club', 'miami', 'dive'] as const
export type Location = (typeof LOCATIONS)[number]

/** The venues round the table. Three.js space, cloth at y = 0, the floor at the table's floor height. */
type Surface = (name: TexName, q: Quality, perMetre: number) => { readonly map: THREE.Texture | null; readonly normalMap: THREE.Texture | null; readonly roughnessMap?: THREE.Texture | null }
export interface RoomDeps {
  surface: Surface
  /** Emission map of the shelf back panel (bright line above each shelf, darker towards the next). */
  backlight: () => THREE.Texture | null
  /** Soft radial wash a sconce throws on the wall. */
  wash: () => THREE.Texture | null
  /** Soft-edged rectangle (alpha), the table's shadow on the floor. */
  softRect?: () => THREE.Texture | null
  /** Loads modelled furniture; without it the rooms keep their plain shapes. */
  prop?: PropLoader
}

/** Shelf heights above the floor; the back panel spans from the lowest to the highest. */
const SHELVES = [1.2, 1.55, 1.9, 2.2]

/** Seeded so the shelf looks the same on every visit. */
function rand(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = a
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * UVs in metres for a box-like geometry with flat faces: each vertex takes the two coordinates across its face normal,
 * so wood grain and boards keep their scale on every part, however long (no stretch along a 6 m wall rail).
 */
export function metreUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = geo.attributes.position!
  const n = geo.attributes.normal!
  const uv = geo.attributes.uv!
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i))
    const ay = Math.abs(n.getY(i))
    const az = Math.abs(n.getZ(i))
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i), p.getY(i))
    else if (ay >= az) uv.setXY(i, p.getX(i), p.getZ(i))
    else uv.setXY(i, p.getX(i), p.getY(i))
  }
  uv.needsUpdate = true
  return geo
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

/** The shelf back panel's emission: per shelf a bright line just above it, falling off towards the next, a few hot specks. */
export function backlightTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256)
  const r = rand(5)
  const lo = SHELVES[0]!
  const span = SHELVES[SHELVES.length - 1]! - lo
  const yPx = (h: number) => 256 * (1 - (h - lo) / span) // canvas y runs down, v up
  g.fillStyle = '#000'
  g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < SHELVES.length - 1; i++) {
    const bottom = yPx(SHELVES[i]!)
    const top = yPx(SHELVES[i + 1]!)
    const grad = g.createLinearGradient(0, bottom, 0, top)
    grad.addColorStop(0, 'rgb(255,255,255)')
    grad.addColorStop(0.08, 'rgb(170,170,170)')
    grad.addColorStop(0.45, 'rgb(60,60,60)')
    grad.addColorStop(1, 'rgb(18,18,18)')
    g.fillStyle = grad
    g.fillRect(0, top, 256, bottom - top)
    // a few hot specks: the small lamps of the LED line
    for (let k = 0; k < 5; k++) {
      const x = 12 + r() * 232
      const s = g.createRadialGradient(x, bottom - 2, 0, x, bottom - 2, 9)
      s.addColorStop(0, 'rgba(255,255,255,1)')
      s.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = s
      g.fillRect(x - 9, bottom - 11, 18, 18)
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** A soft warm cone of light on the wall above and below a sconce (white; the material tints it). */
export function washTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128)
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.35, 'rgba(255,255,255,0.35)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  return new THREE.CanvasTexture(c)
}

/** A rectangle with a wide soft edge (grey = alpha, alphaMap reads green), for the table's shadow on the floor. */
export function softRectTexture(): THREE.CanvasTexture {
  const w = 256
  const h = 128
  const [c, g] = canvas(w, h)
  const img = g.createImageData(w, h)
  // a rounded-rectangle distance field: full inside, smoothstep to 0 over the outer 30 % of each half-axis
  const smooth = (e0: number, e1: number, x: number) => {
    const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
    return k * k * (3 - 2 * k)
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = Math.abs((x + 0.5) / w - 0.5) * 2
      const v = Math.abs((y + 0.5) / h - 0.5) * 2
      const d = Math.hypot(Math.max(0, u - 0.6) / 0.4, Math.max(0, v - 0.45) / 0.55)
      const a = 1 - smooth(0, 1, d)
      const i = 4 * (y * w + x)
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(255 * a)
      img.data[i + 3] = 255
    }
  g.putImageData(img, 0, 0)
  return new THREE.CanvasTexture(c)
}

const DEFAULT_DEPS: RoomDeps = { surface: loadSurface, backlight: backlightTexture, wash: washTexture, softRect: softRectTexture, prop: loadProp }

export function buildRoom(t: Table, q: Quality, deps: RoomDeps = DEFAULT_DEPS, location: Location = 'club'): THREE.Group {
  if (location === 'miami') return buildMiamiRoom(t, q, deps)
  if (location === 'dive') return buildDiveRoom(t, q, deps)
  return buildClubRoom(t, q, deps)
}
