import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { rng } from '../../shared/rng.ts'
import { CUE, DT, createScratch, rackPool, simulate, step, strikeCue } from '../../shared/sim/index.ts'
import type { Shot, SimEvent, World } from '../../shared/sim/index.ts'
import type { Ball } from '../../shared/sim/types.ts'

const pool = makeTable('pool')
const { R, m } = pool
const I = 0.4 * m * R * R

const ball = (id: number, x: number, y: number): Ball => ({
  id,
  p: { x, y },
  v: { x: 0, y: 0 },
  w: { x: 0, y: 0, z: 0 },
  z: 0,
  vz: 0,
  potted: false,
})

const shot = (s: Partial<Shot>): Shot => ({ dir: { x: 1, y: 0 }, power: 2, a: 0, b: 0, elev: 0, ...s })

const lone = (x = 0, y = 0): World => ({ table: pool, balls: [ball(0, x, y)] })

const ballEnergy = (b: Ball) =>
  0.5 * m * (b.v.x ** 2 + b.v.y ** 2 + b.vz ** 2) + 0.5 * I * (b.w.x ** 2 + b.w.y ** 2 + b.w.z ** 2)

const finite = (w: World) =>
  w.balls.every((b) => [b.p.x, b.p.y, b.v.x, b.v.y, b.w.x, b.w.y, b.w.z, b.z, b.vz].every(Number.isFinite))

const deg = (rad: number) => (rad * 180) / Math.PI

/**
 * Full hit along +x: cue ball at x = -0.8, object ball 0.5 m ahead. Steps until the object
 * ball moves (returns the cue ball's w.y just before that step and its position after it),
 * then removes the object ball (so its rebound off the far cushion cannot touch the cue
 * ball) and runs the cue ball to rest.
 */
const fullHit = (power: number, b: number) => {
  const cue = ball(0, -0.8, 0)
  const obj = ball(1, -0.3, 0)
  const w: World = { table: pool, balls: [cue, obj] }
  strikeCue(w, shot({ power, b }))
  const events: SimEvent[] = []
  const sc = createScratch(w)
  let k = 0
  let wyAtImpact = Number.NaN
  for (; k < 20000; k++) {
    const wy = cue.w.y
    step(w, DT, k * DT, events, sc)
    if (obj.v.x !== 0) {
      wyAtImpact = wy
      break
    }
  }
  const impact = { x: cue.p.x, y: cue.p.y }
  obj.potted = true
  obj.v = { x: 0, y: 0 }
  obj.w = { x: 0, y: 0, z: 0 }
  const rest = simulate(w)
  return { wyAtImpact, impact, end: { x: cue.p.x, y: cue.p.y }, timedOut: rest.timedOut }
}

