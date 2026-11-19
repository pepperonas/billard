import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { rng } from '../../shared/rng.ts'
import { CUE, DT, MAX_TIME, createScratch, flightStep, rackPool, simulate, step, strike } from '../../shared/sim/index.ts'
import type { SimEvent, World } from '../../shared/sim/index.ts'
import type { Ball, Table } from '../../shared/sim/types.ts'

const pool = makeTable('pool')

type Opt = { z?: number; vz?: number; w?: { x: number; y: number; z: number } }
const ball = (id: number, x: number, y: number, vx = 0, vy = 0, o: Opt = {}): Ball => ({
  id,
  p: { x, y },
  v: { x: vx, y: vy },
  w: o.w ?? { x: 0, y: 0, z: 0 },
  z: o.z ?? 0,
  vz: o.vz ?? 0,
  potted: false,
})

const energy = (w: World) => {
  const { m, R } = w.table
  const g = w.table.physics.g
  const I = 0.4 * m * R * R
  let e = 0
  for (const b of w.balls) {
    if (b.potted) continue
    e +=
      0.5 * m * (b.v.x ** 2 + b.v.y ** 2) +
      0.5 * I * (b.w.x ** 2 + b.w.y ** 2 + b.w.z ** 2) +
      0.5 * m * b.vz ** 2 +
      m * g * b.z
  }
  return e
}

const finite = (w: World) =>
  w.balls.every((b) => [b.p.x, b.p.y, b.v.x, b.v.y, b.w.x, b.w.y, b.w.z, b.z, b.vz].every(Number.isFinite))

/** 3D overlap (centre height R + z). */
const maxOverlap3 = (w: World) => {
  let o = 0
  const live = w.balls.filter((b) => !b.potted)
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!
      const b = live[j]!
      const d = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y, a.z - b.z)
      o = Math.max(o, 2 * w.table.R - d)
    }
  return o
}

const rests = (b: Ball) =>
  b.potted || (b.v.x === 0 && b.v.y === 0 && b.w.x === 0 && b.w.y === 0 && b.w.z === 0 && b.z === 0 && b.vz === 0)

/** Steps with one scratch until every ball rests (or MAX_TIME); `check` after every step. */
const run = (w: World, check: (w: World) => void = () => {}) => {
  const events: SimEvent[] = []
  const sc = createScratch(w)
  let t = 0
  let k = 0
  for (; k < MAX_TIME / DT; k++) {
    step(w, DT, t, events, sc)
    t += DT
    check(w)
    if (w.balls.every(rests)) break
  }
  return { events, steps: k + 1 }
}

const inField = (b: Ball, t: Table) =>
  Math.abs(b.p.x) <= t.length / 2 + 1e-3 && Math.abs(b.p.y) <= t.width / 2 + 1e-3

const corner = pool.pockets.find((p) => p.kind === 'corner' && p.c.x > 0 && p.c.y > 0)!

