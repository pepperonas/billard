import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import { kelvinColor } from './lighting.ts'
import type { Quality } from './quality.ts'
import { tableDims } from './table-geom.ts'
import { loadSurface, plankTexture, type TexName } from './textures.ts'

/**
 * The club round the table, in half-darkness: a dark wooden floor, walls with dark panelling, and behind the far
 * long side a bar made of plain shapes — counter with a warm underglow, a back-lit bottle shelf, pendant bulbs,
 * stools. No text, no logos. Three.js space, cloth at y = 0, the floor at the table's floor height.
 */

type Surface = (name: TexName, q: Quality, perMetre: number) => { map: THREE.Texture | null; normalMap: THREE.Texture | null }

/** Room size round the table: free space on each side (m) — a cue length and a step. */
export const ROOM_GAP = { x: 2.8, z: 3.4 } as const
const ROOM_H = 3.1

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

export function buildRoom(t: Table, q: Quality, surface: Surface = loadSurface, planks: (q: Quality) => THREE.Texture | null = plankTexture): THREE.Group {
  const g = new THREE.Group()
  g.name = 'room'
  const fy = tableDims(t).floor
  const hx = t.length / 2 + ROOM_GAP.x
  const hz = t.width / 2 + ROOM_GAP.z
  const warm = kelvinColor(2700)
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z)
  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, shadow = { cast: false, receive: true }) => {
    const m = new THREE.Mesh(geo, mat)
    m.name = name
    m.castShadow = shadow.cast
    m.receiveShadow = shadow.receive
    g.add(m)
    return m
  }

  // --- floor: dark lacquered boards (procedural planks) ---------------------------------------------------------
  const wood = surface('wood', q, 0.9)
  const floorGeo = new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2)
  // UVs in metres, the grain along x
  const uv = floorGeo.attributes.uv!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * hx, uv.getY(i) * 2 * hz)
  add('floor', floorGeo.translate(0, fy, 0), new THREE.MeshStandardMaterial({ name: 'floor', color: 0x3c2a1f, map: planks(q), roughness: 0.6 }))

  // --- walls and ceiling: one inward-facing box, warm dark plaster ----------------------------------------------
  const wallGeo = new THREE.BoxGeometry(2 * hx, ROOM_H, 2 * hz).translate(0, fy + ROOM_H / 2, 0)
  add('walls', wallGeo, new THREE.MeshStandardMaterial({ name: 'plaster', color: 0x2b2420, roughness: 0.95, side: THREE.BackSide }))

  // dark wood panelling, 1.05 m high, with a cap rail
  const ph = 1.05
  const pd = 0.03
  const panel = mergeGeometries([
    box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
    box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
    box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
    box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
    box(2 * hx, 0.04, 0.06, 0, fy + ph, -hz + 0.03),
    box(2 * hx, 0.04, 0.06, 0, fy + ph, hz - 0.03),
    box(0.06, 0.04, 2 * hz, -hx + 0.03, fy + ph, 0),
    box(0.06, 0.04, 2 * hz, hx - 0.03, fy + ph, 0),
  ])!
  add('panelling', panel, new THREE.MeshStandardMaterial({ name: 'panel', color: 0x3a2418, map: wood.map, roughness: 0.5 }))

  // --- the bar along the far wall (−z: behind the table from the spectator view) ---------------------------------
  const barLen = Math.min(3.6, 2 * hx - 1.6)
  const bx = hx - 0.8 - barLen / 2 // towards the +x end
  const wallZ = -hz
  const cz = wallZ + 1.3 // counter centre
  const counterH = 1.08
  const counter = mergeGeometries([
    box(barLen, counterH - 0.05, 0.55, bx, fy + (counterH - 0.05) / 2, cz),
    box(barLen + 0.12, 0.05, 0.68, bx, fy + counterH - 0.025, cz + 0.03), // the top, overhanging towards the room
    box(barLen, 0.04, 0.04, bx, fy + 0.22, cz + 0.33), // foot rail
  ])!
  add('bar-counter', counter, new THREE.MeshStandardMaterial({ name: 'bar-wood', color: 0x4a2c1c, map: wood.map, roughness: 0.38 }), { cast: false, receive: true })
  // a warm strip under the counter's top edge, and one along the foot
  const glow = mergeGeometries([
    box(barLen, 0.012, 0.012, bx, fy + counterH - 0.06, cz + 0.37),
    box(barLen - 0.1, 0.01, 0.01, bx, fy + 0.04, cz + 0.29),
  ])!
  add('bar-glow', glow, new THREE.MeshStandardMaterial({ name: 'bar-glow', color: 0x000000, emissive: warm, emissiveIntensity: 3 }), { cast: false, receive: false })

  // back shelf: a glowing back panel behind three shelves of bottle silhouettes
  const shelfX = bx
  const backZ = wallZ + 0.04
  add(
    'bar-backlight',
    box(barLen - 0.2, 0.95, 0.01, shelfX, fy + 1.62, backZ),
    new THREE.MeshStandardMaterial({ name: 'bar-backlight', color: 0x000000, emissive: kelvinColor(2100), emissiveIntensity: 0.4 }),
    { cast: false, receive: false },
  )
  const shelves = mergeGeometries([1.2, 1.55, 1.9, 2.2].map((h) => box(barLen - 0.1, 0.025, 0.24, shelfX, fy + h, wallZ + 0.14)))!
  add('bar-shelves', shelves, new THREE.MeshStandardMaterial({ name: 'shelf', color: 0x24160e, roughness: 0.5 }))
  const r = rand(11)
  const perShelf = q === 'low' ? 10 : 16
  // a bottle of unit height and radius: body, shoulder, neck, lip
  const bottleGeo = new THREE.LatheGeometry(
    [[0, 0], [1, 0], [1, 0.6], [0.8, 0.7], [0.32, 0.8], [0.3, 0.97], [0.36, 1], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)),
    q === 'low' ? 6 : 10,
  )
  const bottles = new THREE.InstancedMesh(
    bottleGeo,
    new THREE.MeshStandardMaterial({ name: 'bottle', color: 0xffffff, roughness: 0.12, metalness: 0.2 }),
    3 * perShelf,
  )
  bottles.name = 'bar-bottles'
  const mtx = new THREE.Matrix4()
  const glass = [0x3d2a12, 0x1f3a22, 0x4a3820, 0x26323c, 0x5a2a18]
  let n = 0
  for (const h of [1.2, 1.55, 1.9]) {
    for (let i = 0; i < perShelf; i++) {
      const x = shelfX - (barLen - 0.35) / 2 + ((barLen - 0.35) * (i + 0.2 + r() * 0.6)) / perShelf
      const tall = 0.24 + r() * 0.1
      const rad = 0.03 + r() * 0.012
      mtx.makeScale(rad, tall, rad).setPosition(x, fy + h + 0.0125, wallZ + 0.12 + r() * 0.06)
      bottles.setMatrixAt(n, mtx)
      bottles.setColorAt(n, new THREE.Color(glass[Math.floor(r() * glass.length)]!))
      n++
    }
  }
  bottles.castShadow = false
  g.add(bottles)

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
  // a weak warm light from the bulbs so the counter and the stools read as shapes
  const barLight = new THREE.PointLight(warm, 1.6, 4.5, 2)
  barLight.name = 'bar-light'
  barLight.position.set(bx, fy + 2.0, cz + 0.25)
  g.add(barLight)

  // stools in front of the counter
  const stools: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 4
    const z = cz + 0.75
    stools.push(new THREE.CylinderGeometry(0.19, 0.17, 0.06, 16).translate(x, fy + 0.76, z))
    stools.push(new THREE.CylinderGeometry(0.025, 0.03, 0.73, 8).translate(x, fy + 0.365, z))
    stools.push(new THREE.CylinderGeometry(0.2, 0.22, 0.03, 16).translate(x, fy + 0.015, z))
    stools.push(new THREE.TorusGeometry(0.15, 0.008, 6, 20).rotateX(Math.PI / 2).translate(x, fy + 0.3, z))
  }
  add('bar-stools', mergeGeometries(stools)!, new THREE.MeshStandardMaterial({ name: 'stool', color: 0x1c1410, metalness: 0.4, roughness: 0.45 }))

  // two wall sconces on the side wall (+x) and one on the near-left wall, small warm points in the dark
  const sconces: THREE.BufferGeometry[] = []
  for (const z of [-hz * 0.35, hz * 0.35]) sconces.push(new THREE.SphereGeometry(0.05, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(Math.PI / 2).translate(hx - 0.02, fy + 1.75, z))
  sconces.push(new THREE.SphereGeometry(0.05, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-Math.PI / 2).translate(-hx + 0.02, fy + 1.75, -hz * 0.4))
  add('sconces', mergeGeometries(sconces)!, new THREE.MeshStandardMaterial({ name: 'sconce', color: 0x000000, emissive: warm, emissiveIntensity: 8, side: THREE.DoubleSide }), { cast: false, receive: false })

  return g
}
