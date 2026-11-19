import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { buildLighting, kelvinColor, lampHidden, lampSize, SHADOW_MARGIN } from '../../client/src/render/lighting.ts'
import { buildRoom } from '../../client/src/render/room.ts'
import { disposeTree } from '../../client/src/render/dispose.ts'
import { LEVELS, type Quality } from '../../client/src/render/quality.ts'

const tables = [makeTable('pool'), makeTable('snooker')]

/** Normalised device coordinates of a world point as the shadow camera sees it. */
function ndc(light: THREE.SpotLight, p: THREE.Vector3): THREE.Vector3 {
  light.parent!.updateMatrixWorld(true)
  light.shadow.updateMatrices(light)
  return p.clone().project(light.shadow.camera)
}

describe('lamp', () => {
  it('is at least 60 % of the table length and sits over the table centre, for pool and snooker', () => {
    for (const t of tables) {
      expect(lampSize(t).length).toBeGreaterThanOrEqual(0.6 * t.length)
      const { group } = buildLighting(t, 'high')
      const shade = group.getObjectByName('lamp-shade') as THREE.Mesh
      shade.geometry.computeBoundingBox()
      group.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(shade)
      expect(box.max.x - box.min.x).toBeGreaterThanOrEqual(0.6 * t.length)
      expect((box.max.x + box.min.x) / 2).toBeCloseTo(0, 6)
      expect((box.max.z + box.min.z) / 2).toBeCloseTo(0, 6)
      expect(box.min.y).toBeGreaterThan(0.6) // high enough above the cloth to play under
      disposeTree(group)
    }
  })

  it('has an emissive underside (the diffuser) in the warm lamp colour', () => {
    const { group } = buildLighting(tables[0]!, 'medium')
    const diff = group.getObjectByName('lamp-diffuser') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    expect(diff.material.emissiveIntensity).toBeGreaterThan(0)
    expect(diff.material.emissive.r).toBeGreaterThan(diff.material.emissive.b)
    disposeTree(group)
  })

  it('3200 K is warm white: red full, green less, blue least', () => {
    const c = kelvinColor(3200)
    expect(c.r).toBeCloseTo(1, 2)
    expect(c.g).toBeLessThan(c.r)
    expect(c.b).toBeLessThan(c.g)
    expect(c.b).toBeGreaterThan(0.15) // linear (sRGB ≈ 0.49)
    // a hotter source is bluer
    expect(kelvinColor(6500).b).toBeGreaterThan(c.b)
  })

  it('is hidden for cameras above it (top and high spectator views), shown for views from below', () => {
    for (const t of tables) {
      expect(lampHidden(t, { x: 0, y: 4, z: 0 })).toBe(true)
      expect(lampHidden(t, { x: -t.length * 0.62, y: 2, z: 2.5 })).toBe(true)
      // low views across the table and close-ups see the lamp from below
      expect(lampHidden(t, { x: -t.length / 2 - 0.9, y: 0.75, z: t.width / 2 + 1.5 })).toBe(false)
      expect(lampHidden(t, { x: 0.5, y: 0.3, z: 0.4 })).toBe(false)
    }
  })
})

