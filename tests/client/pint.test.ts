import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { FULL, inner, PINT, pintOf, PintWorld, refillPint, type CueRod, type PintEvent } from '../../client/src/render/pint-world.ts'
import { cueAxis, type CueView } from '../../client/src/render/cue.ts'
import { lidOutline } from '../../client/src/render/beer-look.ts'
import { buildPint } from '../../client/src/render/pint.ts'
import { tableDims } from '../../client/src/render/table-geom.ts'

const table = makeTable('pool', true)
const DT = 1 / 60
const V = THREE.Vector3

/** The cue lies across the rail at height `h` above it, its shaft `x` m from the glass's middle. */
const rod = (w: PintWorld, x: number, h: number): CueRod => ({
  tip: new V(PINT.x + x, table.railH + h, w.glass.p.z + 0.7), axis: new V(0, 0, -1), length: 1.45, r0: 0.0065, r1: 0.015,
})
/** Sweeps the cue from beside the glass through its place at `v` m/s; then waits. */
function sweep(w: PintWorld, v: number, h: number, wait = 6): PintEvent[] {
  const got: PintEvent[] = []
  for (let t = 0; t < wait; t += DT) {
    w.update(DT, rod(w, Math.min(0.1, -0.09 + v * t), h))
    got.push(...w.takeEvents())
  }
  return got
}

describe('the pint on the rail', () => {
  it('stands still, full, and costs nothing until something touches it', () => {
    const w = new PintWorld(table)
    for (let i = 0; i < 120; i++) w.update(DT, null)
    expect(w.phase).toBe('standing')
    expect(w.busy).toBe(false)
    expect(w.glass.p.x).toBe(PINT.x)
    expect(w.takeEvents()).toEqual([])
  })

  it('knocked by the cue it goes over, spills, falls off the rail and breaks on the floor — in that order', () => {
    for (const h of [0.03, 0.06, 0.09]) for (const v of [0.3, 0.8, 2]) {
      const w = new PintWorld(table)
      const got = sweep(w, v, h).map((e) => e.kind)
      const order = ['touch', 'spill', 'smash'].map((k) => got.indexOf(k as PintEvent['kind']))
      expect(order[0], `${h} ${v}`).toBeGreaterThanOrEqual(0)
      expect(order[1]!, `${h} ${v}`).toBeGreaterThan(order[0]!)
      expect(order[2]!, `${h} ${v}`).toBeGreaterThan(order[1]!)
      expect(w.phase).toBe('broken')
      expect(w.volume).toBe(0)
      const d = tableDims(table)
      for (const s of w.shards) {
        const y = (s.held ? w.foot : s.body).p.y
        expect(y).toBeGreaterThan(d.floor - 1e-3)
        expect(y).toBeLessThan(d.floor + 0.05)
      }
      expect(w.foot.p.y).toBeLessThan(d.floor + 0.05)
    }
  })

  it('goes all the way down however the cue swings into it: no glass is left lying on the rail', () => {
    for (const elev of [0.05, 0.087, 0.16]) for (const speed of [0.6, 1.2, 2.4]) for (let k = 0; k < 4; k++) {
      const w = new PintWorld(table)
      for (let i = 0; i < 60 * 4 && w.phase !== 'broken'; i++) {
        // turned round a cue ball in front of it, as one aims
        const dir = new THREE.Vector2(Math.min(1, -0.3 - k * 0.0034 + (speed * i) / 60), -1).normalize()
        const at = cueAxis({ ball: { x: -0.42, y: 0.42 }, z: 0, dir, a: 0, b: 0, elev, back: 0.02 } as unknown as CueView, table.R)
        w.update(DT, { tip: at.tip, axis: at.toButt, length: 1.45, r0: 0.0065, r1: 0.015 })
      }
      expect(w.phase, `${elev} ${speed} ${k}`).toBe('broken')
    }
  })

  it('hits the floor as fast as a glass falling from the rail does', () => {
    const w = new PintWorld(table)
    const smash = sweep(w, 0.8, 0.07).find((e) => e.kind === 'smash')!
    expect(smash.speed).toBeGreaterThan(3)
    expect(smash.speed).toBeLessThan(5.2) // √(2·9.81·0.84) = 4.06, and its rim turns
  })

  it('a slow push low down shoves it without a drop spilled', () => {
    const w = new PintWorld(table)
    const got = sweep(w, 0.04, 0.025)
    expect(got.map((e) => e.kind)).toEqual(['touch'])
    expect(w.glass.p.x).toBeGreaterThan(PINT.x + 0.05)
    expect(w.volume).toBeGreaterThan(1.7e-4)
  })

  it('a cue that appears where the glass stands does not throw it over; moved away and back it does', () => {
    const w = new PintWorld(table)
    for (let i = 0; i < 60; i++) w.update(DT, rod(w, 0.01, 0.06))
    expect(w.phase).toBe('standing')
    for (let i = 0; i <= 30; i++) w.update(DT, rod(w, 0.01 - (0.12 * i) / 30, 0.06))
    expect(w.phase).toBe('standing')
    sweep(w, 0.8, 0.06)
    expect(w.phase).toBe('broken')
  })

  it('the beer stays level: tilted, its surface is higher on the lower side, its volume the same', () => {
    const w = new PintWorld(table)
    w.glass.q.setFromAxisAngle(new V(0, 0, 1), -0.35) // leans towards +x
    w.update(DT, null)
    expect(w.surfaceHeight(0.02, 0)).toBeGreaterThan(w.surfaceHeight(-0.02, 0) + 0.01)
    expect((w.surfaceHeight(0.02, 0) - w.surfaceHeight(-0.02, 0)) / 0.04).toBeCloseTo(Math.tan(0.35), 2)
    expect(w.volume).toBeCloseTo(FULL, 9)
  })

  it('no beer is lost: it is in the glass, in the air, on the rail, the cabinet, the floor or in the cloth', () => {
    const w = new PintWorld(table)
    for (let t = 0; t < 9; t += DT) {
      w.update(DT, rod(w, Math.min(0.1, -0.09 + 0.8 * t), 0.07))
      expect(w.books).toBeCloseTo(FULL, 8)
    }
    expect(w.volume).toBe(0)
    expect(w.rail.volume).toBeGreaterThan(1e-5)
    expect(w.floor.volume).toBeGreaterThan(2e-5)
    expect(w.side.volume).toBeGreaterThan(1e-7)
    expect(Math.abs(w.lost)).toBeLessThan(1e-5)
  })

  it('runs out as a stream one can see: some tenths of a second, most of it over the rim of the lying glass', () => {
    const w = new PintWorld(table)
    let first = 0
    let half = 0
    let most = 0
    for (let t = 0; t < 4; t += DT) {
      w.update(DT, rod(w, Math.min(0.1, -0.09 + 0.8 * t), 0.07))
      if (!first && w.volume < 1.74e-4) first = t
      if (!half && w.volume < 0.875e-4) half = t
      most = Math.max(most, w.drops.filter((d) => d.alive && d.chain > 0).length)
    }
    expect(half - first).toBeGreaterThan(0.08)
    expect(half - first).toBeLessThan(1)
    expect(most).toBeGreaterThan(25)
  })

  it('takes the cube of chalk along instead of rolling through it', () => {
    const w = new PintWorld(table)
    const from = w.chalk.p.clone()
    w.glass.v.x = -0.8
    w.glass.asleep = false
    w.phase = 'loose'
    for (let t = 0; t < 4; t += DT) w.update(DT, null)
    expect(w.chalk.p.distanceTo(from)).toBeGreaterThan(0.01)
  })

  it('never falls onto the cloth', () => {
    for (const x of [-0.7, 0.7]) {
      const w = new PintWorld(table)
      // pushed from outside towards the table
      for (let t = 0; t < 5; t += DT) {
        w.update(DT, { tip: new V(PINT.x + x, table.railH + 0.07, w.phase === 'broken' ? -2 : -0.8 + Math.min(0.2, 0.6 * t)), axis: new V(-Math.sign(x), 0, 0), length: 1.45, r0: 0.0065, r1: 0.015 })
        if (w.phase !== 'broken') expect(w.glass.p.z).toBeLessThan(-table.width / 2)
      }
    }
  })

  it('is one pint per table (a quality change does not refill it); a new game brings a fresh one', () => {
    const t = makeTable('pool', true)
    const w = pintOf(t)
    expect(pintOf(t)).toBe(w)
    sweep(w, 0.8, 0.07)
    expect(w.phase).toBe('broken')
    refillPint(t)
    expect(w.phase).toBe('standing')
    expect(w.shards.length + w.beads.length + w.drops.length + w.rail.volume + w.floor.volume).toBe(0)
    expect(w.volume).toBeCloseTo(FULL, 9)
  })
})

