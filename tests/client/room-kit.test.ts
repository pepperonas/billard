import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { disposeTree } from '../../client/src/render/dispose.ts'
import type { PropLoader } from '../../client/src/render/props.ts'
import type { Quality } from '../../client/src/render/quality.ts'
import { refreshRoomOccluders, updateRoomOccluders } from '../../client/src/render/room-fade.ts'
import { cushion, hang, roomKit, type PropState } from '../../client/src/render/room-kit.ts'
import { buildRoom } from '../../client/src/render/room.ts'

const table = makeTable('pool')
const tick = () => new Promise((r) => setTimeout(r))
const cube: PropLoader = () => Promise.resolve([{ geometry: new THREE.BoxGeometry(1, 1, 1), material: new THREE.MeshStandardMaterial() }])
const names = (g: THREE.Object3D) => {
  const out: string[] = []
  g.traverse((o) => out.push(o.name))
  return out
}
const LOCATIONS = ['club', 'miami', 'dive'] as const

describe('room kit', () => {
  it('a model takes the place of its stand-in once it is revealed', async () => {
    const kit = roomKit(table, 'high', 3, cube)
    kit.add('box', new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
    kit.place('x', 'model', [{ at: [0, 0, 0] }, { at: [2, 0, 0] }], { standIn: ['box'] })
    const g = kit.finish()
    const state = g.userData.props as PropState
    expect(state.pending).toBe(1)
    await tick()
    expect(state.pending).toBe(0)
    expect(names(g)).toContain('box')
    expect(g.getObjectByName('props')!.visible).toBe(false)
    state.reveal()
    expect(names(g)).not.toContain('box')
    expect(names(g)).toEqual(expect.arrayContaining(['model-1', 'model-2']))
    expect(g.getObjectByName('props')!.visible).toBe(true)
  })

  it('a model that does not come (offline) leaves the stand-in and holds nothing up', async () => {
    const kit = roomKit(table, 'high', 3, () => Promise.reject(new Error('offline')))
    kit.add('box', new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
    kit.place('x', 'model', [{ at: [0, 0, 0] }], { standIn: ['box'] })
    const g = kit.finish()
    await tick()
    const state = g.userData.props as PropState
    expect(state.pending).toBe(0)
    state.reveal()
    expect(names(g)).toContain('box')
  })

  it('asks for no model on low and for no heavy one on medium', () => {
    const asked: string[] = []
    const spy: PropLoader = (n) => (asked.push(n), new Promise(() => undefined))
    for (const q of ['low', 'medium', 'high'] as const) {
      const kit = roomKit(table, q, 3, spy)
      kit.place(`${q}-light`, 'a', [{ at: [0, 0, 0] }])
      kit.place(`${q}-heavy`, 'b', [{ at: [0, 0, 0] }], { heavy: true })
    }
    expect(asked).toEqual(['medium-light', 'high-light', 'high-heavy'])
  })

  it('a cushion has no broken points', () => {
    for (const g of [cushion(1, 0.5, 0.1), cushion(1, 0.6, 0.1, 5, 3)]) for (const v of g.attributes.position!.array) expect(Number.isFinite(v)).toBe(true)
  })

  it('hangs things on the inner side of each wall, facing the room', () => {
    for (const [w, axis, sign] of [['n', 'z', 1], ['s', 'z', -1], ['w', 'x', 1], ['e', 'x', -1]] as const) {
      const g = hang(new THREE.PlaneGeometry(1, 1), w, 0, 1, { hx: 3, hz: 2 }, 0.1)
      g.computeBoundingBox()
      expect(new THREE.Vector3().fromBufferAttribute(g.attributes.normal as THREE.BufferAttribute, 0)[axis]).toBeCloseTo(sign, 5)
      expect(Math.abs(g.boundingBox!.min[axis])).toBeCloseTo((axis === 'x' ? 3 : 2) - 0.1, 5)
    }
  })
})

describe('fading', () => {
  const setup = (o: Record<string, unknown>) => {
    const room = new THREE.Group()
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2, 0.4).translate(0, 0.5, 2), new THREE.MeshStandardMaterial())
    m.name = 'statue'
    Object.assign(m.userData, o)
    room.add(m)
    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.05, 50)
    cam.position.set(0, 0.5, 4)
    cam.lookAt(0, 0, 0)
    cam.updateMatrixWorld(true)
    const run = () => {
      for (let i = 0; i < 60; i++) updateRoomOccluders(room, cam, 0.05, new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(0, 0, -1))
      return (m.material as THREE.MeshStandardMaterial).opacity
    }
    return { room, m, run }
  }
  it('furniture before the cue ball fades, what is fixed to the wall never does', () => {
    expect(setup({}).run()).toBeLessThan(0.3)
    expect(setup({ fixed: true }).run()).toBe(1)
  })
  it('a model is judged by the outline of its pieces', () => {
    const at = (x: number) => new THREE.Box3(new THREE.Vector3(x - 0.2, -0.5, 1.8), new THREE.Vector3(x + 0.2, 1.5, 2.2))
    expect(setup({ outlines: [at(0)] }).run()).toBeLessThan(0.3)
    expect(setup({ outlines: [at(-3), at(3)] }).run()).toBe(1)
  })
  it('beams under the ceiling are gone while the camera is up among them, and only then', () => {
    const s = setup({})
    s.room.userData.overhead = 1.6
    const beam = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 0.2).translate(0, 2, 0), new THREE.MeshStandardMaterial())
    beam.name = 'ceiling-beams-old'
    beam.userData.fixed = true
    s.room.add(beam)
    s.run()
    expect(beam.visible).toBe(true)
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(0, 2.4, 0.01)
    updateRoomOccluders(s.room, cam, 0.05, new THREE.Vector3(0, 0.03, 0))
    expect(beam.visible).toBe(false)
  })

  it('every room says from where the camera is among its beams', () => {
    for (const l of LOCATIONS) for (const kind of ['pool', 'snooker'] as const) {
      const g = buildRoom(makeTable(kind), 'low', { surface: (() => ({ map: null, normalMap: null })) as never, backlight: () => null, wash: () => null }, l)
      const from = g.userData.overhead as number
      g.traverse((o) => {
        if (!o.name.startsWith('ceiling-') || !(o as THREE.Mesh).isMesh || o.name === 'ceiling-pipes' || o.name === 'ceiling-beams-old') return
        // nothing hangs lower than where it starts to vanish (pipes and braces run down in the corners)
        expect(new THREE.Box3().setFromObject(o).min.y, `${l} ${o.name}`).toBeGreaterThan(from)
      })
    }
  }, 30_000)

  it('new furniture while something is faded: the faded state is not taken for the real one', () => {
    const s = setup({})
    s.run()
    refreshRoomOccluders(s.room)
    expect((s.m.material as THREE.MeshStandardMaterial).opacity).toBe(1)
  })
})