describe('shadow light', () => {
  it('casts no shadow map on low', () => {
    for (const t of tables) {
      const { shadowLight, group } = buildLighting(t, 'low')
      expect(shadowLight.castShadow).toBe(false)
      disposeTree(group)
    }
  })

  it('map size per level; soft (wider radius) from high up', () => {
    const want: Record<Quality, number> = { low: 0, medium: 1024, high: 2048, ultra: 4096 }
    for (const q of LEVELS) {
      if (q === 'low') continue
      const { shadowLight, group } = buildLighting(tables[1]!, q)
      expect(shadowLight.castShadow).toBe(true)
      expect(Math.max(shadowLight.shadow!.mapSize.x, shadowLight.shadow!.mapSize.y)).toBe(want[q])
      if (q !== 'medium') expect(shadowLight.shadow!.radius).toBeGreaterThan(2)
      disposeTree(group)
    }
  })

  it('the shadow camera covers the table plus 0.1 m (pool and snooker), and not much more', () => {
    for (const t of tables)
      for (const q of ['medium', 'ultra'] as Quality[]) {
        const { shadowLight, group } = buildLighting(t, q)
        const light = shadowLight as THREE.SpotLight
        const hx = t.length / 2 + SHADOW_MARGIN
        const hz = t.width / 2 + SHADOW_MARGIN
        expect(SHADOW_MARGIN).toBeGreaterThanOrEqual(0.1)
        // corners of the cloth plus margin, on the cloth and at rail height (rails and balls cast from there)
        for (const y of [0, t.railH, 2 * t.R])
          for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
            const p = ndc(light, new THREE.Vector3(sx! * hx, y, sz! * hz))
            expect(Math.abs(p.x), `${t.kind} ${q} x at ${y}`).toBeLessThanOrEqual(1)
            expect(Math.abs(p.y), `${t.kind} ${q} y at ${y}`).toBeLessThanOrEqual(1)
            expect(p.z).toBeGreaterThan(-1)
            expect(p.z).toBeLessThan(1)
          }
        // tight: 0.25 m beyond the margin is outside on both axes (no texels wasted on the room)
        expect(Math.abs(ndc(light, new THREE.Vector3(hx + 0.25, 0, 0)).x)).toBeGreaterThan(1)
        expect(Math.abs(ndc(light, new THREE.Vector3(0, 0, hz + 0.25)).y)).toBeGreaterThan(1)
        disposeTree(group)
      }
  })

  it('a ball airborne up to 0.3 m still casts (inside the near plane)', () => {
    for (const t of tables) {
      const { shadowLight, group } = buildLighting(t, 'high')
      expect(ndc(shadowLight as THREE.SpotLight, new THREE.Vector3(0, 0.3, 0)).z).toBeGreaterThan(-1)
      disposeTree(group)
    }
  })

  it('the light cone reaches the table corners', () => {
    for (const t of tables) {
      const { shadowLight, group } = buildLighting(t, 'medium')
      const s = shadowLight as THREE.SpotLight
      group.updateMatrixWorld(true)
      const from = s.getWorldPosition(new THREE.Vector3())
      const corner = new THREE.Vector3(t.length / 2, 0, t.width / 2).sub(from).normalize()
      const angle = Math.acos(corner.dot(new THREE.Vector3(0, -1, 0)))
      // fully lit out to the cushions' ends (inside the inner cone at least along the long axis)
      const end = new THREE.Vector3(t.length / 2, 0, 0).sub(from).normalize()
      expect(Math.acos(end.dot(new THREE.Vector3(0, -1, 0)))).toBeLessThan(s.angle * (1 - s.penumbra))
      expect(angle).toBeLessThan(s.angle)
      disposeTree(group)
    }
  })

  it('a RectAreaLight for broad highlights from high up only', () => {
    for (const q of LEVELS) {
      const { group } = buildLighting(tables[0]!, q)
      let n = 0
      group.traverse((o) => {
        if ((o as THREE.RectAreaLight).isRectAreaLight) n++
      })
      expect(n, q).toBe(q === 'high' || q === 'ultra' ? 1 : 0)
      disposeTree(group)
    }
  })
})

describe('room', () => {
  const stub = () => ({ map: null, normalMap: null })
  it('a floor below the table, a bar with emissive lights, nothing above the lamp blocking it', () => {
    for (const t of tables) {
      const room = buildRoom(t, 'high', stub, () => null)
      const floor = room.getObjectByName('floor') as THREE.Mesh
      room.updateMatrixWorld(true)
      expect(new THREE.Box3().setFromObject(floor).max.y).toBeLessThan(-0.7)
      let emissive = 0
      room.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
        if (m && m.emissive && m.emissiveIntensity > 0 && m.emissive.getHex() !== 0) emissive++
      })
      expect(emissive).toBeGreaterThanOrEqual(2)
      // the room leaves space round the table: walls at least 1.5 m (a cue length) from the cushions
      const wall = room.getObjectByName('walls') as THREE.Mesh
      const b = new THREE.Box3().setFromObject(wall)
      expect(b.max.x).toBeGreaterThan(t.length / 2 + 1.5)
      expect(-b.min.z).toBeGreaterThan(t.width / 2 + 1.5)
      disposeTree(room)
    }
  })
})

describe('disposeTree', () => {
  it('frees geometries, materials, textures and lights (shadow maps) once each', () => {
    const geo = new THREE.BoxGeometry()
    const tex = new THREE.Texture()
    const mat = new THREE.MeshStandardMaterial({ map: tex })
    const root = new THREE.Group()
    const light = new THREE.SpotLight()
    root.add(new THREE.Mesh(geo, mat), new THREE.Mesh(geo, mat), light)
    const counts = new Map<object, number>()
    for (const o of [geo, tex, mat])
      o.addEventListener('dispose', () => counts.set(o, (counts.get(o) ?? 0) + 1))
    const spy = vi.spyOn(light, 'dispose')
    disposeTree(root)
    expect([...counts.values()]).toEqual([1, 1, 1])
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