describe('Queue-Stoß', () => {
  it('mittiger Stoß: kein Drall, Geschwindigkeit aus dem Stoßgesetz, Richtung = dir', () => {
    const w = lone()
    const dir = { x: 3, y: 4 }
    const res = strikeCue(w, shot({ dir, power: 2 }))
    const b = w.balls[0]!
    // impulse P = (1 + eTip)·power / (1/M + 1/m), ball speed = P/m (the brief's formula is P)
    const expected = ((1 + 0.75) * 2) / (1 / 0.54 + 1 / 0.17) / 0.17
    expect(res.miscue).toBe(false)
    expect(Math.abs(res.speed - expected)).toBeLessThan(1e-9)
    expect(Math.abs(Math.hypot(b.v.x, b.v.y) - expected)).toBeLessThan(1e-9)
    expect(b.w).toEqual({ x: 0, y: 0, z: 0 })
    expect(b.vz).toBe(0)
    expect(b.z).toBe(0)
    expect(Math.abs(b.v.x / expected - 0.6)).toBeLessThan(1e-12)
    expect(Math.abs(b.v.y / expected - 0.8)).toBeLessThan(1e-12)
  })

  it('Stoppball: Bisektion über b findet einen Spielball ohne Rolldrall, der an der Trefferstelle stehen bleibt', () => {
    const power = 2.5
    // at b = 0 the ball arrives with follow (w.y > 0), at b = -0.55 with draw (w.y < 0).
    // Below -0.55 the stroke is a miscue (no spin, so it arrives rolling again): the
    // bracket ends at the miscue limit, otherwise the function is not monotonic.
    expect(fullHit(power, 0).wyAtImpact).toBeGreaterThan(0)
    expect(fullHit(power, -CUE.miscue).wyAtImpact).toBeLessThan(0)
    expect(fullHit(power, -0.6).wyAtImpact).toBeGreaterThan(0) // miscue
    let lo = -CUE.miscue
    let hi = 0
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2
      if (fullHit(power, mid).wyAtImpact > 0) hi = mid
      else lo = mid
    }
    const b = (lo + hi) / 2
    const r = fullHit(power, b)
    expect(Math.abs(r.wyAtImpact)).toBeLessThan(1)
    expect(r.timedOut).toBe(false)
    expect(Math.hypot(r.end.x - r.impact.x, r.end.y - r.impact.y)).toBeLessThanOrEqual(0.03)
    expect(b).toBeGreaterThan(-0.5)
    expect(b).toBeLessThan(-0.05)
  })

  it('Nachläufer: b = +0.5 läuft nach dem vollen Treffer > 0,3 m weiter', () => {
    const r = fullHit(2.5, 0.5)
    expect(r.timedOut).toBe(false)
    expect(r.end.x - r.impact.x).toBeGreaterThan(0.3)
  })

  it('Rückläufer: b = -0.5, power 3 kommt > 0,3 m zurück', () => {
    const r = fullHit(3, -0.5)
    expect(r.timedOut).toBe(false)
    expect(r.impact.x - r.end.x).toBeGreaterThan(0.3)
  })

  it('Squirt: rechts treffen lenkt 1°–3° nach links ab, links spiegelbildlich; Seitendrall w.z > 0 bei a > 0', () => {
    // +x direction: left = +y
    const wr = lone()
    strikeCue(wr, shot({ a: 0.5, power: 2 }))
    const br = wr.balls[0]!
    const angR = deg(Math.atan2(br.v.y, br.v.x))
    expect(angR).toBeGreaterThan(1)
    expect(angR).toBeLessThan(3)
    expect(br.w.z).toBeGreaterThan(0)

    const wl = lone()
    strikeCue(wl, shot({ a: -0.5, power: 2 }))
    const bl = wl.balls[0]!
    const angL = deg(Math.atan2(bl.v.y, bl.v.x))
    expect(angL).toBeLessThan(-1)
    expect(angL).toBeGreaterThan(-3)
    expect(bl.w.z).toBeLessThan(0)
    expect(Math.abs(angL + angR)).toBeLessThan(1e-12)
    expect(Math.abs(bl.w.z + br.w.z)).toBeLessThan(1e-9)

    // the same holds in any direction: dir = -y, left of it is +x... rgt = (d.y, -d.x) = (-1, 0)
    const wd = lone()
    strikeCue(wd, shot({ dir: { x: 0, y: -1 }, a: 0.5, power: 2 }))
    const bd = wd.balls[0]!
    expect(bd.v.x).toBeGreaterThan(0) // left of -y is +x
    expect(bd.w.z).toBeGreaterThan(0)
  })

  /** Massé stroke (a 0.4, elev 0.7, power 3) from x0 along +x; `offsetAt` = distance right of the aim line (−y) after 1.5 m. */
  const masse = () => {
    const x0 = -1.1
    const w = lone(x0, 0)
    strikeCue(w, shot({ a: 0.4, elev: 0.7, power: 3 }))
    let offsetAt = Number.NaN
    simulate(
      w,
      (_t, ww) => {
        const c = ww.balls[0]!
        if (Number.isNaN(offsetAt) && c.p.x - x0 >= 1.5) offsetAt = -c.p.y
      },
      1,
    )
    return { offsetAt }
  }

  it('Kurvenlauf (Massé): nach 1,5 m Lauf > 5 cm rechts der Ziellinie', () => {
    expect(masse().offsetAt).toBeGreaterThan(0.05)
  })

  it('Squirt und Kurvenlauf bei flacher Queue', () => {
    // default elevation: squirt first sends the ball 1°–3° left, then the swerve bends it back
    // to the right (the english side) while it slides
    const w = lone(-1.1, 0)
    strikeCue(w, shot({ a: 0.5, elev: 0.087, power: 2 }))
    const b0 = w.balls[0]!
    const h0 = deg(Math.atan2(b0.v.y, b0.v.x)) // + = left of the aim (+x)
    expect(h0).toBeGreaterThan(1)
    expect(h0).toBeLessThan(3)
    let h1 = Number.NaN
    let px = b0.p.x
    let py = b0.p.y
    let path = 0
    simulate(
      w,
      (_t, ww) => {
        const c = ww.balls[0]!
        path += Math.hypot(c.p.x - px, c.p.y - py)
        px = c.p.x
        py = c.p.y
        if (Number.isNaN(h1) && path >= 1) h1 = deg(Math.atan2(c.v.y, c.v.x))
      },
      1,
    )
    expect(h1).toBeLessThan(h0) // heading turned to the right
    // a real swerve, not rounding: at elev 0 the same stroke has no w.x (spin axis vertical) and
    // the heading stays at the squirt angle, 2.005° → 2.005°; at elev 0.087 the stroke tilts the
    // spin axis (w.x ≈ 6.4 rad/s) and the heading goes 1.87° → -0.50°
    expect(h0 - h1).toBeGreaterThan(1)
  })

  it('Schieferreibung beim Stoß erhält den Drehimpuls um den Auflagepunkt und bremst den Schlupf', () => {
    // compared with a frictionless slate (muSlide 0): the friction impulse acts at (0, 0, -R),
    // so I·ω + m·(0, 0, R) × v is unchanged, vz is unchanged, and the contact slip only shrinks
    const smooth = { ...pool, physics: { ...pool.physics, muSlide: 0 } }
    for (const s of [shot({ a: 0.4, elev: 0.7, power: 3 }), shot({ elev: 0.6, power: 6 }), shot({ a: -0.3, b: 0.4, elev: 0.5, power: 4, dir: { x: -1, y: 2 } })]) {
      const wf = lone()
      const w0: World = { table: smooth, balls: [ball(0, 0, 0)] }
      strikeCue(wf, s)
      strikeCue(w0, s)
      const f = wf.balls[0]!
      const z = w0.balls[0]!
      const Lx = (b: Ball) => I * b.w.x - m * R * b.v.y
      const Ly = (b: Ball) => I * b.w.y + m * R * b.v.x
      expect(Math.abs(Lx(f) - Lx(z))).toBeLessThan(1e-12)
      expect(Math.abs(Ly(f) - Ly(z))).toBeLessThan(1e-12)
      expect(f.w.z).toBe(z.w.z)
      expect(f.vz).toBe(z.vz)
      const slip = (b: Ball) => Math.hypot(b.v.x - R * b.w.y, b.v.y + R * b.w.x)
      expect(slip(f)).toBeLessThan(slip(z))
      expect(Math.hypot(f.v.x - z.v.x, f.v.y - z.v.y)).toBeGreaterThan(0.1)
    }
    // steep stroke: muSlide·N exceeds the sticking impulse, the slip stops exactly (no reversal)
    const st = lone()
    strikeCue(st, shot({ elev: 0.95, power: 8 }))
    const b = st.balls[0]!
    expect(Math.abs(b.v.x - R * b.w.y)).toBeLessThan(1e-12)
    expect(b.v.x).toBeGreaterThan(0)
  })

  it('Sprungball: elev 0.6, power 6 hebt ab und landet', () => {
    const w = lone(-1.1, 0) // the first hop must stay on the table
    strikeCue(w, shot({ elev: 0.6, power: 6 }))
    expect(w.balls[0]!.vz).toBeGreaterThan(0)
    let maxZ = 0
    const { events, timedOut } = simulate(w, (_t, ww) => (maxZ = Math.max(maxZ, ww.balls[0]!.z)), 1)
    expect(events.filter((e) => e.type === 'land').length).toBeGreaterThanOrEqual(1)
    expect(maxZ).toBeGreaterThan(0.03)
    expect(maxZ).toBeLessThan(0.1)
    expect(timedOut).toBe(false)
  })

  it('normale Queuehöhe (elev 0.087) bleibt auf dem Tuch: kein land, z bleibt 0', () => {
    for (let power = 1; power <= 8; power++) {
      const w = lone(-1.1, 0)
      strikeCue(w, shot({ elev: 0.087, power }))
      expect(w.balls[0]!.vz).toBe(0)
      let maxZ = 0
      const { events } = simulate(w, (_t, ww) => (maxZ = Math.max(maxZ, ww.balls[0]!.z)), 1)
      expect(events.some((e) => e.type === 'land')).toBe(false)
      expect(maxZ).toBe(0)
    }
  })

  it('Fehlstoß: a = 0.5, b = 0.4 → miscue, Tempo ≤ 0.3 × mittig, kein Drall', () => {
    const ref = strikeCue(lone(), shot({ power: 3 })).speed
    const w = lone()
    const res = strikeCue(w, shot({ a: 0.5, b: 0.4, power: 3 }))
    const b = w.balls[0]!
    expect(res.miscue).toBe(true)
    expect(res.speed).toBeGreaterThan(0)
    expect(res.speed).toBeLessThanOrEqual(0.3 * ref)
    expect(b.w).toEqual({ x: 0, y: 0, z: 0 })
    // just inside the limit is no miscue
    expect(strikeCue(lone(), shot({ a: 0.5, b: 0.2, power: 3 })).miscue).toBe(false)
  })

  it('Klemmen: power 0–8, elev 0–0.95, a/b je auf ±0.6 vor dem Fehlstoßtest', () => {
    const s8 = strikeCue(lone(), shot({ power: 8 })).speed
    expect(strikeCue(lone(), shot({ power: 50 })).speed).toBe(s8)
    const e95 = lone()
    strikeCue(e95, shot({ power: 3, elev: 0.95 }))
    const e2 = lone()
    strikeCue(e2, shot({ power: 3, elev: 2 }))
    expect(e2.balls[0]!).toEqual(e95.balls[0]!)
    const neg = lone()
    strikeCue(neg, shot({ power: 3, elev: -0.5 }))
    expect(neg.balls[0]!.vz).toBe(0)
    // a = 0.9 clamps to 0.6 > 0.55 → miscue; a = 0.9, b = 0 behaves like a = 0.6
    const a9 = lone()
    const a6 = lone()
    expect(strikeCue(a9, shot({ a: 0.9, power: 3 })).miscue).toBe(true)
    strikeCue(a6, shot({ a: 0.6, power: 3 }))
    expect(a9.balls[0]!).toEqual(a6.balls[0]!)
  })

  it('Energie: Ballenergie ≤ ½·0.54·power² für 200 Zufallsstöße', () => {
    const r = rng(9)
    for (let i = 0; i < 200; i++) {
      const s: Shot = {
        dir: { x: 2 * r() - 1 + 1e-3, y: 2 * r() - 1 },
        power: 8 * r(),
        a: 1.2 * r() - 0.6,
        b: 1.2 * r() - 0.6,
        elev: 0.95 * r(),
      }
      const w = lone()
      strikeCue(w, s)
      const b = w.balls[0]!
      expect(ballEnergy(b)).toBeLessThanOrEqual(0.5 * CUE.mass * s.power * s.power)
      expect(finite(w)).toBe(true)
    }
  })

  it('wirft ohne Spielball oder bei gelochtem Spielball', () => {
    expect(() => strikeCue({ table: pool, balls: [ball(1, 0, 0)] }, shot({}))).toThrow()
    const w = lone()
    w.balls[0]!.potted = true
    expect(() => strikeCue(w, shot({}))).toThrow()
  })

  it('extreme Stöße bleiben stabil', () => {
    const cases: Shot[] = [
      shot({ a: 0.6, b: 0.6, power: 8 }),
      shot({ elev: 0.95, power: 8 }),
      shot({ a: 0.6, b: 0.6, elev: 0.95, power: 8 }),
      shot({ a: 0.5, b: -0.25, elev: 0.95, power: 8 }),
      shot({ power: 8, b: -0.5 }),
    ]
    for (const s of cases) {
      const w: World = { table: pool, balls: rackPool(pool, rng(3)) }
      strikeCue(w, s)
      expect(finite(w)).toBe(true)
      const res = simulate(w)
      expect(finite(w)).toBe(true)
      expect(res.timedOut).toBe(false)
    }
    const w: World = { table: pool, balls: rackPool(pool, rng(3)) }
    const before = JSON.stringify(w.balls)
    const res = strikeCue(w, shot({ a: 0.6, b: 0.6, elev: 0.95, power: 0 }))
    expect(res).toEqual({ miscue: false, speed: 0 })
    expect(JSON.stringify(w.balls)).toBe(before)
    const sim = simulate(w)
    expect(sim.events).toEqual([])
  })
})
