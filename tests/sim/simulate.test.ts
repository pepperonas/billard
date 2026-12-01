import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { rng } from '../../shared/rng.ts'
import {
  DT,
  MAX_TIME,
  hashWorld,
  rackPool,
  rackSnooker,
  respotCue,
  simulate,
  step,
  strike,
  strikeCue,
} from '../../shared/sim/index.ts'
import type { SimEvent, World } from '../../shared/sim/index.ts'
import type { Ball, Table } from '../../shared/sim/types.ts'
import { createScratch } from '../../shared/sim/simulate.ts'

const pool = makeTable('pool')
const snooker = makeTable('snooker')

const ball = (id: number, x: number, y: number, vx = 0, vy = 0, w = { x: 0, y: 0, z: 0 }): Ball => ({
  id,
  p: { x, y },
  v: { x: vx, y: vy },
  w,
  z: 0,
  vz: 0,
  potted: false,
})

const energy = (w: World) => {
  const { m, R } = w.table
  const I = 0.4 * m * R * R
  let e = 0
  for (const b of w.balls)
    e += 0.5 * m * (b.v.x ** 2 + b.v.y ** 2) + 0.5 * I * (b.w.x ** 2 + b.w.y ** 2 + b.w.z ** 2)
  return e
}

const inField = (b: Ball, t: Table) => {
  if (b.potted) return true
  const hx = t.length / 2
  const hy = t.width / 2
  if (Math.abs(b.p.x) <= hx + 1e-3 && Math.abs(b.p.y) <= hy + 1e-3) return true
  return t.pockets.some((p) => Math.hypot(b.p.x - p.c.x, b.p.y - p.c.y) <= p.r + t.R)
}

const finite = (w: World) =>
  w.balls.every((b) => [b.p.x, b.p.y, b.v.x, b.v.y, b.w.x, b.w.y, b.w.z].every(Number.isFinite))

const maxOverlap = (w: World) => {
  let o = 0
  const live = w.balls.filter((b) => !b.potted)
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const d = Math.hypot(live[i]!.p.x - live[j]!.p.x, live[i]!.p.y - live[j]!.p.y)
      o = Math.max(o, 2 * w.table.R - d)
    }
  return o
}

/** Steps until all unpotted balls rest (or MAX_TIME); calls `check` after every step. */
const run = (w: World, check: (w: World) => void, events: SimEvent[] = []) => {
  let t = 0
  for (let k = 0; k < MAX_TIME / DT; k++) {
    step(w, DT, t, events)
    t += DT
    check(w)
    if (w.balls.every((b) => b.potted || (b.v.x === 0 && b.v.y === 0 && b.w.x === 0 && b.w.y === 0 && b.w.z === 0)))
      break
  }
  return events
}

/** 200-shot style random session on the pool rack; returns the world and all events. */
const session = (seed: number, shots: number) => {
  const r = rng(seed)
  const w: World = { table: pool, balls: rackPool(pool, r) }
  const all: SimEvent[] = []
  const results: { time: number }[] = []
  for (let s = 0; s < shots; s++) {
    if (w.balls[0]!.potted) respotCue(w)
    const ang = r() * 2 * Math.PI
    strike(w, { x: Math.cos(ang), y: Math.sin(ang) }, 0.5 + r() * 9.5)
    const res = simulate(w)
    all.push(...res.events)
    results.push({ time: res.time })
  }
  return { w, all, results }
}