describe('Flugphase', () => {
  it('railH = noseH + 12 mm, CUE-Konstanten', () => {
    expect(pool.railH).toBe(pool.physics.noseH + 0.012)
    expect(CUE).toEqual({ mass: 0.54, eTip: 0.75, squirt: 0.07, miscue: 0.55, miscueKeep: 0.3, tableE: 0.5, restVz: 0.05, jumpE: 0.25 })
  })

  it('Racks und respot setzen z = vz = 0', () => {
    for (const b of rackPool(pool, rng(1))) {
      expect(b.z).toBe(0)
      expect(b.vz).toBe(0)
    }
  })

  it('flightStep: ballistisch, Landung mit Tuch-Restitution', () => {
    const b = ball(0, 0, 0, 0.5, 0, { z: 0.01, vz: 0 })
    let landed = 0
    let k = 0
    for (; k < 1000 && landed === 0; k++) landed = flightStep(b, pool.physics, DT).landed
    expect(landed).toBeCloseTo(Math.sqrt(2 * 9.81 * 0.01), 9)
    expect(b.z).toBe(0)
    expect(b.vz).toBeCloseTo(CUE.tableE * landed, 12)
    expect(b.v.x).toBe(0.5)
  })

  it('fallende Kugel springt und kommt zur Ruhe', () => {
    const w: World = { table: pool, balls: [ball(0, 0.3, 0.2, 0, 0, { z: 0.05 })] }
    const { events, time, timedOut } = simulate(w)
    const lands = events.filter((e) => e.type === 'land')
    expect(lands.length).toBeGreaterThanOrEqual(3)
    expect(events.length).toBe(lands.length)
    const v0 = Math.sqrt(2 * 9.81 * 0.05)
    expect(Math.abs(lands[0]!.speed - v0) / v0).toBeLessThan(0.01)
    for (let i = 1; i < lands.length; i++) {
      expect(lands[i]!.speed).toBeLessThan(lands[i - 1]!.speed)
      expect(lands[i]!.t).toBeGreaterThan(lands[i - 1]!.t)
    }
    for (const e of lands) expect(e.speed).toBeGreaterThan(CUE.restVz)
    const b = w.balls[0]!
    expect(b.z).toBe(0)
    expect(b.vz).toBe(0)
    expect(timedOut).toBe(false)
    expect(time).toBeLessThan(2)
  })

  it('Flug ohne Tuchreibung', () => {
    const b = ball(0, -0.5, 0, 1, 0, { z: 0.1 })
    const w: World = { table: pool, balls: [b] }
    const events: SimEvent[] = []
    const sc = createScratch(w)
    let k = 0
    for (; k < 1000 && !events.some((e) => e.type === 'land'); k++) {
      expect(b.v.x).toBe(1)
      expect(b.v.y).toBe(0)
      step(w, DT, k * DT, events, sc)
    }
    expect(events[0]).toMatchObject({ type: 'land' })
    expect(k).toBeGreaterThan(100) // about 0.143 s of flight
  })

  it('Landung auf einer Kugel', () => {
    const R = pool.R
    const under = ball(1, 0.2, 0.1)
    const top = ball(0, 0.2 + R / 2, 0.1, 0, 0, { z: 0.08 })
    const w: World = { table: pool, balls: [top, under] }
    let e = energy(w)
    let worst = 0
    const { events, steps } = run(w, (w) => {
      expect(finite(w)).toBe(true)
      const e2 = energy(w)
      expect(e2).toBeLessThanOrEqual(e + 1e-9)
      e = e2
      worst = Math.max(worst, maxOverlap3(w))
    })
    expect(worst).toBeLessThanOrEqual(2e-4)
    expect(events.some((x) => x.type === 'ball')).toBe(true)
    expect(steps).toBeLessThan(MAX_TIME / DT)
    for (const b of w.balls) {
      expect(b.z).toBe(0)
      expect(b.vz).toBe(0)
    }
  })

  /** Drops a ball (bottom 1 mm above the top of a resting ball) with horizontal offset `off`. */
  const balance = (off: number) => {
    const R = pool.R
    const top = ball(0, 0.2 + off, 0.1, 0, 0, { z: 2 * R + 1e-3 })
    const w: World = { table: pool, balls: [top, ball(1, 0.2, 0.1)] }
    let e = energy(w)
    let rise = 0
    let worst = 0
    let ok = true
    const res = simulate(
      w,
      (_t, w) => {
        ok &&= finite(w)
        const e2 = energy(w)
        rise = Math.max(rise, e2 - e)
        e = e2
        worst = Math.max(worst, maxOverlap3(w))
      },
      1,
      5,
    )
    return { ...res, top: w.balls[0]!, rise, worst, ok }
  }

  it('Kugel genau auf einer Kugel kippt in physikalischer Zeit ab', () => {
    for (const off of [0, 1e-15, 1e-12, 1e-9, 1e-6, 1e-4, 1e-3]) {
      const r = balance(off)
      expect(r.ok).toBe(true)
      expect(r.timedOut).toBe(false)
      expect(r.top.z).toBe(0)
      expect(r.top.vz).toBe(0)
      expect(r.rise).toBeLessThanOrEqual(1e-9)
      expect(r.worst).toBeLessThanOrEqual(2e-4)
    }
    expect(balance(1e-6).events).toEqual(balance(1e-6).events)
  })

  /** Ball at rest exactly on top of a resting ball (touching, z = 2R), horizontal offset `off`. */
  const fromRest = (off: number) => {
    const R = pool.R
    const top = ball(0, 0.2 + off, 0.1, 0, 0, { z: 2 * R })
    const under = ball(1, 0.2, 0.1)
    const w: World = { table: pool, balls: [top, under] }
    const events: SimEvent[] = []
    const sc = createScratch(w)
    let tBelow = -1
    let worstJump = 0
    for (let k = 0; k < 3000 && tBelow < 0; k++) {
      const x0 = top.p.x
      const y0 = top.p.y
      const vx = top.v.x
      const vy = top.v.y
      step(w, DT, k * DT, events, sc)
      // flight position update uses the velocity after this substep's contacts; bound by both
      const v = Math.max(Math.hypot(vx, vy), Math.hypot(top.v.x, top.v.y))
      const supported = Math.hypot(top.p.x - under.p.x, top.p.y - under.p.y, top.z - under.z) < 2 * R + 1e-3
      if (supported && k > 0) worstJump = Math.max(worstJump, Math.hypot(top.p.x - x0, top.p.y - y0) - v * DT - 1e-9)
      if (top.z < R) tBelow = (k + 1) * DT
    }
    return { tBelow, worstJump }
  }

  it('Abkippen von einer Kugel folgt der Schwerkraft (exponentiell, tau ~ sqrt(2R/g))', () => {
    const a = fromRest(1e-6)
    const b = fromRest(1e-3)
    expect(a.tBelow).toBeGreaterThan(0)
    expect(b.tBelow).toBeGreaterThan(0)
    const diff = a.tBelow - b.tBelow
    expect(diff).toBeGreaterThanOrEqual(0.41)
    expect(diff).toBeLessThanOrEqual(0.83)
  })

  it('gestützte Kugel springt nie seitwärts (Verschiebung <= |v_xy|·h + 1e-9)', () => {
    for (const off of [1e-6, 1e-4, 1e-3]) expect(fromRest(off).worstJump).toBeLessThanOrEqual(0)
  })

  it('über die Bande vom Tisch', () => {
    const hy = pool.width / 2
    const b = ball(0, 0.5, hy - pool.R - 0.05, 0, 2, { z: pool.railH + 0.01, vz: 0.5 })
    const w: World = { table: pool, balls: [b] }
    const { events } = simulate(w)
    expect(events.filter((e) => e.type === 'offTable')).toHaveLength(1)
    expect(events.filter((e) => e.type === 'cushion')).toHaveLength(0)
    expect(events.filter((e) => e.type === 'pocket')).toHaveLength(0)
    const off = events.find((e) => e.type === 'offTable')!
    expect(off.a).toBe(0)
    expect(off.speed).toBeCloseTo(2, 9)
    expect(b.potted).toBe(true)
    expect([b.v.x, b.v.y, b.vz, b.w.x, b.w.y, b.w.z]).toEqual([0, 0, 0, 0, 0, 0])
  })

  it('flacher Hüpfer prallt an der Bande ab', () => {
    const hy = pool.width / 2
    const b = ball(0, 0.5, hy - pool.R - 0.05, 0, 2, { z: 0.002, vz: 0.1 })
    const w: World = { table: pool, balls: [b] }
    const { events } = simulate(w)
    expect(events.some((e) => e.type === 'cushion')).toBe(true)
    expect(events.filter((e) => e.type === 'offTable')).toHaveLength(0)
    expect(b.potted).toBe(false)
    expect(inField(b, pool)).toBe(true)
  })

  it('Tasche im Flug: Kugel über der Ecktasche wird erst unter z < R gelocht', () => {
    const R = pool.R
    const b = ball(0, corner.c.x, corner.c.y, 0, 0, { z: 0.05 })
    const w: World = { table: pool, balls: [b] }
    const events: SimEvent[] = []
    const sc = createScratch(w)
    for (let k = 0; k < 1000 && !b.potted; k++) {
      const zBefore = b.z
      step(w, DT, k * DT, events, sc)
      if (b.potted) expect(zBefore).toBeGreaterThanOrEqual(R) // captured in the very step z dropped below R
      else expect(events).toEqual([])
    }
    expect(b.potted).toBe(true)
    expect(b.z).toBeLessThan(R)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'pocket', a: 0 })
  })

  it('Tasche im Flug: hoch darüber hinweg wird nicht gelocht', () => {
    const R = pool.R
    const d = Math.SQRT1_2
    const b = ball(0, corner.c.x - 0.1 * d, corner.c.y - 0.1 * d, d, d, { z: 0.3 })
    const w: World = { table: pool, balls: [b] }
    const events: SimEvent[] = []
    const sc = createScratch(w)
    let overPocket = 0
    for (let k = 0; k < 2000 && !b.potted; k++) {
      step(w, DT, k * DT, events, sc)
      if (Math.hypot(b.p.x - corner.c.x, b.p.y - corner.c.y) < corner.r && !b.potted) {
        overPocket++
        expect(b.z).toBeGreaterThanOrEqual(R)
      }
    }
    expect(overPocket).toBeGreaterThan(10)
    expect(events.filter((e) => e.type === 'pocket')).toHaveLength(0)
    expect(events.filter((e) => e.type === 'offTable')).toHaveLength(1)
  })

  it('über die Bande neben der Tasche: genau ein Ausgang, deterministisch', () => {
    const shots = () => {
      const r = rng(5)
      const out: { events: SimEvent[]; potted: boolean; p: { x: number; y: number } }[] = []
      for (let s = 0; s < 20; s++) {
        // start inside the table near the +x/+y corner, aim at the corner / its rails
        const along = 0.08 + r() * 0.25
        const side = (r() - 0.5) * 0.3
        const d = Math.SQRT1_2
        const x = corner.c.x - (along + 0.05) * d + side * d
        const y = corner.c.y - (along + 0.05) * d - side * d
        const ang = Math.PI / 4 + (r() - 0.5) * 1.2
        const sp = 0.8 + r() * 3
        const b = ball(0, Math.min(x, pool.length / 2 - pool.R), Math.min(y, pool.width / 2 - pool.R), sp * Math.cos(ang), sp * Math.sin(ang), {
          z: r() * 0.08,
          vz: r() * 1.2,
        })
        const w: World = { table: pool, balls: [b] }
        const { events, timedOut } = simulate(w)
        expect(timedOut).toBe(false)
        out.push({ events, potted: b.potted, p: { ...b.p } })
      }
      return out
    }
    const a = shots()
    let pockets = 0
    let offs = 0
    for (const s of a) {
      const np = s.events.filter((e) => e.type === 'pocket').length
      const no = s.events.filter((e) => e.type === 'offTable').length
      expect(np + no).toBeLessThanOrEqual(1)
      if (np + no === 1) expect(s.potted).toBe(true)
      else {
        expect(s.potted).toBe(false)
        expect(inField({ p: s.p } as Ball, pool)).toBe(true)
      }
      pockets += np
      offs += no
    }
    expect(pockets).toBeGreaterThan(0)
    expect(offs).toBeGreaterThan(0)
    expect(shots()).toEqual(a)
  })

  it('Bodenphysik unverändert: Pool-Break gleich Schritt 1', () => {
    const w: World = { table: pool, balls: rackPool(pool, rng(11)) }
    strike(w, { x: 1, y: 0.004 }, 9)
    const { events } = run(w)
    expect(events.some((e) => e.type === 'land' || e.type === 'offTable')).toBe(false)
    // Only the events before the first cushion contact are compared: the cushion model was changed by
    // design in step 2 Task 4 (integrated impulse with cloth friction), everything up to it is pure ground physics.
    const firstCushion = BREAK_REF.findIndex((e) => e[0] === 'cushion')
    expect(firstCushion).toBeGreaterThan(0)
    const got = events.map((e) => [e.type, e.a, e.b ?? null, e.seg ?? null, e.t, e.speed])
    expect(got[firstCushion]?.[0]).toBe('cushion')
    expect(got.slice(0, firstCushion)).toEqual(BREAK_REF.slice(0, firstCushion))
  })
})

