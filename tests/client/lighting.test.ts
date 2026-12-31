import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { SKIP_OVERRIDE } from '../../client/src/render/post.ts'
import { buildLighting, cameraTarget, kelvinColor, LAMP_FADE, LampFade, lampBlocks, lampBox, lampSize, lampTarget, SHADOW_MARGIN, spotHeight, updateLamp } from '../../client/src/render/lighting.ts'
import { buildRoom, metreUV } from '../../client/src/render/room.ts'
import { disposeTree } from '../../client/src/render/dispose.ts'
import { LEVELS, QUALITY, type Quality } from '../../client/src/render/quality.ts'
import { contactStrength } from '../../client/src/render/balls.ts'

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

  it('the shells are unlit (the key light above cannot paint them), every lamp material is transparent from the start', () => {
    const { lamp, group } = buildLighting(tables[0]!, 'high')
    const shade = lamp.getObjectByName('lamp-shade') as THREE.Mesh
    expect((shade.material as THREE.Material).type).toBe('MeshBasicMaterial')
    lamp.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m) expect(m.transparent, m.name).toBe(true)
    })
    disposeTree(group)
  })
})

describe('lamp fade', () => {
  it('target: 1 below the start near the rim, 0 above the band, smooth and monotonic between', () => {
    for (const t of tables) {
      const top = lampSize(t).bottom + lampSize(t).depth
      expect(lampTarget(t, 0.3)).toBe(1)
      expect(lampTarget(t, top + LAMP_FADE.start)).toBe(1)
      expect(lampTarget(t, top + LAMP_FADE.start + LAMP_FADE.band)).toBe(0)
      expect(lampTarget(t, 4)).toBe(0)
      expect(lampTarget(t, top + LAMP_FADE.start + LAMP_FADE.band / 2)).toBeCloseTo(0.5, 6)
      let prev = 1
      for (let y = top + LAMP_FADE.start; y <= top + 0.5; y += 0.01) {
        const v = lampTarget(t, y)
        expect(v).toBeLessThanOrEqual(prev + 1e-12)
        // no jump bigger than a smoothstep over the band allows (no pop)
        expect(prev - v).toBeLessThan(0.06)
        prev = v
      }
    }
  })

  it('opacity starts at the target, then eases towards it (no pop on a camera cut)', () => {
    const f = new LampFade()
    f.update(0, 1 / 60)
    expect(f.opacity).toBe(0)
    expect(f.visible).toBe(false)
    f.update(1, 1 / 60)
    expect(f.opacity).toBeGreaterThan(0)
    expect(f.opacity).toBeLessThan(0.3)
    for (let i = 0; i < 60; i++) f.update(1, 1 / 60)
    expect(f.opacity).toBeGreaterThan(0.99)
    expect(f.visible).toBe(true)
  })

  it('draw state has hysteresis: off below hideBelow, on again only above showAbove', () => {
    const f = new LampFade()
    f.update(1, 0)
    f.opacity = LAMP_FADE.hideBelow * 0.5
    f.update(f.opacity, 0)
    expect(f.visible).toBe(false)
    // between the two thresholds it stays as it was
    f.opacity = (LAMP_FADE.hideBelow + LAMP_FADE.showAbove) / 2
    f.update(f.opacity, 0)
    expect(f.visible).toBe(false)
    f.opacity = LAMP_FADE.showAbove * 1.5
    f.update(f.opacity, 0)
    expect(f.visible).toBe(true)
    f.opacity = (LAMP_FADE.hideBelow + LAMP_FADE.showAbove) / 2
    f.update(f.opacity, 0)
    expect(f.visible).toBe(true)
  })

  it('updateLamp scales every material by its own base opacity and hides the lamp from the top view', () => {
    const t = tables[1]!
    const { lamp, group } = buildLighting(t, 'medium')
    // low beside the table, looking across under the lamp
    const low = camAt(new THREE.Vector3(0, 0.8, 2.5), new THREE.Vector3(0, 0, 0))
    updateLamp(lamp, t, low, 1 / 60)
    expect(lamp.visible).toBe(true)
    const diff = lamp.getObjectByName('lamp-diffuser') as THREE.Mesh
    expect((diff.material as THREE.Material).opacity).toBe(1)
    const top = camAt(new THREE.Vector3(0, 4, 0.01), new THREE.Vector3(0, 0, 0))
    for (let i = 0; i < 120; i++) updateLamp(lamp, t, top, 1 / 60)
    expect(lamp.visible).toBe(false)
    expect((diff.material as THREE.Material).opacity).toBeLessThan(0.01)
    disposeTree(group)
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

  it('soft in world terms: the penumbra width (radius × texel size) grows from medium to high and ultra keeps it', () => {
    for (const t of tables) {
      const soft = (q: Quality) => {
        const { shadowLight, group } = buildLighting(t, q)
        const s = shadowLight.shadow
        disposeTree(group)
        // the frustum is the same on every level, so texel size ∝ 1 / map size
        return s.radius / s.mapSize.x
      }
      expect(soft('high')).toBeGreaterThan(soft('medium'))
      expect(soft('ultra')).toBeGreaterThanOrEqual(soft('high'))
      expect(QUALITY.ultra.shadowRadius).toBeGreaterThanOrEqual(10)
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
      const room = buildRoom(t, 'high', { surface: stub, backlight: () => null, wash: () => null })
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

describe('room details', () => {
  it('nothing but the floor faces up in the floor plane (a coplanar face z-fights: the blocky floor artefact)', () => {
    const stub = () => ({ map: null, normalMap: null })
    for (const t of tables) {
      const room = buildRoom(t, 'high', { surface: stub, backlight: () => null, wash: () => null })
      room.updateMatrixWorld(true)
      const floorY = new THREE.Box3().setFromObject(room.getObjectByName('floor')!).max.y
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      const c = new THREE.Vector3()
      room.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh || m.name === 'floor' || m.name === 'floor-shadow' || (m as THREE.InstancedMesh).isInstancedMesh) return
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry
        const p = g.attributes.position!
        for (let i = 0; i < p.count; i += 3) {
          a.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)
          b.fromBufferAttribute(p, i + 1).applyMatrix4(m.matrixWorld)
          c.fromBufferAttribute(p, i + 2).applyMatrix4(m.matrixWorld)
          const flat = [a, b, c].every((v) => Math.abs(v.y - floorY) < 0.005)
          // the side that is drawn: front by winding, back for BackSide, both for DoubleSide
          const ny = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).y
          const side = (m.material as THREE.Material).side
          const up = side === THREE.DoubleSide ? ny !== 0 : side === THREE.BackSide ? ny < 0 : ny > 0
          expect(flat && up, `${t.kind} ${m.name}`).toBe(false)
        }
      })
      disposeTree(room)
    }
  })

  it('metre UVs: a 6 m rail spans 6 units of texture, a 3 cm face 0.03 (no stretch)', () => {
    const g = metreUV(new THREE.BoxGeometry(6, 0.04, 0.03).translate(1, 2, 3))
    const uv = g.attributes.uv!
    let umin = Infinity
    let umax = -Infinity
    for (let i = 0; i < uv.count; i++) {
      umin = Math.min(umin, uv.getX(i))
      umax = Math.max(umax, uv.getX(i))
    }
    expect(umax - umin).toBeCloseTo(6, 6)
  })

  it('no bar point light on low (the emission carries the bar), one from medium up', () => {
    const stub = () => ({ map: null, normalMap: null })
    for (const q of LEVELS) {
      const room = buildRoom(tables[0]!, q, { surface: stub, backlight: () => null, wash: () => null })
      let lights = 0
      room.traverse((o) => {
        if ((o as THREE.Light).isLight) lights++
      })
      expect(lights, q).toBe(q === 'low' ? 0 : 1)
      disposeTree(room)
    }
  })

  it('the room asks for its own wood texture (another key than the table: disposing it leaves the table alone)', () => {
    const asked: [string, number][] = []
    const surface = (name: string, _q: Quality, per: number) => {
      asked.push([name, per])
      return { map: null, normalMap: null }
    }
    disposeTree(buildRoom(tables[0]!, 'high', { surface: surface as never, backlight: () => null, wash: () => null }))
    expect(asked.some(([n]) => n === 'herringbone')).toBe(true)
    // table.ts loads 'wood' at 0.9 per metre
    expect(asked.filter(([n]) => n === 'wood').every(([, p]) => p !== 0.9)).toBe(true)
  })

  it('contact shadows are weaker when a shadow map lies under the balls too', () => {
    expect(contactStrength('low')).toBeGreaterThan(contactStrength('medium'))
    expect(contactStrength('high')).toBe(contactStrength('medium'))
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

function camAt(pos: THREE.Vector3, look: THREE.Vector3): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(40, 1.6, 0.05, 50)
  c.position.copy(pos)
  c.lookAt(look)
  c.updateMatrixWorld()
  return c
}

describe('the lamp hangs higher and fades when it blocks the view', () => {
  it('hangs 1.2 m (pool) / 1.3 m (snooker) above the cloth, the key light moved up with it', () => {
    const pool = tables.find((t) => t.kind === 'pool')!
    const snooker = tables.find((t) => t.kind === 'snooker')!
    expect(lampSize(pool).bottom).toBe(1.2)
    expect(lampSize(snooker).bottom).toBe(1.3)
    expect(spotHeight(pool)).toBeCloseTo(2.3 + 0.28, 9)
    expect(spotHeight(snooker)).toBeCloseTo(2.9 + 0.3, 9)
    for (const t of tables) {
      const { group, lamp, shadowLight } = buildLighting(t, 'high')
      const box = new THREE.Box3().setFromObject(lamp.getObjectByName('lamp-shade')!)
      expect(box.min.y).toBeCloseTo(lampSize(t).bottom, 6)
      expect(shadowLight.position.y).toBe(spotHeight(t))
      // centre illuminance (intensity / H²) unchanged by the move
      expect(shadowLight.intensity / spotHeight(t) ** 2).toBeCloseTo(7, 9)
      // the padded box holds the shade
      const b = lampBox(t)
      expect(b.min.x).toBeLessThan(box.min.x)
      expect(b.max.x).toBeGreaterThan(box.max.x)
      expect(b.min.z).toBeLessThan(box.min.z)
      expect(b.max.z).toBeGreaterThan(box.max.z)
      expect(b.min.y).toBeLessThan(box.min.y)
      expect(b.max.y).toBeGreaterThan(box.max.y)
      disposeTree(group)
    }
  })

  it('lampBlocks: a sight line under the lamp → false, one through the shade → true', () => {
    for (const t of tables) {
      const l = lampSize(t)
      // low camera at the table's end looking down the cloth: the line stays under the lamp
      expect(lampBlocks({ x: -t.length / 2 - 0.6, y: 0.7, z: 0 }, { x: t.length / 4, y: 0, z: 0 }, t)).toBe(false)
      // low camera beside the table looking across
      expect(lampBlocks({ x: 0, y: 0.8, z: 2.5 }, { x: 0, y: 0, z: 0 }, t)).toBe(false)
      // the stroke camera above and behind the cue ball looking at the far end through the shade
      expect(lampBlocks({ x: -t.length / 2 - 0.4, y: l.bottom + 0.6, z: 0 }, { x: t.length / 3, y: 0, z: 0 }, t)).toBe(true)
      // straight down through the middle of the lamp
      expect(lampBlocks({ x: 0, y: 3, z: 0 }, { x: 0, y: 0, z: 0 }, t)).toBe(true)
      // a camera inside the box counts as blocked
      expect(lampBlocks({ x: 0, y: l.bottom + 0.05, z: 0 }, { x: 0, y: 0, z: 0 }, t)).toBe(true)
      // a segment that ends before it reaches the lamp: false
      expect(lampBlocks({ x: -t.length / 2 - 0.4, y: l.bottom + 0.6, z: 0 }, { x: -t.length / 2 - 0.3, y: l.bottom + 0.5, z: 0 }, t)).toBe(false)
      // beside the lamp: past its long side
      expect(lampBlocks({ x: 0, y: 3, z: l.width / 2 + 0.3 }, { x: 0, y: 0, z: l.width / 2 + 0.3 }, t)).toBe(false)
    }
  })

  it('a camera high above: the height fade already takes the lamp away, lampBlocks agrees', () => {
    for (const t of tables) {
      expect(lampTarget(t, 4)).toBe(0)
      expect(lampBlocks({ x: 0, y: 4, z: 0.01 }, { x: 0, y: 0, z: 0 }, t)).toBe(true)
    }
  })

  it('cameraTarget: where the line of sight meets the cloth; level or up → 10 m ahead', () => {
    const c = camAt(new THREE.Vector3(-2, 1.5, 0), new THREE.Vector3(1, 0, 0))
    const p = cameraTarget(c)
    expect(p.x).toBeCloseTo(1, 6)
    expect(p.y).toBeCloseTo(0, 6)
    expect(p.z).toBeCloseTo(0, 6)
    const level = camAt(new THREE.Vector3(0, 1, 0), new THREE.Vector3(5, 1, 0))
    expect(cameraTarget(level).distanceTo(level.position)).toBeCloseTo(10, 6)
  })

  it('updateLamp fades the lamp out when it blocks the view, through the same smoothing, and back when it no longer does', () => {
    const t = tables[0]!
    const l = lampSize(t)
    const { lamp, group } = buildLighting(t, 'medium')
    // below the height fade, but the lamp between the camera and the far end
    const blocked = camAt(new THREE.Vector3(-l.length / 2 - 0.4, l.bottom + l.depth + 0.04, 0), new THREE.Vector3(t.length / 2, 0, 0))
    expect(lampTarget(t, blocked.position.y)).toBeGreaterThan(0)
    const f = () => lamp.userData.fade as LampFade
    updateLamp(lamp, t, blocked, 1 / 60)
    expect(f().opacity).toBe(0)
    const clear = camAt(new THREE.Vector3(-t.length / 2 - 0.6, 0.7, 0), new THREE.Vector3(t.length / 4, 0, 0))
    updateLamp(lamp, t, clear, 1 / 60)
    // eased, not popped
    expect(f().opacity).toBeGreaterThan(0)
    expect(f().opacity).toBeLessThan(0.3)
    for (let i = 0; i < 60; i++) updateLamp(lamp, t, clear, 1 / 60)
    expect(f().opacity).toBeGreaterThan(0.99)
    // blocked again: ≤ 0.05 within 0.3 s at 60 fps
    for (let i = 0; i < 18; i++) updateLamp(lamp, t, blocked, 1 / 60)
    expect(f().opacity).toBeLessThanOrEqual(0.05)
    // zoomed-back elevated aim view looking across the table: fades all the way out instead of resting semi-transparent over the back wall
    const zoomedAim = camAt(new THREE.Vector3(-t.length / 2 - 1.6, l.bottom + 0.12, 0), new THREE.Vector3(-0.2, 0, 0))
    for (let i = 0; i < 60; i++) updateLamp(lamp, t, zoomedAim, 1 / 60)
    expect(f().opacity).toBeLessThan(0.01)
    disposeTree(group)
  })
})

describe('a faded lamp leaves no trace', () => {
  it('the diffuser glow fades with the lamp (an HDR emitter at low opacity still adds light)', () => {
    const t = tables[0]!
    const { lamp, group } = buildLighting(t, 'high')
    const diff = lamp.getObjectByName('lamp-diffuser') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    const base = diff.material.emissiveIntensity
    expect(base).toBeGreaterThan(1)
    const low = camAt(new THREE.Vector3(0, 0.8, 2.5), new THREE.Vector3(0, 0, 0))
    updateLamp(lamp, t, low, 1 / 60)
    expect(diff.material.emissiveIntensity).toBe(base)
    expect(lamp.userData[SKIP_OVERRIDE]).toBe(false)
    const f = lamp.userData.fade as LampFade
    f.opacity = 0.05
    updateLamp(lamp, t, low, 0)
    // what the diffuser adds over the cloth: opacity × emissive ≤ opacity² × base
    expect(diff.material.opacity * diff.material.emissiveIntensity).toBeCloseTo(0.05 * 0.05 * base, 9)
    // the AO / depth passes draw it as a solid surface (override material): they must skip it while it fades
    expect(lamp.userData[SKIP_OVERRIDE]).toBe(true)
    disposeTree(group)
  })
})
