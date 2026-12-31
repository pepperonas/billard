import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { join, turned, type RoomKit } from './room-kit.ts'

/** Parts more than one room uses: bottles with labels, painted surfaces (paper, carpets, marble), small tableware. */

export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = a
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void
/** A painted texture, null where there is no page (tests). `color`: false for bump and roughness maps. */
export function painted(w: number, h: number, draw: Draw, o: { repeat?: readonly [number, number]; color?: boolean; aniso?: number } = {}): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!, w, h)
  const t = new THREE.CanvasTexture(c)
  if (o.color !== false) t.colorSpace = THREE.SRGBColorSpace
  if (o.repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(...o.repeat)
  }
  t.anisotropy = o.aniso ?? 8
  return t
}

// --- damask -------------------------------------------------------------------------------------------------------

/** One damask ornament round (0, 0), about 1 wide and 1.5 high, mirrored left and right. */
function ornament(g: CanvasRenderingContext2D): void {
  for (const m of [1, -1]) {
    g.save()
    g.scale(m, 1)
    const leaf = (x0: number, y0: number, x1: number, y1: number, bow: number, fat: number) => {
      const mx = (x0 + x1) / 2
      const my = (y0 + y1) / 2
      const nx = -(y1 - y0)
      const ny = x1 - x0
      g.beginPath()
      g.moveTo(x0, y0)
      g.quadraticCurveTo(mx + nx * (bow + fat), my + ny * (bow + fat), x1, y1)
      g.quadraticCurveTo(mx + nx * (bow - fat), my + ny * (bow - fat), x0, y0)
      g.fill()
    }
    // the heart of the flower
    g.beginPath()
    g.moveTo(0, -0.34)
    g.bezierCurveTo(0.16, -0.2, 0.15, 0.02, 0, 0.12)
    g.fill()
    leaf(0.02, 0.12, 0.2, -0.26, -0.24, 0.13)
    leaf(0.03, 0.14, 0.34, -0.12, -0.3, 0.14)
    leaf(0.03, 0.17, 0.42, 0.06, -0.34, 0.15)
    leaf(0.02, 0.2, 0.36, 0.27, -0.3, 0.16)
    // the crown
    leaf(0, -0.38, 0.13, -0.6, -0.3, 0.16)
    leaf(0, -0.4, 0.0, -0.72, 0.1, 0.12)
    leaf(0.14, -0.36, 0.3, -0.5, -0.4, 0.18)
    // the stem with scrolls
    leaf(0, 0.2, 0.0, 0.7, 0.04, 0.035)
    leaf(0.01, 0.4, 0.26, 0.5, 0.42, 0.2)
    leaf(0.01, 0.52, 0.2, 0.7, 0.34, 0.2)
    g.lineWidth = 0.022
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(0.02, 0.32)
    g.bezierCurveTo(0.3, 0.3, 0.5, 0.48, 0.42, 0.62)
    g.bezierCurveTo(0.37, 0.7, 0.26, 0.62, 0.32, 0.55)
    g.stroke()
    g.beginPath()
    g.moveTo(0.36, -0.14)
    g.bezierCurveTo(0.52, -0.22, 0.54, -0.42, 0.42, -0.44)
    g.bezierCurveTo(0.34, -0.45, 0.33, -0.34, 0.4, -0.34)
    g.stroke()
    for (const [x, y, r] of [[0.32, 0.55, 0.026], [0.4, -0.34, 0.024], [0.07, -0.02, 0.018], [0.21, 0.44, 0.015]] as const) {
      g.beginPath()
      g.arc(x, y, r, 0, Math.PI * 2)
      g.fill()
    }
    g.restore()
  }
}

/** Damask in half drop: 2 × 1 ornaments per tile. `ground` / `figure`: any canvas colours. */
export const damask = (ground: string, figure: string, seed = 3): Draw => (g, w, h) => {
  g.fillStyle = ground
  g.fillRect(0, 0, w, h)
  g.fillStyle = g.strokeStyle = figure
  const s = w / 2
  for (const [cx, cy] of [[0.25, 0.5], [0.75, 0], [0.75, 1]] as const) {
    g.save()
    g.translate(cx * w, cy * h)
    g.scale(s * 0.98, h * 0.64)
    ornament(g)
    g.restore()
  }
  // silk threads
  const r = seeded(seed)
  g.globalAlpha = 0.05
  for (let y = 0; y < h; y += 2) {
    g.fillStyle = r() < 0.5 ? '#fff' : '#000'
    g.fillRect(0, y, w, 1)
  }
  g.globalAlpha = 1
}