/** Pool break (rackPool(rng(11)), strike (1, 0.004) at 9 m/s), stepped with one scratch until rest.
 * Generated once from f37ffac (end of step 1, before airborne balls): [type, a, b, seg, t, speed]. */
const BREAK_REF: [string, number, number | null, number | null, number, number][] = [
  ["ball", 0, 1, null, 0.1370000000000001, 8.69464401169044],
  ["ball", 1, 2, null, 0.1370000000000001, 7.613922301151077],
  ["ball", 1, 3, null, 0.1370000000000001, 2.95201935048932],
  ["ball", 2, 4, null, 0.1370000000000001, 7.42609089045199],
  ["ball", 2, 8, null, 0.1370000000000001, 0.5277137269987088],
  ["ball", 3, 5, null, 0.1370000000000001, 2.8781888199963914],
  ["ball", 4, 6, null, 0.1370000000000001, 7.240442388826963],
  ["ball", 5, 9, null, 0.1370000000000001, 1.3995037713523764],
  ["ball", 5, 10, null, 0.1370000000000001, 2.054600125340835],
  ["ball", 6, 11, null, 0.1370000000000001, 7.059431331594248],
  ["ball", 6, 12, null, 0.1370000000000001, 0.1110772251415945],
  ["ball", 7, 8, null, 0.1370000000000001, 0.28265788184579344],
  ["ball", 7, 9, null, 0.1370000000000001, 0.4899913886882941],
  ["ball", 7, 12, null, 0.1370000000000001, 0.4796444974723894],
  ["ball", 9, 13, null, 0.1370000000000001, 1.100850899757362],
  ["ball", 9, 14, null, 0.1370000000000001, 0.40363073021678386],
  ["ball", 10, 14, null, 0.1370000000000001, 0.6823968863329694],
  ["ball", 10, 15, null, 0.1370000000000001, 1.6362991327380507],
  ["ball", 0, 1, null, 0.1370000000000001, 0.9886983829828384],
  ["ball", 1, 3, null, 0.1370000000000001, 0.757437925936947],
  ["ball", 3, 5, null, 0.1370000000000001, 0.7586875041294078],
  ["ball", 3, 8, null, 0.1370000000000001, 0.012430099942021489],
  ["ball", 4, 6, null, 0.1370000000000001, 0.06423024280951177],
  ["ball", 4, 7, null, 0.1370000000000001, 0.22092523886381565],
  ["ball", 5, 10, null, 0.1370000000000001, 0.7503342656039181],
  ["ball", 8, 9, null, 0.1370000000000001, 0.35793977587832193],
  ["ball", 12, 13, null, 0.1370000000000001, 0.30217092870732665],
  ["ball", 1, 3, null, 0.1370000000000001, 0.025554904540184442],
  ["ball", 3, 5, null, 0.1370000000000001, 0.030256468361426092],
  ["ball", 3, 8, null, 0.1370000000000001, 0.17768866004018682],
  ["ball", 1, 3, null, 0.1370000000000001, 0.10006032620481181],
  ["ball", 6, 7, null, 0.1390000000000001, 0.08096530099485476],
  ["cushion", 11, null, 4, 0.20700000000000016, 5.839576069873355],
  ["cushion", 11, null, 3, 0.3160000000000002, 2.2622950361876373],
  ["cushion", 15, null, 4, 0.5110000000000003, 0.9605243669193296],
  ["cushion", 14, null, 4, 0.7280000000000005, 0.6326707262142167],
  ["cushion", 13, null, 4, 0.7430000000000005, 0.6169295587056347],
  ["cushion", 11, null, 5, 0.9040000000000007, 3.092550451665779],
  ["ball", 10, 15, null, 0.9250000000000007, 0.4915613801774485],
  ["cushion", 10, null, 1, 0.9430000000000007, 0.7903051617670348],
  ["cushion", 5, null, 1, 0.9690000000000007, 0.6003157862805232],
  ["cushion", 15, null, 1, 1.069999999999993, 0.29862415029926453],
  ["cushion", 11, null, 0, 1.1289999999999865, 1.5234011315131692],
  ["cushion", 0, null, 1, 1.18699999999998, 0.5103780170409304],
  ["cushion", 1, null, 1, 1.3019999999999674, 0.4634230969464458],
  ["cushion", 12, null, 4, 1.36999999999996, 0.2826886228604295],
  ["ball", 9, 10, null, 1.531999999999942, 0.5104255377957748],
  ["ball", 0, 1, null, 1.587999999999936, 0.061215837171416314],
  ["cushion", 12, null, 3, 2.014999999999889, 0.19142491085280763],
  ["ball", 6, 11, null, 2.1359999999998758, 1.3369455338856513],
  ["ball", 6, 13, null, 2.1389999999998754, 0.7266741952899344],
  ["ball", 7, 14, null, 2.470999999999839, 0.12590797950437804],
  ["cushion", 6, null, 3, 2.5669999999998283, 0.7640136776331308],
  ["cushion", 11, null, 4, 2.7269999999998107, 0.6965926370964933],
  ["cushion", 13, null, 4, 3.1259999999997667, 0.2614384988419992],
  ["ball", 6, 11, null, 3.8909999999996825, 0.176025414909227],
  ["ball", 11, 14, null, 4.325999999999779, 0.1604811723552574],
]
