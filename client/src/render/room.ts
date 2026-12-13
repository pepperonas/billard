import { ROOM_GAP, ROOM_MIN_CEILING } from './room-space.ts'
import { hearthFlame, type RoomMotion } from './room-light.ts'
import { SKIP_OVERRIDE } from './post.ts'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import { kelvinColor, PRACTICAL_KELVIN } from './lighting.ts'
import type { Quality } from './quality.ts'
import { tableDims } from './table-geom.ts'
import { loadSurface, type TexName } from './textures.ts'
import { buildMiamiRoom } from './room-miami.ts'
import { buildDiveRoom } from './room-dive.ts'

export const LOCATIONS = ['club', 'miami', 'dive'] as const
export type Location = (typeof LOCATIONS)[number]

/**
 * The club round the table, in half-darkness: a dark oak floor that reads through its sheen, plaster walls with dark
 * panelling and faint sconce washes, and behind the far long side a bar made of plain shapes — counter with a warm
 * underglow, a back-lit bottle shelf (light lines along each shelf), pendant bulbs, stools. No text, no logos.
 * Three.js space, cloth at y = 0, the floor at the table's floor height.
 */

type Surface = (name: TexName, q: Quality, perMetre: number) => { map: THREE.Texture | null; normalMap: THREE.Texture | null; roughnessMap?: THREE.Texture | null }
export interface RoomDeps {
  surface: Surface
  /** Emission map of the shelf back panel (bright line above each shelf, darker towards the next). */
  backlight: () => THREE.Texture | null
  /** Soft radial wash a sconce throws on the wall. */
  wash: () => THREE.Texture | null
  /** Soft-edged rectangle (alpha), the table's shadow on the floor. */
  softRect?: () => THREE.Texture | null
}

/** Room size round the table: free space on each side (m). */
const ROOM_H = ROOM_MIN_CEILING
/** The floor texture (Poly Haven wood_floor) covers 1.7 m. */
const FLOOR_TILE = 1.7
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

const DEFAULT_DEPS: RoomDeps = { surface: loadSurface, backlight: backlightTexture, wash: washTexture, softRect: softRectTexture }