// --- carpets ------------------------------------------------------------------------------------------------------

export interface CarpetColours {
  field: string
  border: string
  gold: string
  light: string
  accent: string
}

/** A knotted oriental carpet: medallion, corner pieces, scattered blossoms, main border between guard stripes. */
export const carpet = (k: CarpetColours, seed: number): Draw => (g, w, h) => {
  const r = seeded(seed)
  const u = h / 100
  const flower = (x: number, y: number, s: number, petals: number, a: string, b: string) => {
    g.fillStyle = a
    for (let i = 0; i < petals; i++) {
      const t = (i / petals) * Math.PI * 2
      g.beginPath()
      g.ellipse(x + Math.cos(t) * s * 0.55, y + Math.sin(t) * s * 0.55, s * 0.5, s * 0.27, t, 0, Math.PI * 2)
      g.fill()
    }
    g.fillStyle = b
    g.beginPath()
    g.arc(x, y, s * 0.3, 0, Math.PI * 2)
    g.fill()
  }
  const vine = (x: number, y: number, dx: number, dy: number, bend: number) => {
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + dx / 2 - dy * bend, y + dy / 2 + dx * bend, x + dx, y + dy)
    g.stroke()
  }
  g.fillStyle = k.border
  g.fillRect(0, 0, w, h)
  const stripe = (i: number, t: number, c: string) => {
    g.strokeStyle = c
    g.lineWidth = t * u
    g.strokeRect(i * u, i * u, w - 2 * i * u, h - 2 * i * u)
  }
  stripe(1.4, 1, k.gold)
  stripe(3.6, 2.4, k.accent)
  stripe(5.4, 0.7, k.light)
  stripe(17.6, 0.7, k.light)
  stripe(19.4, 2.4, k.accent)
  stripe(21.2, 0.8, k.gold)
  // guard stripes: small diamonds
  g.fillStyle = k.gold
  for (const i of [3.6, 19.4]) {
    const n = Math.round((w / u - 2 * i) / 3.4)
    for (let a = 0; a <= n; a++) {
      const x = i * u + (a / n) * (w - 2 * i * u)
      for (const y of [i * u, h - i * u]) g.fillRect(x - u * 0.45, y - u * 0.45, u * 0.9, u * 0.9)
    }
    const nv = Math.round((h / u - 2 * i) / 3.4)
    for (let a = 0; a <= nv; a++) {
      const y = i * u + (a / nv) * (h - 2 * i * u)
      for (const x of [i * u, w - i * u]) g.fillRect(x - u * 0.45, y - u * 0.45, u * 0.9, u * 0.9)
    }
  }
  // main border: large blossoms joined by vines
  const c = 11.5 * u
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0)
    const n = Math.max(2, Math.round(len / (13 * u)))
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n
      const y = y0 + ((y1 - y0) * i) / n
      if (i < n) {
        g.strokeStyle = k.gold
        g.lineWidth = u * 0.5
        vine(x, y, (x1 - x0) / n, (y1 - y0) / n, i % 2 ? 0.35 : -0.35)
        flower(x + (x1 - x0) / n / 2, y + (y1 - y0) / n / 2, u * 1.9, 6, k.light, k.accent)
      }
      flower(x, y, u * 4.2, 8, i % 2 ? k.accent : k.gold, k.light)
      flower(x, y, u * 2.1, 6, k.border, k.gold)
    }
  }
  side(c, c, w - c, c)
  side(c, h - c, w - c, h - c)
  side(c, c, c, h - c)
  side(w - c, c, w - c, h - c)
  // the field
  g.save()
  g.beginPath()
  g.rect(22 * u, 22 * u, w - 44 * u, h - 44 * u)
  g.clip()
  g.fillStyle = k.field
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 230; i++) {
    const x = 22 * u + r() * (w - 44 * u)
    const y = 22 * u + r() * (h - 44 * u)
    g.strokeStyle = r() < 0.5 ? k.gold : k.border
    g.lineWidth = u * 0.28
    vine(x, y, (r() - 0.5) * 14 * u, (r() - 0.5) * 14 * u, (r() - 0.5) * 1.2)
    flower(x, y, u * (0.9 + r() * 1.3), 5 + Math.floor(r() * 3), [k.gold, k.light, k.accent, k.border][Math.floor(r() * 4)]!, k.field)
  }
  const lobed = (x: number, y: number, rx: number, ry: number, n: number, fill: string, line: string, lw: number) => {
    g.beginPath()
    for (let i = 0; i <= 240; i++) {
      const t = (i / 240) * Math.PI * 2
      const f = 1 + 0.09 * Math.abs(Math.cos((n * t) / 2)) - 0.05
      const px = x + Math.cos(t) * rx * f
      const py = y + Math.sin(t) * ry * f
      if (i) g.lineTo(px, py)
      else g.moveTo(px, py)
    }
    g.fillStyle = fill
    g.fill()
    g.strokeStyle = line
    g.lineWidth = lw
    g.stroke()
  }
  for (const [x, y] of [[22 * u, 22 * u], [w - 22 * u, 22 * u], [22 * u, h - 22 * u], [w - 22 * u, h - 22 * u]] as const) {
    lobed(x, y, 21 * u, 17 * u, 12, k.border, k.gold, u * 0.8)
    lobed(x, y, 12 * u, 10 * u, 10, k.accent, k.light, u * 0.5)
  }
  const mx = w / 2
  const my = h / 2
  lobed(mx, my, 33 * u, 21 * u, 16, k.border, k.gold, u)
  lobed(mx, my, 25 * u, 16 * u, 16, k.accent, k.light, u * 0.6)
  lobed(mx, my, 15 * u, 10 * u, 12, k.border, k.gold, u * 0.6)
  for (let i = 0; i < 16; i++) {
    const t = (i / 16) * Math.PI * 2
    flower(mx + Math.cos(t) * 29 * u, my + Math.sin(t) * 18.5 * u, u * 1.7, 6, k.gold, k.light)
    if (i % 2) flower(mx + Math.cos(t) * 20 * u, my + Math.sin(t) * 13 * u, u * 1.8, 6, k.light, k.border)
  }
  flower(mx, my, 7 * u, 10, k.gold, k.light)
  flower(mx, my, 3.4 * u, 8, k.accent, k.gold)
  g.restore()
  // knots, and wear where people walk
  const img = g.getImageData(0, 0, w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const n = 0.86 + r() * 0.2 - ((x & 3) === 0 ? 0.06 : 0) - ((y & 3) === 0 ? 0.08 : 0)
      img.data[i] = img.data[i]! * n
      img.data[i + 1] = img.data[i + 1]! * n
      img.data[i + 2] = img.data[i + 2]! * n
    }
  g.putImageData(img, 0, 0)
}

