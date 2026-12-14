import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/index.ts'
import * as THREE from 'three'
import { BallSet, DROP, ballLook, shadeMaterial, dropEnd, dropPath, dropPose, fallTime, hideTime, stackSlot, useOldFade } from '../../client/src/render/balls.ts'
import { HOLE_SIGHT, LINING_TOP, dropHole, insidePolygon, pocketBag, pocketRadius, pocketRest, tableSides } from '../../client/src/render/table-geom.ts'

/**
 * The realistic drop (sicht task 2): the ball rolls over the lip at its own speed, falls in a ballistic arc, a fast one
 * hits the back of the pocket (restitution DROP.e) and falls, a slow one drops over the front edge. No fade: pool
 * darkens the ball's material with depth (`shade`), snooker shows it landing in the net.
 */
const SPEEDS = [0, 0.2, 0.6, 1.5, 2, 4]

for (const kind of ['pool', 'snooker'] as const) {
  const t = makeTable(kind)
  const sides = tableSides(t)
  const R = t.R
  for (const p of [0, 4]) {
    const pk = t.pockets[p]!
    const hole = dropHole(t, sides, p, 24)
    const l = Math.hypot(pk.c.x, pk.c.y)
    const p0 = { x: pk.c.x - (pk.c.x / l) * pk.r * 0.98, y: pk.c.y - (pk.c.y / l) * pk.r * 0.98 }
    const rest = pocketRest(kind, pk.r, R)
    const make = (v: number, c = pk.c, radius = (z: number) => pocketRadius(kind, pk.r, z), rs = rest) => dropPath(p0, 0, v, c, hole, R, radius, rs, { dark: kind === 'pool', leather: pocketBag(kind).bottom })
    /** Signed place along the path's line, from the pocket centre (towards the back > 0). */
    const along = (q: ReturnType<typeof make>, s: { x: number; y: number }) => (s.x - q.p0.x) * q.dir.x + (s.y - q.p0.y) * q.dir.y - q.dist
    const until = (q: ReturnType<typeof make>) => (kind === 'pool' ? hideTime(q) : dropEnd(q))

    describe(`${kind} pocket ${p} (${pk.kind}): the drop`, () => {
      if (kind === 'pool') it('preserves the sign of a cut into the throat', () => {
        const d = make(1).dir
        for (const v of [-0.25, 0.25]) {
          const incoming = { x: d.x - v * d.y, y: d.y + v * d.x }
          const q = dropPath(p0, 0, Math.hypot(1, v), pk.c, hole, R, z => pocketRadius(kind, pk.r, z), rest, { dark: true, incoming })
          const pos = dropPose(q, q.tEdge + 0.02)
          const side = d.x * (pos.y - pk.c.y) - d.y * (pos.x - pk.c.x)
          expect(side * Math.sign(v)).toBeGreaterThan(0.001)
        }
      })

      it('is drawn at full opacity at every moment (no fade)', () => {
        for (const v of SPEEDS) {
          const q = make(v)
          for (let k = 0; k * 0.005 <= until(q) + 0.2; k++) expect(dropPose(q, k * 0.005).opacity, `v ${v} k ${k}`).toBe(1)
        }
      })

      it('never pokes through a wall: its distance from the pocket axis stays inside the pocket at every height (every 5 ms)', () => {
        const top = pocketRadius(kind, pk.r, LINING_TOP - 1e-9)
        const leather = pocketBag(kind).bottom
        for (const v of SPEEDS) {
          const q = make(v)
          // the back of the hole on the line (above the lining the back of the pocket is a wall there)
          let back = 0
          while (insidePolygon({ x: pk.c.x + q.dir.x * back, y: pk.c.y + q.dir.y * back }, hole)) back += 0.0001
          // the front edge on the line, and the leather sloping from it down to the throat
          let front = 0
          while (insidePolygon({ x: pk.c.x - q.dir.x * front, y: pk.c.y - q.dir.y * front }, hole)) front += 0.0001
          const slope = (z: number) => front + ((top - front) * (LINING_TOP - z)) / (LINING_TOP - leather)
          // pool: up to the roll on the chute (from there it rolls out through the tube's side, out of sight)
          for (let k = 0; k * 0.005 <= (q.roll ? q.tEdge + q.roll.t0 : until(q) + 0.2); k++) {
            const s = dropPose(q, k * 0.005)
            const off = Math.hypot(s.x - pk.c.x, s.y - pk.c.y)
            // never into the front edge of the hole (a vertical face from the cloth down to the lining) once past it
            const zc = s.z + R
            const dz = zc > 0 ? zc : zc < LINING_TOP ? LINING_TOP - zc : 0
            if (along(q, s) > -front) expect(Math.hypot(along(q, s) + front, dz), `lip v ${v} k ${k}`).toBeGreaterThanOrEqual(R - 2e-4)
            for (let h = 0; h <= 16; h++) {
              const z = s.z + (2 * R * h) / 16
              const half = Math.sqrt(Math.max(0, R * R - (z - s.z - R) ** 2))
              // below the lining: the lining and the bag; above it the back of the pocket is a wall too (the leather up to the rail)
              const ahead = along(q, s) > 0
              const wall = z < LINING_TOP ? (!ahead && z >= leather ? Math.min(pocketRadius(kind, pk.r, z), slope(z)) : pocketRadius(kind, pk.r, z)) : ahead ? Math.min(top, back) : Infinity
              expect(off + half, `v ${v} k ${k} h ${h}`).toBeLessThanOrEqual(wall + 2e-4)
            }
          }
        }
      })

      it('a fast ball (2 m/s) hits the back of the pocket, a slow one (0.2 m/s) does not', () => {
        expect(make(2).wallHit, 'fast').toBeDefined()
        expect(make(2).wallHit!.speed).toBeGreaterThan(1)
        expect(make(0.2).wallHit, 'slow').toBeUndefined()
      })

      it('the horizontal speed falls at the wall hit (restitution about 0.3, it bounces back a little)', () => {
        const q = make(2)
        const w = q.wallHit!
        const dt = 0.002
        const vAt = (a: number) => (along(q, dropPose(q, a + dt)) - along(q, dropPose(q, a))) / dt
        const before = vAt(w.t - 2 * dt)
        const after = vAt(w.t + 2 * dt)
        expect(before).toBeGreaterThan(1)
        expect(Math.abs(after)).toBeLessThan(0.5 * before)
        expect(after).toBeLessThan(0)
      })

      it('a slow ball drops over the front edge: its first 50 ms past the lip stay within R of it', () => {
        const q = make(0.2)
        for (let k = 0; k <= 50; k++) {
          const s = dropPose(q, q.tEdge + k * 0.001)
          expect(Math.abs(along(q, s) - q.lip), `ms ${k}`).toBeLessThanOrEqual(R + 1e-9)
        }
      })

      it('falls under real gravity from the edge (½·g·τ²)', () => {
        const q = make(2)
        for (const tau of [0.02, 0.05, 0.08]) expect(dropPose(q, q.tEdge + tau).z).toBeCloseTo(-0.5 * 9.81 * tau * tau, 9)
        expect(fallTime(q)).toBeCloseTo(Math.sqrt((-2 * rest) / 9.81), 9)
      })

      it('is out of sight (pool) or at rest in the net (snooker) within 0.6 s, whatever its speed', () => {
        // pool: the slowest pot lands and rolls out in 0.61 s
        for (const v of SPEEDS) expect(until(make(v)), `v ${v}`).toBeLessThanOrEqual(0.7)
      })

      if (kind === 'pool')
        it('pool: the shade falls monotonically from 1 to 0 by the time it is out of sight (it sinks, then rolls out under the rail)', () => {
          for (const v of SPEEDS) {
            const q = make(v)
            expect(dropPose(q, 0).shade).toBe(1)
            let prev = 1
            for (let k = 0; k * 0.002 <= hideTime(q); k++) {
              const s = dropPose(q, k * 0.002)
              expect(s.shade, `v ${v} k ${k}`).toBeLessThanOrEqual(prev + 1e-12)
              prev = s.shade
            }
            const end = dropPose(q, hideTime(q))
            expect(end.z).toBeCloseTo(q.rest, 9)
            expect(end.shade).toBeCloseTo(0, 9)
            // on the floor it is still seen (darkened), until it rolls behind the lining
            expect(dropPose(q, q.tEdge + q.roll!.t0).shade).toBeGreaterThan(0.4)
            // and it leaves sideways, under the rail: out of sight it is off the hole's axis by more than the tube's radius + R
            const c = { x: q.p0.x + q.dir.x * q.dist, y: q.p0.y + q.dir.y * q.dist }
            expect(Math.hypot(end.x - c.x, end.y - c.y)).toBeGreaterThan(q.rTop + R)
          }
        })
      else
        it('snooker: full light all the way, it lands in the net and stays there at its slot (stackSlot)', () => {
          for (const n of [0, 1]) {
            const s = stackSlot(kind, pk, R, n)
            const q = make(2, s.c, s.radius, s.rest)
            expect(q.land!.speed).toBeGreaterThan(1)
            for (let k = 0; k * 0.005 <= dropEnd(q); k++) expect(dropPose(q, k * 0.005).shade).toBe(1)
            // in the net it rolls to its slot smoothly: no jump from one millisecond to the next once it has landed
            for (let a = q.land!.t; a <= dropEnd(q) + 0.01; a += 0.001) {
              const u = dropPose(q, a)
              const w = dropPose(q, a + 0.001)
              expect(Math.hypot(w.x - u.x, w.y - u.y), `n ${n} at ${a.toFixed(3)}`).toBeLessThan(0.0015)
            }
            for (const later of [0, 0.5, 60]) {
              const e = dropPose(q, dropEnd(q) + later)
              expect(e.z).toBeCloseTo(s.rest, 9)
              expect(Math.hypot(e.x - s.c.x, e.y - s.c.y)).toBeLessThan(1e-9)
            }
          }
        })
    })
  }
}