describe('the surface in the leaning glass', () => {
  it('is cut out level and within the glass, however it lies', () => {
    for (const a of [0, 0.4, 1.2, 1.5, 1.9]) {
      const n = new V(Math.sin(a), Math.cos(a), 0)
      const mid = new V(0, 0.07, 0).dot(n)
      const lid = lidOutline(n, mid, 24)!
      expect(lid, `${a}`).not.toBeNull()
      for (const p of lid.pts) {
        expect(p.dot(n)).toBeCloseTo(mid, 6)
        expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(inner(p.y))
      }
      // across a lying glass it is long, across a standing one round
      const far = Math.max(...lid.pts.map((p) => p.distanceTo(lid.middle)))
      if (a === 0) expect(far).toBeLessThan(0.034)
      if (a > 1.4) expect(far).toBeGreaterThan(0.05)
    }
  })
})

describe('its picture', () => {
  it('builds every mesh at once (nothing new to compile when it breaks) and shows the pieces after the break', () => {
    const t = makeTable('pool', true)
    const props = new THREE.Group()
    const view = buildPint(props, t, 'low', { wall: null, coaster: null })
    const count = () => {
      let n = 0
      props.traverse(() => n++)
      return n
    }
    const before = count()
    const wall = props.getObjectByName('pint-wall')!
    const pieces = props.getObjectByName('pint-pieces') as THREE.Mesh
    const size = () => pieces.geometry.drawRange.count
    expect(wall.visible).toBe(true)
    expect(size()).toBe(0)
    for (let k = 0; k < 360; k++) {
      view.world.update(DT, rod(view.world, Math.min(0.1, -0.09 + 0.8 * k * DT), 0.07))
      view.update(DT)
    }
    expect(view.world.phase).toBe('broken')
    expect(wall.visible).toBe(false)
    expect(size()).toBeGreaterThan(5000)
    // (none left out for want of room)
    expect(size()).toBe(view.world.shards.reduce((n, x) => n + x.piece.idx.length, 0))
    expect(count()).toBe(before)
    refillPint(t)
    view.update(DT)
    expect(wall.visible).toBe(true)
    expect(size()).toBe(0)
  })
})