// --- marble -------------------------------------------------------------------------------------------------------

/** Veined marble: clouds, then veins that fork and thin out. */
export const marble = (ground: string, cloud: string, vein: string, seed: number, veins = 26): Draw => (g, w, h) => {
  const r = seeded(seed)
  g.fillStyle = ground
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 60; i++) {
    const x = r() * w
    const y = r() * h
    const s = w * (0.06 + r() * 0.2)
    const gr = g.createRadialGradient(x, y, 0, x, y, s)
    gr.addColorStop(0, cloud)
    gr.addColorStop(1, 'rgba(0,0,0,0)')
    g.globalAlpha = 0.16
    g.fillStyle = gr
    g.fillRect(x - s, y - s, 2 * s, 2 * s)
  }
  g.strokeStyle = vein
  g.lineCap = 'round'
  const grow = (x: number, y: number, a: number, width: number, left: number, depth: number) => {
    let ang = a
    while (left > 0) {
      const step = w * 0.012
      const nx = x + Math.cos(ang) * step
      const ny = y + Math.sin(ang) * step
      g.globalAlpha = Math.min(0.85, 0.25 + width / 5)
      g.lineWidth = Math.max(0.5, width * (0.5 + r() * 0.8))
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(nx, ny)
      g.stroke()
      x = nx
      y = ny
      ang += (r() - 0.5) * 0.62
      ang += (a - ang) * 0.08
      left -= step
      if (depth > 0 && r() < 0.055) grow(x, y, ang + (r() < 0.5 ? 1 : -1) * (0.4 + r() * 0.7), width * 0.5, left * 0.5, depth - 1)
    }
  }
  for (let i = 0; i < veins; i++) grow(r() * w, r() * h, 0.6 + (r() - 0.5) * 0.9, (w / 1024) * (0.8 + r() * r() * 5), w * (0.3 + r() * 0.8), 3)
  g.globalAlpha = 1
}