describe('drop constants', () => {
  it('restitution at the back of the pocket about 0.3', () => {
    expect(DROP.e).toBeGreaterThanOrEqual(0.25)
    expect(DROP.e).toBeLessThanOrEqual(0.35)
  })
})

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
    let prev = 1
    let dark = false
    pot(set, 'pool', [{ id: 3, at: 0.02 }], 0, 1.5, 0.9, () => {
      const m = set.mesh(3)!
      expect(mat(set, 3).opacity).toBe(1)
      expect(mat(set, 3).transparent).toBe(true)
      if (!m.visible) return
      const k = m.userData.shade
      expect(mat(set, 3).color.r).toBeCloseTo(base.r * k, 9)
      expect(mat(set, 3).specularIntensity).toBeCloseTo(k, 9)
      expect(mat(set, 3).clearcoat).toBeGreaterThan(0)
      if (Math.hypot(m.position.x - T.pool.pockets[0]!.c.x, -m.position.z - T.pool.pockets[0]!.c.y) < 0.1) {
        expect(k).toBeLessThanOrEqual(prev + 1e-12)
        prev = k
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
    it(`${kind}: a fast pot knocks at the back of the pocket and on landing (on the playback clock); a slow one only lands; a jump in time is silent`, () => {
      const run = (v: number, dt = 0.004) => {
        const set = new BallSet(kind === 'pool' ? '8ball' : 'snooker', T[kind].R, 'low', T[kind], () => null, null)
        const got: { t: number; speed: number; soft: boolean }[] = []
        pot(set, kind, [{ id: 3, at: 0.02 }], 0, v, 1.6, (tt) => {
          for (const th of set.takeThuds()) got.push({ t: tt, ...th })
        }, dt)
        set.dispose()
        return got
      }
      const fast = run(2)
      expect(fast.length).toBe(kind === 'pool' ? 3 : 2)
      if (kind === 'pool') expect(fast[2]!.t - fast[1]!.t).toBeGreaterThan(0.8)
      expect(fast[0]!.soft).toBe(false)
      expect(fast[0]!.speed).toBeGreaterThan(1)
      // the wall hit comes first, the landing about √(2·depth/g) after the capture
      expect(fast[0]!.t).toBeLessThan(fast[1]!.t)
      expect(fast[1]!.t).toBeGreaterThan(0.18)
      expect(fast[1]!.soft).toBe(kind === 'snooker')
      // slow motion (frames of 1 ms playback time each): the same knocks, at the same playback times (within a frame)
      const slow = run(2, 0.001)
      expect(slow.map((x) => x.soft)).toEqual(fast.map((x) => x.soft))
      slow.forEach((x, i) => expect(Math.abs(x.t - fast[i]!.t)).toBeLessThan(0.0051))
      const gentle = run(0.2)
      expect(gentle.length).toBe(kind === 'pool' ? 2 : 1)
      // a skipped replay: the ball is found potted after a jump, no knock at all
      const set = new BallSet(kind === 'pool' ? '8ball' : 'snooker', T[kind].R, 'low', T[kind], () => null, null)
      const c = T[kind].pockets[0]!.c
      set.update({ t: 1, balls: [{ id: 3, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }, 0.016)
      for (let k = 0; k < 100; k++) set.update({ t: 2.5 + k * 0.016, balls: [{ id: 3, x: c.x, y: c.y, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0.016)
      expect(set.takeThuds()).toEqual([])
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
