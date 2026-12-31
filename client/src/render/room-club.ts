import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import { kelvinColor, PRACTICAL_KELVIN } from './lighting.ts'
import { SKIP_OVERRIDE } from './post.ts'
import type { Quality } from './quality.ts'
import { bottles, carpet, clearGlass, damask, glasses, marble, painted, seeded } from './room-parts.ts'
import { block, cornice, cushion, hang, join, metric, rod, roomKit, stepped, turned, turnUV, type Wall } from './room-kit.ts'
import { hearthFlame, type RoomMotion } from './room-light.ts'
import { ROOM_MIN_CEILING } from './room-space.ts'
import type { RoomDeps } from './room.ts'
import { tableDims } from './table-geom.ts'

/**
 * The Grand Hall: a gentlemen's club of about 1890. Herringbone parquet with a Persian carpet under the table, rosewood
 * wainscot with raised panels, green silk damask above it, a coffered ceiling. Along the far side the bar with a
 * mirrored, lit back cabinet; opposite the Chesterfield lounge with chess table; a marble fireplace with a real fire on
 * the right wall; clock, cues, busts and paintings on the left. Three.js space, cloth at y = 0.
 */
const H = ROOM_MIN_CEILING
const DADO = 1.02

export function buildClubRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
  const kit = roomKit(t, q, H, deps.prop)
  const { fy, hx, hz, top, rich, detailed, add, glow, lights } = kit
  const room = { hx, hz }
  const warm = kelvinColor(PRACTICAL_KELVIN)
  const flameTone = new THREE.Color(1, 0.46, 0.14)
  kit.ambient.setRGB(0.34, 0.27, 0.2)
  kit.gain.value = 2.1

  // --- finishes ---------------------------------------------------------------------------------------------------
  const wood = deps.surface('veneer', q, 0.55)
  const woodMat = (name: string, color: number, roughness = 0.42, clearcoat = 0.5) =>
    new THREE.MeshPhysicalMaterial({ name, color, map: wood.map, normalMap: wood.normalMap, roughnessMap: wood.roughnessMap ?? null, roughness, clearcoat, clearcoatRoughness: 0.24 })
  const panelMat = woodMat('club-panel', 0xb8a585)
  const trimMat = woodMat('club-trim', 0x9d8567, 0.38, 0.7)
  const darkMat = woodMat('club-dark', 0x7d6a55, 0.42, 0.55)
  const brass = new THREE.MeshStandardMaterial({ name: 'club-brass', color: 0xc79a4e, metalness: 1, roughness: 0.27 })
  const hide = deps.surface('hide', q, 1.4)
  const oxblood = new THREE.MeshPhysicalMaterial({ name: 'club-leather', color: 0x7a2f26, map: hide.map, normalMap: hide.normalMap, roughness: 0.46, clearcoat: 0.25, clearcoatRoughness: 0.4 })
  const whiteMarble = new THREE.MeshPhysicalMaterial({
    name: 'club-marble', color: 0xe9e2d6, map: painted(1024, 1024, marble('#e9e5de', '#b9b2a8', '#6f6a66', 5), { repeat: [0.8, 0.8] }), roughness: 0.24, clearcoat: 0.6, clearcoatRoughness: 0.12,
  })

  // --- floor ------------------------------------------------------------------------------------------------------
  const parquet = rich ? deps.surface('herringbone', q, 0.62) : deps.surface('floor', q, 1 / 1.7)
  const floorGeo = metric(new THREE.PlaneGeometry(2 * hx, 2 * hz, 1, 1).rotateX(-Math.PI / 2).translate(0, fy, 0))
  add('floor', floorGeo, new THREE.MeshPhysicalMaterial({
    name: 'floor', color: 0x9c7050, map: parquet.map, normalMap: parquet.normalMap, roughnessMap: parquet.roughnessMap ?? null,
    roughness: 0.62, clearcoat: rich ? 0.35 : 0, clearcoatRoughness: 0.28,
  }), { cast: false, receive: false })

  const rug = (w: number, d: number, x: number, z: number, tex: THREE.Texture | null, turn = 0) => {
    const g = new THREE.BoxGeometry(w, 0.012, d).rotateY(turn).translate(x, fy + 0.007, z)
    add('floor-rug', g, new THREE.MeshStandardMaterial({ name: 'club-rug', map: tex, roughness: 0.95 }), { cast: false, receive: false })
  }
  const dims = tableDims(t)
  const px = detailed ? 2048 : 1024
  rug(t.length + 2 * dims.rail + 1.5, t.width + 2 * dims.rail + 1.35, 0, 0, painted(px, Math.round(px * 0.62), carpet({ field: '#5e1717', border: '#16233c', gold: '#b48a45', light: '#d9c79c', accent: '#8a2a20' }, 21)))
  rug(3.3, 1.75, 0, hz - 1.12, painted(px / 2, px / 4, carpet({ field: '#1c2c3f', border: '#571a18', gold: '#b18945', light: '#d5c398', accent: '#25463a' }, 8)))
  // fringes at the short ends
  if (detailed) {
    const fringe: THREE.BufferGeometry[] = []
    const r = seeded(2)
    const half = (t.length + 2 * dims.rail + 1.5) / 2
    const wide = (t.width + 2 * dims.rail + 1.35) / 2
    for (const s of [-1, 1])
      for (let z = -wide + 0.02; z < wide; z += 0.028)
        fringe.push(new THREE.BoxGeometry(0.06, 0.004, 0.009).rotateY((r() - 0.5) * 0.5).translate(s * (half + 0.028), fy + 0.004, z))
    add('floor-rug-fringe', fringe, new THREE.MeshStandardMaterial({ name: 'fringe', color: 0xcbb98f, roughness: 1 }), { cast: false, receive: false })
  }
  add('floor-shadow', new THREE.PlaneGeometry(t.length + 2 * dims.rail + 0.9, t.width + 2 * dims.rail + 0.7).rotateX(-Math.PI / 2).translate(0, fy + 0.0145, 0),
    new THREE.MeshBasicMaterial({ name: 'floor-shadow', color: 0x000000, alphaMap: deps.softRect?.() ?? null, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    { cast: false, receive: false })

  // --- walls: silk damask over raised wainscot --------------------------------------------------------------------
  const silk = painted(1024, 1536, damask('#1f3b2d', '#385a40'), { repeat: [1 / 0.62, 1 / 0.93] })
  const relief = painted(512, 768, damask('#6a6a6a', '#d8d8d8', 4), { repeat: [1 / 0.62, 1 / 0.93], color: false })
  const wallTop = fy + H
  const wallMid = (fy + DADO + wallTop) / 2
  const upper = H - DADO
  const sheet = (len: number, wall: Wall) => hang(metric(new THREE.PlaneGeometry(len, upper + 0.04)), wall, 0, wallMid - 0.02, room)
  add('walls', [sheet(2 * hx, 'n'), sheet(2 * hx, 's'), sheet(2 * hz, 'w'), sheet(2 * hz, 'e')],
    new THREE.MeshStandardMaterial({ name: 'club-silk', color: 0xffffff, map: silk, bumpMap: relief, bumpScale: 0.6, roughnessMap: relief, roughness: 0.95 }))

  const wains: THREE.BufferGeometry[] = []
  for (const [wall, len] of [['n', 2 * hx], ['s', 2 * hx], ['w', 2 * hz], ['e', 2 * hz]] as [Wall, number][]) {
    const n = Math.round(len / 0.78)
    const w = len / n
    // the board behind, seen as stiles and rails between the raised fields
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + (i + 0.5) * w
      const h = DADO - 0.13
      wains.push(hang(stepped(w, h, rich
        ? [[0, 0.03], [0.075, 0.03], [0.081, 0.038], [0.088, 0.038], [0.098, 0.018], [0.112, 0.016], [0.16, 0.032], [0.166, 0.032]]
        : [[0, 0.03], [0.09, 0.03], [0.1, 0.018], [0.15, 0.03]]), wall, x, fy + 0.13 + h / 2, room))
    }
  }
  add('panelling', wains, panelMat)
  add('cap-rail', join([
    cornice([[0.03, fy], [0.052, fy + 0.002], [0.052, fy + 0.1], [0.046, fy + 0.112], [0.04, fy + 0.122], [0.03, fy + 0.132]], hx, hz),
    cornice([[0.03, fy + DADO - 0.05], [0.036, fy + DADO - 0.044], [0.044, fy + DADO - 0.022], [0.064, fy + DADO - 0.014], [0.072, fy + DADO - 0.004], [0.072, fy + DADO + 0.01], [0.064, fy + DADO + 0.02], [0.03, fy + DADO + 0.024], [0, fy + DADO + 0.024]], hx, hz),
    // picture rail
    cornice([[0, top - 0.5], [0.014, top - 0.498], [0.026, top - 0.486], [0.026, top - 0.474], [0.012, top - 0.462], [0, top - 0.46]], hx, hz),
  ]), trimMat)
  add('dado-brass', join([
    cornice([[0, top - 0.448], [0.008, top - 0.446], [0.008, top - 0.436], [0, top - 0.434]], hx, hz),
  ]), brass)

  // --- coffered ceiling -------------------------------------------------------------------------------------------
  const nx = 6
  const nz = 6
  const cw = (2 * hx) / nx
  const cd = (2 * hz) / nz
  const coffers: THREE.BufferGeometry[] = []
  const fields: THREE.BufferGeometry[] = []
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const place = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2).translate(-hx + (i + 0.5) * cw, top, -hz + (j + 0.5) * cd)
      // heights count downwards from the slab
      coffers.push(place(stepped(cw, cd, rich
        ? [[0, 0.15], [0.085, 0.15], [0.092, 0.138], [0.1, 0.138], [0.108, 0.11], [0.13, 0.085], [0.14, 0.085], [0.15, 0.03], [0.175, 0.012]]
        : [[0, 0.13], [0.1, 0.13], [0.12, 0.02]], true)))
      fields.push(place(stepped(cw - 0.34, cd - 0.34, [[0, 0.012]])))
    }
  add('ceiling', fields, new THREE.MeshStandardMaterial({ name: 'club-ceiling', color: 0xb9a583, map: deps.surface('plaster', q, 0.7).map, roughness: 0.9 }))
  add('ceiling-coffers', coffers, darkMat)
  add('ceiling-cornice', cornice([[0, top - 0.3], [0.03, top - 0.29], [0.036, top - 0.26], [0.07, top - 0.235], [0.105, top - 0.19], [0.112, top - 0.17], [0.14, top - 0.16], [0.14, top - 0.149]], hx, hz), trimMat)
  if (detailed) {
    // dentils under the cornice, a rosette where the beams cross
    const dentil: THREE.BufferGeometry[] = []
    for (const [wall, len] of [['n', 2 * hx], ['s', 2 * hx], ['w', 2 * hz], ['e', 2 * hz]] as [Wall, number][])
      for (let x = -len / 2 + 0.1; x < len / 2 - 0.05; x += 0.085) dentil.push(hang(new THREE.BoxGeometry(0.045, 0.045, 0.03), wall, x, top - 0.318, room, 0.02))
    add('ceiling-dentils', dentil, trimMat)
    const rose: THREE.BufferGeometry[] = []
    for (let i = 1; i < nx; i++)
      for (let j = 1; j < nz; j++) rose.push(turned([[0, -0.03], [0.014, -0.028], [0.022, -0.016], [0.04, -0.012], [0.052, 0]], -hx + i * cw, top - 0.15, -hz + j * cd, 12))
    add('ceiling-roses', rose, brass)
  }

  // --- the bar (far wall) -----------------------------------------------------------------------------------------
  const barLen = Math.min(3.9, 2 * hx - 3.7)
  const bx = hx - 0.5 - barLen / 2
  const cz = -hz + 1.34
  const ch = 1.1
  const back = -hz + 0.05
  const front = cz + 0.3
  const counter: THREE.BufferGeometry[] = [block(barLen, ch - 0.06, 0.5, bx, fy + (ch - 0.06) / 2, cz, 0.004)]
  const bays = 5
  for (let i = 0; i < bays; i++) {
    const w = (barLen - 0.12) / bays
    const x = bx - (barLen - 0.12) / 2 + (i + 0.5) * w
    counter.push(stepped(w - 0.1, ch - 0.34, [[0, 0], [0, 0.03], [0.012, 0.036], [0.022, 0.036], [0.036, 0.012], [0.05, 0.01], [0.105, 0.03]]).translate(x, fy + 0.2 + (ch - 0.34) / 2, front - 0.05))
  }
  // fluted half columns between the fields
  const flutes: THREE.BufferGeometry[] = []
  for (let i = 0; i <= bays; i++) {
    const x = bx - (barLen - 0.12) / 2 + (i * (barLen - 0.12)) / bays
    flutes.push(block(0.1, 0.12, 0.07, x, fy + 0.14, front - 0.03), block(0.1, 0.07, 0.07, x, fy + ch - 0.12, front - 0.03))
    const col = new THREE.CylinderGeometry(0.036, 0.04, ch - 0.35, detailed ? 32 : 12, 1, true)
    if (detailed) {
      const p = col.attributes.position!
      for (let k = 0; k < p.count; k++) {
        const a = Math.atan2(p.getZ(k), p.getX(k))
        const f = 1 - 0.09 * Math.max(0, Math.cos(a * 16))
        p.setX(k, p.getX(k) * f)
        p.setZ(k, p.getZ(k) * f)
      }
      col.computeVertexNormals()
    }
    flutes.push(col.translate(x, fy + 0.2 + (ch - 0.35) / 2, front - 0.035))
  }
  counter.push(block(barLen + 0.05, 0.09, 0.56, bx, fy + 0.045, cz, 0.008))
  add('bar-counter', counter, panelMat)
  add('bar-columns', flutes, trimMat)
  add('bar-top', turnUV(block(barLen + 0.16, 0.055, 0.72, bx, fy + ch - 0.0275, cz + 0.04, 0.024)), woodMat('club-bartop', 0x6b3d2a, 0.2, 1))
  const rail: THREE.BufferGeometry[] = [
    rod([bx - barLen / 2, fy + 0.2, front + 0.13], [bx + barLen / 2, fy + 0.2, front + 0.13], 0.02, 16),
    rod([bx - barLen / 2 - 0.02, fy + ch - 0.06, front + 0.12], [bx + barLen / 2 + 0.02, fy + ch - 0.06, front + 0.12], 0.014, 12),
  ]
  for (let i = 0; i <= bays; i++) {
    const x = bx - (barLen - 0.12) / 2 + (i * (barLen - 0.12)) / bays
    rail.push(turned([[0, 0], [0.032, 0], [0.034, 0.012], [0.016, 0.03], [0.013, 0.13], [0.018, 0.15], [0.026, 0.17], [0.028, 0.2], [0.018, 0.222], [0, 0.226]], x, fy, front + 0.13, 14), rod([x, fy + 0.2, front + 0.13], [x, fy + 0.2, front], 0.009))
  }
  add('bar-footrail', rail, brass)
  glow('bar-glow', [block(barLen, 0.01, 0.012, bx, fy + ch - 0.062, front + 0.03, 0.002)], new THREE.MeshStandardMaterial({ name: 'bar-glow', color: 0x000000, emissive: warm, emissiveIntensity: 3 }))

  // the back cabinet: plinth with doors, three bays between columns, mirror, lit shelves, a broken pediment
  const cabW = barLen - 0.1
  const cabTop = fy + 2.62
  const cab: THREE.BufferGeometry[] = [
    block(cabW, 0.94, 0.42, bx, fy + 0.47, back + 0.2, 0.006),
    block(cabW + 0.06, 0.05, 0.48, bx, fy + 0.965, back + 0.22, 0.012),
    block(cabW, 0.1, 0.36, bx, cabTop - 0.05, back + 0.17, 0.006),
    block(cabW + 0.08, 0.035, 0.42, bx, cabTop + 0.017, back + 0.2, 0.012),
    block(cabW + 0.14, 0.03, 0.46, bx, cabTop + 0.05, back + 0.21, 0.014),
  ]
  const doors = 6
  for (let i = 0; i < doors; i++) {
    const w = cabW / doors
    cab.push(stepped(w - 0.03, 0.8, [[0, 0], [0, 0.018], [0.05, 0.018], [0.056, 0.006], [0.066, 0.004], [0.11, 0.016]]).translate(bx - cabW / 2 + (i + 0.5) * w, fy + 0.5, back + 0.41))
  }
  const pilasters = [-1, -1 / 3, 1 / 3, 1].map((u) => bx + (u * (cabW - 0.12)) / 2)
  for (const x of pilasters) {
    cab.push(block(0.1, 0.12, 0.1, x, fy + 1.05, back + 0.31), block(0.11, 0.05, 0.11, x, cabTop - 0.125, back + 0.31), block(0.1, 1.6, 0.05, x, fy + 1.75, back + 0.05))
    cab.push(turned([[0.045, 0], [0.047, 0.02], [0.034, 0.05], [0.038, 0.09], [0.041, 0.7], [0.034, 1.28], [0.032, 1.31], [0.042, 1.33], [0.046, 1.36], [0.046, 1.4]], x, fy + 1.1, back + 0.31, detailed ? 24 : 12))
  }
  cab.push(...[-1, 1].map((s) => {
    // the two halves of the pediment
    const g = new THREE.Shape([new THREE.Vector2(0.16, 0), new THREE.Vector2(0.95, 0), new THREE.Vector2(0.95, 0.03), new THREE.Vector2(0.24, 0.2), new THREE.Vector2(0.17, 0.19)])
    const e = new THREE.ExtrudeGeometry(g, { depth: 0.12, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2 })
    if (s < 0) e.rotateY(Math.PI).translate(0, 0, 0.12)
    return metric(e.toNonIndexed()).translate(bx, cabTop + 0.065, back + 0.12)
  }))
  add('bar-cabinet', cab, panelMat)
  add('bar-finial', [turned([[0, 0], [0.05, 0], [0.052, 0.02], [0.022, 0.05], [0.05, 0.1], [0.06, 0.15], [0.03, 0.21], [0.012, 0.24], [0.016, 0.26], [0, 0.285]], bx, cabTop + 0.065, back + 0.18, 20), ...Array.from({ length: doors }, (_, i) => new THREE.SphereGeometry(0.013, 10, 8).translate(bx - cabW / 2 + (i + 0.5) * (cabW / doors) + (i % 2 ? -1 : 1) * (cabW / doors / 2 - 0.045), fy + 0.62, back + 0.44))], brass)
  // smoked mirror behind the bottles, with the light of the shelves on it
  const panelGlow = warm.clone().lerp(new THREE.Color(1, 1, 1), 0.35)
  const ledges = [fy + 1.02, fy + 1.42, fy + 1.8, fy + 2.16]
  const mirrorTex = painted(256, 512, (g, w, h) => {
    g.fillStyle = '#0a0806'
    g.fillRect(0, 0, w, h)
    const y0 = fy + 0.99
    const span = cabTop - 0.1 - y0
    for (const l of ledges) {
      const y = h * (1 - (l + 0.02 - y0) / span)
      const gr = g.createLinearGradient(0, y, 0, y - h * 0.24)
      gr.addColorStop(0, 'rgba(255,214,150,0.95)')
      gr.addColorStop(0.12, 'rgba(255,196,120,0.5)')
      gr.addColorStop(0.5, 'rgba(230,150,80,0.16)')
      gr.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = gr
      g.fillRect(0, y - h * 0.24, w, h * 0.24)
    }
  })
  add('bar-backlight', new THREE.PlaneGeometry(cabW - 0.1, cabTop - 0.1 - (fy + 0.99)).translate(bx, (cabTop - 0.1 + fy + 0.99) / 2, back + 0.03),
    new THREE.MeshStandardMaterial({ name: 'bar-backlight', color: 0x39322a, metalness: 0.9, roughness: 0.16, emissive: panelGlow, emissiveMap: mirrorTex ?? deps.backlight(), emissiveIntensity: 0.85 }), { cast: false, receive: false })
  add('bar-shelves', ledges.slice(1).map((y) => block(cabW - 0.1, 0.022, 0.25, bx, y - 0.011, back + 0.15, 0.004)), darkMat)
  add('club-shelf-rails', ledges.map((y) => rod([bx - cabW / 2 + 0.08, y + 0.045, back + 0.268], [bx + cabW / 2 - 0.08, y + 0.045, back + 0.268], 0.004, 8)), brass)
  const rows = ledges.flatMap((y, i) =>
    [0, 1, 2].map((b) => ({ x0: pilasters[b]! + 0.07, x1: pilasters[b + 1]! - 0.07, y, z: back + 0.2, depth: 0.075, room: (ledges[i + 1] ?? cabTop - 0.12) - y - 0.022 })))
  bottles(kit, rows, { glow: 0.42, seed: 11, tints: [0x7a4312, 0x24512b, 0x9a5a1c, 0x5a1f14, 0xb98232, 0x33424c, 0x8c3c14] })
  kit.solid(bx, back + 0.2, cabW, 0.44, 0, 2.7)
  kit.solid(bx, cz, barLen, 0.52, 0, ch)

  // on the counter: glasses, a decanter tray, a beer engine with porcelain handles
  const y0 = fy + ch
  if (rich) {
    const seg = detailed ? 22 : 14
    add('bar-tumblers', join([
      glasses([[bx - 1.3, y0, cz + 0.14], [bx - 1.17, y0, cz + 0.2], [bx + 1.05, y0, cz + 0.16]], 'tumbler', false, seg),
      glasses([[bx - 0.62, y0, cz - 0.08], [bx - 0.52, y0, cz - 0.02], [bx - 0.42, y0, cz - 0.1], [bx + 1.3, y0, cz + 0.2]], 'wine', false, seg),
      turned([[0, 0.005], [0.06, 0.004], [0.066, 0.012], [0.07, 0.1], [0.05, 0.14], [0.02, 0.165], [0.018, 0.21], [0.026, 0.222]], bx - 1.02, y0 + 0.012, cz + 0.02, seg),
      turned([[0, 0], [0.012, 0.002], [0.014, 0.02], [0.026, 0.035], [0.022, 0.06], [0, 0.07]], bx - 1.02, y0 + 0.225, cz + 0.02, seg),
    ]), clearGlass(), { cast: false, receive: false })
    add('bar-scotch', [
      ...([[bx - 1.3, cz + 0.14], [bx - 1.17, cz + 0.2], [bx + 1.05, cz + 0.16]] as const).map(([x, z]) => new THREE.CylinderGeometry(0.034, 0.032, 0.03, seg).translate(x, y0 + 0.03, z)),
      new THREE.CylinderGeometry(0.064, 0.06, 0.075, seg).translate(bx - 1.02, y0 + 0.055, cz + 0.02),
    ], new THREE.MeshPhysicalMaterial({ name: 'scotch', color: 0xa2540f, roughness: 0.05, clearcoat: 1, emissive: 0x5a2606, emissiveIntensity: 0.25 }))
    add('bar-coasters', [turned([[0, 0.004], [0.13, 0.004], [0.142, 0.014], [0.146, 0.012], [0.136, 0], [0, 0]], bx - 1.1, y0, cz + 0.05, 32), ...([[bx + 1.05, cz + 0.16], [bx + 1.3, cz + 0.2]] as const).map(([x, z]) => new THREE.CylinderGeometry(0.05, 0.05, 0.004, 20).translate(x, y0 + 0.002, z))], brass)
    const ex = bx + 0.25
    add('bar-pumps', [
      block(0.5, 0.05, 0.13, ex, y0 + 0.025, cz - 0.05, 0.012),
      ...[-0.17, 0, 0.17].flatMap((dx) => [
        turned([[0, 0], [0.034, 0], [0.036, 0.02], [0.022, 0.05], [0.03, 0.12], [0.036, 0.15], [0.026, 0.18], [0.012, 0.2], [0.01, 0.23]], ex + dx, y0 + 0.05, cz - 0.05, 18),
        rod([ex + dx, y0 + 0.13, cz - 0.02], [ex + dx, y0 + 0.125, cz + 0.05], 0.009),
        rod([ex + dx, y0 + 0.13, cz + 0.05], [ex + dx, y0 + 0.08, cz + 0.055], 0.008),
      ]),
    ], brass)
    add('bar-pump-handles', [-0.17, 0, 0.17].map((dx) => turned([[0, 0], [0.012, 0], [0.013, 0.02], [0.019, 0.08], [0.021, 0.15], [0.016, 0.19], [0.009, 0.2], [0, 0.202]], ex + dx, y0 + 0.27, cz - 0.05, 16)), new THREE.MeshPhysicalMaterial({ name: 'porcelain', color: 0xefe8da, roughness: 0.14, clearcoat: 1 }))
  }

  // pendant lamps over the counter: brass canopies with opal glass
  const opal = new THREE.MeshStandardMaterial({ name: 'opal', color: 0x2c2114, emissive: warm, emissiveIntensity: 2.6, roughness: 0.3 })
  const pend = [-0.33, 0, 0.33].map((u) => bx + u * barLen)
  glow('bar-bulbs', pend.map((x) => turned([[0.03, 0.1], [0.07, 0.085], [0.105, 0.05], [0.115, 0], [0.1, -0.05], [0.06, -0.085], [0, -0.098]], x, fy + 2.02, cz + 0.05, detailed ? 28 : 14)), opal)
  add('bar-cords', pend.flatMap((x) => [
    rod([x, fy + 2.12, cz + 0.05], [x, top - 0.14, cz + 0.05], 0.006),
    turned([[0.034, 0], [0.04, 0.01], [0.03, 0.03], [0.012, 0.05], [0.014, 0.07], [0.008, 0.08]], x, fy + 2.112, cz + 0.05, 16),
    turned([[0.055, 0], [0.05, -0.012], [0.02, -0.03], [0.008, -0.04]], x, top - 0.138, cz + 0.05, 16),
  ]), brass)
  for (const x of pend) lights.push({ at: [x, fy + 2.0, cz + 0.05], color: warm, power: 1.5, reach: 5 })
  // the lit shelves
  for (const u of [-0.32, 0, 0.32]) lights.push({ at: [bx + u * barLen, fy + 1.7, back + 0.42], color: warm, power: 0.55, reach: 3.2, soft: true })

  // stools
  const stoolX = Array.from({ length: 4 }, (_, i) => bx - barLen / 2 + (barLen * (i + 0.5)) / 4)
  const sz = front + 0.5
  const seats = stoolX.map((x) => turned([[0, 0.79], [0.12, 0.79], [0.175, 0.775], [0.19, 0.745], [0.185, 0.72], [0, 0.72]], x, fy, sz, 24))
  add('bar-stool-seats', seats, oxblood)
  add('bar-stools', stoolX.flatMap((x) => [turned([[0, 0], [0.2, 0], [0.205, 0.015], [0.06, 0.04], [0.026, 0.07], [0.024, 0.68], [0.05, 0.71], [0, 0.72]], x, fy, sz, 16)]), darkMat)
  add('bar-stool-brass', stoolX.map((x) => new THREE.TorusGeometry(0.15, 0.009, 8, 28).rotateX(Math.PI / 2).translate(x, fy + 0.27, sz)), brass)
  kit.place('barchair', 'bar-stool-model', stoolX.map((x, i) => ({ at: [x, fy, sz], turn: 0.2 + i * 1.9, scale: 1.04 })), { together: true, heavy: true, standIn: ['bar-stool-seats', 'bar-stools', 'bar-stool-brass'], tweak: (m) => m.color.setScalar(1.9) })
  for (const x of stoolX) kit.solid(x, sz, 0.36, 0.36, 0.55, 0.78)

  // --- left of the bar: the glass cabinet, with a palm in the corner ------------------------------------------------
  const cabX = -hx + 1.62
  add('club-bookcase', [
    block(1.9, 0.9, 0.5, cabX, fy + 0.45, -hz + 0.28, 0.01), block(1.96, 0.05, 0.56, cabX, fy + 0.92, -hz + 0.3, 0.012),
    ...[-0.93, -0.31, 0.31, 0.93].map((dx) => block(0.05, 1.12, 0.3, cabX + dx, fy + 1.5, -hz + 0.18)), block(1.96, 0.1, 0.38, cabX, fy + 2.1, -hz + 0.2, 0.014), ...[1.3, 1.68].map((h) => block(1.88, 0.025, 0.28, cabX, fy + h, -hz + 0.17)),
  ], darkMat)
  kit.place('cabinet', 'club-cabinet', [{ at: [cabX, fy, -hz + 0.31], scale: 0.98 }], { fixed: true, standIn: ['club-bookcase'], tweak: (m, part) => (part.endsWith('glass') ? undefined : m.color.setScalar(2.2)) })
  kit.solid(cabX, -hz + 0.34, 1.98, 0.62, 0, 0.95)
  kit.place('plant-tall', 'club-plant', [{ at: [-hx + 0.38, fy, hz - 0.42], scale: 1.05 }, { at: [bx - barLen / 2 - 0.36, fy, -hz + 0.42], turn: 2, scale: 1.12 }])

  // --- the lounge (near wall) ---------------------------------------------------------------------------------------
  const lz = hz - 0.52
  const sofa: THREE.BufferGeometry[] = [
    block(1.94, 0.3, 0.76, 0, fy + 0.25, lz, 0.05),
    cushion(1.6, 0.6, 0.12, 3, 1, 1).rotateX(-Math.PI / 2).translate(0, fy + 0.38, lz - 0.06),
    cushion(1.9, 0.5, 0.14, 9, 2, 1).rotateY(Math.PI).translate(0, fy + 0.6, lz + 0.26),
  ]
  for (const s of [-1, 1]) sofa.push(new THREE.CylinderGeometry(0.12, 0.12, 0.78, 20).rotateX(Math.PI / 2).translate(s * 0.96, fy + 0.58, lz), block(0.2, 0.36, 0.76, s * 0.96, fy + 0.36, lz, 0.05))
  sofa.push(new THREE.CylinderGeometry(0.11, 0.11, 2.1, 20).rotateZ(Math.PI / 2).translate(0, fy + 0.78, lz + 0.3))
  add('club-sofa', sofa, oxblood)
  kit.place('chesterfield', 'club-sofa-model', [{ at: [0, fy, lz + 0.06], turn: Math.PI, scale: 1.12 }], {
    standIn: ['club-sofa'],
    // the dye is brighter than old hide in lamp light
    tweak: (m) => {
      m.color.setScalar(0.8)
    },
  })
  kit.solid(0, lz, 2.0, 0.8, 0.08, 0.62)

  const chairs = [{ at: [-1.95, fy, hz - 1.15] as const, turn: 2.35 }, { at: [1.95, fy, hz - 1.15] as const, turn: -2.35 }]
  add('club-armchair', chairs.flatMap(({ at, turn }) => [block(0.72, 0.36, 0.68, 0, 0.2, 0, 0.05), block(0.7, 0.62, 0.16, 0, 0.7, -0.27, 0.06), block(0.13, 0.5, 0.66, -0.33, 0.4, 0, 0.05), block(0.13, 0.5, 0.66, 0.33, 0.4, 0, 0.05)].map((g) => g.rotateY(turn).translate(at[0], at[1], at[2]))), oxblood)
  kit.place('bergere', 'club-armchair-model', chairs, { standIn: ['club-armchair'], tweak: (m) => m.color.setRGB(0.62, 0.78, 0.66) })
  for (const c of chairs) kit.solid(c.at[0], c.at[2], 0.66, 0.66, 0.15, 0.6)

  const tz = lz - 0.92
  add('club-table', [turned([[0, 0.5], [0.4, 0.5], [0.42, 0.515], [0.42, 0.53], [0.4, 0.54], [0, 0.54]], 0, fy, tz, 36), turned([[0.3, 0], [0.3, 0.03], [0.07, 0.06], [0.04, 0.12], [0.06, 0.26], [0.035, 0.36], [0.07, 0.5]], 0, fy, tz, 20)], darkMat)
  kit.place('pubtable', 'club-table-model', [{ at: [0, fy, tz], scale: [0.66, 0.56, 0.66] }], { standIn: ['club-table'], tweak: (m) => m.color.setRGB(1.5, 1.6, 1.5) })
  kit.solid(0, tz, 0.84, 0.84, 0.5, 0.56)
  kit.place('chess', 'club-chess', [{ at: [0, fy + 0.563, tz], turn: 0.5, scale: 0.92 }])

  // reading lamp by the left chair, side table with candles on the right
  const lampX = -2.75
  const lampZ = hz - 0.62
  add('club-floor-lamp', [turned([[0, 0], [0.15, 0], [0.155, 0.014], [0.06, 0.03], [0.024, 0.06], [0.016, 0.1], [0.013, 0.7], [0.022, 0.73], [0.013, 0.76], [0.011, 1.42], [0.03, 1.45], [0.012, 1.48], [0.01, 1.62]], lampX, fy, lampZ, 20), turned([[0.01, 0], [0.014, 0.012], [0.006, 0.03], [0, 0.034]], lampX, fy + 1.72, lampZ, 12)], brass)
  glow('club-floor-lamp-shade', new THREE.CylinderGeometry(0.1, 0.23, 0.26, 32, 1, true).translate(lampX, fy + 1.57, lampZ),
    new THREE.MeshStandardMaterial({ name: 'floor-shade', color: 0x2e4a37, emissive: warm, emissiveMap: shadeTexture(), emissiveIntensity: 1.5, side: THREE.DoubleSide, roughness: 0.8 }))
  lights.push({ at: [lampX, fy + 1.5, lampZ], color: warm, power: 1.5, aim: [0, -1, 0], cone: 0.25, reach: 5 }, { at: [lampX, fy + 1.66, lampZ], color: warm, power: 0.75, aim: [0, 1, 0], cone: 0.45, reach: 4 })
  const sideX = 2.75
  add('club-side-table', [turned([[0, 0.6], [0.24, 0.6], [0.25, 0.612], [0.25, 0.626], [0.24, 0.636], [0, 0.636]], sideX, fy, lampZ, 28), turned([[0.2, 0], [0.19, 0.03], [0.05, 0.06], [0.028, 0.12], [0.045, 0.3], [0.024, 0.45], [0.05, 0.6]], sideX, fy, lampZ, 18)], darkMat)
  kit.place('candles', 'club-candles', [{ at: [sideX - 0.36, fy + 0.637, lampZ], scale: 0.9 }], { tweak: flames })
  lights.push({ at: [sideX, fy + 1.45, lampZ - 0.05], color: flameTone, power: 0.8, reach: 4 })

  // --- the fireplace (right wall) ------------------------------------------------------------------------------------
  const fz = Math.min(1.55, hz * 0.4)
  const fire = (g: THREE.BufferGeometry, along: number, y: number, off = 0) => hang(g, 'e', fz + along, fy + y, room, off)
  const mant: THREE.BufferGeometry[] = [fire(block(2.0, 0.055, 0.42, 0, 0, 0, 0.016), 0, 1.22, 0.21), fire(block(1.9, 0.05, 0.36, 0, 0, 0, 0.014), 0, 1.17, 0.18), fire(block(1.78, 0.2, 0.28, 0, 0, 0, 0.006), 0, 1.045, 0.14)]
  for (const s of [-1, 1]) {
    mant.push(
      fire(block(0.3, 0.1, 0.34, 0, 0, 0, 0.01), s * 0.74, 0.07, 0.17),
      fire(block(0.26, 0.83, 0.26, 0, 0, 0, 0.006), s * 0.74, 0.53, 0.13),
      fire(stepped(0.2, 0.7, [[0, 0], [0.02, 0.012], [0.03, 0.012], [0.045, -0.004]]), s * 0.74, 0.53, 0.262),
      // a carved bracket under the shelf
      fire(turned([[0, -0.07], [0.05, -0.06], [0.064, -0.02], [0.05, 0.02], [0.06, 0.05], [0, 0.07]], 0, 0, 0, 18).scale(1.5, 1, 1), s * 0.74, 1.045, 0.28),
    )
  }
  mant.push(fire(stepped(1.05, 0.13, [[0, 0], [0.012, 0.014], [0.022, 0.014], [0.036, 0.002]]), 0, 1.045, 0.281), fire(turned([[0, -0.02], [0.05, -0.012], [0.062, 0], [0.04, 0.012], [0.02, 0.022], [0, 0.026]], 0, 0, 0, 20).rotateX(Math.PI / 2), 0, 1.045, 0.29))
  // slips round the opening and the hearth stone
  mant.push(fire(block(1.24, 0.12, 0.2, 0, 0, 0, 0.004), 0, 0.89, 0.1), fire(block(0.1, 0.84, 0.2, 0, 0, 0, 0.004), -0.57, 0.42, 0.1), fire(block(0.1, 0.84, 0.2, 0, 0, 0, 0.004), 0.57, 0.42, 0.1), fire(block(2.0, 0.045, 0.72, 0, 0, 0, 0.012), 0, 0.0225, 0.36))
  add('club-fireplace', mant, whiteMarble)
  kit.solid(hx - 0.14, fz, 0.28, 1.9, 0.86, 1.22)
  for (const s of [-1, 1]) kit.solid(hx - 0.13, fz + s * 0.74, 0.26, 0.28, 0, 0.9)
  const soot = deps.surface('brick', q, 1.1)
  add('club-firebox', [
    // clear of the skirting behind it and of the marble slips beside it
    fire(metric(new THREE.PlaneGeometry(1.06, 0.84)), 0, 0.44, 0.058),
    fire(metric(new THREE.PlaneGeometry(0.2, 0.84).rotateY(Math.PI / 2)), -0.515, 0.44, 0.12),
    fire(metric(new THREE.PlaneGeometry(0.2, 0.84).rotateY(-Math.PI / 2)), 0.515, 0.44, 0.12),
  ], new THREE.MeshStandardMaterial({ name: 'firebox', color: 0x5a4a42, map: soot.map, normalMap: soot.normalMap, roughness: 0.95 }))
  const bark = deps.surface('planks', q, 2.2)
  add('club-hearth-logs', [
    fire(new THREE.CylinderGeometry(0.05, 0.056, 0.7, 14).rotateZ(Math.PI / 2 + 0.05), 0.02, 0.17, 0.2),
    fire(new THREE.CylinderGeometry(0.045, 0.05, 0.6, 14).rotateZ(Math.PI / 2 - 0.2).rotateY(0.2), -0.04, 0.24, 0.17),
    fire(new THREE.CylinderGeometry(0.04, 0.046, 0.52, 14).rotateZ(Math.PI / 2 + 0.34).rotateY(-0.15), 0.07, 0.27, 0.22),
    // split wood stacked beside the hearth
    ...Array.from({ length: 11 }, (_, i) => {
      const row = i < 5 ? 0 : i < 9 ? 1 : 2
      const k = i - [0, 5, 9][row]!
      return fire(new THREE.CylinderGeometry(0.052, 0.052, 0.34, 7).rotateX(Math.PI / 2).rotateZ(i), 1.18 + k * 0.108 + row * 0.054, 0.056 + row * 0.092, 0.2)
    }),
  ], new THREE.MeshStandardMaterial({ name: 'charred-wood', color: 0x9a7a60, map: bark.map, normalMap: bark.normalMap, roughness: 0.95 }))
  const iron = new THREE.MeshStandardMaterial({ name: 'club-iron', color: 0x1d1b1a, metalness: 0.8, roughness: 0.55 })
  add('club-fire-irons', [
    fire(rod([-0.42, 0, 0], [0.42, 0, 0], 0.012), 0, 0.1, 0.24),
    ...[-0.4, -0.2, 0, 0.2, 0.4].map((x) => fire(rod([0, 0, -0.1], [0, 0.03, 0.12], 0.009), x, 0.1, 0.18)),
    ...[-0.42, 0.42].map((x) => fire(turned([[0.03, 0], [0.032, 0.01], [0.014, 0.03], [0.014, 0.24], [0.026, 0.27], [0.03, 0.3], [0.02, 0.33], [0, 0.345]], 0, 0, 0, 14), x, 0.046, 0.3)),
    // the stand with poker, shovel and brush
    fire(turned([[0, 0], [0.1, 0], [0.1, 0.012], [0.014, 0.03], [0.01, 0.62], [0.024, 0.64], [0, 0.68]], 0, 0, 0, 16), -1.16, 0, 0.24),
    ...[-0.07, 0, 0.07].map((x) => fire(rod([x, 0.08, 0.04], [x, 0.58, 0.03], 0.006), -1.16, 0, 0.24)),
  ], iron)
  const emberMat = new THREE.MeshStandardMaterial({ name: 'hearth-embers', color: 0x2c1107, emissive: new THREE.Color(0xd2470f), emissiveIntensity: 2.2, roughness: 0.93 })
  glow('club-hearth-embers', Array.from({ length: 22 }, (_, i) => fire(new THREE.IcosahedronGeometry(0.022 + (i % 3) * 0.007, 0).scale(1.2, 0.6, 1).rotateY(i * 2.4), (i - 10.5) * 0.032, 0.085 + (i % 2) * 0.012, 0.16 + (i % 4) * 0.028)), emberMat)
  lights.push(
    { at: [hx - 0.36, fy + 0.42, fz], color: flameTone, power: 1.05, reach: 5.5, soft: true },
    { at: [hx - 0.2, fy + 0.3, fz], color: flameTone, power: 0.3, reach: 1, soft: true },
  )
  kit.place('mirror', 'club-mirror', [{ at: [hx - 0.02, fy + 1.86, fz], turn: -Math.PI / 2, scale: [1.75, 1.3, 1.3] }], { fixed: true })
  kit.place('mantelclock', 'club-mantelclock', [{ at: [hx - 0.2, fy + 1.248, fz], turn: -Math.PI / 2, scale: 1.25 }], { fixed: true })
  kit.place('brassvase', 'club-vases', [{ at: [hx - 0.2, fy + 1.248, fz - 0.76], scale: 0.5 }, { at: [hx - 0.2, fy + 1.248, fz + 0.76], scale: 0.5 }], { together: true, fixed: true })

  // --- walls: paintings with their lamps, clock, cues, busts ----------------------------------------------------------
  type Picture = { wall: Wall; along: number; y: number; prop: 'painting-wide' | 'painting-tall'; scale: number; w: number; h: number }
  const pictures: Picture[] = [
    { wall: 's', along: 0, y: 1.82, prop: 'painting-wide', scale: 2.25, w: 1.36, h: 1.04 },
    { wall: 's', along: -1.65, y: 1.8, prop: 'painting-tall', scale: 1.18, w: 0.78, h: 0.9 },
    { wall: 's', along: 1.65, y: 1.8, prop: 'painting-tall', scale: 1.18, w: 0.78, h: 0.9 },
    { wall: 'e', along: -0.75, y: 1.8, prop: 'painting-wide', scale: 1.75, w: 1.05, h: 0.81 },
    { wall: 'w', along: -1.15, y: 1.82, prop: 'painting-wide', scale: 1.9, w: 1.15, h: 0.88 },
    { wall: 'w', along: -2.75, y: 1.8, prop: 'painting-tall', scale: 1.2, w: 0.8, h: 0.92 },
  ]
  const turn: Record<Wall, number> = { n: 0, s: Math.PI, w: Math.PI / 2, e: -Math.PI / 2 }
  const spotAt = (wall: Wall, along: number, y: number, off: number): [number, number, number] =>
    wall === 'n' ? [along, fy + y, -hz + off] : wall === 's' ? [-along, fy + y, hz - off] : wall === 'w' ? [-hx + off, fy + y, -along] : [hx - off, fy + y, along]
  const canvasTex = painted(512, 384, landscape(4))
  add('club-art', pictures.map((p) => {
    const g = new THREE.PlaneGeometry(p.w - 0.1, p.h - 0.1)
    return hang(g, p.wall, p.along, fy + p.y, room, 0.02)
  }), new THREE.MeshStandardMaterial({ name: 'club-art', map: canvasTex, roughness: 0.55 }))
  add('art-frames', pictures.map((p) => hang(stepped(p.w, p.h, [[0, 0], [0, 0.03], [0.012, 0.04], [0.03, 0.04], [0.05, 0.022], [0.06, 0.018]], true), p.wall, p.along, fy + p.y, room, 0.004)), brass)
  for (const kind of ['painting-wide', 'painting-tall'] as const)
    kit.place(kind, `club-${kind}`, pictures.filter((p) => p.prop === kind).map((p) => ({ at: spotAt(p.wall, p.along, p.y, 0.012), turn: turn[p.wall], scale: p.scale })), { together: true, fixed: true, standIn: ['club-art', 'art-frames'] })
  add('club-picture-lights', pictures.flatMap((p) => [
    hang(rod([0, 0, 0], [0, 0.05, 0.14], 0.006), p.wall, p.along, fy + p.y + p.h / 2 + 0.03, room),
    hang(new THREE.CylinderGeometry(0.02, 0.02, Math.min(0.5, p.w * 0.45), 14, 1, true, 0.4, Math.PI * 1.35).rotateZ(Math.PI / 2), p.wall, p.along, fy + p.y + p.h / 2 + 0.08, room, 0.15),
  ]), new THREE.MeshStandardMaterial({ name: 'club-brass2', color: 0xc79a4e, metalness: 1, roughness: 0.27, side: THREE.DoubleSide }))
  glow('club-picture-bulbs', pictures.map((p) => hang(new THREE.CylinderGeometry(0.008, 0.008, Math.min(0.46, p.w * 0.42), 8).rotateZ(Math.PI / 2), p.wall, p.along, fy + p.y + p.h / 2 + 0.076, room, 0.15)), new THREE.MeshStandardMaterial({ name: 'picture-bulb', color: 0x000000, emissive: warm, emissiveIntensity: 5 }))
  for (const p of pictures) {
    const at = spotAt(p.wall, p.along, p.y + p.h / 2 + 0.1, 0.3)
    const inward: [number, number, number] = p.wall === 's' ? [0, -0.85, 0.53] : p.wall === 'n' ? [0, -0.85, -0.53] : p.wall === 'w' ? [-0.53, -0.85, 0] : [0.53, -0.85, 0]
    lights.push({ at, color: warm, power: 0.75, aim: inward, cone: 0.35, reach: 2.6, soft: true })
  }

  // the long-case clock between the paintings, the cue rack, a bust on its column
  const clockZ = 0.35
  add('club-clock-case', [hang(block(0.5, 2.0, 0.3, 0, 0, 0, 0.012), 'w', -clockZ, fy + 1.0, room, 0.17)], darkMat)
  kit.place('clock', 'club-clock', [{ at: [-hx + 0.24, fy, clockZ], turn: Math.PI / 2 }], { fixed: true, standIn: ['club-clock-case'], tweak: (m, part) => (part.endsWith('glass') ? undefined : m.color.setScalar(2.4)) })
  kit.solid(-hx + 0.22, clockZ, 0.4, 0.5, 0, 2.1)
  const rackZ = -0.75
  const onW = (g: THREE.BufferGeometry, z: number, y: number, off = 0) => hang(g, 'w', -z, fy + y, room, off)
  const cues = 7
  add('club-cue-rack', [
    onW(stepped(1.0, 1.66, [[0, 0], [0, 0.026], [0.05, 0.026], [0.056, 0.012], [0.066, 0.01]]), rackZ, 1.24, 0.004),
    onW(block(1.08, 0.05, 0.13, 0, 0, 0, 0.012), rackZ, 0.42, 0.08), onW(block(1.0, 0.035, 0.09, 0, 0, 0, 0.01), rackZ, 1.62, 0.07), onW(block(1.12, 0.05, 0.12, 0, 0, 0, 0.016), rackZ, 2.09, 0.06),
  ], darkMat)
  const shaft: THREE.BufferGeometry[] = []
  const butt: THREE.BufferGeometry[] = []
  const ring: THREE.BufferGeometry[] = []
  for (let i = 0; i < cues; i++) {
    const z = rackZ - 0.4 + (i * 0.8) / (cues - 1)
    butt.push(onW(turned([[0, 0], [0.0145, 0], [0.0145, 0.02], [0.0135, 0.6], [0.0125, 0.62]], 0, 0, 0, 14), z, 0.445, 0.09))
    shaft.push(onW(turned([[0.0118, 0.63], [0.0065, 1.42], [0.0062, 1.425]], 0, 0, 0, 12), z, 0.445, 0.09))
    ring.push(onW(turned([[0.0128, 0.6], [0.0132, 0.605], [0.0132, 0.63], [0.012, 0.634]], 0, 0, 0, 14), z, 0.445, 0.09), onW(turned([[0.0064, 1.425], [0.0064, 1.45], [0, 1.452]], 0, 0, 0, 10), z, 0.445, 0.09))
  }
  add('club-cue-butts', butt, woodMat('cue-butt', 0x4a1f16, 0.2, 1))
  add('club-cue-shafts', shaft, new THREE.MeshPhysicalMaterial({ name: 'maple', color: 0xd9b888, roughness: 0.3, clearcoat: 0.8 }))
  add('club-cue-rings', ring, new THREE.MeshStandardMaterial({ name: 'ivory', color: 0xe9e0cc, roughness: 0.4 }))
  // slate score board on the right wall
  const sb = -2.45
  const onE = (g: THREE.BufferGeometry, z: number, y: number, off = 0) => hang(g, 'e', z, fy + y, room, off)
  add('club-scoreboard', [onE(stepped(1.16, 0.74, [[0, 0], [0, 0.034], [0.06, 0.034], [0.07, 0.022], [0.08, 0.02]], true), sb, 1.76, 0.003), onE(block(1.26, 0.05, 0.1, 0, 0, 0, 0.014), sb, 2.15, 0.05), onE(block(1.2, 0.04, 0.1, 0, 0, 0, 0.012), sb, 1.38, 0.05)], darkMat)
  add('club-score-slate', onE(new THREE.PlaneGeometry(1.0, 0.58), sb, 1.76, 0.022), new THREE.MeshStandardMaterial({ name: 'slate', map: painted(1024, 594, slate), roughness: 0.85 }))
  add('club-sb-rails', [1.9, 1.62].flatMap((h) => [onE(rod([-0.47, 0, 0], [0.47, 0, 0], 0.005), sb, h, 0.05), ...[-0.3, 0.12].map((x) => onE(block(0.03, 0.05, 0.016, 0, 0, 0, 0.004), sb + x, h, 0.05))]), brass)

  const bz = -2.0
  add('club-pedestal', [turned([[0, 0], [0.19, 0], [0.19, 0.07], [0.16, 0.09], [0.15, 0.12], [0.125, 0.16], [0.115, 0.9], [0.13, 0.95], [0.15, 0.97], [0.18, 1.0], [0.18, 1.06], [0, 1.06]], -hx + 0.32, fy, bz, 32), turned([[0, 0], [0.19, 0], [0.19, 0.07], [0.16, 0.09], [0.15, 0.12], [0.125, 0.16], [0.115, 0.9], [0.13, 0.95], [0.15, 0.97], [0.18, 1.0], [0.18, 1.06], [0, 1.06]], hx - 0.34, fy, -1.62, 32)], whiteMarble)
  kit.place('bust', 'club-busts', [{ at: [-hx + 0.32, fy + 1.06, bz], turn: Math.PI / 2 + 0.3, scale: 1.05 }, { at: [hx - 0.34, fy + 1.06, -1.62], turn: -Math.PI / 2 - 0.4, scale: 1.05 }])

  // --- wall sconces: brass arms with two shaded candles ----------------------------------------------------------------
  const sconces: [Wall, number][] = [['e', -1.6 + 0.02], ['e', 2.75], ['w', -2.0], ['w', 1.6], ['s', -2.55], ['s', 2.55], ['n', bx - barLen / 2 - 0.36]]
  const arms: THREE.BufferGeometry[] = []
  const shades: THREE.BufferGeometry[] = []
  for (const [wall, along] of sconces) {
    arms.push(hang(turned([[0, -0.13], [0.03, -0.12], [0.045, -0.06], [0.03, 0], [0.045, 0.07], [0.02, 0.13], [0, 0.15]], 0, 0, 0, 18).scale(1, 1, 0.35), wall, along, fy + 1.98, room, 0.008))
    for (const s of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([[0, -0.03, 0.01], [s * 0.05, -0.09, 0.07], [s * 0.11, -0.06, 0.11], [s * 0.115, 0.01, 0.11]].map((p) => new THREE.Vector3(...(p as [number, number, number]))))
      arms.push(hang(new THREE.TubeGeometry(curve, 16, 0.007, 8), wall, along, fy + 1.98, room), hang(turned([[0, 0], [0.026, 0.004], [0.03, 0.014], [0.012, 0.02], [0.011, 0.08]], s * 0.115, 0.005, 0.11, 14), wall, along, fy + 1.98, room))
      shades.push(hang(new THREE.CylinderGeometry(0.036, 0.075, 0.1, 22, 1, true).translate(s * 0.115, 0.115, 0.11), wall, along, fy + 1.98, room))
    }
    const at = spotAt(wall, along, 2.08, 0.13)
    lights.push({ at, color: warm, power: 0.95, reach: 4.5, soft: true })
  }
  add('sconces', arms, brass)
  glow('sconce-shades', shades, new THREE.MeshStandardMaterial({ name: 'sconce-shade', color: 0x8a7452, emissive: warm, emissiveMap: shadeTexture(), emissiveIntensity: 1.9, side: THREE.DoubleSide, roughness: 0.8 }))

  // --- chandeliers over lounge and entrance -----------------------------------------------------------------------------
  const chand: [number, number][] = [[0, hz - 1.45], [-hx + 1.7, -hz + 1.6]]
  add('club-chandelier', chand.flatMap(([x, z]) => [rod([x, top - 0.14, z], [x, fy + 2.3, z], 0.01), new THREE.TorusGeometry(0.34, 0.014, 10, 40).rotateX(Math.PI / 2).translate(x, fy + 2.3, z), ...Array.from({ length: 8 }, (_, i) => turned([[0.02, 0], [0.024, 0.01], [0.01, 0.02], [0.01, 0.09], [0, 0.095]], x + Math.cos(i * 0.785) * 0.34, fy + 2.31, z + Math.sin(i * 0.785) * 0.34, 10))]), brass)
  kit.place('chandelier', 'club-chandelier-model', chand.map(([x, z], i) => ({ at: [x, top - 0.13, z] as const, turn: i, scale: 1.02 })), {
    standIn: ['club-chandelier'],
    tweak: (m, part) => {
      if (!part.endsWith('glass')) return
      m.emissive.copy(warm)
      m.emissiveIntensity = 1.6
      m.opacity = 0.7
    },
  })
  for (const [x, z] of chand) lights.push({ at: [x, fy + 2.25, z], color: warm, power: 3.4, reach: 7 })
  // the table lamp's spill on floor and walls
  lights.push({ at: [0, 1.25, 0], color: warm, power: 8, aim: [0, -1, 0], cone: 0.12, reach: 8 })

  // --- fire in motion ----------------------------------------------------------------------------------------------------
  const motion: RoomMotion = { time: 0, strength: 1 }
  let fireLight: THREE.PointLight | null = null
  if (rich) {
    const flame = glow('wash-hearth-flame', fire(new THREE.PlaneGeometry(0.94, 0.72), 0, 0.46, 0.19), hearthFlame(motion, detailed))
    flame.userData[SKIP_OVERRIDE] = true
    // the one live light of the room: the flicker of the fire on hearth, carpet and chairs
    fireLight = new THREE.PointLight(flameTone, 1.6, hx - 0.5 - t.length / 2 - tableDims(t).rail, 2)
    fireLight.name = 'bar-light'
    fireLight.position.set(hx - 0.5, fy + 0.5, fz)
    kit.g.add(fireLight)
    const lamp = fireLight
    kit.g.userData.update = (dt: number, _camera: THREE.Camera, strength: number) => {
      const at = (motion.time += dt)
      motion.strength = strength
      const flick = strength * (Math.sin(at * 2.9) * 0.4 + Math.sin(at * 6.7 + 1) * 0.25 + Math.sin(at * 13.1) * 0.15)
      emberMat.emissiveIntensity = 2.2 + flick * 0.7
      lamp.intensity = 1.6 + flick * 0.7
    }
  }
  kit.fixed('floor*', 'walls', 'panelling', 'cap-rail', 'dado-brass', 'ceiling*', 'bar-cabinet', 'bar-finial', 'bar-backlight', 'bar-shelves', 'club-shelf-rails', 'bar-bottle*', 'club-art', 'art-frames', 'club-picture*', 'sconce*', 'club-cue*', 'club-scoreboard', 'club-score-slate', 'club-sb-rails', 'club-fire*', 'club-hearth*', 'club-clock-case', 'club-bookcase')
  return kit.finish()
}