describe('simulate', () => {
  it('rack bleibt ruhig', () => {
    for (const w of [
      { table: pool, balls: rackPool(pool, rng(3)) },
      { table: snooker, balls: rackSnooker(snooker) },
    ] as World[]) {
      const h = hashWorld(w)
      const events: SimEvent[] = []
      for (let k = 0; k < 2000; k++) step(w, DT, k * DT, events)
      expect(hashWorld(w)).toBe(h)
      expect(events).toEqual([])
    }
  })

  it('Kugeln an der Bande und aneinander bleiben ruhig', () => {
    for (const t of [pool, snooker]) {
      const hx = t.length / 2
      const hy = t.width / 2
      const R = t.R
      const w: World = {
        table: t,
        balls: [
          ball(0, 0.4, -hy + R), // on the long cushion, distance R from the cushion line
          ball(1, 0.4, -hy + 3 * R), // touching ball 0
          ball(2, -hx + R, 0.1), // on the short cushion
          ball(3, -hx + 3 * R, 0.1), // touching ball 2
          ball(4, -0.3, hy - R), // upper long cushion
        ],
      }
      const h = hashWorld(w)
      const events: SimEvent[] = []
      for (let k = 0; k < 2000; k++) step(w, DT, k * DT, events)
      expect(hashWorld(w)).toBe(h)
      expect(events).toEqual([])
    }
  })

  it('Aufstellungen: Anzahl, keine Überlappung, Kugeln auf dem Tisch', () => {
    const p = rackPool(pool, rng(1))
    expect(p.map((b) => b.id)).toEqual([...Array(16).keys()])
    const s = rackSnooker(snooker)
    expect(s.map((b) => b.id)).toEqual([...Array(22).keys()])
    for (const [t, balls] of [
      [pool, p],
      [snooker, s],
    ] as [Table, Ball[]][]) {
      const w = { table: t, balls }
      expect(maxOverlap(w)).toBeLessThanOrEqual(0)
      for (const b of balls) {
        expect(Math.abs(b.p.x)).toBeLessThan(t.length / 2 - t.R)
        expect(Math.abs(b.p.y)).toBeLessThan(t.width / 2 - t.R)
      }
    }
    // pool: apex on the foot spot, cue on the head spot, 8 in the middle of row 3
    expect(p[0]!.p).toEqual({ x: -pool.length / 4, y: 0 })
    expect(p.some((b) => b.p.x === pool.length / 4 && b.p.y === 0)).toBe(true)
    const eight = p[8]!
    expect(eight.p.y).toBeCloseTo(0, 12)
    expect(eight.p.x).toBeGreaterThan(pool.length / 4 + 3 * pool.R)
    // snooker: black on its spot, blue in the centre
    expect(s[19]!.p).toEqual({ x: 0, y: 0 })
    expect(s[21]!.p.x).toBeCloseTo(snooker.length / 2 - 0.324, 12)
  })

  it('gerader Stoß locht in die Ecke', () => {
    const t = pool
    const c = t.pockets.find((p) => p.kind === 'corner' && p.c.x > 0 && p.c.y > 0)!.c
    const d = Math.SQRT1_2
    const b1 = ball(1, c.x - 0.4 * d, c.y - 0.4 * d)
    const b0 = ball(0, b1.p.x - (2 * t.R + 0.01) * d, b1.p.y - (2 * t.R + 0.01) * d)
    const w: World = { table: t, balls: [b0, b1] }
    strike(w, { x: 1, y: 1 }, 1.5)
    const { events, time } = simulate(w)
    expect(time).toBeLessThan(MAX_TIME)
    expect(events[0]).toMatchObject({ type: 'ball', a: 0, b: 1 })
    expect(events[1]).toMatchObject({ type: 'pocket', a: 1 })
    expect(events[1]!.speed).toBeGreaterThan(0)
    expect(events[1]!.t).toBeGreaterThan(events[0]!.t)
    expect(w.balls[1]!.potted).toBe(true)
  })

  it('gerader Stoß locht in die Mitte', () => {
    const t = pool
    const hy = t.width / 2
    for (const sy of [1, -1]) {
      const b1 = ball(1, 0, sy * (hy - 0.15))
      const b0 = ball(0, 0, sy * (hy - 0.15 - 2 * t.R - 0.01))
      const w: World = { table: t, balls: [b0, b1] }
      strike(w, { x: 0, y: sy }, 1.5)
      const { events } = simulate(w)
      expect(events[0]).toMatchObject({ type: 'ball', a: 0, b: 1 })
      expect(events[1]).toMatchObject({ type: 'pocket', a: 1 })
      expect(w.balls[1]!.potted).toBe(true)
    }
  })

  it('langsam an der Bande entlang an der Mitteltasche vorbei: endet, kein NaN', () => {
    const t = pool
    const hy = t.width / 2
    const v = 0.3
    const b = ball(0, -0.3, hy - t.R, v, 0, { x: 0, y: v / t.R, z: 0 })
    const w: World = { table: t, balls: [b] }
    const { time } = simulate(w)
    expect(time).toBeLessThan(MAX_TIME)
    expect(finite(w)).toBe(true)
  })

  /** Cue ball rolling at 1 m/s into a half-ball hit; deflection (deg) once it rolls again. */
  const halfBall = (t: Table) => {
    const R = t.R
    const v = 1
    const b0 = ball(0, -0.4, 0, v, 0, { x: 0, y: v / R, z: 0 })
    const b1 = ball(1, 0, R) // half-ball hit: centre offset R
    const w: World = { table: t, balls: [b0, b1] }
    const events: SimEvent[] = []
    let angle: number | null = null
    let t0 = 0
    for (let k = 0; k < 20000 && angle === null; k++) {
      step(w, DT, t0, events)
      t0 += DT
      if (events.some((e) => e.type === 'ball')) {
        const c = w.balls[0]!
        const ux = c.v.x - R * c.w.y
        const uy = c.v.y + R * c.w.x
        if (Math.hypot(ux, uy) < 1e-6 && Math.hypot(c.v.x, c.v.y) > 0)
          angle = (Math.abs(Math.atan2(c.v.y, c.v.x)) * 180) / Math.PI
      }
    }
    expect(events.filter((e) => e.type === 'ball')).toHaveLength(1)
    expect(events.filter((e) => e.type === 'cushion')).toHaveLength(0)
    expect(angle).not.toBeNull()
    return angle!
  }

  it('30°-Regel', () => {
    // Range [27, 35] per controller ruling: ideal half-ball ≈ 33.7°, ball-ball friction adds ~+2° in this model.
    const angle = halfBall(pool)
    expect(angle).toBeGreaterThanOrEqual(27)
    expect(angle).toBeLessThanOrEqual(35)
  })

  it('30°-Regel ohne Kugelreibung trifft die Theorie (Geometrie der Simulation)', () => {
    // frictionless, e = 0.95: final roll = 5/7 v_after + 2/7 v_before -> 32.27 deg
    const t = makeTable('pool')
    t.physics.muBall = 0
    t.physics.muBallSlow = 0
    expect(Math.abs(halfBall(t) - 32.27)).toBeLessThan(0.2)
  })

  it('kein Tunneln bei 12 m/s', () => {
    const r = rng(7)
    for (let s = 0; s < 50; s++) {
      const w: World = { table: pool, balls: [ball(0, -pool.length / 4, 0)] }
      const ang = r() * 2 * Math.PI
      strike(w, { x: Math.cos(ang), y: Math.sin(ang) }, 12)
      run(w, (w) => {
        for (const b of w.balls) expect(inField(b, w.table)).toBe(true)
      })
    }
  })

  it('kein Tunneln bei 12 m/s durch eine andere Kugel', () => {
    const r = rng(8)
    for (let s = 0; s < 20; s++) {
      const b0 = ball(0, -0.5, 0)
      const b1 = ball(1, 0, (r() - 0.5) * 1.5 * pool.R)
      const w: World = { table: pool, balls: [b0, b1] }
      strike(w, { x: 1, y: 0 }, 12)
      const events = run(w, (w) => expect(maxOverlap(w)).toBeLessThanOrEqual(1e-4))
      expect(events[0]).toMatchObject({ type: 'ball', a: 0, b: 1 })
    }
  })

  it('kein Tunneln bei 12 m/s auch mit grobem dt (die Unterteilung trägt)', () => {
    // At DT = 1 ms a 12 m/s ball moves only 0.42 R per step, so the test above cannot tell
    // whether `step` subdivides. With dt = 10 ms it moves 4 R: only the R/4 substeps keep it in.
    const dt = 0.01
    const r = rng(9)
    for (let s = 0; s < 20; s++) {
      const w: World = { table: pool, balls: [ball(0, -pool.length / 4, 0)] }
      const ang = r() * 2 * Math.PI
      strike(w, { x: Math.cos(ang), y: Math.sin(ang) }, 12)
      for (let k = 0; k < 200; k++) {
        step(w, dt, k * dt, [])
        expect(inField(w.balls[0]!, pool)).toBe(true)
      }
    }
    const w: World = { table: pool, balls: [ball(0, -0.5, 0), ball(1, 0, 0.3 * pool.R)] }
    strike(w, { x: 1, y: 0 }, 12)
    const events: SimEvent[] = []
    for (let k = 0; k < 10; k++) {
      step(w, dt, k * dt, events)
      expect(maxOverlap(w)).toBeLessThanOrEqual(1e-4)
    }
    expect(events[0]).toMatchObject({ type: 'ball', a: 0, b: 1 })
    expect(w.balls[0]!.p.x).toBeLessThan(w.balls[1]!.p.x)
  })

  it('break: Energie steigt nie, keine Überlappung', () => {
    const w: World = { table: pool, balls: rackPool(pool, rng(11)) }
    strike(w, { x: 1, y: 0.004 }, 9)
    let e = energy(w)
    let steps = 0
    const events = run(w, (w) => {
      const e2 = energy(w)
      expect(e2).toBeLessThanOrEqual(e + 1e-9)
      e = e2
      expect(maxOverlap(w)).toBeLessThanOrEqual(1e-4)
      steps++
    })
    expect(events.filter((e) => e.type === 'ball').length).toBeGreaterThan(10)
    expect(steps).toBeLessThan(MAX_TIME / DT)
  })

  it('200 Zufallsstöße enden alle', () => {
    const { w, results } = session(42, 200)
    for (const r of results) expect(r.time).toBeLessThan(MAX_TIME)
    expect(finite(w)).toBe(true)
    expect(w.balls.filter((b) => b.potted).length).toBeGreaterThan(0)
  })

  it('deterministisch', () => {
    const a = session(5, 20)
    const b = session(5, 20)
    expect(hashWorld(a.w)).toBe(hashWorld(b.w))
    expect(a.all).toEqual(b.all)
    expect(a.all.length).toBeGreaterThan(0)
    expect(hashWorld(session(6, 20).w)).not.toBe(hashWorld(a.w))
  })

  it('Bilder für die Animation', () => {
    const w: World = { table: pool, balls: rackPool(pool, rng(2)) }
    strike(w, { x: 1, y: 0.01 }, 5)
    const ts: number[] = []
    const { time } = simulate(w, (t) => ts.push(t))
    // frame count = 1 (t = 0) + ceil(steps / 16); the final state is always delivered
    const steps = Math.round(time / DT)
    expect(ts).toHaveLength(1 + Math.ceil(steps / 16))
    expect(ts[0]).toBe(0)
    expect(ts[ts.length - 1]).toBeCloseTo(time, 12)
    for (let i = 1; i < ts.length; i++) expect(ts[i]!).toBeGreaterThan(ts[i - 1]!)
  })

  it('Bilder: bei Stillstand sofort genau ein Bild (t = 0)', () => {
    const w: World = { table: pool, balls: [ball(0, 0, 0)] }
    const ts: number[] = []
    simulate(w, (t) => ts.push(t))
    expect(ts).toEqual([0])
  })

  it('timedOut: false bei normalen Stößen, true bei erzwungenem Zeitlimit', () => {
    const w: World = { table: pool, balls: [ball(0, -0.5, 0)] }
    strike(w, { x: 1, y: 0 }, 2)
    expect(simulate(w).timedOut).toBe(false)
    const w2: World = { table: pool, balls: [ball(0, -0.5, 0)] }
    strike(w2, { x: 1, y: 0 }, 2)
    const r = simulate(w2, undefined, 16, 0.1)
    expect(r.timedOut).toBe(true)
    expect(r.time).toBeCloseTo(0.1, 9)
  })

  it('hashWorld: -0 und +0 hashen gleich (JSON-Roundtrip)', () => {
    const mk = (z: number): World => ({ table: pool, balls: [ball(0, 0.1, 0.2, 0, 0, { x: z, y: 0, z: 0 })] })
    expect(hashWorld(mk(-0))).toBe(hashWorld(mk(0)))
    const w = mk(-0)
    expect(hashWorld(JSON.parse(JSON.stringify(w)))).toBe(hashWorld(w))
  })

  it('Ereignisse haben Onset-Semantik: Kugel mit Drall an der Bande = höchstens ein cushion-Ereignis', () => {
    const t = pool
    const hy = t.width / 2
    for (const wx of [-100, 100]) {
      const w: World = { table: t, balls: [ball(0, 0.3, hy - t.R + 1e-4, 0, 0, { x: wx, y: 0, z: 0 })] }
      const { events } = simulate(w, undefined, 16, 3)
      expect(events.filter((e) => e.type === 'cushion').length).toBeLessThanOrEqual(1)
    }
  })

  it('Ereignisse: Bande - weg - zurück ergibt zwei cushion-Ereignisse', () => {
    const w: World = { table: pool, balls: [ball(0, 0.5, 0, 0, 4)] } // x = 0.5: clear of the middle pocket
    const { events } = simulate(w)
    const c = events.filter((e) => e.type === 'cushion')
    expect(c.length).toBeGreaterThanOrEqual(2)
    expect(c[0]!.t).toBeLessThan(c[1]!.t - 0.05)
  })

  it('Snooker-Break: höchstens 3 ball-Ereignisse je Paar, Überlappung ≤ 2e-4 m', () => {
    const w: World = { table: snooker, balls: rackSnooker(snooker) }
    strike(w, { x: 1, y: 0.003 }, 8)
    const events: SimEvent[] = []
    let worst = 0
    run(w, (w) => (worst = Math.max(worst, maxOverlap(w))), events)
    const per = new Map<string, number>()
    for (const e of events) if (e.type === 'ball') per.set(`${e.a}-${e.b}`, (per.get(`${e.a}-${e.b}`) ?? 0) + 1)
    expect(events.filter((e) => e.type === 'ball').length).toBeGreaterThan(5)
    expect(Math.max(...per.values())).toBeLessThanOrEqual(3)
    // global overlap bound 2e-4 m per ruling (the pool break test keeps 1e-4)
    expect(worst).toBeLessThanOrEqual(2e-4)
  })

  it('Kugel, die im selben Teilschritt stehenbleibt, in dem ihr Mittelpunkt den Fangkreis erreicht, wird gelocht', () => {
    const t = pool
    const p = t.pockets.find((q) => q.kind === 'corner' && q.c.x > 0 && q.c.y > 0)!
    const d = Math.SQRT1_2
    // v < 1e-4 comes to rest after the very first substep (isAtRest) - 9.5e-8 m of travel crosses the circle
    const v = 0.95e-4
    const dist = p.r + 5e-8
    const R = t.R
    const b = ball(0, p.c.x - d * dist, p.c.y - d * dist, v * d, v * d, { x: -(v * d) / R, y: (v * d) / R, z: 0 })
    const w: World = { table: t, balls: [b] }
    step(w, DT, 0, [])
    expect(b.v.x).toBe(0) // it did stop in that substep
    expect(b.potted).toBe(true)
  })

  it('hashWorld: 8 Hexstellen, reagiert auf jedes Feld, unabhängig von der Array-Reihenfolge', () => {
    const w: World = { table: pool, balls: rackPool(pool, rng(4)) }
    const h = hashWorld(w)
    expect(h).toMatch(/^[0-9a-f]{8}$/)
    const rev: World = { table: pool, balls: [...w.balls].reverse() }
    expect(hashWorld(rev)).toBe(h)
    const variants: ((b: Ball) => void)[] = [
      (b) => (b.p.x += 1e-12),
      (b) => (b.p.y += 1e-12),
      (b) => (b.v.x = 1e-9),
      (b) => (b.v.y = 1e-9),
      (b) => (b.w.x = 1e-9),
      (b) => (b.w.y = 1e-9),
      (b) => (b.w.z = 1e-9),
      (b) => (b.potted = true),
    ]
    for (const f of variants) {
      const c: World = { table: pool, balls: structuredClone(w.balls) }
      f(c.balls[5]!)
      expect(hashWorld(c)).not.toBe(h)
    }
  })

  it('respotCue: Kopfpunkt, sonst nächster freier Punkt auf der Kopflinie', () => {
    const t = pool
    const w: World = { table: t, balls: [ball(0, 0.3, 0.3), ball(1, -t.length / 4, 0.01)] }
    w.balls[0]!.potted = true
    respotCue(w)
    const c = w.balls[0]!
    expect(c.potted).toBe(false)
    expect(c.p.x).toBe(-t.length / 4)
    expect(Math.abs(c.p.y)).toBeCloseTo(2 * t.R, 12)
    expect(Math.hypot(c.p.x - w.balls[1]!.p.x, c.p.y - w.balls[1]!.p.y)).toBeGreaterThanOrEqual(2 * t.R)
    w.balls[1]!.p = { x: 1, y: 0 }
    respotCue(w)
    expect(c.p).toEqual({ x: -t.length / 4, y: 0 })
  })

  it('erneuter Treffer derselben Bande zählt', () => {
    const w: World = { table: pool, balls: [ball(0, 1.0, -0.3, 0, -3)] }
    const { events } = simulate(w)
    const segs = events.filter((e) => e.type === 'cushion').map((e) => e.seg)
    expect(segs.every((s) => typeof s === 'number')).toBe(true)
    const counts = new Map<number, number>()
    for (const s of segs) counts.set(s!, (counts.get(s!) ?? 0) + 1)
    expect(Math.max(...counts.values())).toBeGreaterThanOrEqual(2)
  })

  it('erneuter Treffer desselben Kugelpaars zählt', () => {
    const w: World = { table: pool, balls: [ball(0, -0.5, 0.2, 6, 0), ball(1, -0.2, 0.2)] }
    const { events } = simulate(w)
    const hits = events.filter((e) => e.type === 'ball' && e.a === 0 && e.b === 1)
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits[1]!.t - hits[0]!.t).toBeGreaterThan(0.1) // separated, not one continuous contact
  })

  it('fremde Scratch wird abgewiesen', () => {
    const sn: World = { table: snooker, balls: rackSnooker(snooker) }
    const pw: World = { table: pool, balls: rackPool(pool, rng(1)) }
    expect(() => step(pw, DT, 0, [], createScratch(sn))).toThrow('scratch does not match world')
    // same ball count, different segment count
    const few: World = { table: pool, balls: [ball(0, 0, 0)] }
    const fewSn: World = { table: snooker, balls: [ball(0, 0, 0)] }
    fewSn.table = { ...snooker, cushions: snooker.cushions.slice(1) }
    expect(() => step(few, DT, 0, [], createScratch(fewSn))).toThrow('scratch does not match world')
    expect(() => step(few, DT, 0, [], createScratch(few))).not.toThrow()
  })
})