// --- bottles ------------------------------------------------------------------------------------------------------

type Profile = readonly (readonly [number, number])[]
/** Bottle shapes: radius and height as shares of the bottle's own size. */
const SHAPES: { profile: Profile; label: readonly [number, number]; slim: number; square?: boolean }[] = [
  // claret
  { profile: [[0, 0.02], [0.8, 0], [0.97, 0.015], [1, 0.04], [1, 0.6], [0.95, 0.66], [0.72, 0.72], [0.4, 0.765], [0.36, 0.8], [0.35, 0.94], [0.41, 0.95], [0.41, 0.985], [0.35, 1], [0, 1]], label: [0.18, 0.5], slim: 1 },
  // burgundy, champagne
  { profile: [[0, 0.02], [0.85, 0], [1, 0.03], [1, 0.42], [0.96, 0.5], [0.8, 0.61], [0.56, 0.71], [0.4, 0.8], [0.34, 0.88], [0.34, 0.94], [0.4, 0.95], [0.4, 0.985], [0.34, 1], [0, 1]], label: [0.12, 0.38], slim: 1.12 },
  // squat rum
  { profile: [[0, 0.02], [0.88, 0], [1, 0.03], [1.02, 0.3], [1, 0.52], [0.9, 0.61], [0.6, 0.68], [0.34, 0.73], [0.3, 0.78], [0.3, 0.9], [0.4, 0.905], [0.4, 0.99], [0, 1]], label: [0.14, 0.46], slim: 1.32 },
  // whisky, square
  { profile: [[0, 0.02], [0.96, 0], [1, 0.03], [1, 0.62], [0.9, 0.68], [0.34, 0.73], [0.29, 0.78], [0.29, 0.88], [0.38, 0.885], [0.38, 0.99], [0, 1]], label: [0.16, 0.52], slim: 1.16, square: true },
]

const HOUSES = ['OLD HARBOUR', 'SAINT-CLAIR', 'BLACK HERON', 'CASTELNAU', 'RED CROWN', 'MONTE ALBA', 'NORTH MILL', 'GOLDEN OAK']
const KINDS = ['SINGLE MALT', 'RESERVE', 'DRY GIN', 'COGNAC XO', 'DARK RUM', 'BRUT', 'BOURBON', 'VERMOUTH']

