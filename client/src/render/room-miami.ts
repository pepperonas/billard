import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { metreUV, ROOM_GAP, type RoomDeps } from './room.ts'
import { tableDims } from './table-geom.ts'

/**
 * GTA 6 / Miami Vice VIP Nightclub:
 * - Glossy midnight terrazzo floor with an Art Deco brass geometric frame around the table
 * - Panoramic Ocean Drive / Vice City twilight skyline window (+x wall) with neon towers & ocean reflections
 * - Fluted brass-and-obsidian VIP bar (-z wall) with 1024×512 synthwave sunset & palm backdrop, cocktail glasses & neon shelves
 * - Raised DJ booth (-x wall) with twin turntables, PA speaker stacks, and a glowing neon equalizer wall
 * - U-shaped velvet VIP lounge (+z wall) with cocktail table, neon drinks, and Art Deco sunburst neon sculpture
 * - Stepped coffered ceiling with pink/cyan neon coves, mirror disco ball, and illuminated corner palms.
 */

const ROOM_H = 3.4
const PINK = new THREE.Color(0xff2a85)
const CYAN = new THREE.Color(0x00f0ff)
const VIOLET = new THREE.Color(0x9b30ff)
const SUNSET = new THREE.Color(0xff6b35)
const GOLD = new THREE.Color(0xf0c27a)
const SHELVES = [1.2, 1.56, 1.92, 2.26]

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