describe('the three rooms', () => {
  const surface = (() => ({ map: null, normalMap: null })) as never
  const build = (location: (typeof LOCATIONS)[number], q: Quality, kind: 'pool' | 'snooker' = 'pool', prop?: PropLoader) =>
    buildRoom(makeTable(kind), q, { surface, backlight: () => null, wash: () => null, ...(prop ? { prop } : {}) }, location)

  it('build on every level and table with sound geometry and light', () => {
    for (const l of LOCATIONS)
      for (const [q, kind] of [['low', 'pool'], ['medium', 'snooker'], ['high', 'pool']] as const) {
        const g = build(l, q, kind)
        let tris = 0
        g.traverse((o) => {
          const m = o as THREE.Mesh
          if (!m.isMesh) return
          const p = m.geometry.attributes.position!
          tris += ((m.geometry.index?.count ?? p.count) / 3) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1)
          for (const k of ['position', 'bakeD', 'bakeA']) {
            const a = m.geometry.attributes[k]
            if (a) expect(a.array.every(Number.isFinite), `${l} ${q} ${m.name} ${k}`).toBe(true)
          }
        })
        expect(tris, `${l} ${q}`).toBeLessThan({ low: 180_000, medium: 240_000, high: 580_000 }[q])
        disposeTree(g)
      }
  }, 60_000)

  it('every model a room asks for is there in both sizes, and none lies unused', () => {
    const asked = new Set<string>()
    for (const l of LOCATIONS) build(l, 'high', 'pool', (n) => (asked.add(n), new Promise(() => undefined)))
    const dir = 'client/public/assets/prop'
    expect([...asked].sort()).toEqual(readdirSync(dir).filter((f) => !f.startsWith('.')).sort())
    const licences = readFileSync('client/public/assets/LICENSES.md', 'utf8')
    for (const n of asked) {
      const doc = JSON.parse(readFileSync(`${dir}/${n}/${n}.gltf`, 'utf8')) as { images?: { uri: string }[]; extensionsRequired?: string[] }
      for (const { uri } of doc.images ?? []) {
        expect(existsSync(`${dir}/${n}/${uri}`), uri).toBe(true)
        expect(existsSync(`${dir}/${n}/${uri.replace(/-(\d+)\./, (_, s: string) => `-${Number(s) / 2}.`)}`), uri).toBe(true)
      }
      // nothing the page would need a decoder for (its CSP allows no wasm)
      for (const x of doc.extensionsRequired ?? []) expect(['KHR_mesh_quantization', 'EXT_texture_webp', 'KHR_texture_transform']).toContain(x)
      expect(licences, n).toContain(`prop/${n}`)
    }
  })

  it('only the light show and the fire are live lights', () => {
    const count = (l: (typeof LOCATIONS)[number], q: Quality) => {
      let n = 0
      build(l, q).traverse((o) => {
        if ((o as THREE.Light).isLight) n++
      })
      return n
    }
    for (const l of LOCATIONS) expect(count(l, 'low')).toBe(0)
    expect(LOCATIONS.map((l) => count(l, 'high'))).toEqual([1, 3, expect.any(Number)])
  })
})

describe('a model that is loaded already', () => {
  it('stands in the room the moment it is built (the room it replaces frees what the new one does not hold), lit like the others', () => {
    const map = new THREE.Texture()
    const parts = [{ geometry: new THREE.BoxGeometry(1, 1, 1), material: new THREE.MeshStandardMaterial({ map }) }]
    const prop: PropLoader = Object.assign(() => Promise.reject(new Error('not asked')), { now: () => parts })
    const kit = roomKit(table, 'high', 2.6, prop)
    kit.lights.push({ at: [0, 1, 0], color: new THREE.Color(1, 1, 1), power: 3 })
    kit.place('chair', 'chair-model', [{ at: [1, 0, 1] }])
    const g = kit.finish()
    expect((g.userData.props as PropState).pending).toBe(0)
    const chair = g.getObjectByName('chair-model') as THREE.Mesh
    expect((chair.material as THREE.MeshStandardMaterial).map).toBe(map)
    expect(chair.geometry.attributes.bakeD!.count).toBe(chair.geometry.attributes.position!.count)
    expect(chair.geometry.index).not.toBeNull()
  })
})