/** Four labels side by side (one row): paper, frame, crest, name. */
const labels = (seed: number): Draw => (g, w, h) => {
  const r = seeded(seed)
  const n = 4
  for (let i = 0; i < n; i++) {
    const x = (i * w) / n
    const lw = w / n
    const dark = (i + seed) % 4 === 2
    const paper = dark ? '#1a1614' : ['#efe4c9', '#e6d6b0', '#f3ecdc', '#dcc699'][(i + seed) % 4]!
    const ink = dark ? '#d9b56a' : '#2a1c14'
    const deep = ['#7a1f1c', '#1d3a2b', '#b08a3c', '#22324c'][(i + seed) % 4]!
    g.fillStyle = paper
    g.fillRect(x, 0, lw, h)
    g.strokeStyle = deep
    g.lineWidth = h * 0.018
    g.strokeRect(x + lw * 0.05, h * 0.05, lw * 0.9, h * 0.9)
    g.lineWidth = h * 0.006
    g.strokeRect(x + lw * 0.075, h * 0.075, lw * 0.85, h * 0.85)
    g.save()
    g.translate(x + lw / 2, h * 0.27)
    g.fillStyle = deep
    g.beginPath()
    g.moveTo(-lw * 0.1, -h * 0.13)
    g.lineTo(lw * 0.1, -h * 0.13)
    g.quadraticCurveTo(lw * 0.1, h * 0.06, 0, h * 0.12)
    g.quadraticCurveTo(-lw * 0.1, h * 0.06, -lw * 0.1, -h * 0.13)
    g.fill()
    g.fillStyle = paper
    g.fillRect(-lw * 0.012, -h * 0.11, lw * 0.024, h * 0.18)
    g.fillRect(-lw * 0.07, -h * 0.04, lw * 0.14, h * 0.03)
    g.restore()
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = ink
    g.font = `bold ${h * 0.13}px Georgia, serif`
    g.fillText(HOUSES[(i + seed) % HOUSES.length]!, x + lw / 2, h * 0.52, lw * 0.8)
    g.fillStyle = deep
    g.fillRect(x + lw * 0.14, h * 0.615, lw * 0.72, h * 0.11)
    g.fillStyle = paper
    g.font = `bold ${h * 0.075}px Georgia, serif`
    g.fillText(KINDS[(i * 3 + seed) % KINDS.length]!, x + lw / 2, h * 0.672, lw * 0.68)
    g.fillStyle = ink
    g.font = `${h * 0.05}px Georgia, serif`
    g.fillText(`ANNO ${1840 + Math.floor(r() * 90)}  ·  70 CL`, x + lw / 2, h * 0.81, lw * 0.7)
    g.globalAlpha = 0.08
    for (let k = 0; k < 26; k++) {
      g.fillStyle = r() < 0.5 ? '#6b4a24' : '#000'
      g.fillRect(x + r() * lw, r() * h, r() * lw * 0.3, r() * h * 0.05)
    }
    g.globalAlpha = 1
  }
}

export interface ShelfRow {
  /** From x0 to x1 along the wall (three.js x), shelf top y, front depth z. */
  x0: number
  x1: number
  y: number
  z: number
  /** How far bottles may stand back from z (towards −z). */
  depth: number
  /** Free height above the board. */
  room: number
}

/**
 * Shelves full of bottles: four shapes, each one draw for glass, labels and capsules. `glow` lights the glass from
 * behind (a lit back panel). Rows run along x and are seen from +z.
 */
