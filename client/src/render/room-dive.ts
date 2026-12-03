import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { metreUV, ROOM_GAP, type RoomDeps } from './room.ts'
import { tableDims } from './table-geom.ts'

/**
 * Photorealistic Gritty Rocker Dive Bar ("Rocker-Kneipe"):
 * - Oil-stained, scuffed dark timber & concrete floor with spilled-drink dull patches
 * - Weathered dark soot-stained brick walls with peeling plaster & battered wainscot
 * - Low dark ceiling with heavy stained beams, rusted HVAC ducting & caged amber Edison bulbs
 * - Scarred oak & corrugated-iron dive bar (-z) with beer draft tower, half-full pints with foam,
 *   crooked top-shelf & cheap liquor bottles with labels/caps, dimmed red/amber neon bar sign,
 *   and mismatched worn vinyl pub barstools
 * - Battered rock jukebox, stacked guitar amp & wall cue rack (-x)
 * - Classic dartboard cabinet, crooked gig posters, rusted road signs & barred cellar window (+x)
 * - Cracked dark vinyl biker booth, scarred wooden pub table, beer crates & metal oil drum (+z).
 */

const ROOM_H = 3.15
const AMBER = new THREE.Color(0xd97828)
const NEON_RED = new THREE.Color(0xc81e1a)
const SODIUM = new THREE.Color(0xd46a20)
const SHELVES = [1.2, 1.56, 1.92]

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

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

/** Dark scuffed, stained old pub floorboards with grime, scratches & water stains. */
export function diveFloorTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(666)
  g.fillStyle = '#14100d'
  g.fillRect(0, 0, 512, 512)

  // wide worn timber planks with uneven discoloration
  const planks = 8
  const ph = 512 / planks
  for (let i = 0; i < planks; i++) {
    const shade = 14 + Math.floor(r() * 14)
    g.fillStyle = `rgb(${shade + 5}, ${shade}, ${Math.max(4, shade - 4)})`
    g.fillRect(0, i * ph, 512, ph - 2)
    // wood grain streaks
    for (let s = 0; s < 18; s++) {
      const y = i * ph + r() * (ph - 4)
      g.fillStyle = r() > 0.5 ? 'rgba(0, 0, 0, 0.28)' : 'rgba(62, 46, 32, 0.14)'
      g.fillRect(0, y, 512, 1 + r() * 2)
    }
    // plank butt joint
    const jx = Math.floor(r() * 440) + 36
    g.fillStyle = '#070504'
    g.fillRect(jx, i * ph, 2, ph)
    // dark dirty gap between boards
    g.fillStyle = '#060504'
    g.fillRect(0, (i + 1) * ph - 2, 512, 2.5)
  }

  // grime, boot scuffs & dried beer stains
  for (let i = 0; i < 65; i++) {
    const x = r() * 512
    const y = r() * 512
    const rad = 14 + r() * 55
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, r() > 0.35 ? 'rgba(6, 4, 3, 0.42)' : 'rgba(46, 34, 22, 0.2)')
    gr.addColorStop(1, 'rgba(10, 8, 6, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(4, 4)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Weathered, soot-stained dark dive-bar brick wall with crumbling mortar & grime. */
export function diveBrickTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(777)
  // dark dirty mortar
  g.fillStyle = '#120f0d'
  g.fillRect(0, 0, 512, 512)

  const rows = 16
  const cols = 8
  const bh = 512 / rows
  const bw = 512 / cols
  for (let row = 0; row < rows; row++) {
    const off = (row % 2) * (bw / 2)
    for (let col = -1; col <= cols; col++) {
      const x = col * bw + off
      const y = row * bh
      const v = 22 + Math.floor(r() * 24)
      const red = v + 14 + Math.floor(r() * 14)
      const grn = Math.max(8, v - 2 + Math.floor(r() * 6))
      const blu = Math.max(6, v - 8 + Math.floor(r() * 4))
      g.fillStyle = `rgb(${red}, ${grn}, ${blu})`
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4)
      // subtle brick face weathering
      if (r() > 0.55) {
        g.fillStyle = r() > 0.5 ? 'rgba(0, 0, 0, 0.32)' : 'rgba(95, 72, 56, 0.14)'
        g.fillRect(x + 2 + r() * (bw * 0.4), y + 2, bw * 0.4, bh - 4)
      }
    }
  }

  // heavy soot, damp water streaks & smoke patina
  for (let i = 0; i < 70; i++) {
    const x = r() * 512
    const y = r() * 512
    const rad = 24 + r() * 80
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, 'rgba(6, 4, 3, 0.48)')
    gr.addColorStop(1, 'rgba(6, 4, 3, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(4, 2)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Gritty dimly-lit backbar brick & stained timber panel with warm flickering bottle uplight. */
function diveBackbarTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 256)
  const r = rand(888)
  g.fillStyle = '#0d0907'
  g.fillRect(0, 0, 512, 256)
  // worn vertical barnwood planks behind bottles
  for (let x = 0; x < 512; x += 32) {
    const v = 14 + Math.floor(r() * 10)
    g.fillStyle = `rgb(${v + 6}, ${v + 1}, ${v - 3})`
    g.fillRect(x + 1, 0, 30, 256)
  }
  // dim warm tungsten pools behind shelves
  for (const y of [195, 132, 70]) {
    const gr = g.createLinearGradient(0, y - 34, 0, y + 14)
    gr.addColorStop(0, 'rgba(217, 120, 40, 0)')
    gr.addColorStop(0.65, 'rgba(217, 120, 40, 0.24)')
    gr.addColorStop(1, 'rgba(0, 0, 0, 0)')
    g.fillStyle = gr
    g.fillRect(14, y - 34, 484, 48)
  }
  // dark vignette
  const vig = g.createRadialGradient(256, 128, 120, 256, 128, 300)
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vig.addColorStop(1, 'rgba(0, 0, 0, 0.78)')
  g.fillStyle = vig
  g.fillRect(0, 0, 512, 256)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Realistic worn dive-bar bottle label texture (yellowed paper, bold dark band). */
function diveBottleLabelTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 64)
  g.fillStyle = '#cbb992'
  g.fillRect(0, 0, 128, 64)
  g.fillStyle = '#1a1410'
  g.fillRect(8, 10, 112, 16)
  g.fillStyle = '#7c1c18'
  g.fillRect(14, 34, 100, 8)
  g.fillStyle = '#2d2219'
  g.fillRect(24, 48, 80, 4)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Weathered rock/metal gig posters, vintage road sign & faded license plates collage. */
function divePosterTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 256)
  const r = rand(911)
  g.fillStyle = 'rgba(0,0,0,0)'
  g.clearRect(0, 0, 512, 256)

  const posters = [
    { x: 18, y: 18, w: 112, h: 155, rot: -0.05, bg: '#1d1815', accent: '#9e261c', text: '#d4c39e' },
    { x: 148, y: 28, w: 102, h: 138, rot: 0.04, bg: '#262118', accent: '#b87624', text: '#ddd0b4' },
    { x: 268, y: 14, w: 118, h: 158, rot: -0.03, bg: '#171a1c', accent: '#7a2220', text: '#c4bfb2' },
    { x: 400, y: 36, w: 94, h: 126, rot: 0.06, bg: '#241b16', accent: '#a83420', text: '#cfc2a6' },
  ]
  for (const p of posters) {
    g.save()
    g.translate(p.x + p.w / 2, p.y + p.h / 2)
    g.rotate(p.rot)
    g.fillStyle = p.bg
    g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
    g.strokeStyle = 'rgba(220, 200, 165, 0.22)'
    g.lineWidth = 2
    g.strokeRect(-p.w / 2 + 5, -p.h / 2 + 5, p.w - 10, p.h - 10)
    // band graphic block
    g.fillStyle = p.accent
    g.fillRect(-p.w / 2 + 12, -p.h / 2 + 16, p.w - 24, 24)
    g.beginPath()
    g.arc(0, 8, 22, 0, Math.PI * 2)
    g.fill()
    // gig date bars
    g.fillStyle = p.text
    g.fillRect(-p.w / 2 + 16, p.h / 2 - 34, p.w - 32, 6)
    g.fillRect(-p.w / 2 + 24, p.h / 2 - 22, p.w - 48, 5)
    // grime & creases
    g.fillStyle = 'rgba(0, 0, 0, 0.34)'
    g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
    g.restore()
  }

  // two battered license plates underneath
  for (const [lx, ly, col] of [[54, 194, '#6e4c1e'], [290, 196, '#283b4a']] as const) {
    g.save()
    g.translate(lx + 46, ly + 22)
    g.rotate((r() - 0.5) * 0.08)
    g.fillStyle = col
    g.fillRect(-46, -22, 92, 44)
    g.strokeStyle = '#181410'
    g.lineWidth = 3
    g.strokeRect(-43, -19, 86, 38)
    g.fillStyle = '#c9be9e'
    g.fillRect(-34, -6, 68, 12)
    g.restore()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Realistic sisal/cork dartboard face texture. */
function dartboardTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 256)
  g.fillStyle = '#0e0c0a'
  g.fillRect(0, 0, 256, 256)
  const cx = 128
  const cy = 128
  for (let i = 0; i < 20; i++) {
    const a0 = (i / 20) * Math.PI * 2 - Math.PI / 20
    const a1 = ((i + 1) / 20) * Math.PI * 2 - Math.PI / 20
    const even = i % 2 === 0
    // outer main wedge
    g.beginPath()
    g.moveTo(cx, cy)
    g.arc(cx, cy, 98, a0, a1)
    g.closePath()
    g.fillStyle = even ? '#141210' : '#bda984'
    g.fill()
    // double ring
    g.beginPath()
    g.arc(cx, cy, 98, a0, a1)
    g.arc(cx, cy, 88, a1, a0, true)
    g.closePath()
    g.fillStyle = even ? '#7f1a16' : '#1b4a26'
    g.fill()
    // triple ring
    g.beginPath()
    g.arc(cx, cy, 62, a0, a1)
    g.arc(cx, cy, 53, a1, a0, true)
    g.closePath()
    g.fillStyle = even ? '#7f1a16' : '#1b4a26'
    g.fill()
  }
  // bullseye
  g.beginPath()
  g.arc(cx, cy, 13, 0, Math.PI * 2)
  g.fillStyle = '#1b4a26'
  g.fill()
  g.beginPath()
  g.arc(cx, cy, 6, 0, Math.PI * 2)
  g.fillStyle = '#7f1a16'
  g.fill()
  // wire spider
  g.strokeStyle = 'rgba(180, 175, 165, 0.35)'
  g.lineWidth = 1
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 - Math.PI / 20
    g.beginPath()
    g.moveTo(cx + Math.cos(a) * 13, cy + Math.sin(a) * 13)
    g.lineTo(cx + Math.cos(a) * 98, cy + Math.sin(a) * 98)
    g.stroke()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Gritty glowing red/amber "BEER" vintage dive-bar neon tube sign texture. */
function diveSignTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 160)
  g.fillStyle = '#080504'
  g.fillRect(0, 0, 512, 160)

  // soft red glow halo
  const halo = g.createRadialGradient(256, 80, 20, 256, 80, 220)
  halo.addColorStop(0, 'rgba(210, 34, 24, 0.36)')
  halo.addColorStop(1, 'rgba(8, 5, 4, 0)')
  g.fillStyle = halo
  g.fillRect(0, 0, 512, 160)

  // double tube border
  g.strokeStyle = '#d46a20'
  g.lineWidth = 4
  g.strokeRect(14, 14, 484, 132)
  g.strokeStyle = '#e03128'
  g.lineWidth = 3
  g.strokeRect(24, 24, 464, 112)

  // bold vintage dive-bar lettering
  g.font = 'bold 66px Georgia, serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.shadowColor = '#ff2a1f'
  g.shadowBlur = 18
  g.fillStyle = '#ff6b5c'
  g.fillText('COLD BEER', 256, 84)
  g.shadowBlur = 0

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Classic warm amber/red glowing jukebox front panel texture. */
function jukeboxFrontTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 384)
  g.fillStyle = '#18100b'
  g.fillRect(0, 0, 256, 384)
  // glowing arch pilaster tubes
  const arch = g.createLinearGradient(0, 20, 0, 340)
  arch.addColorStop(0, '#ff8e2b')
  arch.addColorStop(0.5, '#d1341f')
  arch.addColorStop(1, '#ff9f38')
  g.strokeStyle = arch
  g.lineWidth = 14
  g.beginPath()
  g.arc(128, 120, 96, Math.PI, 0)
  g.lineTo(224, 340)
  g.moveTo(32, 120)
  g.lineTo(32, 340)
  g.stroke()
  // song title strips window
  g.fillStyle = '#2b2216'
  g.fillRect(54, 72, 148, 86)
  g.fillStyle = '#cbb88d'
  for (let y = 80; y < 152; y += 10) {
    g.fillRect(60, y, 64, 5)
    g.fillRect(132, y, 64, 5)
  }
  // chrome speaker grille bars
  g.fillStyle = '#120d0a'
  g.fillRect(54, 178, 148, 152)
  g.fillStyle = '#5c4e3e'
  for (let y = 186; y < 326; y += 12) g.fillRect(58, y, 140, 4)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Half-empty pint glass of amber beer with white foam head. */
function pintGlassParts(x: number, y: number, z: number): { glass: THREE.BufferGeometry; beer: THREE.BufferGeometry; foam: THREE.BufferGeometry } {
  const glass = new THREE.CylinderGeometry(0.038, 0.028, 0.145, 14, 1, true).translate(x, y + 0.073, z)
  const beer = new THREE.CylinderGeometry(0.035, 0.027, 0.095, 12).translate(x, y + 0.05, z)
  const foam = new THREE.CylinderGeometry(0.036, 0.035, 0.018, 12).translate(x, y + 0.106, z)
  return { glass, beer, foam }
}