/** Candle flames of a model: they glow by themselves. */
function flames(m: THREE.MeshStandardMaterial, part: string): void {
  if (part.endsWith('flame')) {
    m.emissive.setRGB(1, 0.55, 0.18)
    m.emissiveIntensity = 5
    m.color.setRGB(0, 0, 0)
  } else if (part.endsWith('candles')) {
    m.emissive.setRGB(0.5, 0.26, 0.09)
    m.emissiveIntensity = 0.25
  }
}

/** Light inside a cloth shade: brightest in the lower half, darker towards the rims (v runs up). */
function shadeTexture(): THREE.CanvasTexture | null {
  return painted(64, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h)
    gr.addColorStop(0, '#5a4020')
    gr.addColorStop(0.45, '#c79a5c')
    gr.addColorStop(0.72, '#fff0cc')
    gr.addColorStop(1, '#b98a4c')
    g.fillStyle = gr
    g.fillRect(0, 0, w, h)
    g.fillStyle = 'rgba(70,40,10,0.35)'
    g.fillRect(0, 0, w, 5)
    g.fillRect(0, h - 5, w, 5)
  })
}

/** Evening landscape in oil (stand-in for the paintings). */
const landscape = (seed: number) => (g: CanvasRenderingContext2D, w: number, h: number): void => {
  const r = seeded(seed)
  const sky = g.createLinearGradient(0, 0, 0, h * 0.6)
  sky.addColorStop(0, '#4a5560')
  sky.addColorStop(0.7, '#b08e5e')
  sky.addColorStop(1, '#d9b77a')
  g.fillStyle = sky
  g.fillRect(0, 0, w, h)
  for (let k = 0; k < 4; k++) {
    g.fillStyle = ['#5c5b48', '#454833', '#333822', '#232613'][k]!
    g.beginPath()
    g.moveTo(0, h)
    let y = h * (0.5 + k * 0.11)
    for (let x = 0; x <= w; x += 8) {
      y += (r() - 0.5) * 7
      g.lineTo(x, y)
    }
    g.lineTo(w, h)
    g.fill()
  }
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${40 + r() * 60},${40 + r() * 40},${15 + r() * 20},0.3)`
    g.fillRect(r() * w, h * 0.6 + r() * h * 0.4, 3 + r() * 7, 2)
  }
}

/** The score slate: columns, chalk strokes and names. */
function slate(g: CanvasRenderingContext2D, w: number, h: number): void {
  const r = seeded(77)
  g.fillStyle = '#1d211f'
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 70; i++) {
    g.fillStyle = `rgba(190,196,190,${0.015 + r() * 0.03})`
    g.beginPath()
    g.ellipse(r() * w, r() * h, w * 0.13, h * 0.05, r() * 3, 0, Math.PI * 2)
    g.fill()
  }
  g.strokeStyle = g.fillStyle = 'rgba(226,222,206,0.82)'
  g.lineCap = 'round'
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(w / 2, h * 0.1)
  g.lineTo(w / 2, h * 0.92)
  g.moveTo(w * 0.05, h * 0.2)
  g.lineTo(w * 0.95, h * 0.2)
  g.stroke()
  g.font = `italic ${h * 0.1}px Georgia, serif`
  g.textAlign = 'center'
  g.fillText('Home', w * 0.26, h * 0.155)
  g.fillText('Visitors', w * 0.74, h * 0.155)
  for (const [x0, rows] of [[0.08, [5, 5, 3]], [0.56, [5, 4]]] as const)
    rows.forEach((n, row) => {
      for (let i = 0; i < n; i++) {
        const x = w * x0 + Math.min(i, 3) * w * 0.045
        const y = h * (0.3 + row * 0.2)
        g.beginPath()
        if (i === 4) {
          g.moveTo(w * x0 - 12, y + h * 0.11)
          g.lineTo(w * x0 + w * 0.15, y + h * 0.02)
        } else {
          g.moveTo(x + r() * 4, y)
          g.lineTo(x + r() * 6, y + h * 0.13)
        }
        g.stroke()
      }
    })
}