export function bottles(kit: RoomKit, rows: ShelfRow[], o: { glow: number; seed: number; tints: number[]; density?: number }): void {
  const r = seeded(o.seed)
  const seg = kit.detailed ? 20 : kit.rich ? 14 : 8
  type Stand = { m: THREE.Matrix4; tint: number; cap: number; label: number }
  const stands: Stand[][] = SHAPES.map(() => [])
  for (const row of rows) {
    let x = row.x0 + 0.05
    while (x < row.x1 - 0.05) {
      const k = Math.floor(r() * SHAPES.length)
      const shape = SHAPES[k]!
      const tall = Math.min(row.room - 0.03, (0.25 + r() * 0.085) / (0.8 + shape.slim * 0.2))
      const rad = 0.037 * shape.slim * (0.92 + r() * 0.16)
      // a bottle often stands with others of its kind
      const kin = 1 + Math.floor(r() * 3)
      const tint = o.tints[Math.floor(r() * o.tints.length)]!
      const cap = [0xb8923f, 0x7d1d1a, 0x1c1a19, 0xb9bcc2, 0x24452f][Math.floor(r() * 5)]!
      const label = Math.floor(r() * 4)
      for (let i = 0; i < kin && x + rad < row.x1; i++) {
        const m = new THREE.Matrix4()
          .makeRotationY((r() - 0.5) * 0.3)
          .scale(new THREE.Vector3(rad, tall, rad))
          .setPosition(x + rad, row.y, row.z - r() * row.depth)
        stands[k]!.push({ m, tint, cap, label })
        x += 2 * rad + 0.012 + r() * 0.012
      }
      x += (r() * 0.05) / (o.density ?? 1)
    }
  }
  SHAPES.forEach((shape, k) => {
    const list = stands[k]!
    if (!list.length) return
    const square = (profile: Profile) => {
      const cut = profile.findIndex(([, h]) => h > 0.63)
      const [, y1] = profile[cut - 1]!
      const body = new RoundedBoxGeometry(1.86, y1, 1.5, kit.detailed ? 3 : 1, 0.12).translate(0, y1 / 2, 0)
      return join([body, turned([[0, y1 - 0.02], [0.8, y1 - 0.02], ...profile.slice(cut).map(([a, b]) => [a, b] as const)], 0, 0, 0, seg)])
    }
    const neck = shape.profile.length - 1
    const glass = shape.square ? square(shape.profile) : turned(shape.profile, 0, 0, 0, seg)
    const glassMat = new THREE.MeshPhysicalMaterial({ name: 'bottle-glass', color: 0xffffff, roughness: 0.07, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 })
    glassMat.userData.glow = o.glow
    const [y0, y1] = shape.label
    const paper = shape.square
      ? new THREE.PlaneGeometry(1.5, y1 - y0).translate(0, (y0 + y1) / 2, 0.757)
      : new THREE.CylinderGeometry(1.015, 1.015, y1 - y0, seg, 1, true, -0.95, 1.9).translate(0, (y0 + y1) / 2, 0)
    const [, cy] = shape.profile[neck - 4]!
    const capsule = new THREE.CylinderGeometry(0.42, 0.4, 1.004 - cy, Math.max(8, seg - 6)).translate(0, (1.004 + cy) / 2, 0)
    const put = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, paint: (s: Stand) => number) => {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length)
      mesh.name = name
      const c = new THREE.Color()
      list.forEach((s, i) => {
        mesh.setMatrixAt(i, s.m)
        mesh.setColorAt(i, c.setHex(paint(s)))
      })
      mesh.computeBoundingSphere()
      kit.g.add(mesh)
    }
    put('bar-bottles', glass, glassMat, (s) => s.tint)
    put('bar-bottle-foils', capsule, new THREE.MeshStandardMaterial({ name: 'bottle-foil', metalness: 0.85, roughness: 0.3 }), (s) => s.cap)
    // one strip of four labels per shape: its quarter is chosen by drawing each label's bottles on their own
    const map = painted(1024, 256, labels(k * 2 + o.seed), { aniso: 8 })
    for (let l = 0; l < 4; l++) {
      const own = list.filter((s) => s.label === l)
      if (!own.length) continue
      const geo = paper.clone()
      const uv = geo.attributes.uv!
      for (let i = 0; i < uv.count; i++) uv.setX(i, (l + uv.getX(i)) / 4)
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ name: 'bottle-label', map, roughness: 0.62 }), own.length)
      mesh.name = 'bar-bottle-labels'
      own.forEach((s, i) => mesh.setMatrixAt(i, s.m))
      mesh.computeBoundingSphere()
      kit.g.add(mesh)
    }
  })
}

/** Row of hanging or standing glasses: stemmed (wine) or straight. `down`: hangs from its foot. */
export function glasses(at: readonly (readonly [number, number, number])[], kind: 'wine' | 'tumbler' | 'pint' | 'martini' | 'flute', down = false, seg = 18): THREE.BufferGeometry {
  const profiles: Record<typeof kind, Profile> = {
    wine: [[0.036, 0], [0.034, 0.003], [0.005, 0.008], [0.004, 0.075], [0.018, 0.09], [0.036, 0.115], [0.038, 0.135], [0.03, 0.18]],
    tumbler: [[0, 0.004], [0.036, 0.004], [0.037, 0], [0.041, 0.09], [0.038, 0.09], [0.034, 0.014], [0, 0.014]],
    pint: [[0, 0.004], [0.03, 0.004], [0.031, 0], [0.044, 0.15], [0.041, 0.15], [0.029, 0.01], [0, 0.01]],
    martini: [[0.036, 0], [0.034, 0.003], [0.004, 0.008], [0.0035, 0.1], [0.055, 0.158]],
    flute: [[0.032, 0], [0.03, 0.003], [0.004, 0.008], [0.004, 0.085], [0.02, 0.11], [0.025, 0.15], [0.021, 0.21]],
  }
  return mergeGeometries(
    at.map(([x, y, z]) => {
      const g = turned(profiles[kind], 0, 0, 0, seg)
      if (down) g.rotateX(Math.PI)
      return g.translate(x, y, z)
    }),
  )!
}

export const clearGlass = (tint = 0xe8f0f4, opacity = 0.22): THREE.MeshPhysicalMaterial =>
  new THREE.MeshPhysicalMaterial({ name: 'clear-glass', color: tint, transparent: true, opacity, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false, side: THREE.DoubleSide })