export function buildDiveRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
  const g = new THREE.Group()
  g.name = 'room'
  const fy = tableDims(t).floor
  const hx = t.length / 2 + ROOM_GAP.x
  const hz = t.width / 2 + ROOM_GAP.z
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

  const wood = deps.surface('wood', q, 0.9)
  const brickMap = diveBrickTexture()
  const floorMap = diveFloorTexture()

  const oldWoodMat = new THREE.MeshStandardMaterial({ name: 'dive-wood', color: 0x302016, map: wood.map, roughness: 0.78 })
  const scarredWoodMat = new THREE.MeshStandardMaterial({ name: 'dive-counter', color: 0x3b271a, map: wood.map, roughness: 0.56, metalness: 0.04 })
  const rustIronMat = new THREE.MeshStandardMaterial({ name: 'dive-iron', color: 0x2a2420, metalness: 0.72, roughness: 0.64 })
  const oldChromeMat = new THREE.MeshStandardMaterial({ name: 'dive-chrome', color: 0x7a7670, metalness: 0.84, roughness: 0.36 })
  const crackedVinylMat = new THREE.MeshPhysicalMaterial({ name: 'dive-vinyl', color: 0x261212, roughness: 0.52, clearcoat: 0.2, clearcoatRoughness: 0.55 })
  const pintGlassMat = new THREE.MeshPhysicalMaterial({ name: 'pint-glass', color: 0xc8c4b8, transparent: true, opacity: 0.34, roughness: 0.14, clearcoat: 0.7, depthWrite: false, side: THREE.DoubleSide })

  // --- 1. Scuffed, stained old timber floor ------------------------------------------------------------------
  add(
    'floor',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0),
    new THREE.MeshStandardMaterial({ name: 'dive-floor', color: 0xffffff, map: floorMap, roughness: 0.84 }),
    { cast: false, receive: false },
  )
  const d = tableDims(t)
  add(
    'floor-shadow',
    new THREE.PlaneGeometry(t.length + 2 * d.rail + 1.0, t.width + 2 * d.rail + 0.8).rotateX(-Math.PI / 2).translate(0, fy + 0.002, 0),
    new THREE.MeshBasicMaterial({
      name: 'floor-shadow',
      color: 0x030202,
      alphaMap: deps.softRect?.() ?? null,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    { cast: false, receive: false },
  )

  // --- 2. Soot-stained brick walls, dark low ceiling, timber beams & rusted HVAC duct ------------------------
  const yc = fy + ROOM_H / 2
  const wallsGeo = mergeGeometries([
    new THREE.PlaneGeometry(2 * hx, ROOM_H).translate(0, yc, -hz),
    new THREE.PlaneGeometry(2 * hx, ROOM_H).rotateY(Math.PI).translate(0, yc, hz),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(Math.PI / 2).translate(-hx, yc, 0),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(-Math.PI / 2).translate(hx, yc, 0),
  ])!
  add('walls', wallsGeo, new THREE.MeshStandardMaterial({ name: 'dive-brick', color: 0xffffff, map: brickMap, roughness: 0.94 }))
  add(
    'ceiling',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, fy + ROOM_H, 0),
    new THREE.MeshStandardMaterial({ name: 'dive-ceiling', color: 0x0c0a09, roughness: 0.96 }),
  )

  // battered lower timber wainscot + scuffed rail
  const ph = 0.96
  const pd = 0.03
  add(
    'panelling',
    mergeGeometries([
      box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
      box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
      box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
      box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
    ])!,
    oldWoodMat,
  )

  // heavy dark roof rafters + corner timber posts
  const beams: THREE.BufferGeometry[] = [
    box(2 * hx, 0.16, 0.16, 0, fy + ROOM_H - 0.08, -hz * 0.52),
    box(2 * hx, 0.16, 0.16, 0, fy + ROOM_H - 0.08, hz * 0.52),
    box(0.16, 0.16, 2 * hz, -hx * 0.48, fy + ROOM_H - 0.08, 0),
    box(0.16, 0.16, 2 * hz, hx * 0.48, fy + ROOM_H - 0.08, 0),
    box(0.14, ROOM_H, 0.14, -hx + 0.07, yc, -hz + 0.07),
    box(0.14, ROOM_H, 0.14, hx - 0.07, yc, -hz + 0.07),
    box(0.14, ROOM_H, 0.14, -hx + 0.07, yc, hz - 0.07),
    box(0.14, ROOM_H, 0.14, hx - 0.07, yc, hz - 0.07),
  ]
  add('beams', mergeGeometries(beams)!, new THREE.MeshStandardMaterial({ name: 'rafter', color: 0x1a120d, roughness: 0.9 }))

  // exposed galvanized HVAC ventilation duct along the ceiling (-z side)
  add(
    'hvac-duct',
    mergeGeometries([
      new THREE.CylinderGeometry(0.14, 0.14, 2 * hx - 0.5, 12).rotateZ(Math.PI / 2).translate(0, fy + ROOM_H - 0.22, -hz + 0.42),
      new THREE.CylinderGeometry(0.15, 0.15, 0.03, 12).rotateZ(Math.PI / 2).translate(-1.4, fy + ROOM_H - 0.22, -hz + 0.42),
      new THREE.CylinderGeometry(0.15, 0.15, 0.03, 12).rotateZ(Math.PI / 2).translate(1.4, fy + ROOM_H - 0.22, -hz + 0.42),
    ])!,
    rustIronMat,
  )

  // --- 3. Gritty Rocker Dive Bar (-z wall): scarred oak, corrugated metal, beer taps & neon sign --------------
  const barLen = Math.min(4.0, 2 * hx - 1.5)
  const bx = 0
  const wallZ = -hz
  const cz = wallZ + 1.32
  const counterH = 1.07

  add('bar-body', box(barLen, counterH - 0.06, 0.56, bx, fy + (counterH - 0.06) / 2, cz), oldWoodMat)
  add('bar-counter', box(barLen + 0.14, 0.06, 0.7, bx, fy + counterH - 0.03, cz + 0.03), scarredWoodMat)

  // corrugated metal front sheeting + heavy iron pipe footrail
  const ironBar: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.02, 0.02, barLen, 10).rotateZ(Math.PI / 2).translate(bx, fy + 0.2, cz + 0.34),
  ]
  const corrCount = q === 'low' ? 18 : 34
  for (let i = 0; i < corrCount; i++) {
    const rx = bx - (barLen - 0.14) / 2 + ((barLen - 0.14) * i) / (corrCount - 1)
    ironBar.push(new THREE.CylinderGeometry(0.011, 0.011, counterH - 0.14, 6).translate(rx, fy + (counterH - 0.06) / 2, cz + 0.285))
  }
  add('bar-corrugated', mergeGeometries(ironBar)!, rustIronMat)

  // chrome/tarnished 3-tap beer draft tower on the bar
  const tapX = bx - 0.15
  const tapZ = cz - 0.12
  add(
    'beer-taps',
    mergeGeometries([
      new THREE.CylinderGeometry(0.045, 0.055, 0.3, 12).translate(tapX, fy + counterH + 0.15, tapZ),
      box(0.24, 0.06, 0.06, tapX, fy + counterH + 0.3, tapZ),
      new THREE.CylinderGeometry(0.01, 0.01, 0.09, 6).rotateX(-0.25).translate(tapX - 0.08, fy + counterH + 0.36, tapZ + 0.02),
      new THREE.CylinderGeometry(0.01, 0.01, 0.09, 6).rotateX(-0.25).translate(tapX, fy + counterH + 0.36, tapZ + 0.02),
      new THREE.CylinderGeometry(0.01, 0.01, 0.09, 6).rotateX(-0.25).translate(tapX + 0.08, fy + counterH + 0.36, tapZ + 0.02),
    ])!,
    oldChromeMat,
  )

  // half-full pint glasses of beer on the scarred counter
  const p1 = pintGlassParts(bx - 1.12, fy + counterH, cz + 0.16)
  const p2 = pintGlassParts(bx + 0.72, fy + counterH, cz + 0.14)
  const p3 = pintGlassParts(bx + 0.94, fy + counterH, cz + 0.19)
  add('bar-beer', mergeGeometries([p1.beer, p2.beer, p3.beer])!, new THREE.MeshPhysicalMaterial({ name: 'beer', color: 0x8c4a0c, roughness: 0.12, clearcoat: 0.8 }))
  add('bar-foam', mergeGeometries([p1.foam, p2.foam, p3.foam])!, new THREE.MeshStandardMaterial({ name: 'foam', color: 0xd9cdb4, roughness: 0.92 }))
  add('bar-pints', mergeGeometries([p1.glass, p2.glass, p3.glass])!, pintGlassMat, { cast: false, receive: false })

  // backbar dark timber panel + wooden shelves + crooked dive-bar bottles
  const backTex = diveBackbarTexture()
  add(
    'dive-backbar',
    new THREE.PlaneGeometry(barLen + 0.2, 1.45).translate(bx, fy + 1.05 + 0.725, wallZ + 0.035),
    new THREE.MeshStandardMaterial({ name: 'dive-backbar', color: 0x261d17, map: backTex, emissive: 0xffffff, emissiveMap: backTex, emissiveIntensity: 0.65, roughness: 0.85 }),
    { cast: false, receive: false },
  )
  add('bar-shelves', mergeGeometries(SHELVES.map((h) => box(barLen - 0.12, 0.028, 0.22, bx, fy + h, wallZ + 0.14)))!, oldWoodMat)

  // dim red/amber "COLD BEER" neon sign above the backbar
  const signTex = diveSignTexture()
  add(
    'dive-neon-sign',
    new THREE.PlaneGeometry(1.38, 0.44).translate(bx, fy + 2.48, wallZ + 0.06),
    new THREE.MeshStandardMaterial({ name: 'dive-sign', color: 0x100808, map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 1.35, roughness: 0.35 }),
    { cast: false, receive: false },
  )

  // realistic dive-bar bottles (amber whiskey, green beer/gin, dark rum + yellowed labels + caps)
  const r = rand(404)
  const perShelf = q === 'low' ? 9 : 16
  const segs = q === 'low' ? 7 : 10
  const bottleGeo = new THREE.LatheGeometry(
    [[0, 0], [1, 0], [1, 0.58], [0.8, 0.68], [0.32, 0.8], [0.3, 0.97], [0.35, 1], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)),
    segs,
  )
  const labelGeo = new THREE.CylinderGeometry(1.02, 1.02, 0.32, segs, 1, true, -Math.PI * 0.4, Math.PI * 0.8).translate(0, 0.33, 0)
  const capGeo = new THREE.CylinderGeometry(0.32, 0.34, 0.14, segs).translate(0, 0.93, 0)
  const count = 3 * perShelf
  const bottles = new THREE.InstancedMesh(bottleGeo, new THREE.MeshPhysicalMaterial({ name: 'dive-bottle', color: 0xffffff, roughness: 0.1, clearcoat: 0.85, emissive: 0x261206, emissiveIntensity: 0.05 }), count)
  const labels = new THREE.InstancedMesh(labelGeo, new THREE.MeshStandardMaterial({ name: 'dive-label', color: 0xffffff, map: diveBottleLabelTexture(), roughness: 0.82 }), count)
  const caps = new THREE.InstancedMesh(capGeo, new THREE.MeshStandardMaterial({ name: 'dive-cap', color: 0xffffff, metalness: 0.78, roughness: 0.36 }), count)
  const mtx = new THREE.Matrix4()
  const glassTones = [0x3d1e08, 0x152c16, 0x4f2a0c, 0x24120c, 0x222628, 0x5c3410]
  const capTints = [0x8c7344, 0x7a1c18, 0x22201e, 0x8e8a80]
  let n = 0
  for (const h of SHELVES) {
    for (let i = 0; i < perShelf; i++) {
      const x = bx - (barLen - 0.4) / 2 + ((barLen - 0.4) * (i + 0.12 + r() * 0.72)) / perShelf
      const tall = 0.22 + r() * 0.11
      const rad = 0.027 + r() * 0.012
      mtx.makeScale(rad, tall, rad).setPosition(x, fy + h + 0.014, wallZ + 0.12 + r() * 0.08)
      bottles.setMatrixAt(n, mtx)
      bottles.setColorAt(n, new THREE.Color(glassTones[Math.floor(r() * glassTones.length)]!))
      labels.setMatrixAt(n, mtx)
      labels.setColorAt(n, new THREE.Color(0xe6d8ba))
      caps.setMatrixAt(n, mtx)
      caps.setColorAt(n, new THREE.Color(capTints[Math.floor(r() * capTints.length)]!))
      n++
    }
  }
  g.add(bottles, labels, caps)

  // industrial caged amber Edison bulbs hanging over the bar
  const bulbCages: THREE.BufferGeometry[] = []
  const bulbCores: THREE.BufferGeometry[] = []
  for (let i = 0; i < 3; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 3
    const y = fy + 2.24
    bulbCages.push(
      new THREE.CylinderGeometry(0.003, 0.003, ROOM_H - 2.34, 4).translate(x, y + 0.1 + (ROOM_H - 2.34) / 2, cz),
      new THREE.ConeGeometry(0.11, 0.09, 12, 1, true).translate(x, y + 0.06, cz),
    )
    bulbCores.push(new THREE.SphereGeometry(0.026, 8, 8).translate(x, y - 0.01, cz))
  }
  add('bar-pendant-shades', mergeGeometries(bulbCages)!, rustIronMat)
  add('bar-pendant-bulbs', mergeGeometries(bulbCores)!, new THREE.MeshStandardMaterial({ name: 'edison', color: 0x000000, emissive: AMBER, emissiveIntensity: 5.5 }), { cast: false, receive: false })

  // beat-up diner/pub barstools (slightly irregular offsets for lived-in dive feel)
  const stoolLegs: THREE.BufferGeometry[] = []
  const stoolTops: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 4 + (r() - 0.5) * 0.14
    const z = cz + 0.7 + (r() - 0.5) * 0.08
    stoolTops.push(new THREE.CylinderGeometry(0.18, 0.175, 0.075, 16).translate(x, fy + 0.76, z))
    stoolLegs.push(
      new THREE.CylinderGeometry(0.018, 0.024, 0.73, 8).translate(x, fy + 0.365, z),
      new THREE.TorusGeometry(0.16, 0.008, 6, 16).rotateX(Math.PI / 2).translate(x, fy + 0.25, z),
      new THREE.CylinderGeometry(0.19, 0.21, 0.02, 16).translate(x, fy + 0.01, z),
    )
  }
  add('stool-bases', mergeGeometries(stoolLegs)!, oldChromeMat)
  add('stool-seats', mergeGeometries(stoolTops)!, crackedVinylMat)

  // --- 4. Rocker Wall (+x): Dartboard Cabinet, Band Posters & Barred Cellar Window ----------------------------
  const dartZ = -0.85
  const dartY = fy + 1.72
  add('dart-cabinet', box(0.08, 0.68, 0.68, hx - 0.04, dartY, dartZ), oldWoodMat)
  add(
    'dartboard',
    new THREE.CylinderGeometry(0.24, 0.24, 0.04, 24).rotateZ(Math.PI / 2).translate(hx - 0.085, dartY, dartZ),
    new THREE.MeshStandardMaterial({ name: 'dartboard', color: 0xffffff, map: dartboardTexture(), roughness: 0.92 }),
  )

  // gig posters & battered license plates collage on the brick wall
  add(
    'rock-posters',
    new THREE.PlaneGeometry(1.9, 0.95).rotateY(-Math.PI / 2).translate(hx - 0.018, fy + 1.66, 0.85),
    new THREE.MeshStandardMaterial({ name: 'posters', color: 0xffffff, map: divePosterTexture(), transparent: true, roughness: 0.88 }),
  )

  // barred high cellar window bleeding dim sodium-orange streetlight
  const winY = fy + 2.45
  add(
    'cellar-window',
    new THREE.PlaneGeometry(1.6, 0.62).rotateY(-Math.PI / 2).translate(hx - 0.025, winY, 0.4),
    new THREE.MeshStandardMaterial({ name: 'sodium-win', color: 0x140c06, emissive: SODIUM, emissiveIntensity: 0.55, roughness: 0.4 }),
    { cast: false, receive: false },
  )
  const bars: THREE.BufferGeometry[] = [
    box(0.05, 0.04, 1.66, hx - 0.04, winY + 0.31, 0.4),
    box(0.05, 0.04, 1.66, hx - 0.04, winY - 0.31, 0.4),
  ]
  for (let i = -3; i <= 3; i++) bars.push(box(0.02, 0.62, 0.02, hx - 0.045, winY, 0.4 + i * 0.22))
  add('window-bars', mergeGeometries(bars)!, rustIronMat)

  // --- 5. Battered Rock Jukebox, Guitar Amp Stack & Wall Cue Rack (-x wall) -----------------------------------
  const jx = -hx + 0.36
  add('jukebox-body', box(0.62, 1.48, 0.84, jx, fy + 0.74, -0.55), oldWoodMat)
  const jukeTex = jukeboxFrontTexture()
  add(
    'jukebox-front',
    new THREE.PlaneGeometry(0.78, 1.38).rotateY(Math.PI / 2).translate(jx + 0.315, fy + 0.74, -0.55),
    new THREE.MeshStandardMaterial({ name: 'jukebox', color: 0x261a12, map: jukeTex, emissive: 0xffffff, emissiveMap: jukeTex, emissiveIntensity: 0.95, roughness: 0.35 }),
    { cast: false, receive: false },
  )

  // stacked matte-black rock guitar amp cabinet next to the jukebox
  add(
    'guitar-amp',
    mergeGeometries([
      box(0.42, 0.78, 0.74, -hx + 0.28, fy + 0.39, 0.65),
      box(0.32, 0.28, 0.68, -hx + 0.26, fy + 0.92, 0.65),
    ])!,
    new THREE.MeshStandardMaterial({ name: 'tolex', color: 0x121110, roughness: 0.88 }),
  )
  add('amp-grille', box(0.02, 0.7, 0.66, -hx + 0.495, fy + 0.39, 0.65), new THREE.MeshStandardMaterial({ name: 'grille', color: 0x26211a, roughness: 0.95 }))

  // wall-mounted wooden cue rack with 4 crooked house cues
  const rackZ = 1.65
  const cues: THREE.BufferGeometry[] = [
    box(0.06, 0.05, 0.56, -hx + 0.04, fy + 0.42, rackZ),
    box(0.06, 0.05, 0.56, -hx + 0.04, fy + 1.56, rackZ),
  ]
  for (let i = 0; i < 4; i++) {
    cues.push(new THREE.CylinderGeometry(0.007, 0.015, 1.44, 6).translate(-hx + 0.055, fy + 1.14, rackZ - 0.18 + i * 0.12))
  }
  add('cue-rack', mergeGeometries(cues)!, scarredWoodMat)

  // --- 6. Cracked Vinyl Biker Booth, Scarred Pub Table, Beer Crates & Metal Oil Drum (+z wall) ----------------
  const boothW = Math.min(2.6, hx * 1.1)
  const bz = hz - 0.48
  add(
    'dive-booth',
    mergeGeometries([
      box(boothW, 0.44, 0.62, 0, fy + 0.22, bz),
      box(boothW, 0.64, 0.16, 0, fy + 0.72, hz - 0.11),
      box(0.16, 0.62, 0.66, -boothW / 2 - 0.08, fy + 0.48, bz),
      box(0.16, 0.62, 0.66, boothW / 2 + 0.08, fy + 0.48, bz),
    ])!,
    crackedVinylMat,
  )
  // scarred wooden pub table in front of the booth + a pint glass
  const tz = bz - 0.78
  add('dive-table-top', box(1.15, 0.045, 0.68, 0, fy + 0.73, tz), scarredWoodMat)
  add(
    'dive-table-legs',
    mergeGeometries([
      box(0.06, 0.72, 0.06, -0.46, fy + 0.36, tz - 0.24),
      box(0.06, 0.72, 0.06, 0.46, fy + 0.36, tz - 0.24),
      box(0.06, 0.72, 0.06, -0.46, fy + 0.36, tz + 0.24),
      box(0.06, 0.72, 0.06, 0.46, fy + 0.36, tz + 0.24),
    ])!,
    rustIronMat,
  )

  // rusted metal oil drum & stacked wooden beer crates in the dark corners
  add(
    'oil-drum',
    mergeGeometries([
      new THREE.CylinderGeometry(0.28, 0.28, 0.88, 16).translate(-hx + 0.48, fy + 0.44, hz - 0.5),
      new THREE.TorusGeometry(0.285, 0.014, 6, 18).rotateX(Math.PI / 2).translate(-hx + 0.48, fy + 0.3, hz - 0.5),
      new THREE.TorusGeometry(0.285, 0.014, 6, 18).rotateX(Math.PI / 2).translate(-hx + 0.48, fy + 0.6, hz - 0.5),
    ])!,
    new THREE.MeshStandardMaterial({ name: 'drum', color: 0x2b1914, metalness: 0.55, roughness: 0.72 }),
  )
  add(
    'beer-crates',
    mergeGeometries([
      box(0.42, 0.3, 0.32, hx - 0.46, fy + 0.15, hz - 0.44),
      box(0.42, 0.3, 0.32, hx - 0.44, fy + 0.45, hz - 0.46),
    ])!,
    oldWoodMat,
  )

  // --- 7. Dim, Smoky, Moody Dive-Bar Practical Lights (dark corners, warm tungsten pools) ---------------------
  const washTex = deps.wash()
  add(
    'wash-red',
    new THREE.PlaneGeometry(2.2, 1.4).translate(bx, fy + 2.35, wallZ + 0.025),
    new THREE.MeshBasicMaterial({ name: 'wash-red', color: NEON_RED.clone().multiplyScalar(0.22), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )
  add(
    'wash-juke',
    new THREE.PlaneGeometry(1.8, 1.8).rotateY(Math.PI / 2).translate(-hx + 0.025, fy + 1.15, -0.55),
    new THREE.MeshBasicMaterial({ name: 'wash-juke', color: AMBER.clone().multiplyScalar(0.2), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )

  if (q !== 'low') {
    const barLamp = new THREE.PointLight(AMBER, 1.9, 6.8, 2)
    barLamp.name = 'dive-light-bar'
    barLamp.position.set(0, fy + 2.05, wallZ + 1.2)
    g.add(barLamp)

    const neonRed = new THREE.PointLight(NEON_RED, 1.2, 5.5, 2)
    neonRed.name = 'dive-light-neon'
    neonRed.position.set(0, fy + 2.45, wallZ + 0.45)
    g.add(neonRed)

    const jukeLight = new THREE.PointLight(AMBER, 1.3, 5.5, 2)
    jukeLight.name = 'dive-light-juke'
    jukeLight.position.set(-hx + 0.95, fy + 1.25, -0.55)
    g.add(jukeLight)

    const windowBleed = new THREE.PointLight(SODIUM, 0.9, 5.0, 2)
    windowBleed.name = 'dive-light-window'
    windowBleed.position.set(hx - 0.5, fy + 2.3, 0.4)
    g.add(windowBleed)
  }

  return g
}
