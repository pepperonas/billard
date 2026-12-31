import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/index.ts'
import * as THREE from 'three'
import { BallSet, ballLook, shadeMaterial, useOldFade } from '../../client/src/render/balls.ts'

describe('BallSet: the drop on screen', () => {
  const T = { pool: makeTable('pool'), snooker: makeTable('snooker') }
  /** Ball `id` rolls at `v` m/s into pocket `p` (towards its centre), captured at 0.98 r; frames of `dt` until `end`. */
  function pot(set: BallSet, kind: 'pool' | 'snooker', ids: { id: number; at: number }[], p: number, v: number, end: number, each?: (t: number) => void, dt = 0.004) {
    const t = T[kind]
    const pk = t.pockets[p]!
    const l = Math.hypot(pk.c.x, pk.c.y)
    const u = { x: pk.c.x / l, y: pk.c.y / l }
    // ball `id` is captured at time `at`; before it, it rolls in; after it, the snapshot says potted at the capture point
    const pos = (at: number, tt: number) => {
      const d = pk.r * 0.98 + v * Math.max(0, at - tt)
      return { x: pk.c.x - u.x * d, y: pk.c.y - u.y * d }
    }
    for (let tt = 0; tt <= end + 1e-9; tt += dt) {
      set.update({ t: tt, balls: ids.map(({ id, at }) => ({ id, ...pos(at, tt), z: 0, wx: 0, wy: 0, wz: 0, potted: tt >= at, out: false })) }, tt === 0 ? 0 : dt)
      each?.(tt)
    }
  }
  const mat = (set: BallSet, id: number) => set.mesh(id)!.material as THREE.MeshPhysicalMaterial

  it('pool: full opacity every frame; the material darkens (colour, specular, clearcoat scaled, never a program switch) as it sinks', () => {
    const set = new BallSet('8ball', T.pool.R, 'low', T.pool, () => null, null)
    const base = new THREE.Color(ballLook('8ball', 3).color)
    let dark = false
    pot(set, 'pool', [{ id: 3, at: 0.02 }], 0, 1.5, 6, () => {
      const m = set.mesh(3)!
      expect(mat(set, 3).opacity).toBe(1)
      expect(mat(set, 3).transparent).toBe(true)
      if (!m.visible) return
      const k = m.userData.shade
      expect(mat(set, 3).color.r).toBeCloseTo(base.r * k, 9)
      expect(mat(set, 3).specularIntensity).toBeCloseTo(k, 9)
      expect(mat(set, 3).clearcoat).toBeGreaterThan(0)
      if (Math.hypot(m.position.x - T.pool.pockets[0]!.c.x, -m.position.z - T.pool.pockets[0]!.c.y) < 0.1) {
        if (k < 0.3) dark = true
      }
    })
    expect(dark).toBe(true)
    // in the ball return: full light again
    expect(set.mesh(3)!.userData.shade).toBe(1)
    expect(mat(set, 3).color.r).toBeCloseTo(base.r, 9)
    set.dispose()
  })

  it('debug &oldfade=1 (the e2e counter): the pool ball fades out instead, its material untouched', () => {
    useOldFade(true)
    try {
      const set = new BallSet('8ball', T.pool.R, 'low', T.pool, () => null, null)
      let faded = false
      pot(set, 'pool', [{ id: 3, at: 0.02 }], 0, 1.5, 0.9, () => {
        if (set.mesh(3)!.visible && mat(set, 3).opacity < 0.5) faded = true
        expect(set.mesh(3)!.userData.shade).toBe(1)
      })
      expect(faded).toBe(true)
      set.dispose()
    } finally {
      useOldFade(false)
    }
  })

  for (const kind of ['pool', 'snooker'] as const)
    it(`${kind}: a fast pot knocks at the leather before it lands, a slow one only lands; a jump in time is silent`, () => {
      const run = (v: number) => {
        const set = new BallSet(kind === 'pool' ? '8ball' : 'snooker', T[kind].R, 'low', T[kind], () => null, null)
        const got: { t: number; speed: number; kind: string }[] = []
        pot(set, kind, [{ id: 3, at: 0.02 }], 0, v, 1.2, (tt) => {
          for (const k of set.takeKnocks()) got.push({ t: tt, ...k })
        })
        set.dispose()
        return got
      }
      const floor = kind === 'pool' ? 'boot' : 'net'
      const fast = run(2)
      expect(fast[0]!.kind).toBe('leather')
      expect(fast[0]!.speed).toBeGreaterThan(1.5)
      expect(fast.find((k) => k.kind === floor)!.t).toBeGreaterThan(fast[0]!.t)
      const slow = run(0.2)
      expect(slow.some((k) => k.kind === floor)).toBe(true)
      expect(slow.some((k) => k.kind === 'leather' && k.speed > 0.5)).toBe(false)
      const set = new BallSet(kind === 'pool' ? '8ball' : 'snooker', T[kind].R, 'low', T[kind], () => null, null)
      const c = T[kind].pockets[0]!.c
      set.update({ t: 1, balls: [{ id: 3, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }, 0.016)
      for (let k = 0; k < 100; k++) set.update({ t: 2.5 + k * 0.016, balls: [{ id: 3, x: c.x, y: c.y, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0.016)
      expect(set.takeKnocks()).toEqual([])
      set.dispose()
    })

  it('pool: two balls falling into one hole at the same time never pass through each other', () => {
    const t = T.pool
    const set = new BallSet('8ball', t.R, 'low', t, () => null, null)
    let both = 0
    let worst = Infinity
    pot(set, 'pool', [{ id: 3, at: 0.02 }, { id: 5, at: 0.05 }], 0, 1.2, 0.4, () => {
      const a = set.mesh(3)!
      const b = set.mesh(5)!
      if (!a.visible || !b.visible) return
      // both in the hole (not the return): below the cloth
      if (a.position.y - t.R > -1e-9 || b.position.y - t.R > -1e-9) return
      both++
      worst = Math.min(worst, a.position.distanceTo(b.position))
    })
    expect(both).toBeGreaterThan(5)
    expect(worst).toBeGreaterThanOrEqual(2 * t.R - 0.002)
    set.dispose()
  })
})

describe('shadeMaterial', () => {
  it('scales colour, specular, environment and clearcoat; at 0 the clearcoat stays above 0 (three keys its program on clearcoat > 0)', () => {
    const m = new THREE.MeshPhysicalMaterial({ color: '#2244aa', clearcoat: 1 })
    const base = m.color.clone()
    shadeMaterial(m, base, 0.25)
    expect(m.color.b).toBeCloseTo(base.b * 0.25, 12)
    expect([m.specularIntensity, m.envMapIntensity, m.clearcoat]).toEqual([0.25, 0.25, 0.25])
    shadeMaterial(m, base, 0)
    expect(m.color.getHex()).toBe(0)
    expect(m.clearcoat).toBeGreaterThan(0)
    shadeMaterial(m, base, 1)
    expect(m.color.equals(base)).toBe(true)
    expect(m.clearcoat).toBe(1)
    m.dispose()
  })
})
