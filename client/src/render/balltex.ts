import * as THREE from 'three'
import type { Quality } from './quality.ts'
import { texSpec } from './textures.ts'

/** What a ball looks like: base colour, striped or solid, number (null: plain ball). */
export type BallLook = { color: string; stripe: boolean; number: number | null }

/** Angular radius of the white number circle (rad, round the ball centre): about 24 mm across on a 57 mm ball. */
export const NUMBER_RADIUS = 0.43
/** Half width of a stripe ball's band, as latitude (rad): the white caps leave a band of about two thirds. */
export const STRIPE_HALF = 0.62

/**
 * A number glyph as coverage: (sx, sy) ∈ [−1, 1]² over the bounding square of the number circle, sx to the right
 * and sy up as seen from outside the ball; returns 0 (no ink) … 1 (ink).
 */
export type Glyph = (sx: number, sy: number) => number

const hex = (c: string): [number, number, number] => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]
const INK: [number, number, number] = [18, 18, 20]
const WHITE: [number, number, number] = [255, 255, 255]
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

/**
 * Paints a ball as an equirectangular RGBA image for `THREE.SphereGeometry` UVs (u = φ/2π, v = 1 − θ/π, row 0 at
 * v = 0, the bottom pole; a texel's direction is (−cos φ sin θ, cos θ, sin φ sin θ)). Everything is decided per texel
 * from its direction on the sphere, so circles stay round and numbers unstretched at every latitude (a 2D drawing in
 * the map would be squeezed towards the poles). The two number circles sit on the equator at ±z, the stripe band
 * runs round the equator. Edges are antialiased over one texel.
 */
export function paintBall(look: BallLook, W: number, H: number, glyph: Glyph): Uint8Array {
  const out = new Uint8Array(W * H * 4)
  const base = hex(look.color)
  const texel = Math.PI / H // angular size of one texel at the equator
  const cosR = Math.cos(NUMBER_RADIUS)
  const sinR = Math.sin(NUMBER_RADIUS)
  const cosPhi = new Float64Array(W)
  const sinPhi = new Float64Array(W)
  for (let i = 0; i < W; i++) {
    const phi = ((i + 0.5) / W) * Math.PI * 2
    cosPhi[i] = Math.cos(phi)
    sinPhi[i] = Math.sin(phi)
  }
  for (let j = 0; j < H; j++) {
    const theta = Math.PI * (1 - (j + 0.5) / H)
    const st = Math.sin(theta)
    const y = Math.cos(theta)
    const lat = Math.PI / 2 - theta
    // stripe: 1 inside the band, 0 on the white caps
    const band = look.stripe ? clamp01((STRIPE_HALF - Math.abs(lat)) / texel + 0.5) : 1
    for (let i = 0; i < W; i++) {
      const x = -cosPhi[i]! * st
      const z = sinPhi[i]! * st
      let col: [number, number, number] = [
        WHITE[0] + (base[0] - WHITE[0]) * band,
        WHITE[1] + (base[1] - WHITE[1]) * band,
        WHITE[2] + (base[2] - WHITE[2]) * band,
      ]
      if (look.number !== null && Math.abs(z) > cosR - 0.05) {
        // the nearer number circle: centre c = (0, 0, ±1); right e1 = up × c = (±1, 0, 0), up e2 = (0, 1, 0)
        const s = z > 0 ? 1 : -1
        const dot = z * s
        const ang = Math.acos(Math.min(1, dot))
        const cover = clamp01((NUMBER_RADIUS - ang) / texel + 0.5)
        if (cover > 0) {
          const ink = dot > 0 ? glyph((x * s) / sinR, y / sinR) : 0
          const inner: [number, number, number] = [
            WHITE[0] + (INK[0] - WHITE[0]) * ink,
            WHITE[1] + (INK[1] - WHITE[1]) * ink,
            WHITE[2] + (INK[2] - WHITE[2]) * ink,
          ]
          col = [col[0] + (inner[0] - col[0]) * cover, col[1] + (inner[1] - col[1]) * cover, col[2] + (inner[2] - col[2]) * cover]
        }
      }
      const k = (j * W + i) * 4
      out[k] = Math.round(col[0])
      out[k + 1] = Math.round(col[1])
      out[k + 2] = Math.round(col[2])
      out[k + 3] = 255
    }
  }
  return out
}

/**
 * The number as coverage, rasterised once with the browser's canvas (bold sans, centred; 6 and 9 underlined so they
 * cannot be mistaken). Sampled bilinearly.
 */
export function numberGlyph(n: number): Glyph {
  const S = 160
  const c = document.createElement('canvas')
  c.width = c.height = S
  // read back at once: kept out of the graphics card, which would first finish everything else it was given
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#fff'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const text = String(n)
  // box units: the canvas spans [−1, 1]; digits about 1.05 high, at most 1.3 wide (inside the circle of radius 1)
  let px = S * 0.56
  g.font = `700 ${px}px "Helvetica Neue", Helvetica, Arial, sans-serif`
  const w = g.measureText(text).width
  if (w > S * 0.62) {
    px *= (S * 0.62) / w
    g.font = `700 ${px}px "Helvetica Neue", Helvetica, Arial, sans-serif`
  }
  const dy = n === 6 || n === 9 ? -S * 0.04 : 0
  g.fillText(text, S / 2, S / 2 + S * 0.02 + dy)
  if (n === 6 || n === 9) g.fillRect(S * 0.4, S / 2 + px * 0.42 + dy, S * 0.2, S * 0.035)
  const a = g.getImageData(0, 0, S, S).data
  const at = (i: number, j: number) => a[(Math.min(S - 1, Math.max(0, j)) * S + Math.min(S - 1, Math.max(0, i))) * 4 + 3]! / 255
  return (sx, sy) => {
    const fx = ((sx + 1) / 2) * S - 0.5
    const fy = ((1 - sy) / 2) * S - 0.5
    const i = Math.floor(fx)
    const j = Math.floor(fy)
    const u = fx - i
    const v = fy - j
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
  }
}

/**
 * Ball texture width per level (height is half). Own sizes, not the surface textures' `texSpec`: a ball covers at most
 * a few hundred pixels on screen, and 15 maps are made at once (GPU incl. mipmaps: 256 → 0.17 MB, 512 → 0.70 MB,
 * 1024 → 2.8 MB each).
 */
export const BALL_TEX: Record<Quality, 256 | 512 | 1024> = { low: 256, medium: 512, high: 512, ultra: 1024 }

/**
 * The texture of a numbered ball for a quality level, or null for a ball without a number (every stripe ball has one,
 * so a plain-coloured material is all an unnumbered ball needs).
 */
export function ballTexture(look: BallLook, q: Quality): THREE.Texture | null {
  if (look.number === null) return null
  const W = BALL_TEX[q]
  const H = W / 2
  const px = paintBall(look, W, H, numberGlyph(look.number))
  const t = new THREE.DataTexture(px, W, H, THREE.RGBAFormat)
  t.colorSpace = THREE.SRGBColorSpace
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.wrapS = THREE.RepeatWrapping
  t.anisotropy = texSpec(q).anisotropy
  t.needsUpdate = true
  return t
}