/** Glossy midnight terrazzo with Art Deco brass diamond tile inlay. */
export function miamiFloorTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(305)
  g.fillStyle = '#140f24'
  g.fillRect(0, 0, 512, 512)
  const flecks = ['#1f1738', '#271c44', '#16263a', '#351f4a', '#2c2246', '#3d2f56']
  for (let i = 0; i < 1200; i++) {
    g.fillStyle = flecks[Math.floor(r() * flecks.length)]!
    const x = r() * 512
    const y = r() * 512
    const s = 1.5 + r() * 4.5
    g.fillRect(x, y, s, s)
  }
  // Art Deco tile grid + subtle gold diamond accents at intersections
  g.strokeStyle = 'rgba(240, 194, 122, 0.11)'
  g.lineWidth = 2
  for (let p = 0; p < 512; p += 128) {
    g.beginPath()
    g.moveTo(p, 0)
    g.lineTo(p, 512)
    g.stroke()
    g.beginPath()
    g.moveTo(0, p)
    g.lineTo(512, p)
    g.stroke()
  }
  g.fillStyle = 'rgba(240, 194, 122, 0.18)'
  for (let y = 0; y <= 512; y += 128) {
    for (let x = 0; x <= 512; x += 128) {
      g.beginPath()
      g.moveTo(x, y - 6)
      g.lineTo(x + 6, y)
      g.lineTo(x, y + 6)
      g.lineTo(x - 6, y)
      g.closePath()
      g.fill()
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(4, 4)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** High-res Miami Vice synthwave sunset, Art Deco sunburst, neon grid & palm backdrop behind the VIP bar. */
export function miamiBackdropTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 512)
  const sky = g.createLinearGradient(0, 0, 0, 512)
  sky.addColorStop(0, '#120526')
  sky.addColorStop(0.28, '#4e0a63')
  sky.addColorStop(0.58, '#ff2a85')
  sky.addColorStop(0.8, '#ff6b35')
  sky.addColorStop(1, '#ffc857')
  g.fillStyle = sky
  g.fillRect(0, 0, 1024, 512)

  // subtle Art Deco geometric sunburst rays behind the sun
  g.save()
  g.translate(512, 290)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    g.fillStyle = i % 2 === 0 ? 'rgba(255, 220, 140, 0.06)' : 'rgba(0, 240, 255, 0.04)'
    g.beginPath()
    g.moveTo(0, 0)
    g.arc(0, 0, 560, a, a + Math.PI / 16)
    g.closePath()
    g.fill()
  }
  g.restore()

  // stars in upper twilight sky
  const r = rand(808)
  g.fillStyle = 'rgba(255, 245, 255, 0.7)'
  for (let i = 0; i < 60; i++) {
    const x = r() * 1024
    const y = r() * 160
    const s = 1 + r() * 2
    g.fillRect(x, y, s, s)
  }

  // synthwave sliced sun disc
  const cx = 512
  const cy = 285
  const rad = 148
  g.save()
  g.beginPath()
  g.arc(cx, cy, rad, 0, Math.PI * 2)
  g.clip()
  const sun = g.createLinearGradient(cx, cy - rad, cx, cy + rad)
  sun.addColorStop(0, '#fff6c2')
  sun.addColorStop(0.42, '#ff9e2c')
  sun.addColorStop(1, '#ff2a85')
  g.fillStyle = sun
  g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2)
  g.fillStyle = '#36084e'
  for (let i = 0; i < 7; i++) {
    const sy = cy + 12 + i * 20
    g.fillRect(cx - rad, sy, rad * 2, 3.5 + i * 1.5)
  }
  g.restore()

  // neon cyan ocean horizon + perspective synthwave grid
  const hor = g.createLinearGradient(0, 390, 0, 512)
  hor.addColorStop(0, 'rgba(0, 240, 255, 0.92)')
  hor.addColorStop(0.14, 'rgba(16, 7, 38, 0.94)')
  hor.addColorStop(1, 'rgba(8, 5, 22, 0.98)')
  g.fillStyle = hor
  g.fillRect(0, 390, 1024, 122)

  g.strokeStyle = 'rgba(0, 240, 255, 0.55)'
  g.lineWidth = 2
  for (let y = 402; y < 512; y += 18) {
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(1024, y)
    g.stroke()
  }
  for (let i = -9; i <= 9; i++) {
    g.beginPath()
    g.moveTo(512 + i * 32, 394)
    g.lineTo(512 + i * 115, 512)
    g.stroke()
  }

  // twin palm silhouettes framing left & right
  const drawPalm = (baseX: number, lean: number, scale = 1) => {
    g.save()
    g.strokeStyle = '#0c0516'
    g.fillStyle = '#0c0516'
    g.lineWidth = 16 * scale
    g.lineCap = 'round'
    const topX = baseX + lean * 86 * scale
    const topY = 512 - 395 * scale
    g.beginPath()
    g.moveTo(baseX, 512)
    g.quadraticCurveTo(baseX + lean * 24 * scale, 512 - 210 * scale, topX, topY)
    g.stroke()
    const angles = [-2.55, -2.05, -1.5, -0.8, -0.25, 0.3, 0.85]
    for (const a of angles) {
      const fx = topX + Math.cos(a) * 136 * scale
      const fy = topY + Math.sin(a) * 82 * scale + 36 * scale
      g.beginPath()
      g.moveTo(topX, topY)
      g.quadraticCurveTo((topX + fx) / 2, topY + Math.sin(a) * 32 * scale - 20 * scale, fx, fy)
      g.quadraticCurveTo((topX + fx) / 2, topY + Math.sin(a) * 40 * scale + 8 * scale, topX, topY)
      g.fill()
    }
    g.restore()
  }
  drawPalm(96, 1, 1)
  drawPalm(180, 0.6, 0.72)
  drawPalm(928, -1, 1)
  drawPalm(844, -0.6, 0.72)

  // soft neon shelf light lines
  for (const y of [350, 236, 124]) {
    const lg = g.createLinearGradient(0, y - 8, 0, y + 8)
    lg.addColorStop(0, 'rgba(0, 240, 255, 0)')
    lg.addColorStop(0.5, 'rgba(0, 240, 255, 0.5)')
    lg.addColorStop(1, 'rgba(0, 240, 255, 0)')
    g.fillStyle = lg
    g.fillRect(0, y - 8, 1024, 16)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Panoramic Vice City / Ocean Drive skyline at night with neon towers, hotel windows & ocean bay reflections. */
export function miamiSkylineTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 512)
  const r = rand(606)
  // twilight Miami sky
  const sky = g.createLinearGradient(0, 0, 0, 340)
  sky.addColorStop(0, '#090418')
  sky.addColorStop(0.45, '#250b42')
  sky.addColorStop(0.78, '#7a165e')
  sky.addColorStop(1, '#d9486b')
  g.fillStyle = sky
  g.fillRect(0, 0, 1024, 340)

  // twilight stars
  g.fillStyle = 'rgba(255, 255, 255, 0.65)'
  for (let i = 0; i < 70; i++) g.fillRect(r() * 1024, r() * 170, 1.5, 1.5)

  // distant Vice City skyline silhouettes + glowing windows + neon crowns
  const neonCols = ['#ff2a85', '#00f0ff', '#ff9e2c', '#b64eff']
  let x = 10
  while (x < 1010) {
    const w = 34 + Math.floor(r() * 54)
    const h = 85 + Math.floor(r() * 175)
    const y = 340 - h
    g.fillStyle = '#0d071b'
    g.fillRect(x, y, w, h)
    // neon rooftop crown strip
    const nc = neonCols[Math.floor(r() * neonCols.length)]!
    g.fillStyle = nc
    g.fillRect(x + 2, y + 3, w - 4, 3)
    if (r() > 0.55) {
      // Art Deco spire
      g.fillStyle = '#0d071b'
      g.fillRect(x + w * 0.42, y - 24, w * 0.16, 24)
      g.fillStyle = nc
      g.fillRect(x + w * 0.48, y - 34, 3, 12)
    }
    // lit windows
    for (let wy = y + 14; wy < 332; wy += 12) {
      for (let wx = x + 6; wx < x + w - 8; wx += 9) {
        if (r() > 0.48) {
          g.fillStyle = r() > 0.8 ? nc : r() > 0.4 ? 'rgba(255, 232, 180, 0.72)' : 'rgba(160, 235, 255, 0.55)'
          g.fillRect(wx, wy, 4, 6)
        }
      }
    }
    x += w + 4 + Math.floor(r() * 14)
  }

  // ocean bay water with shimmering neon reflections
  const water = g.createLinearGradient(0, 340, 0, 512)
  water.addColorStop(0, '#180c30')
  water.addColorStop(0.5, '#0d0920')
  water.addColorStop(1, '#070512')
  g.fillStyle = water
  g.fillRect(0, 340, 1024, 172)

  for (let i = 0; i < 190; i++) {
    const rx = r() * 1024
    const ry = 344 + r() * 160
    const rw = 10 + r() * 38
    g.fillStyle = neonCols[Math.floor(r() * neonCols.length)]!
    g.globalAlpha = 0.14 + r() * 0.25
    g.fillRect(rx, ry, rw, 2.5)
  }
  g.globalAlpha = 1

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Glowing neon equalizer bars texture behind the DJ booth. */
export function miamiEqTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 256)
  const r = rand(909)
  g.fillStyle = '#090414'
  g.fillRect(0, 0, 512, 256)
  const cols = 20
  const colW = 512 / cols
  for (let i = 0; i < cols; i++) {
    const level = 4 + Math.floor((Math.sin(i * 0.45) * 0.5 + 0.5) * 8 + r() * 4)
    for (let s = 0; s < 14; s++) {
      const y = 242 - s * 16
      const on = s < level
      if (!on) {
        g.fillStyle = 'rgba(255, 255, 255, 0.04)'
      } else if (s < 6) {
        g.fillStyle = '#00f0ff'
      } else if (s < 10) {
        g.fillStyle = '#ff2a85'
      } else {
        g.fillStyle = '#ffba49'
      }
      g.fillRect(i * colW + 4, y - 10, colW - 8, 10)
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Lush multi-tiered indoor Art Deco palm planter. */
function palmPlanterGeos(x: number, fy: number, z: number): { pot: THREE.BufferGeometry[]; rim: THREE.BufferGeometry[]; fronds: THREE.BufferGeometry[] } {
  const pot: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.25, 0.17, 0.58, 14).translate(x, fy + 0.29, z),
    new THREE.CylinderGeometry(0.03, 0.045, 0.48, 6).translate(x, fy + 0.78, z),
  ]
  const rim: THREE.BufferGeometry[] = [
    new THREE.TorusGeometry(0.25, 0.016, 6, 18).rotateX(Math.PI / 2).translate(x, fy + 0.58, z),
    new THREE.TorusGeometry(0.21, 0.012, 6, 18).rotateX(Math.PI / 2).translate(x, fy + 0.32, z),
  ]
  const fronds: THREE.BufferGeometry[] = []
  // lower + upper frond tiers for lush silhouette
  for (let tier = 0; tier < 2; tier++) {
    const count = tier === 0 ? 7 : 6
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + tier * 0.45
      const tilt = tier === 0 ? 0.72 + (i % 2) * 0.15 : 0.42 + (i % 2) * 0.12
      const len = tier === 0 ? 0.78 : 0.62
      const leaf = new THREE.ConeGeometry(0.11, len, 4, 1)
        .scale(1, 1, 0.16)
        .translate(0, len * 0.5, 0)
        .rotateX(tilt)
        .rotateY(a)
        .translate(x, fy + (tier === 0 ? 0.78 : 0.98), z)
      fronds.push(leaf)
    }
  }
  return { pot, rim, fronds }
}