describe('Kontakt-Ereignisse: höchstens eines je Paar und Teilschritt', () => {
  const dupes = (events: SimEvent[]) => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const e of events) {
      const k = `${e.type}|${e.a}|${e.b ?? ''}|${e.seg ?? ''}|${e.t}`
      if (seen.has(k)) out.push(k)
      seen.add(k)
    }
    return out
  }

  it('Pool-Break mit 9 m/s', () => {
    const w: World = { table: pool, balls: rackPool(pool, rng(11)) }
    strike(w, { x: 1, y: 0.004 }, 9)
    const { events } = simulate(w)
    expect(events.filter((e) => e.type === 'ball').length).toBeGreaterThan(10)
    expect(dupes(events)).toEqual([])
  })

  it('Snooker-Break', () => {
    const w: World = { table: snooker, balls: rackSnooker(snooker) }
    const cue = w.balls[0]!
    const red = w.balls.reduce((a, b) => (b.id !== 0 && b.p.x > a.p.x ? b : a), w.balls[1]!)
    strike(w, { x: red.p.x - cue.p.x, y: red.p.y - cue.p.y + 0.01 }, 8)
    const { events } = simulate(w)
    expect(events.filter((e) => e.type === 'ball').length).toBeGreaterThan(5)
    expect(dupes(events)).toEqual([])
  })

  it('Sprung auf einen Haufen (Luftkontakte, vorausschauender Durchgang)', () => {
    const w: World = { table: pool, balls: rackPool(pool, rng(3)) }
    const cue = w.balls[0]!
    const apex = w.balls.reduce((a, b) => (b.id !== 0 && b.p.x < a.p.x ? b : a), w.balls[1]!)
    strikeCue(w, { dir: { x: apex.p.x - cue.p.x, y: apex.p.y - cue.p.y }, power: 6, a: 0, b: 0, elev: 0.6 })
    const { events } = simulate(w)
    expect(events.some((e) => e.type === 'land')).toBe(true)
    expect(events.filter((e) => e.type === 'ball').length).toBeGreaterThan(5)
    expect(dupes(events)).toEqual([])
  })

  it('Ball fällt auf einen ruhenden Haufen', () => {
    const R = pool.R
    const balls = [ball(0, 0, 0), ball(1, 2 * R, 0), ball(2, R, 1.7320508 * R), ball(3, R, 0.6 * R)]
    balls[3]!.z = 0.04
    const w: World = { table: pool, balls }
    const { events } = simulate(w)
    expect(events.some((e) => e.type === 'ball')).toBe(true)
    expect(dupes(events)).toEqual([])
  })
})