/** Classic gold-bordered ivory bottle label texture for the club bar. */
function clubBottleLabelTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 64
  const g = c.getContext('2d')!
  g.fillStyle = '#eadec6'
  g.fillRect(0, 0, 128, 64)
  g.strokeStyle = '#9e7c3e'
  g.lineWidth = 3
  g.strokeRect(5, 5, 118, 54)
  g.fillStyle = '#241812'
  g.fillRect(16, 14, 96, 12)
  g.fillStyle = '#7c241c'
  g.beginPath()
  g.arc(64, 40, 8, 0, Math.PI * 2)
  g.fill()
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Framed vintage billiard club artwork texture (classic warm oil-painting palette). */
function clubArtTexture(seed: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 192
  const g = c.getContext('2d')!
  const bg = g.createLinearGradient(0, 0, 0, 192)
  bg.addColorStop(0, seed % 2 === 0 ? '#1b1410' : '#141a18')
  bg.addColorStop(1, '#2b1e16')
  g.fillStyle = bg
  g.fillRect(0, 0, 256, 192)
  // warm painterly lamp pool & green baize silhouette
  const glow = g.createRadialGradient(128, 62, 8, 128, 86, 108)
  glow.addColorStop(0, 'rgba(240, 192, 116, 0.42)')
  glow.addColorStop(1, 'rgba(24, 16, 12, 0)')
  g.fillStyle = glow
  g.fillRect(0, 0, 256, 192)
  g.fillStyle = '#143c28'
  g.beginPath()
  g.moveTo(40, 134)
  g.lineTo(216, 134)
  g.lineTo(186, 106)
  g.lineTo(70, 106)
  g.closePath()
  g.fill()
  // cue balls & triangle accent
  for (const [x, y, col] of [[104, 118, '#e8e0cf'], [146, 115, '#9e2620'], [158, 122, '#c89a38'], [134, 123, '#1e1c1a']] as const) {
    g.fillStyle = col
    g.beginPath()
    g.arc(x, y, 5.5, 0, Math.PI * 2)
    g.fill()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Rich woven Persian oriental carpet texture (burgundy, midnight navy & antique gold medallion) for the club lounge. */
function clubRugTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#4c1418'
  g.fillRect(0, 0, 512, 256)
  // outer navy & gold borders
  g.strokeStyle = '#182436'
  g.lineWidth = 22
  g.strokeRect(18, 18, 476, 220)
  g.strokeStyle = '#b88e4a'
  g.lineWidth = 4
  g.strokeRect(10, 10, 492, 236)
  g.strokeRect(30, 30, 452, 196)
  g.strokeStyle = '#d4af68'
  g.lineWidth = 2
  g.strokeRect(42, 42, 428, 172)
  // central diamond medallion
  g.fillStyle = '#182436'
  g.beginPath()
  g.moveTo(256, 56)
  g.lineTo(356, 128)
  g.lineTo(256, 200)
  g.lineTo(156, 128)
  g.closePath()
  g.fill()
  g.strokeStyle = '#c99c52'
  g.lineWidth = 3
  g.stroke()
  g.fillStyle = '#6c1e22'
  g.beginPath()
  g.moveTo(256, 82)
  g.lineTo(312, 128)
  g.lineTo(256, 174)
  g.lineTo(200, 128)
  g.closePath()
  g.fill()
  // corner rosettes
  for (const [rx, ry] of [[86, 76], [426, 76], [86, 180], [426, 180]] as const) {
    g.fillStyle = '#b88e4a'
    g.beginPath()
    g.arc(rx, ry, 11, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#182436'
    g.beginPath()
    g.arc(rx, ry, 5, 0, Math.PI * 2)
    g.fill()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Antique Roman-numeral billiard club wall clock face texture. */
function clubClockTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#e8dcc0'
  g.beginPath()
  g.arc(128, 128, 120, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = '#241a12'
  g.lineWidth = 4
  g.beginPath()
  g.arc(128, 128, 112, 0, Math.PI * 2)
  g.stroke()
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2
    g.strokeStyle = '#1e1610'
    g.lineWidth = i % 3 === 0 ? 5 : 2.5
    g.beginPath()
    g.moveTo(128 + Math.cos(a) * 84, 128 + Math.sin(a) * 84)
    g.lineTo(128 + Math.cos(a) * 104, 128 + Math.sin(a) * 104)
    g.stroke()
  }
  // hands set to 10:10
  g.strokeStyle = '#16110d'
  g.lineWidth = 6
  g.beginPath()
  g.moveTo(128, 128)
  g.lineTo(84, 96)
  g.moveTo(128, 128)
  g.lineTo(176, 86)
  g.stroke()
  g.fillStyle = '#9c7838'
  g.beginPath()
  g.arc(128, 128, 7, 0, Math.PI * 2)
  g.fill()
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function buildRoom(t: Table, q: Quality, deps: RoomDeps = DEFAULT_DEPS, location: Location = 'club'): THREE.Group {
  if (location === 'miami') return buildMiamiRoom(t, q, deps)
  if (location === 'dive') return buildDiveRoom(t, q, deps)
  const g = new THREE.Group()
  g.name = 'room'
  const fy = tableDims(t).floor
  const hx = t.length / 2 + ROOM_GAP.x
  const hz = t.width / 2 + ROOM_GAP.z
  const warm = kelvinColor(PRACTICAL_KELVIN)
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    metreUV(new THREE.BoxGeometry(w, h, d).translate(x, y, z))
  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, shadow = { cast: false, receive: true }) => {
    const m = new THREE.Mesh(geo, mat)
    m.name = name
    m.castShadow = shadow.cast
    m.receiveShadow = shadow.receive
    g.add(m)
    return m
  }

  // --- floor: dark oak boards along the table; the roughness map lets it read through its sheen ----------------
  const floorTex = deps.surface('floor', q, 1 / FLOOR_TILE)
  const floorGeo = new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2)
  // UVs in metres; the boards in the image run along v, here along x
  const pos = floorGeo.attributes.position!
  const uv = floorGeo.attributes.uv!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getZ(i), pos.getX(i))
  // the floor takes no shadow map: the key's shadow camera is fitted to the cloth, its footprint at floor depth ends
  // in a hard rectangle (and would alias there at grazing angles). The table's shadow on the floor is a soft dark
  // rectangle instead, the way an overhead lamp's wide source draws it anyway.
  add(
    'floor',
    floorGeo.translate(0, fy, 0),
    new THREE.MeshStandardMaterial({ name: 'floor', color: 0x6a5446, map: floorTex.map, roughnessMap: floorTex.roughnessMap ?? null, roughness: floorTex.roughnessMap ? 1.65 : 0.8 }),
    { cast: false, receive: false },
  )
  const d = tableDims(t)
  add(
    'floor-shadow',
    new THREE.PlaneGeometry(t.length + 2 * d.rail + 0.9, t.width + 2 * d.rail + 0.7).rotateX(-Math.PI / 2).translate(0, fy + 0.002, 0),
    new THREE.MeshBasicMaterial({
      name: 'floor-shadow',
      color: 0x000000,
      alphaMap: deps.softRect?.() ?? null,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    { cast: false, receive: false },
  )

  // --- walls and ceiling: four inward-facing planes and a ceiling, warm dark plaster. Not a box: a box's bottom
  // face lies exactly in the floor's plane and z-fights with it (screen-aligned blocks of plaster in the boards) ---
  const yc = fy + ROOM_H / 2
  const wallGeo = mergeGeometries([
    new THREE.PlaneGeometry(2 * hx, ROOM_H).translate(0, yc, -hz), // far wall, facing +z
    new THREE.PlaneGeometry(2 * hx, ROOM_H).rotateY(Math.PI).translate(0, yc, hz),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(Math.PI / 2).translate(-hx, yc, 0),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(-Math.PI / 2).translate(hx, yc, 0),
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, fy + ROOM_H, 0), // ceiling, facing down
  ])!
  add('walls', wallGeo, new THREE.MeshStandardMaterial({ name: 'plaster', color: 0x2b2420, roughness: 0.95 }))

  // dark wood panelling, 1.05 m high; its own copy of the wood map (not the table's: disposing the room must not
  // free the table's texture), lacquered so the cap rail catches a line of light
  const wood = deps.surface('wood', q, 1.1)
  const ph = 1.05
  const pd = 0.03
  const panel = mergeGeometries([
    box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
    box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
    box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
    box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
  ])!
  add('panelling', panel, new THREE.MeshPhysicalMaterial({ name: 'panel', color: 0x3a2418, map: wood.map, roughness: 0.55, clearcoat: 0.4, clearcoatRoughness: 0.3 }))
  // the cap rail: a block with a half-round nose (bullnose). Seen across the room the rail is only a few pixels tall,
  // and a flat lacquered top caught its highlight in a strip thinner than a pixel at a grazing angle, which broke into
  // dashes; the nose's normals sweep from up to forward, so the lamp and sconces draw a continuous line on it
  const nose = 0.035
  const rod = (len: number, alongX: boolean, x: number, z: number) => {
    const c = new THREE.CylinderGeometry(nose, nose, len, 20, 1, false)
    return metreUV((alongX ? c.rotateZ(Math.PI / 2) : c.rotateX(Math.PI / 2)).translate(x, fy + ph, z))
  }
  const cap = mergeGeometries([
    box(2 * hx, nose, 0.06, 0, fy + ph - nose / 2, -hz + 0.03),
    box(2 * hx, nose, 0.06, 0, fy + ph - nose / 2, hz - 0.03),
    box(0.06, nose, 2 * hz, -hx + 0.03, fy + ph - nose / 2, 0),
    box(0.06, nose, 2 * hz, hx - 0.03, fy + ph - nose / 2, 0),
    rod(2 * hx, true, 0, -hz + 0.06 - nose),
    rod(2 * hx, true, 0, hz - 0.06 + nose),
    rod(2 * hz, false, -hx + 0.06 - nose, 0),
    rod(2 * hz, false, hx - 0.06 + nose, 0),
  ])!
  add('cap-rail', cap, new THREE.MeshPhysicalMaterial({ name: 'cap-rail', color: 0x5a3824, map: wood.map, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.32 }))

  // --- the bar along the far wall (−z: behind the table from the spectator view) ---------------------------------
  const barLen = Math.min(3.6, 2 * hx - 1.6)
  const bx = hx - 0.8 - barLen / 2 // towards the +x end
  const wallZ = -hz
  const cz = wallZ + 1.3 // counter centre
  const counterH = 1.08
  const counter = mergeGeometries([
    box(barLen, counterH - 0.05, 0.55, bx, fy + (counterH - 0.05) / 2, cz),
    box(barLen + 0.12, 0.05, 0.68, bx, fy + counterH - 0.025, cz + 0.03), // the top, overhanging towards the room
  ])!
  add('bar-counter', counter, new THREE.MeshPhysicalMaterial({ name: 'bar-wood', color: 0x4a2c1c, map: wood.map, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.15 }))
  // a warm strip under the counter's top edge, and one along the foot
  const glow = mergeGeometries([
    box(barLen, 0.012, 0.012, bx, fy + counterH - 0.06, cz + 0.37),
    box(barLen - 0.1, 0.01, 0.01, bx, fy + 0.04, cz + 0.29),
  ])!
  add('bar-glow', glow, new THREE.MeshStandardMaterial({ name: 'bar-glow', color: 0x000000, emissive: warm, emissiveIntensity: 3 }), { cast: false, receive: false })

  // back shelf: a back panel lit in lines along the shelves, the bottles dark glass against it
  const panelH = SHELVES[SHELVES.length - 1]! - SHELVES[0]!
  // half the saturation of a 2700 K source: the panel is a diffuse white box lit warm, not an orange slab
  const panelGlow = kelvinColor(PRACTICAL_KELVIN).lerp(new THREE.Color(1, 1, 1), 0.45)
  add(
    'bar-backlight',
    new THREE.PlaneGeometry(barLen - 0.2, panelH).translate(bx, fy + SHELVES[0]! + panelH / 2, wallZ + 0.035),
    new THREE.MeshStandardMaterial({ name: 'bar-backlight', color: 0x000000, emissive: panelGlow, emissiveMap: deps.backlight(), emissiveIntensity: 1.1 }),
    { cast: false, receive: false },
  )
  const shelves = mergeGeometries(SHELVES.map((h) => box(barLen - 0.1, 0.025, 0.24, bx, fy + h, wallZ + 0.14)))!
  add('bar-shelves', shelves, new THREE.MeshStandardMaterial({ name: 'shelf', color: 0x24160e, roughness: 0.5 }))
  const r = rand(11)
  const perShelf = q === 'low' ? 8 : q === 'medium' ? 12 : 16
  const detailed = q === 'high' || q === 'ultra'
  const profiles = [
    [[0, 0], [1, 0], [1, 0.59], [0.8, 0.69], [0.32, 0.8], [0.3, 0.97], [0.36, 1], [0, 1]],
    [[0, 0], [0.88, 0.01], [1, 0.11], [1, 0.52], [0.56, 0.72], [0.34, 0.82], [0.36, 1], [0, 1]],
    [[0, 0], [1, 0], [1, 0.56], [0.95, 0.71], [0.35, 0.75], [0.32, 0.95], [0.36, 1], [0, 1]],
  ]
  const bottleMaterial = new THREE.MeshPhysicalMaterial({
    name: 'bottle', color: 0xffffff, roughness: 0.13, clearcoat: 0.92, emissive: warm, emissiveIntensity: 0.075,
  })
  const bottles = (detailed ? profiles : profiles.slice(0, 1)).map((profile) => {
    const geometry = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x!, y!)), detailed ? 10 : 7)
    const batch = new THREE.InstancedMesh(geometry, bottleMaterial, detailed ? perShelf : 3 * perShelf)
    batch.name = 'bar-bottles'
    return batch
  })
  const segs = q === 'low' ? 6 : 10
  const labelGeo = new THREE.CylinderGeometry(1.018, 1.018, 0.34, segs, 1, true, -Math.PI * 0.42, Math.PI * 0.84).translate(0, 0.34, 0)
  const foilGeo = new THREE.CylinderGeometry(0.32, 0.35, 0.18, segs).translate(0, 0.91, 0)
  const labels = new THREE.InstancedMesh(
    labelGeo,
    new THREE.MeshStandardMaterial({ name: 'club-label', color: 0xffffff, map: clubBottleLabelTexture(), roughness: 0.72 }),
    3 * perShelf,
  )
  labels.name = 'bar-bottle-labels'
  const foils = new THREE.InstancedMesh(
    foilGeo,
    new THREE.MeshStandardMaterial({ name: 'club-foil', color: 0xffffff, metalness: 0.9, roughness: 0.22 }),
    3 * perShelf,
  )
  foils.name = 'bar-bottle-foils'
  const mtx = new THREE.Matrix4()
  const glass = [0x3d2a12, 0x1f3a22, 0x4a3820, 0x26323c, 0x5a2a18, 0x6b4a20]
  const foilTints = [0xc99c58, 0xb8b8c0, 0x7a1c1c, 0x24201c]
  let n = 0
  for (const h of SHELVES.slice(0, 3)) {
    for (let i = 0; i < perShelf; i++) {
      const x = bx - (barLen - 0.35) / 2 + ((barLen - 0.35) * (i + 0.2 + r() * 0.6)) / perShelf
      const tall = 0.24 + r() * 0.1
      const rad = 0.03 + r() * 0.012
      mtx.makeScale(rad, tall, rad).setPosition(x, fy + h + 0.0125, wallZ + 0.12 + r() * 0.06)
      const body = bottles[detailed ? Math.floor(n / perShelf) : 0]!
      const bi = detailed ? n % perShelf : n
      body.setMatrixAt(bi, mtx)
      body.setColorAt(bi, new THREE.Color(glass[Math.floor(r() * glass.length)]!))
      labels.setMatrixAt(n, mtx)
      labels.setColorAt(n, new THREE.Color(0xf2e8d4))
      foils.setMatrixAt(n, mtx)
      foils.setColorAt(n, new THREE.Color(foilTints[Math.floor(r() * foilTints.length)]!))
      n++
    }
  }
  labels.castShadow = false
  foils.castShadow = false
  g.add(...bottles, labels, foils)

  const clubBrassMat = new THREE.MeshStandardMaterial({ name: 'club-brass', color: 0xb88e4a, metalness: 0.88, roughness: 0.28 })
  const footRail = [
    new THREE.CylinderGeometry(0.018, 0.018, barLen - 0.12, 12).rotateZ(Math.PI / 2).translate(bx, fy + 0.22, cz + 0.38),
    ...[-0.4, 0, 0.4].map((u) => box(0.028, 0.032, 0.12, bx + u * barLen, fy + 0.22, cz + 0.33)),
  ]
  add('bar-footrail', mergeGeometries(footRail)!, clubBrassMat.clone())
  if (detailed) {
    const inlays = []
    for (const z of [-hz + 0.026, hz - 0.026])
      for (const y of [fy + 0.29, fy + 0.83])
        inlays.push(box(2 * hx - 0.12, 0.005, 0.008, 0, y, z))
    add('dado-brass', mergeGeometries(inlays)!, clubBrassMat.clone())
  }

  // brass shelf guard rails + crystal whiskey tumblers with scotch & coasters on the mahogany bar
  add(
    'club-shelf-rails',
    mergeGeometries(
      SHELVES.slice(0, 3).map((h) =>
        new THREE.CylinderGeometry(0.004, 0.004, barLen - 0.14, 6).rotateZ(Math.PI / 2).translate(bx, fy + h + 0.045, wallZ + 0.25),
      ),
    )!,
    clubBrassMat,
  )
  const tumblerGlass: THREE.BufferGeometry[] = []
  const tumblerScotch: THREE.BufferGeometry[] = []
  const tumblerCoasters: THREE.BufferGeometry[] = []
  for (const [gx, gz] of [[bx - 0.9, cz + 0.14], [bx - 0.72, cz + 0.19], [bx + 0.82, cz + 0.15]] as const) {
    tumblerCoasters.push(new THREE.CylinderGeometry(0.046, 0.046, 0.004, 14).translate(gx, fy + counterH + 0.002, gz))
    tumblerScotch.push(new THREE.CylinderGeometry(0.032, 0.03, 0.036, 12).translate(gx, fy + counterH + 0.026, gz))
    tumblerGlass.push(new THREE.CylinderGeometry(0.036, 0.033, 0.086, 14, 1, true).translate(gx, fy + counterH + 0.047, gz))
  }
  add('bar-coasters', mergeGeometries(tumblerCoasters)!, clubBrassMat)
  add('bar-scotch', mergeGeometries(tumblerScotch)!, new THREE.MeshPhysicalMaterial({ name: 'scotch', color: 0x8a420c, roughness: 0.06, clearcoat: 1 }))
  add('bar-tumblers', mergeGeometries(tumblerGlass)!, new THREE.MeshPhysicalMaterial({ name: 'tumbler', color: 0xe2e8f0, transparent: true, opacity: 0.34, roughness: 0.05, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide }), { cast: false, receive: false })

  // pendant bulbs over the counter on long cords
  const pendants = 4
  const bulbs: THREE.BufferGeometry[] = []
  const cords: THREE.BufferGeometry[] = []
  for (let i = 0; i < pendants; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / pendants
    const y = fy + 2.15
    bulbs.push(new THREE.SphereGeometry(0.045, 12, 8).translate(x, y, cz))
    cords.push(new THREE.CylinderGeometry(0.003, 0.003, ROOM_H - 2.2, 4).translate(x, y + (ROOM_H - 2.15) / 2, cz))
  }
  add('bar-bulbs', mergeGeometries(bulbs)!, new THREE.MeshStandardMaterial({ name: 'bulb', color: 0x000000, emissive: warm, emissiveIntensity: 14 }), { cast: false, receive: false })
  add('bar-cords', mergeGeometries(cords)!, new THREE.MeshStandardMaterial({ name: 'cord', color: 0x111111, roughness: 0.8 }), { cast: false, receive: false })
  // a weak warm light from the bulbs so the counter and the stools read as shapes; on low the emission alone
  // carries the bar (one light less in every shader)
  if (q !== 'low') {
    const barLight = new THREE.PointLight(warm, 1.6, 4.5, 2)
    barLight.name = 'bar-light'
    barLight.position.set(bx, fy + 2.0, cz + 0.25)
    g.add(barLight)
  }

  // stools in front of the counter (oxblood leather cushions + dark steel pedestals + brass footrests)
  const stoolBases: THREE.BufferGeometry[] = []
  const stoolSeats: THREE.BufferGeometry[] = []
  const stoolBrass: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 4
    const z = cz + 0.75
    stoolSeats.push(new THREE.CylinderGeometry(0.195, 0.175, 0.075, 18).translate(x, fy + 0.765, z))
    stoolBases.push(
      new THREE.CylinderGeometry(0.025, 0.03, 0.73, 10).translate(x, fy + 0.365, z),
      new THREE.CylinderGeometry(0.2, 0.22, 0.03, 18).translate(x, fy + 0.015, z),
    )
    stoolBrass.push(new THREE.TorusGeometry(0.155, 0.008, 6, 20).rotateX(Math.PI / 2).translate(x, fy + 0.3, z))
  }
  add('bar-stools', mergeGeometries(stoolBases)!, new THREE.MeshStandardMaterial({ name: 'stool', color: 0x1c1410, metalness: 0.4, roughness: 0.45 }))
  add('bar-stool-seats', mergeGeometries(stoolSeats)!, new THREE.MeshPhysicalMaterial({ name: 'club-leather', color: 0x3b1412, roughness: 0.48, clearcoat: 0.22 }))
  add('bar-stool-brass', mergeGeometries(stoolBrass)!, clubBrassMat)

  // --- Classic Billiard Salon Details: Coffered oak ceiling beams, framed paintings, cue rack, scoreboard & club lounge ---
  const darkOakMat = new THREE.MeshStandardMaterial({ name: 'club-oak', color: 0x2e1c12, map: wood.map, roughness: 0.55 })
  add(
    'ceiling-beams',
    mergeGeometries([
      box(2 * hx, 0.13, 0.18, 0, fy + ROOM_H - 0.065, -hz * 0.46),
      box(2 * hx, 0.13, 0.18, 0, fy + ROOM_H - 0.065, hz * 0.46),
      box(0.18, 0.13, 2 * hz, -hx * 0.45, fy + ROOM_H - 0.065, 0),
      box(0.18, 0.13, 2 * hz, hx * 0.45, fy + ROOM_H - 0.065, 0),
    ])!,
    darkOakMat,
  )

  // Framed vintage billiard oil paintings on the +x and -x walls
  const frameGeos: THREE.BufferGeometry[] = []
  const artSpots: [number, number, number, number][] = [
    [hx - 0.03, 0, -Math.PI / 2, 1],
    [-hx + 0.03, hz * 0.28, Math.PI / 2, 2],
  ]
  for (const [ax, az, ry, seed] of artSpots) {
    const aw = 1.05
    const ah = 0.78
    const ay = fy + 1.85
    add(
      `club-art-${seed}`,
      new THREE.PlaneGeometry(aw, ah).rotateY(ry).translate(ax + (ry > 0 ? 0.012 : -0.012), ay, az),
      new THREE.MeshStandardMaterial({ name: `art-${seed}`, color: 0xffffff, map: clubArtTexture(seed), roughness: 0.55 }),
    )
    frameGeos.push(
      box(0.035, 0.045, aw + 0.08, ax, ay + ah / 2 + 0.02, az),
      box(0.035, 0.045, aw + 0.08, ax, ay - ah / 2 - 0.02, az),
      box(0.035, ah + 0.04, 0.045, ax, ay, az - aw / 2 - 0.02),
      box(0.035, ah + 0.04, 0.045, ax, ay, az + aw / 2 + 0.02),
    )
  }
  add('art-frames', mergeGeometries(frameGeos)!, clubBrassMat)

  // Mahogany wall cue rack (-x wall) with 6 maple/ebony cues
  const rackZ = -hz * 0.18
  const rackWood: THREE.BufferGeometry[] = [
    box(0.06, 0.06, 0.78, -hx + 0.04, fy + 0.4, rackZ),
    box(0.06, 0.06, 0.78, -hx + 0.04, fy + 1.54, rackZ),
  ]
  const rackShafts: THREE.BufferGeometry[] = []
  for (let i = 0; i < 6; i++) {
    const czCue = rackZ - 0.3 + i * 0.12
    rackWood.push(new THREE.CylinderGeometry(0.013, 0.016, 0.7, 8).translate(-hx + 0.055, fy + 0.77, czCue))
    rackShafts.push(new THREE.CylinderGeometry(0.006, 0.012, 0.76, 8).translate(-hx + 0.055, fy + 1.5, czCue))
  }
  add('club-cue-rack', mergeGeometries(rackWood)!, darkOakMat)
  add('club-cue-shafts', mergeGeometries(rackShafts)!, new THREE.MeshStandardMaterial({ name: 'maple', color: 0xc9a87a, roughness: 0.38 }))

  // Classic wooden billiard scoreboard (+x wall) with brass score pointers
  const sbZ = -hz * 0.62
  add('club-scoreboard', box(0.05, 0.52, 0.88, hx - 0.03, fy + 1.75, sbZ), darkOakMat)
  add(
    'club-sb-rails',
    mergeGeometries([
      new THREE.CylinderGeometry(0.005, 0.005, 0.78, 6).rotateX(Math.PI / 2).translate(hx - 0.065, fy + 1.85, sbZ),
      new THREE.CylinderGeometry(0.005, 0.005, 0.78, 6).rotateX(Math.PI / 2).translate(hx - 0.065, fy + 1.65, sbZ),
    ])!,
    clubBrassMat,
  )

  // Chesterfield leather club sofa & mahogany side table (+z wall)
  const lz = hz - 0.5
  add(
    'club-sofa',
    mergeGeometries([
      box(2.1, 0.42, 0.72, 0, fy + 0.21, lz),
      box(2.1, 0.56, 0.2, 0, fy + 0.68, hz - 0.14),
      box(0.22, 0.64, 0.74, -1.12, fy + 0.36, lz),
      box(0.22, 0.64, 0.74, 1.12, fy + 0.36, lz),
    ])!,
    new THREE.MeshPhysicalMaterial({ name: 'chesterfield', color: 0x26120e, roughness: 0.46, clearcoat: 0.28 }),
  )
  add(
    'club-side-table',
    mergeGeometries([
      new THREE.CylinderGeometry(0.32, 0.32, 0.035, 20).translate(1.58, fy + 0.56, lz),
      new THREE.CylinderGeometry(0.04, 0.14, 0.54, 14).translate(1.58, fy + 0.27, lz),
    ])!,
    darkOakMat,
  )
  // warm brass table lamp & crystal whiskey decanter set on the side table
  add('club-lamp-base', new THREE.CylinderGeometry(0.045, 0.075, 0.24, 14).translate(1.58, fy + 0.695, lz), clubBrassMat)
  add('club-lamp-shade', new THREE.CylinderGeometry(0.09, 0.15, 0.18, 16, 1, true).translate(1.58, fy + 0.88, lz), new THREE.MeshStandardMaterial({ name: 'club-shade', color: 0x1a3826, emissive: warm, emissiveIntensity: 0.85, side: THREE.DoubleSide }))
  const crystalMat = new THREE.MeshPhysicalMaterial({ name: 'club-crystal', color: 0xe6e2d8, transparent: true, opacity: 0.4, roughness: 0.08, clearcoat: 1, depthWrite: false })
  add('club-decanter-tray', new THREE.CylinderGeometry(0.12, 0.125, 0.01, 18).translate(1.45, fy + 0.583, lz - 0.12), clubBrassMat)
  add(
    'club-decanter-whiskey',
    mergeGeometries([
      box(0.068, 0.09, 0.068, 1.45, fy + 0.635, lz - 0.12),
      new THREE.CylinderGeometry(0.022, 0.02, 0.032, 10).translate(1.38, fy + 0.606, lz - 0.07),
      new THREE.CylinderGeometry(0.022, 0.02, 0.032, 10).translate(1.52, fy + 0.606, lz - 0.08),
    ])!,
    new THREE.MeshPhysicalMaterial({ name: 'club-whiskey', color: 0x9c4a0c, roughness: 0.08, clearcoat: 0.9 }),
  )
  add(
    'club-decanter-glass',
    mergeGeometries([
      box(0.076, 0.14, 0.076, 1.45, fy + 0.66, lz - 0.12),
      new THREE.CylinderGeometry(0.016, 0.018, 0.045, 10).translate(1.45, fy + 0.75, lz - 0.12),
      new THREE.SphereGeometry(0.02, 10, 8).translate(1.45, fy + 0.785, lz - 0.12),
      new THREE.CylinderGeometry(0.026, 0.022, 0.068, 12, 1, true).translate(1.38, fy + 0.625, lz - 0.07),
      new THREE.CylinderGeometry(0.026, 0.022, 0.068, 12, 1, true).translate(1.52, fy + 0.625, lz - 0.08),
    ])!,
    crystalMat,
    { cast: false, receive: false },
  )

  // Ornate Persian oriental carpet under the Chesterfield club lounge (+z) — 1 cm thick woven pile (zero z-fighting)
  add(
    'floor-rug',
    new THREE.BoxGeometry(3.4, 0.01, 1.65).translate(0.15, fy + 0.006, lz - 0.18),
    new THREE.MeshStandardMaterial({ name: 'club-rug', color: 0xffffff, map: clubRugTexture(), roughness: 0.94 }),
    { cast: false, receive: false },
  )

  // Leather wingback club armchair + brass standing reading lamp (-x side of lounge)
  const armX = -1.78
  const armZ = lz - 0.25
  const armMat = new THREE.MeshPhysicalMaterial({ name: 'wingback', color: 0x2c1410, roughness: 0.45, clearcoat: 0.28 })
  add(
    'club-armchair',
    mergeGeometries([
      box(0.76, 0.4, 0.72, armX, fy + 0.2, armZ),
      box(0.76, 0.72, 0.18, armX, fy + 0.72, armZ + 0.28),
      box(0.14, 0.56, 0.72, armX - 0.36, fy + 0.46, armZ),
      box(0.14, 0.56, 0.72, armX + 0.36, fy + 0.46, armZ),
    ])!,
    armMat,
  )
  add(
    'club-floor-lamp',
    mergeGeometries([
      new THREE.CylinderGeometry(0.13, 0.15, 0.028, 16).translate(armX - 0.62, fy + 0.014, armZ + 0.24),
      new THREE.CylinderGeometry(0.014, 0.018, 1.52, 10).translate(armX - 0.62, fy + 0.77, armZ + 0.24),
    ])!,
    clubBrassMat,
  )
  add(
    'club-floor-lamp-shade',
    new THREE.CylinderGeometry(0.11, 0.19, 0.24, 18, 1, true).translate(armX - 0.62, fy + 1.56, armZ + 0.24),
    new THREE.MeshStandardMaterial({ name: 'floor-shade', color: 0x243b2a, emissive: warm, emissiveIntensity: 0.95, side: THREE.DoubleSide }),
  )

  // Mahogany bookcase & championship billiard trophy cabinet (-x wall near +z corner)
  const bkX = -hx + 0.24
  const bkZ = hz - 1.15
  add(
    'club-bookcase',
    mergeGeometries([
      box(0.42, 2.05, 1.18, bkX, fy + 1.025, bkZ),
      box(0.48, 0.08, 1.26, bkX + 0.02, fy + 2.07, bkZ),
      box(0.46, 0.06, 1.24, bkX + 0.01, fy + 0.03, bkZ),
    ])!,
    darkOakMat,
  )
  // recessed dark shelf interior + leather-bound books & gold championship trophies
  add('club-bookcase-back', box(0.02, 1.88, 1.06, bkX + 0.19, fy + 1.02, bkZ), new THREE.MeshStandardMaterial({ name: 'bk-back', color: 0x100b08, roughness: 0.92 }))
  const bookGeos: THREE.BufferGeometry[] = []
  for (const sy of [0.46, 0.88, 1.3]) {
    for (let i = 0; i < 11; i++) {
      const h = 0.22 + ((i * 37) % 7) * 0.014
      bookGeos.push(box(0.18, h, 0.068, bkX + 0.11, fy + sy + h / 2, bkZ - 0.44 + i * 0.088))
    }
  }
  add('club-books', mergeGeometries(bookGeos)!, new THREE.MeshStandardMaterial({ name: 'books', color: 0x3f1a18, roughness: 0.72 }))
  // gleaming brass championship cups on the top shelf
  add(
    'club-trophies',
    mergeGeometries([
      new THREE.CylinderGeometry(0.055, 0.032, 0.16, 12).translate(bkX + 0.12, fy + 1.76, bkZ - 0.26),
      new THREE.CylinderGeometry(0.068, 0.036, 0.2, 12).translate(bkX + 0.12, fy + 1.78, bkZ),
      new THREE.CylinderGeometry(0.052, 0.03, 0.15, 12).translate(bkX + 0.12, fy + 1.755, bkZ + 0.26),
    ])!,
    clubBrassMat,
  )

  // Antique brass pendulum wall clock (-x wall beside cue rack)
  const clkZ = -hz * 0.62
  add('club-clock-case', box(0.09, 0.86, 0.34, -hx + 0.05, fy + 1.74, clkZ), darkOakMat)
  add('club-clock-bezel', new THREE.TorusGeometry(0.14, 0.016, 8, 22).rotateY(Math.PI / 2).translate(-hx + 0.1, fy + 1.94, clkZ), clubBrassMat)
  add('club-clock-pendulum', new THREE.CylinderGeometry(0.042, 0.042, 0.015, 14).rotateZ(Math.PI / 2).translate(-hx + 0.095, fy + 1.48, clkZ), clubBrassMat)
  add(
    'club-clock-face',
    new THREE.CircleGeometry(0.135, 22).rotateY(Math.PI / 2).translate(-hx + 0.102, fy + 1.94, clkZ),
    new THREE.MeshStandardMaterial({ name: 'clock-face', color: 0xffffff, map: clubClockTexture(), roughness: 0.45 }),
  )

  // Grand marble & mahogany fireplace hearth (+x wall near +z) with warm glowing embers
  const fpX = hx - 0.22
  const fpZ = hz * 0.56
  add(
    'club-fireplace',
    mergeGeometries([
      box(0.42, 0.76, 0.29, fpX, fy + 0.38, fpZ - 0.565),
      box(0.42, 0.76, 0.29, fpX, fy + 0.38, fpZ + 0.565),
      box(0.42, 0.42, 1.42, fpX, fy + 0.97, fpZ),
      box(0.5, 0.09, 1.56, fpX - 0.03, fy + 1.21, fpZ), // carved mantelpiece
      box(0.54, 0.05, 1.62, fpX - 0.05, fy + 0.025, fpZ), // hearth stone
    ])!,
    darkOakMat,
  )
  add('club-firebox', mergeGeometries([
    box(0.06, 0.76, 0.84, fpX + 0.13, fy + 0.38, fpZ),
    box(0.36, 0.055, 0.84, fpX - 0.015, fy + 0.06, fpZ),
  ])!, new THREE.MeshStandardMaterial({ name: 'firebox', color: 0x0b0807, roughness: 0.95 }))
  const charredWood = new THREE.MeshStandardMaterial({
    name: 'charred-wood', color: 0x30180c, ...deps.surface('wood', q, 1.5),
    emissive: new THREE.Color(0x44160c), emissiveIntensity: .34, roughness: .95,
  })
  add('club-hearth-logs', mergeGeometries([
    new THREE.CylinderGeometry(.036, .044, .48, 9).rotateX(Math.PI / 2 + .12).translate(fpX - .12, fy + .14, fpZ - .025),
    new THREE.CylinderGeometry(.032, .040, .41, 9).rotateX(Math.PI / 2 - .23).translate(fpX - .145, fy + .18, fpZ + .035),
  ])!, charredWood, { cast: false, receive: false })
  const emberMat = new THREE.MeshStandardMaterial({
    name: 'hearth-embers', color: 0x2c1107, emissive: new THREE.Color(0xc03c10), emissiveIntensity: 1.2, roughness: .93,
  })
  add('club-hearth-embers', mergeGeometries(Array.from({ length: 10 }, (_, i) =>
    new THREE.IcosahedronGeometry(.021 + (i % 3) * .006, 0)
      .scale(.92, .57, 1.16).rotateY(i * 2.4)
      .translate(fpX - .16 + (i % 3) * .036, fy + .092 + (i % 2) * .011, fpZ + (i - 4.5) * .045),
  ))!, emberMat, { cast: false, receive: false })

  // Brass picture lights above both oil paintings
  add(
    'club-picture-lights',
    mergeGeometries([
      new THREE.CylinderGeometry(0.014, 0.014, 0.36, 10).rotateX(Math.PI / 2).translate(hx - 0.11, fy + 2.34, 0),
      new THREE.CylinderGeometry(0.014, 0.014, 0.36, 10).rotateX(Math.PI / 2).translate(-hx + 0.11, fy + 2.34, hz * 0.28),
    ])!,
    clubBrassMat,
  )

  // Warm additive fireplace hearth glow wash on the adjacent wall (keeps Classic Club's single-PointLight budget)
  const hearthWashMat = new THREE.MeshBasicMaterial({
    name: 'wash-hearth',
    color: new THREE.Color(0xff7828).multiplyScalar(0.28),
    map: deps.wash(),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  add(
    'wash-hearth',
    new THREE.PlaneGeometry(1.6, 1.3).rotateY(-Math.PI / 2).translate(hx - 0.018, fy + 0.72, fpZ),
    hearthWashMat,
    { cast: false, receive: false },
  )

  const hearthMotion: RoomMotion = { time: 0, strength: 1 }
  if (q !== 'low') {
    const flame = add('wash-hearth-flame',
      new THREE.PlaneGeometry(0.69, 0.65).rotateY(-Math.PI / 2).translate(fpX - 0.055, fy + 0.45, fpZ),
      hearthFlame(hearthMotion, detailed), { cast: false, receive: false })
    flame.userData[SKIP_OVERRIDE] = true
  }
  if (q !== 'low') g.userData.update = (dt: number, _camera: THREE.Camera, strength: number) => {
    const elapsed = hearthMotion.time += dt
    hearthMotion.strength = strength
    const flick = strength * (Math.sin(elapsed * 2.9) * 0.42 + Math.sin(elapsed * 6.2) * 0.18)
    emberMat.emissiveIntensity = 1.2 + flick
    hearthWashMat.opacity = 0.80 + flick * 0.24
  }

  // wall sconces: two on the side wall (+x), one on the left wall, each with a faint wash of light on the plaster
  const sconceAt: [number, number, number][] = [
    [hx - 0.02, -hz * 0.35, -1],
    [hx - 0.02, hz * 0.35, -1],
    [-hx + 0.02, -hz * 0.4, 1],
  ]
  const sconces: THREE.BufferGeometry[] = []
  const washes: THREE.BufferGeometry[] = []
  for (const [x, z, dir] of sconceAt) {
    sconces.push(new THREE.SphereGeometry(0.05, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ((dir * Math.PI) / 2).translate(x, fy + 1.75, z))
    washes.push(new THREE.PlaneGeometry(1.1, 1.5).rotateY((dir * Math.PI) / 2).translate(x + dir * 0.012, fy + 1.8, z))
  }
  add('sconces', mergeGeometries(sconces)!, new THREE.MeshStandardMaterial({ name: 'sconce', color: 0x000000, emissive: warm, emissiveIntensity: 8, side: THREE.DoubleSide }), { cast: false, receive: false })
  add(
    'sconce-wash',
    mergeGeometries(washes)!,
    new THREE.MeshBasicMaterial({ name: 'wash', color: warm.clone().multiplyScalar(0.22), map: deps.wash(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )

  return g
}