/** Martini / cocktail glass geometry at (x, y, z). */
function cocktailGlassGeo(x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    [
      [0, 0],
      [0.036, 0],
      [0.036, 0.005],
      [0.006, 0.012],
      [0.005, 0.085],
      [0.048, 0.135],
      [0.044, 0.138],
      [0, 0.092],
    ].map(([rx, ry]) => new THREE.Vector2(rx, ry)),
    10,
  ).translate(x, y, z)
}

export function buildMiamiRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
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

  const brassMat = new THREE.MeshStandardMaterial({ name: 'miami-brass', color: 0xd9a85b, metalness: 0.88, roughness: 0.22 })
  const chromeMat = new THREE.MeshStandardMaterial({ name: 'miami-chrome', color: 0x9aa4c2, metalness: 0.92, roughness: 0.16 })
  const pinkNeonMat = new THREE.MeshStandardMaterial({ name: 'neon-pink', color: 0x000000, emissive: PINK, emissiveIntensity: 4.8 })
  const cyanNeonMat = new THREE.MeshStandardMaterial({ name: 'neon-cyan', color: 0x000000, emissive: CYAN, emissiveIntensity: 4.2 })

  // --- 1. Glossy midnight terrazzo floor + Art Deco brass border framing the table ----------------------------
  const floorMap = miamiFloorTexture()
  add(
    'floor',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0),
    new THREE.MeshPhysicalMaterial({
      name: 'miami-floor',
      color: 0xffffff,
      map: floorMap,
      roughness: 0.2,
      metalness: 0.14,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    }),
    { cast: false, receive: false },
  )
  const d = tableDims(t)
  const fw = t.length + 2 * d.rail + 1.1
  const fd = t.width + 2 * d.rail + 1.1
  const floorInlay = mergeGeometries([
    box(fw, 0.004, 0.035, 0, fy + 0.002, -fd / 2),
    box(fw, 0.004, 0.035, 0, fy + 0.002, fd / 2),
    box(0.035, 0.004, fd, -fw / 2, fy + 0.002, 0),
    box(0.035, 0.004, fd, fw / 2, fy + 0.002, 0),
  ])!
  add('floor-inlay', floorInlay, brassMat, { cast: false, receive: false })
  add(
    'floor-shadow',
    new THREE.PlaneGeometry(t.length + 2 * d.rail + 0.9, t.width + 2 * d.rail + 0.7).rotateX(-Math.PI / 2).translate(0, fy + 0.003, 0),
    new THREE.MeshBasicMaterial({
      name: 'floor-shadow',
      color: 0x05020d,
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

  // --- 2. Deep midnight walls, coffered Art Deco ceiling & pilasters ------------------------------------------
  const yc = fy + ROOM_H / 2
  const wallGeo = mergeGeometries([
    new THREE.PlaneGeometry(2 * hx, ROOM_H).translate(0, yc, -hz),
    new THREE.PlaneGeometry(2 * hx, ROOM_H).rotateY(Math.PI).translate(0, yc, hz),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(Math.PI / 2).translate(-hx, yc, 0),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(-Math.PI / 2).translate(hx, yc, 0),
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, fy + ROOM_H, 0),
  ])!
  add('walls', wallGeo, new THREE.MeshStandardMaterial({ name: 'miami-wall', color: 0x120b21, roughness: 0.82 }))

  // glossy lower panelling + brass cap strip
  const ph = 1.0
  const pd = 0.035
  const panel = mergeGeometries([
    box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
    box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
    box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
    box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
  ])!
  add('panelling', panel, new THREE.MeshPhysicalMaterial({ name: 'miami-panel', color: 0x1a102e, roughness: 0.25, metalness: 0.22, clearcoat: 0.8 }))

  // coffered ceiling beams + Art Deco pilasters
  const beams: THREE.BufferGeometry[] = [
    box(2 * hx, 0.14, 0.22, 0, fy + ROOM_H - 0.07, -hz + 0.11),
    box(2 * hx, 0.14, 0.22, 0, fy + ROOM_H - 0.07, hz - 0.11),
    box(0.22, 0.14, 2 * hz, -hx + 0.11, fy + ROOM_H - 0.07, 0),
    box(0.22, 0.14, 2 * hz, hx - 0.11, fy + ROOM_H - 0.07, 0),
    box(2 * hx, 0.1, 0.16, 0, fy + ROOM_H - 0.05, -hz * 0.45),
    box(2 * hx, 0.1, 0.16, 0, fy + ROOM_H - 0.05, hz * 0.45),
  ]
  for (let x = -hx + 1.2; x <= hx - 1.2; x += 1.8) beams.push(box(0.11, ROOM_H, 0.07, x, yc, hz - 0.035))
  for (const sx of [-1, 1]) {
    for (const z of [-hz + 0.9, hz - 0.9]) beams.push(box(0.08, ROOM_H, 0.12, sx * (hx - 0.04), yc, z))
  }
  add('architecture', mergeGeometries(beams)!, new THREE.MeshStandardMaterial({ name: 'miami-beam', color: 0x1d1430, metalness: 0.4, roughness: 0.42 }))

  // --- 3. Glowing neon ceiling coves & wall dado trim ---------------------------------------------------------
  const cy = fy + ROOM_H - 0.15
  const pinkCove = mergeGeometries([
    box(2 * hx - 0.44, 0.022, 0.022, 0, cy, -hz + 0.22),
    box(2 * hx - 0.44, 0.022, 0.022, 0, cy, hz - 0.22),
    box(0.022, 0.022, 2 * hz - 0.44, -hx + 0.22, cy, 0),
    box(0.022, 0.022, 2 * hz - 0.44, hx - 0.22, cy, 0),
  ])!
  add('neon-cove-pink', pinkCove, pinkNeonMat, { cast: false, receive: false })

  const cyanTrim = mergeGeometries([
    box(0.015, 0.015, 2 * hz - 0.3, -hx + 0.045, fy + ph + 0.01, 0),
    box(0.015, 0.015, 2 * hz - 0.3, hx - 0.045, fy + ph + 0.01, 0),
    box(2 * hx - 0.3, 0.015, 0.015, 0, fy + ph + 0.01, hz - 0.045),
    box(2 * hx - 1.4, 0.018, 0.018, 0, fy + ROOM_H - 0.11, -hz * 0.45),
    box(2 * hx - 1.4, 0.018, 0.018, 0, fy + ROOM_H - 0.11, hz * 0.45),
  ])!
  add('neon-trim-cyan', cyanTrim, cyanNeonMat, { cast: false, receive: false })

  // Mirror Disco Ball hanging near the DJ side of the ceiling
  add(
    'disco-ball',
    new THREE.IcosahedronGeometry(0.18, 1).translate(-hx * 0.52, fy + ROOM_H - 0.48, -hz * 0.2),
    new THREE.MeshPhysicalMaterial({ name: 'disco', color: 0xe6ecff, metalness: 1.0, roughness: 0.08, clearcoat: 1, flatShading: true }),
    { cast: false, receive: false },
  )
  add(
    'disco-rod',
    new THREE.CylinderGeometry(0.005, 0.005, 0.3, 6).translate(-hx * 0.52, fy + ROOM_H - 0.15, -hz * 0.2),
    chromeMat,
    { cast: false, receive: false },
  )

  // --- 4. Panoramic Ocean Drive / Vice City Skyline Window (+x wall) ------------------------------------------
  const winW = Math.min(4.6, 2 * hz - 2.0)
  const winH = 1.95
  const winY = fy + 1.05 + winH / 2
  add(
    'miami-skyline',
    new THREE.PlaneGeometry(winW, winH).rotateY(-Math.PI / 2).translate(hx - 0.045, winY, 0),
    new THREE.MeshStandardMaterial({
      name: 'miami-skyline',
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: miamiSkylineTexture(),
      emissiveIntensity: 1.25,
      roughness: 0.2,
    }),
    { cast: false, receive: false },
  )
  // Art Deco brass window mullions & frame
  const mullionGeos: THREE.BufferGeometry[] = [
    box(0.06, 0.06, winW + 0.1, hx - 0.05, winY + winH / 2, 0),
    box(0.06, 0.06, winW + 0.1, hx - 0.05, winY - winH / 2, 0),
    box(0.06, winH + 0.06, 0.06, hx - 0.05, winY, -winW / 2),
    box(0.06, winH + 0.06, 0.06, hx - 0.05, winY, winW / 2),
    box(0.04, winH, 0.04, hx - 0.055, winY, -winW * 0.25),
    box(0.04, winH, 0.04, hx - 0.055, winY, 0),
    box(0.04, winH, 0.04, hx - 0.055, winY, winW * 0.25),
    box(0.04, 0.035, winW, hx - 0.055, winY + winH * 0.22, 0),
  ]
  add('skyline-frame', mergeGeometries(mullionGeos)!, brassMat)

  // --- 5. Raised DJ Booth, Twin Turntables, PA Speakers & Neon Equalizer Wall (-x wall) -----------------------
  const djX = -hx + 0.56
  const djW = 2.0
  const djBody = mergeGeometries([
    box(0.66, 1.06, djW, djX, fy + 0.53, 0),
    box(0.76, 0.05, djW + 0.1, djX + 0.03, fy + 1.08, 0),
    // twin PA speaker cabinets flanking DJ booth
    box(0.46, 1.45, 0.52, -hx + 0.3, fy + 0.725, -djW / 2 - 0.44),
    box(0.46, 1.45, 0.52, -hx + 0.3, fy + 0.725, djW / 2 + 0.44),
  ])!
  add('dj-booth', djBody, new THREE.MeshPhysicalMaterial({ name: 'dj-obsidian', color: 0x0e0a18, roughness: 0.18, metalness: 0.28, clearcoat: 0.9 }))

  // twin turntables + mixer + speaker woofer rings
  const djChrome: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.16, 0.16, 0.025, 18).translate(djX + 0.04, fy + 1.12, -0.45),
    new THREE.CylinderGeometry(0.16, 0.16, 0.025, 18).translate(djX + 0.04, fy + 1.12, 0.45),
    box(0.32, 0.03, 0.36, djX + 0.04, fy + 1.12, 0),
  ]
  for (const sz of [-djW / 2 - 0.44, djW / 2 + 0.44]) {
    djChrome.push(
      new THREE.TorusGeometry(0.16, 0.014, 8, 20).rotateY(Math.PI / 2).translate(-hx + 0.535, fy + 0.45, sz),
      new THREE.TorusGeometry(0.16, 0.014, 8, 20).rotateY(Math.PI / 2).translate(-hx + 0.535, fy + 0.95, sz),
    )
  }
  add('dj-chrome', mergeGeometries(djChrome)!, chromeMat)

  // glowing turntable LED rings & DJ booth neon front accent
  const djNeonPink = mergeGeometries([
    new THREE.TorusGeometry(0.17, 0.008, 6, 20).rotateX(Math.PI / 2).translate(djX + 0.04, fy + 1.115, -0.45),
    box(0.016, 0.016, djW + 0.04, djX + 0.36, fy + 1.03, 0),
  ])!
  add('dj-neon-pink', djNeonPink, pinkNeonMat, { cast: false, receive: false })
  const djNeonCyan = mergeGeometries([
    new THREE.TorusGeometry(0.17, 0.008, 6, 20).rotateX(Math.PI / 2).translate(djX + 0.04, fy + 1.115, 0.45),
    box(0.016, 0.016, djW - 0.1, djX + 0.35, fy + 0.06, 0),
  ])!
  add('dj-neon-cyan', djNeonCyan, cyanNeonMat, { cast: false, receive: false })

  // Glowing neon equalizer wall behind the DJ booth
  const eqW = 2.6
  const eqH = 1.4
  const eqY = fy + 1.28 + eqH / 2
  add(
    'dj-eq-wall',
    new THREE.PlaneGeometry(eqW, eqH).rotateY(Math.PI / 2).translate(-hx + 0.045, eqY, 0),
    new THREE.MeshStandardMaterial({
      name: 'miami-eq',
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: miamiEqTexture(),
      emissiveIntensity: 1.55,
      roughness: 0.25,
    }),
    { cast: false, receive: false },
  )
  const eqFrame = mergeGeometries([
    box(0.022, 0.022, eqW + 0.06, -hx + 0.055, eqY + eqH / 2, 0),
    box(0.022, 0.022, eqW + 0.06, -hx + 0.055, eqY - eqH / 2, 0),
    box(0.022, eqH + 0.04, 0.022, -hx + 0.055, eqY, -eqW / 2),
    box(0.022, eqH + 0.04, 0.022, -hx + 0.055, eqY, eqW / 2),
  ])!
  add('dj-eq-frame', eqFrame, cyanNeonMat, { cast: false, receive: false })

  // --- 6. Fluted Brass & Obsidian VIP Bar (-z wall) with Sunset Backdrop & Cocktails --------------------------
  const barLen = Math.min(4.2, 2 * hx - 1.4)
  const bx = 0
  const wallZ = -hz
  const cz = wallZ + 1.32
  const counterH = 1.08
  const counter = mergeGeometries([
    box(barLen, counterH - 0.05, 0.56, bx, fy + (counterH - 0.05) / 2, cz),
    box(barLen + 0.16, 0.05, 0.72, bx, fy + counterH - 0.025, cz + 0.03),
  ])!
  add('bar-counter', counter, new THREE.MeshPhysicalMaterial({ name: 'miami-bar', color: 0x0f0a19, roughness: 0.12, metalness: 0.32, clearcoat: 1.0, clearcoatRoughness: 0.07 }))

  // fluted vertical brass ribs along the bar front + brass foot rail
  const barRibs: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.018, 0.018, barLen, 10).rotateZ(Math.PI / 2).translate(bx, fy + 0.22, cz + 0.34),
  ]
  const ribCount = q === 'low' ? 14 : 26
  for (let i = 0; i < ribCount; i++) {
    const rx = bx - (barLen - 0.16) / 2 + ((barLen - 0.16) * i) / (ribCount - 1)
    barRibs.push(new THREE.CylinderGeometry(0.012, 0.012, counterH - 0.16, 6).translate(rx, fy + (counterH - 0.06) / 2, cz + 0.285))
  }
  add('bar-brass', mergeGeometries(barRibs)!, brassMat)

  add('bar-glow-pink', box(barLen + 0.08, 0.016, 0.016, bx, fy + counterH - 0.06, cz + 0.39), pinkNeonMat, { cast: false, receive: false })
  add('bar-glow-cyan', box(barLen - 0.08, 0.014, 0.014, bx, fy + 0.04, cz + 0.3), cyanNeonMat, { cast: false, receive: false })

  // cocktail glasses on the bar counter
  const barGlasses: THREE.BufferGeometry[] = [
    cocktailGlassGeo(bx - 1.1, fy + counterH, cz + 0.12),
    cocktailGlassGeo(bx - 0.92, fy + counterH, cz + 0.18),
    cocktailGlassGeo(bx + 0.85, fy + counterH, cz + 0.14),
    cocktailGlassGeo(bx + 1.08, fy + counterH, cz + 0.1),
  ]
  add('bar-cocktails', mergeGeometries(barGlasses)!, new THREE.MeshPhysicalMaterial({ name: 'cocktail', color: 0xff80c0, roughness: 0.05, metalness: 0.05, clearcoat: 1, emissive: PINK, emissiveIntensity: 0.35 }))

  // 1024×512 Sunset & Palm backdrop behind the bar
  const panelH = 1.8
  add(
    'miami-backdrop',
    new THREE.PlaneGeometry(barLen + 0.4, panelH).translate(bx, fy + 1.05 + panelH / 2, wallZ + 0.04),
    new THREE.MeshStandardMaterial({
      name: 'miami-backdrop',
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: miamiBackdropTexture(),
      emissiveIntensity: 1.45,
      roughness: 0.3,
    }),
    { cast: false, receive: false },
  )
  const bfw = barLen + 0.46
  const bfh = panelH + 0.06
  const bfyc = fy + 1.05 + panelH / 2
  const frameGeo = mergeGeometries([
    box(bfw, 0.024, 0.024, bx, bfyc + bfh / 2, wallZ + 0.055),
    box(bfw, 0.024, 0.024, bx, bfyc - bfh / 2, wallZ + 0.055),
    box(0.024, bfh, 0.024, bx - bfw / 2, bfyc, wallZ + 0.055),
    box(0.024, bfh, 0.024, bx + bfw / 2, bfyc, wallZ + 0.055),
  ])!
  add('backdrop-frame', frameGeo, pinkNeonMat, { cast: false, receive: false })

  // glass shelves + neon-tinted liquor bottles
  const shelves = mergeGeometries(SHELVES.map((h) => box(barLen - 0.1, 0.02, 0.24, bx, fy + h, wallZ + 0.16)))!
  add('bar-shelves', shelves, new THREE.MeshPhysicalMaterial({ name: 'glass-shelf', color: 0x120d22, roughness: 0.1, metalness: 0.3, clearcoat: 1 }))
  const r = rand(305)
  const perShelf = q === 'low' ? 10 : 18
  const bottleGeo = new THREE.LatheGeometry(
    [[0, 0], [1, 0], [1, 0.6], [0.8, 0.7], [0.32, 0.8], [0.3, 0.97], [0.36, 1], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)),
    q === 'low' ? 6 : 10,
  )
  const bottles = new THREE.InstancedMesh(
    bottleGeo,
    new THREE.MeshPhysicalMaterial({ name: 'miami-bottle', color: 0xffffff, roughness: 0.06, metalness: 0.1, clearcoat: 1, emissive: VIOLET, emissiveIntensity: 0.22 }),
    3 * perShelf,
  )
  bottles.name = 'bar-bottles'
  const mtx = new THREE.Matrix4()
  const glass = [0xff4da6, 0x00e5ff, 0x9b30ff, 0xff8c42, 0x38bdf8, 0xf43f5e]
  let n = 0
  for (const h of SHELVES.slice(0, 3)) {
    for (let i = 0; i < perShelf; i++) {
      const x = bx - (barLen - 0.35) / 2 + ((barLen - 0.35) * (i + 0.2 + r() * 0.6)) / perShelf
      const tall = 0.24 + r() * 0.1
      const rad = 0.03 + r() * 0.012
      mtx.makeScale(rad, tall, rad).setPosition(x, fy + h + 0.01, wallZ + 0.14 + r() * 0.06)
      bottles.setMatrixAt(n, mtx)
      bottles.setColorAt(n, new THREE.Color(glass[Math.floor(r() * glass.length)]!))
      n++
    }
  }
  bottles.castShadow = false
  g.add(bottles)

  // Glowing cyan/pink neon pendant cylinders over the bar
  const pendants = 5
  const tubesPink: THREE.BufferGeometry[] = []
  const tubesCyan: THREE.BufferGeometry[] = []
  const cords: THREE.BufferGeometry[] = []
  for (let i = 0; i < pendants; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / pendants
    const y = fy + 2.28
    const tube = new THREE.CylinderGeometry(0.02, 0.02, 0.3, 10).translate(x, y, cz)
    if (i % 2 === 0) tubesCyan.push(tube)
    else tubesPink.push(tube)
    cords.push(new THREE.CylinderGeometry(0.003, 0.003, ROOM_H - 2.42, 4).translate(x, y + 0.15 + (ROOM_H - 2.43) / 2, cz))
  }
  add('bar-pendants-cyan', mergeGeometries(tubesCyan)!, new THREE.MeshStandardMaterial({ name: 'pendant-cyan', color: 0x000000, emissive: CYAN, emissiveIntensity: 8.5 }), { cast: false, receive: false })
  add('bar-pendants-pink', mergeGeometries(tubesPink)!, new THREE.MeshStandardMaterial({ name: 'pendant-pink', color: 0x000000, emissive: PINK, emissiveIntensity: 8.5 }), { cast: false, receive: false })
  add('bar-cords', mergeGeometries(cords)!, new THREE.MeshStandardMaterial({ name: 'cord', color: 0x111118, roughness: 0.7 }), { cast: false, receive: false })

  // Chrome & magenta-velvet VIP bar stools with curved backrests
  const stoolBases: THREE.BufferGeometry[] = []
  const stoolSeats: THREE.BufferGeometry[] = []
  for (let i = 0; i < 5; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 5
    const z = cz + 0.72
    stoolSeats.push(
      new THREE.CylinderGeometry(0.19, 0.17, 0.07, 16).translate(x, fy + 0.77, z),
      new THREE.CylinderGeometry(0.19, 0.19, 0.16, 14, 1, true, -Math.PI * 0.35, Math.PI * 0.7).translate(x, fy + 0.94, z),
    )
    stoolBases.push(
      new THREE.CylinderGeometry(0.024, 0.028, 0.73, 8).translate(x, fy + 0.365, z),
      new THREE.CylinderGeometry(0.2, 0.22, 0.03, 16).translate(x, fy + 0.015, z),
      new THREE.TorusGeometry(0.15, 0.009, 6, 20).rotateX(Math.PI / 2).translate(x, fy + 0.3, z),
    )
  }
  add('bar-stool-bases', mergeGeometries(stoolBases)!, chromeMat)
  add('bar-stool-seats', mergeGeometries(stoolSeats)!, new THREE.MeshStandardMaterial({ name: 'velvet-seat', color: 0x62154e, roughness: 0.7, side: THREE.DoubleSide }))

  // --- 7. U-shaped VIP Velvet Lounge Booth, Cocktail Table & Neon Sunburst (+z wall) --------------------------
  const boothW = Math.min(3.0, hx * 1.25)
  const bz = hz - 0.5
  const boothVelvet = mergeGeometries([
    box(boothW, 0.44, 0.66, 0, fy + 0.22, bz),
    box(boothW, 0.62, 0.18, 0, fy + 0.72, hz - 0.12),
    box(0.55, 0.44, 1.05, -boothW / 2 - 0.24, fy + 0.22, bz - 0.18),
    box(0.55, 0.44, 1.05, boothW / 2 + 0.24, fy + 0.22, bz - 0.18),
    box(0.16, 0.62, 1.08, -boothW / 2 - 0.48, fy + 0.56, bz - 0.18),
    box(0.16, 0.62, 1.08, boothW / 2 + 0.48, fy + 0.56, bz - 0.18),
  ])!
  add('vip-booth', boothVelvet, new THREE.MeshStandardMaterial({ name: 'vip-velvet', color: 0x4b1252, roughness: 0.76 }))

  // teal & hot-pink throw pillows on the VIP sofa
  const pillows = mergeGeometries([
    box(0.32, 0.28, 0.12, -boothW * 0.32, fy + 0.58, bz + 0.16),
    box(0.32, 0.28, 0.12, boothW * 0.32, fy + 0.58, bz + 0.16),
  ])!
  add('vip-pillows', pillows, new THREE.MeshStandardMaterial({ name: 'teal-pillow', color: 0x0d7a8a, roughness: 0.72 }))

  // VIP cocktail table in front of the booth + glowing cyan rim + cocktail glasses
  const tz = bz - 0.82
  add(
    'vip-table',
    mergeGeometries([
      new THREE.CylinderGeometry(0.46, 0.46, 0.04, 24).translate(0, fy + 0.48, tz),
      new THREE.CylinderGeometry(0.06, 0.18, 0.46, 14).translate(0, fy + 0.23, tz),
    ])!,
    new THREE.MeshPhysicalMaterial({ name: 'vip-table', color: 0x100b1a, roughness: 0.1, metalness: 0.35, clearcoat: 1 }),
  )
  add('vip-table-neon', new THREE.TorusGeometry(0.465, 0.01, 6, 28).rotateX(Math.PI / 2).translate(0, fy + 0.48, tz), cyanNeonMat, { cast: false, receive: false })
  add(
    'vip-table-glasses',
    mergeGeometries([
      cocktailGlassGeo(-0.16, fy + 0.5, tz + 0.06),
      cocktailGlassGeo(0.14, fy + 0.5, tz - 0.08),
      new THREE.CylinderGeometry(0.09, 0.07, 0.18, 14).translate(0, fy + 0.59, tz), // champagne bucket
    ])!,
    chromeMat,
  )

  // Glowing Art Deco Neon Sunburst sculpture above the VIP booth (+z wall)
  const sunZ = hz - 0.055
  const sunY = fy + 2.05
  const sunPink: THREE.BufferGeometry[] = [
    new THREE.TorusGeometry(0.42, 0.014, 8, 28, Math.PI).translate(0, sunY, sunZ),
    new THREE.TorusGeometry(0.72, 0.014, 8, 32, Math.PI).translate(0, sunY, sunZ),
  ]
  const sunCyan: THREE.BufferGeometry[] = [
    box(1.7, 0.016, 0.016, 0, sunY, sunZ),
    new THREE.TorusGeometry(0.57, 0.012, 8, 28, Math.PI).translate(0, sunY, sunZ),
  ]
  for (let i = 1; i <= 5; i++) {
    const a = (i / 6) * Math.PI
    const len = 0.48
    const ray = new THREE.CylinderGeometry(0.01, 0.01, len, 6)
      .translate(0, len / 2 + 0.22, 0)
      .rotateZ(a - Math.PI / 2)
      .translate(0, sunY, sunZ)
    ;(i % 2 === 0 ? sunPink : sunCyan).push(ray)
  }
  add('vip-sun-pink', mergeGeometries(sunPink)!, pinkNeonMat, { cast: false, receive: false })
  add('vip-sun-cyan', mergeGeometries(sunCyan)!, cyanNeonMat, { cast: false, receive: false })

  // Soft additive neon wall washes on all four walls
  const washTex = deps.wash()
  add(
    'wash-pink',
    mergeGeometries([
      new THREE.PlaneGeometry(2.4, 1.9).rotateY(Math.PI).translate(0, sunY + 0.15, hz - 0.02),
      new THREE.PlaneGeometry(2.2, 1.8).rotateY(Math.PI / 2).translate(-hx + 0.02, fy + 1.8, -hz * 0.45),
    ])!,
    new THREE.MeshBasicMaterial({ name: 'wash-pink', color: PINK.clone().multiplyScalar(0.32), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )
  add(
    'wash-cyan',
    mergeGeometries([
      new THREE.PlaneGeometry(2.2, 1.8).rotateY(Math.PI / 2).translate(-hx + 0.02, fy + 1.8, hz * 0.45),
      new THREE.PlaneGeometry(2.6, 1.9).rotateY(-Math.PI / 2).translate(hx - 0.02, fy + 1.9, 0),
    ])!,
    new THREE.MeshBasicMaterial({ name: 'wash-cyan', color: CYAN.clone().multiplyScalar(0.24), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )

  // --- 8. Lush Illuminated Corner Palm Planters (4 corners) ---------------------------------------------------
  const allPots: THREE.BufferGeometry[] = []
  const allRims: THREE.BufferGeometry[] = []
  const allFronds: THREE.BufferGeometry[] = []
  for (const [px, pz] of [
    [-hx + 0.45, -hz + 0.45],
    [hx - 0.45, -hz + 0.45],
    [-hx + 0.45, hz - 0.45],
    [hx - 0.45, hz - 0.45],
  ] as const) {
    const p = palmPlanterGeos(px, fy, pz)
    allPots.push(...p.pot)
    allRims.push(...p.rim)
    allFronds.push(...p.fronds)
  }
  add('palm-pots', mergeGeometries(allPots)!, new THREE.MeshPhysicalMaterial({ name: 'deco-pot', color: 0x140e20, metalness: 0.45, roughness: 0.24, clearcoat: 0.85 }))
  add('palm-rims', mergeGeometries(allRims)!, brassMat)
  add('palm-fronds', mergeGeometries(allFronds)!, new THREE.MeshStandardMaterial({ name: 'palm-leaf', color: 0x154d38, roughness: 0.42, metalness: 0.08, side: THREE.DoubleSide }))

  // --- 9. Balanced Nightclub Neon Accent PointLights (skipped on low quality) ---------------------------------
  if (q !== 'low') {
    const pinkLight = new THREE.PointLight(PINK, 3.4, 9.0, 2)
    pinkLight.name = 'miami-light-pink'
    pinkLight.position.set(0, fy + 2.35, wallZ + 1.4)
    g.add(pinkLight)

    const cyanLight = new THREE.PointLight(CYAN, 2.8, 9.0, 2)
    cyanLight.name = 'miami-light-cyan'
    cyanLight.position.set(hx - 0.7, fy + 2.25, 0.2)
    g.add(cyanLight)

    const sunsetLight = new THREE.PointLight(SUNSET, 2.0, 8.0, 2)
    sunsetLight.name = 'miami-light-sunset'
    sunsetLight.position.set(-hx + 0.8, fy + 2.2, 0)
    g.add(sunsetLight)

    const goldAccent = new THREE.PointLight(GOLD, 1.4, 7.0, 2)
    goldAccent.name = 'miami-light-vip'
    goldAccent.position.set(0, fy + 2.1, hz - 1.1)
    g.add(goldAccent)
  }

  return g
}
