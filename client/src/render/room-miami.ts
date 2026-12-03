import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { metreUV, ROOM_GAP, type RoomDeps } from './room.ts'
import { tableDims } from './table-geom.ts'

/**
 * GTA 6 / Miami Vice nightclub room: glossy midnight terrazzo floor reflecting hot-pink (#ff2a85) and electric-cyan
 * (#00f0ff) neon, Art Deco chrome pilasters, glowing neon ceiling coves, a synthwave sunset & palm backlit VIP bar,
 * plush violet-velvet lounge booths, and illuminated corner palm planters. Pure procedural geometry + CanvasTextures
 * (zero external assets, fast GPU upload).
 */

const ROOM_H = 3.35
const PINK = new THREE.Color(0xff2a85)
const CYAN = new THREE.Color(0x00f0ff)
const VIOLET = new THREE.Color(0x9b30ff)
const SUNSET = new THREE.Color(0xff6b35)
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

/** Glossy midnight-purple terrazzo / Art Deco tile texture for the nightclub floor. */
export function miamiFloorTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(305)
  g.fillStyle = '#151024'
  g.fillRect(0, 0, 512, 512)
  // subtle terrazzo flecks (deep indigo, muted teal, faint gold)
  const flecks = ['#1f1736', '#251a3d', '#162436', '#332048', '#2a2240']
  for (let i = 0; i < 900; i++) {
    g.fillStyle = flecks[Math.floor(r() * flecks.length)]!
    const x = r() * 512
    const y = r() * 512
    const s = 1.5 + r() * 4.5
    g.fillRect(x, y, s, s)
  }
  // subtle Art Deco geometric tile seams
  g.strokeStyle = 'rgba(240, 194, 255, 0.08)'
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
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(4, 4)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Glowing Miami Vice synthwave sunset + palm silhouette + neon horizon backdrop behind the VIP bar. */
export function miamiBackdropTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 256)
  // deep violet -> hot magenta -> sunset orange sky gradient
  const sky = g.createLinearGradient(0, 0, 0, 256)
  sky.addColorStop(0, '#180730')
  sky.addColorStop(0.32, '#5a0c6a')
  sky.addColorStop(0.62, '#ff2a85')
  sky.addColorStop(0.84, '#ff6b35')
  sky.addColorStop(1, '#ffba49')
  g.fillStyle = sky
  g.fillRect(0, 0, 512, 256)

  // synthwave sliced sun disc
  const cx = 256
  const cy = 148
  const rad = 74
  g.save()
  g.beginPath()
  g.arc(cx, cy, rad, 0, Math.PI * 2)
  g.clip()
  const sun = g.createLinearGradient(cx, cy - rad, cx, cy + rad)
  sun.addColorStop(0, '#fff3b0')
  sun.addColorStop(0.45, '#ff9e2c')
  sun.addColorStop(1, '#ff2a85')
  g.fillStyle = sun
  g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2)
  // horizontal retro scanline cutouts in lower half of sun
  g.fillStyle = '#3c0954'
  for (let i = 0; i < 6; i++) {
    const sy = cy + 6 + i * 11
    g.fillRect(cx - rad, sy, rad * 2, 2 + i * 0.85)
  }
  g.restore()

  // neon cyan horizon glow line
  const hor = g.createLinearGradient(0, 198, 0, 256)
  hor.addColorStop(0, 'rgba(0, 240, 255, 0.85)')
  hor.addColorStop(0.18, 'rgba(18, 8, 42, 0.92)')
  hor.addColorStop(1, 'rgba(10, 6, 26, 0.98)')
  g.fillStyle = hor
  g.fillRect(0, 198, 512, 58)

  // perspective neon grid lines below horizon
  g.strokeStyle = 'rgba(0, 240, 255, 0.55)'
  g.lineWidth = 1.5
  for (let y = 204; y < 256; y += 10) {
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(512, y)
    g.stroke()
  }
  for (let i = -8; i <= 8; i++) {
    g.beginPath()
    g.moveTo(256 + i * 18, 200)
    g.lineTo(256 + i * 62, 256)
    g.stroke()
  }

  // stylized palm tree silhouettes framing left and right
  const drawPalm = (baseX: number, lean: number) => {
    g.save()
    g.strokeStyle = '#0d0618'
    g.fillStyle = '#0d0618'
    g.lineWidth = 9
    g.lineCap = 'round'
    const topX = baseX + lean * 44
    const topY = 58
    g.beginPath()
    g.moveTo(baseX, 256)
    g.quadraticCurveTo(baseX + lean * 12, 150, topX, topY)
    g.stroke()
    // 7 fanned palm fronds
    const angles = [-2.5, -2.0, -1.45, -0.75, -0.25, 0.35, 0.9]
    for (const a of angles) {
      const fx = topX + Math.cos(a) * 68
      const fy = topY + Math.sin(a) * 42 + 18
      g.beginPath()
      g.moveTo(topX, topY)
      g.quadraticCurveTo((topX + fx) / 2, topY + Math.sin(a) * 16 - 10, fx, fy)
      g.quadraticCurveTo((topX + fx) / 2, topY + Math.sin(a) * 20 + 4, topX, topY)
      g.fill()
    }
    g.restore()
  }
  drawPalm(52, 1)
  drawPalm(460, -1)

  // subtle bright neon shelf lines for the 3 bar shelves
  for (const y of [175, 118, 62]) {
    const lg = g.createLinearGradient(0, y - 5, 0, y + 5)
    lg.addColorStop(0, 'rgba(0, 240, 255, 0)')
    lg.addColorStop(0.5, 'rgba(0, 240, 255, 0.45)')
    lg.addColorStop(1, 'rgba(0, 240, 255, 0)')
    g.fillStyle = lg
    g.fillRect(0, y - 5, 512, 10)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Builds a stylized indoor Art Deco corner palm planter (non-indexed merged geometry). */
function palmPlanterGeos(x: number, fy: number, z: number): { pot: THREE.BufferGeometry[]; fronds: THREE.BufferGeometry[] } {
  const pot: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.24, 0.17, 0.56, 12).translate(x, fy + 0.28, z),
    new THREE.TorusGeometry(0.24, 0.015, 6, 16).rotateX(Math.PI / 2).translate(x, fy + 0.56, z),
  ]
  const fronds: THREE.BufferGeometry[] = []
  // 3 short stems + 9 fanned leaves
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.2
    const tilt = 0.45 + (i % 3) * 0.22
    const len = 0.65 + (i % 2) * 0.18
    const leaf = new THREE.ConeGeometry(0.095, len, 4, 1)
      .scale(1, 1, 0.18)
      .translate(0, len * 0.5, 0)
      .rotateX(tilt)
      .rotateY(a)
      .translate(x, fy + 0.54 + (i % 3) * 0.08, z)
    fronds.push(leaf)
  }
  return { pot, fronds }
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

  // --- 1. Glossy midnight terrazzo floor ----------------------------------------------------------------------
  const floorMap = miamiFloorTexture()
  add(
    'floor',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0),
    new THREE.MeshPhysicalMaterial({
      name: 'miami-floor',
      color: 0xffffff,
      map: floorMap,
      roughness: 0.22,
      metalness: 0.12,
      clearcoat: 0.9,
      clearcoatRoughness: 0.14,
    }),
    { cast: false, receive: false },
  )
  const d = tableDims(t)
  add(
    'floor-shadow',
    new THREE.PlaneGeometry(t.length + 2 * d.rail + 0.9, t.width + 2 * d.rail + 0.7).rotateX(-Math.PI / 2).translate(0, fy + 0.002, 0),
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

  // --- 2. Deep midnight indigo walls & recessed ceiling -------------------------------------------------------
  const yc = fy + ROOM_H / 2
  const wallGeo = mergeGeometries([
    new THREE.PlaneGeometry(2 * hx, ROOM_H).translate(0, yc, -hz),
    new THREE.PlaneGeometry(2 * hx, ROOM_H).rotateY(Math.PI).translate(0, yc, hz),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(Math.PI / 2).translate(-hx, yc, 0),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(-Math.PI / 2).translate(hx, yc, 0),
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, fy + ROOM_H, 0),
  ])!
  add('walls', wallGeo, new THREE.MeshStandardMaterial({ name: 'miami-wall', color: 0x130c22, roughness: 0.82 }))

  // glossy dark Art Deco lower panelling + chrome/magenta trim
  const ph = 1.02
  const pd = 0.035
  const panel = mergeGeometries([
    box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
    box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
    box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
    box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
  ])!
  add('panelling', panel, new THREE.MeshPhysicalMaterial({ name: 'miami-panel', color: 0x1a102e, roughness: 0.28, metalness: 0.2, clearcoat: 0.75, clearcoatRoughness: 0.2 }))

  // Art Deco vertical chrome pilasters along side walls & back wall
  const pilasters: THREE.BufferGeometry[] = []
  for (const sx of [-1, 1]) {
    for (let z = -hz + 1.1; z <= hz - 1.1; z += 1.6) {
      pilasters.push(box(0.08, ROOM_H, 0.12, sx * (hx - 0.04), yc, z))
    }
  }
  for (let x = -hx + 1.2; x <= hx - 1.2; x += 1.8) {
    pilasters.push(box(0.12, ROOM_H, 0.08, x, yc, hz - 0.04))
  }
  add('pilasters', mergeGeometries(pilasters)!, new THREE.MeshStandardMaterial({ name: 'chrome-rib', color: 0x2c243d, metalness: 0.82, roughness: 0.24 }))

  // --- 3. Glowing neon ceiling coves (hot pink outer perimeter + electric cyan inner bars) --------------------
  const cy = fy + ROOM_H - 0.06
  const pinkCove = mergeGeometries([
    box(2 * hx - 0.4, 0.025, 0.025, 0, cy, -hz + 0.18),
    box(2 * hx - 0.4, 0.025, 0.025, 0, cy, hz - 0.18),
    box(0.025, 0.025, 2 * hz - 0.4, -hx + 0.18, cy, 0),
    box(0.025, 0.025, 2 * hz - 0.4, hx - 0.18, cy, 0),
  ])!
  add('neon-cove-pink', pinkCove, new THREE.MeshStandardMaterial({ name: 'neon-pink', color: 0x000000, emissive: PINK, emissiveIntensity: 4.2 }), { cast: false, receive: false })

  const cyanTrim = mergeGeometries([
    // dado rail cyan neon strips along the left & right walls
    box(0.016, 0.016, 2 * hz - 0.3, -hx + 0.045, fy + ph + 0.01, 0),
    box(0.016, 0.016, 2 * hz - 0.3, hx - 0.045, fy + ph + 0.01, 0),
    box(2 * hx - 0.3, 0.016, 0.016, 0, fy + ph + 0.01, hz - 0.045),
    // twin cyan neon ribs across ceiling
    box(2 * hx - 1.6, 0.02, 0.02, 0, cy - 0.01, -hz * 0.48),
    box(2 * hx - 1.6, 0.02, 0.02, 0, cy - 0.01, hz * 0.48),
  ])!
  add('neon-trim-cyan', cyanTrim, new THREE.MeshStandardMaterial({ name: 'neon-cyan', color: 0x000000, emissive: CYAN, emissiveIntensity: 3.4 }), { cast: false, receive: false })

  // --- 4. VIP Nightclub Bar (-z wall) with glowing Miami Sunset & Palm backdrop -------------------------------
  const barLen = Math.min(4.0, 2 * hx - 1.4)
  const bx = 0
  const wallZ = -hz
  const cz = wallZ + 1.32
  const counterH = 1.08
  const counter = mergeGeometries([
    box(barLen, counterH - 0.05, 0.56, bx, fy + (counterH - 0.05) / 2, cz),
    box(barLen + 0.14, 0.05, 0.7, bx, fy + counterH - 0.025, cz + 0.03),
    box(barLen, 0.035, 0.035, bx, fy + 0.22, cz + 0.34),
  ])!
  add('bar-counter', counter, new THREE.MeshPhysicalMaterial({ name: 'miami-bar', color: 0x100b1a, roughness: 0.14, metalness: 0.3, clearcoat: 1.0, clearcoatRoughness: 0.08 }))

  // pink under-counter neon + cyan toe-kick neon
  add(
    'bar-glow-pink',
    box(barLen + 0.06, 0.016, 0.016, bx, fy + counterH - 0.06, cz + 0.38),
    new THREE.MeshStandardMaterial({ name: 'bar-pink', color: 0x000000, emissive: PINK, emissiveIntensity: 5.0 }),
    { cast: false, receive: false },
  )
  add(
    'bar-glow-cyan',
    box(barLen - 0.08, 0.014, 0.014, bx, fy + 0.04, cz + 0.3),
    new THREE.MeshStandardMaterial({ name: 'bar-cyan', color: 0x000000, emissive: CYAN, emissiveIntensity: 4.0 }),
    { cast: false, receive: false },
  )

  // Glowing Miami Vice Sunset & Palm feature panel behind the bar
  const panelH = 1.75
  const backdrop = miamiBackdropTexture()
  add(
    'miami-backdrop',
    new THREE.PlaneGeometry(barLen + 0.4, panelH).translate(bx, fy + 1.05 + panelH / 2, wallZ + 0.04),
    new THREE.MeshStandardMaterial({
      name: 'miami-backdrop',
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: backdrop,
      emissiveIntensity: 1.45,
      roughness: 0.3,
    }),
    { cast: false, receive: false },
  )
  // neon pink frame around the sunset panel
  const fw = barLen + 0.46
  const fh = panelH + 0.06
  const fyc = fy + 1.05 + panelH / 2
  const frameGeo = mergeGeometries([
    box(fw, 0.024, 0.024, bx, fyc + fh / 2, wallZ + 0.055),
    box(fw, 0.024, 0.024, bx, fyc - fh / 2, wallZ + 0.055),
    box(0.024, fh, 0.024, bx - fw / 2, fyc, wallZ + 0.055),
    box(0.024, fh, 0.024, bx + fw / 2, fyc, wallZ + 0.055),
  ])!
  add('backdrop-frame', frameGeo, new THREE.MeshStandardMaterial({ name: 'backdrop-frame', color: 0x000000, emissive: PINK, emissiveIntensity: 4.5 }), { cast: false, receive: false })

  // dark glass shelves + neon-tinted bottles
  const shelves = mergeGeometries(SHELVES.map((h) => box(barLen - 0.1, 0.02, 0.24, bx, fy + h, wallZ + 0.16)))!
  add('bar-shelves', shelves, new THREE.MeshPhysicalMaterial({ name: 'glass-shelf', color: 0x120d22, roughness: 0.1, metalness: 0.3, clearcoat: 1 }))
  const r = rand(305)
  const perShelf = q === 'low' ? 10 : 16
  const bottleGeo = new THREE.LatheGeometry(
    [[0, 0], [1, 0], [1, 0.6], [0.8, 0.7], [0.32, 0.8], [0.3, 0.97], [0.36, 1], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)),
    q === 'low' ? 6 : 10,
  )
  const bottles = new THREE.InstancedMesh(
    bottleGeo,
    new THREE.MeshPhysicalMaterial({ name: 'miami-bottle', color: 0xffffff, roughness: 0.06, metalness: 0.1, clearcoat: 1, emissive: VIOLET, emissiveIntensity: 0.18 }),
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

  // Glowing cyan/pink pendant neon cylinders over the bar
  const pendants = 4
  const tubesPink: THREE.BufferGeometry[] = []
  const tubesCyan: THREE.BufferGeometry[] = []
  const cords: THREE.BufferGeometry[] = []
  for (let i = 0; i < pendants; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / pendants
    const y = fy + 2.25
    const tube = new THREE.CylinderGeometry(0.022, 0.022, 0.28, 10).translate(x, y, cz)
    if (i % 2 === 0) tubesCyan.push(tube)
    else tubesPink.push(tube)
    cords.push(new THREE.CylinderGeometry(0.003, 0.003, ROOM_H - 2.38, 4).translate(x, y + 0.14 + (ROOM_H - 2.39) / 2, cz))
  }
  add('bar-pendants-cyan', mergeGeometries(tubesCyan)!, new THREE.MeshStandardMaterial({ name: 'pendant-cyan', color: 0x000000, emissive: CYAN, emissiveIntensity: 8 }), { cast: false, receive: false })
  add('bar-pendants-pink', mergeGeometries(tubesPink)!, new THREE.MeshStandardMaterial({ name: 'pendant-pink', color: 0x000000, emissive: PINK, emissiveIntensity: 8 }), { cast: false, receive: false })
  add('bar-cords', mergeGeometries(cords)!, new THREE.MeshStandardMaterial({ name: 'cord', color: 0x111118, roughness: 0.7 }), { cast: false, receive: false })

  // Chrome & magenta-velvet VIP bar stools
  const stoolBases: THREE.BufferGeometry[] = []
  const stoolSeats: THREE.BufferGeometry[] = []
  for (let i = 0; i < 5; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 5
    const z = cz + 0.72
    stoolSeats.push(new THREE.CylinderGeometry(0.19, 0.17, 0.07, 16).translate(x, fy + 0.77, z))
    stoolBases.push(new THREE.CylinderGeometry(0.024, 0.028, 0.73, 8).translate(x, fy + 0.365, z))
    stoolBases.push(new THREE.CylinderGeometry(0.2, 0.22, 0.03, 16).translate(x, fy + 0.015, z))
    stoolBases.push(new THREE.TorusGeometry(0.15, 0.009, 6, 20).rotateX(Math.PI / 2).translate(x, fy + 0.3, z))
  }
  add('bar-stool-bases', mergeGeometries(stoolBases)!, new THREE.MeshStandardMaterial({ name: 'chrome-stool', color: 0x8a8ea8, metalness: 0.9, roughness: 0.18 }))
  add('bar-stool-seats', mergeGeometries(stoolSeats)!, new THREE.MeshStandardMaterial({ name: 'velvet-seat', color: 0x5c1349, roughness: 0.72 }))

  // --- 5. Art Deco Neon Wall Arches & Washes on the side walls ------------------------------------------------
  const archPink: THREE.BufferGeometry[] = []
  const archCyan: THREE.BufferGeometry[] = []
  const washPink: THREE.BufferGeometry[] = []
  const washCyan: THREE.BufferGeometry[] = []
  const archSpots: [number, number, number, boolean][] = [
    [hx - 0.04, -hz * 0.36, -1, true],
    [hx - 0.04, hz * 0.36, -1, false],
    [-hx + 0.04, -hz * 0.36, 1, false],
    [-hx + 0.04, hz * 0.36, 1, true],
  ]
  for (const [x, z, dir, isPink] of archSpots) {
    const ar = 0.42
    const ay = fy + 2.05
    const halfArch = new THREE.TorusGeometry(ar, 0.014, 8, 20, Math.PI).rotateY(Math.PI / 2).translate(x, ay, z)
    const legL = new THREE.CylinderGeometry(0.014, 0.014, 0.72, 8).translate(x, ay - 0.36, z - ar)
    const legR = new THREE.CylinderGeometry(0.014, 0.014, 0.72, 8).translate(x, ay - 0.36, z + ar)
    ;(isPink ? archPink : archCyan).push(halfArch, legL, legR)
    const w = new THREE.PlaneGeometry(1.7, 1.9).rotateY((dir * Math.PI) / 2).translate(x + dir * 0.015, fy + 1.95, z)
    ;(isPink ? washPink : washCyan).push(w)
  }
  add('neon-arch-pink', mergeGeometries(archPink)!, new THREE.MeshStandardMaterial({ name: 'arch-pink', color: 0x000000, emissive: PINK, emissiveIntensity: 5.5 }), { cast: false, receive: false })
  add('neon-arch-cyan', mergeGeometries(archCyan)!, new THREE.MeshStandardMaterial({ name: 'arch-cyan', color: 0x000000, emissive: CYAN, emissiveIntensity: 5.5 }), { cast: false, receive: false })
  const washTex = deps.wash()
  add(
    'wash-pink',
    mergeGeometries(washPink)!,
    new THREE.MeshBasicMaterial({ name: 'wash-pink', color: PINK.clone().multiplyScalar(0.32), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )
  add(
    'wash-cyan',
    mergeGeometries(washCyan)!,
    new THREE.MeshBasicMaterial({ name: 'wash-cyan', color: CYAN.clone().multiplyScalar(0.28), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )

  // --- 6. VIP Lounge Booths along the +z wall & Corner Palm Planters ------------------------------------------
  const boothW = Math.min(2.6, hx * 1.1)
  const bz = hz - 0.48
  const boothVelvet = mergeGeometries([
    box(boothW, 0.44, 0.62, 0, fy + 0.22, bz),
    box(boothW, 0.56, 0.16, 0, fy + 0.68, hz - 0.12),
    box(0.16, 0.62, 0.66, -boothW / 2 - 0.08, fy + 0.31, bz),
    box(0.16, 0.62, 0.66, boothW / 2 + 0.08, fy + 0.31, bz),
  ])!
  add('vip-booth', boothVelvet, new THREE.MeshStandardMaterial({ name: 'vip-velvet', color: 0x43124a, roughness: 0.78 }))

  // illuminated corner palm planters (4 corners)
  const allPots: THREE.BufferGeometry[] = []
  const allFronds: THREE.BufferGeometry[] = []
  for (const [px, pz] of [
    [-hx + 0.42, -hz + 0.42],
    [hx - 0.42, -hz + 0.42],
    [-hx + 0.42, hz - 0.42],
    [hx - 0.42, hz - 0.42],
  ] as const) {
    const p = palmPlanterGeos(px, fy, pz)
    allPots.push(...p.pot)
    allFronds.push(...p.fronds)
  }
  add('palm-pots', mergeGeometries(allPots)!, new THREE.MeshPhysicalMaterial({ name: 'deco-pot', color: 0x161020, metalness: 0.55, roughness: 0.25, clearcoat: 0.8 }))
  add('palm-fronds', mergeGeometries(allFronds)!, new THREE.MeshStandardMaterial({ name: 'palm-leaf', color: 0x134232, roughness: 0.45, metalness: 0.08, side: THREE.DoubleSide }))

  // --- 7. Nightclub Neon Accent PointLights (skipped on low quality for shader budget) ------------------------
  if (q !== 'low') {
    const pinkLight = new THREE.PointLight(PINK, 3.2, 8.5, 2)
    pinkLight.name = 'miami-light-pink'
    pinkLight.position.set(0, fy + 2.35, wallZ + 1.4)
    g.add(pinkLight)

    const cyanLight = new THREE.PointLight(CYAN, 2.6, 8.5, 2)
    cyanLight.name = 'miami-light-cyan'
    cyanLight.position.set(hx - 0.7, fy + 2.2, 0.4)
    g.add(cyanLight)

    const sunsetLight = new THREE.PointLight(SUNSET, 1.8, 7.5, 2)
    sunsetLight.name = 'miami-light-sunset'
    sunsetLight.position.set(-hx + 0.7, fy + 2.2, -0.4)
    g.add(sunsetLight)
  }

  return g
}
