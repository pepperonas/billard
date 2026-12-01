import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { bounceCushion, cushionContact, cushionIterations, CUSHION_STEPS } from '../../shared/sim/cushion.ts'
import { rng } from '../../shared/rng.ts'
import type { Ball } from '../../shared/sim/types.ts'

const t = makeTable('pool')
const { R, m, physics: ph } = t
const I = 0.4 * m * R * R
const hy = t.width / 2
// lower long cushion, right half (n = +y)
const bottom = t.cushions.filter((s) => s.kind === 'cushion' && s.a.y === -hy && s.b.y === -hy)[1]!
const mk = (x: number, y: number, vx: number, vy: number, w = { x: 0, y: 0, z: 0 }): Ball => ({
  id: 0,
  p: { x, y },
  v: { x: vx, y: vy },
  w,
  z: 0,
  vz: 0,
  potted: false,
})
const rolling = (vx: number, vy: number) => ({ x: -vy / R, y: vx / R, z: 0 })
const energy = (b: Ball) =>
  0.5 * m * (b.v.x ** 2 + b.v.y ** 2) + 0.5 * I * (b.w.x ** 2 + b.w.y ** 2 + b.w.z ** 2)
/** Hit the lower cushion and return the ball after the impact. */
const hit = (vx: number, vy: number, w = { x: 0, y: 0, z: 0 }): Ball => {
  const b = mk(1.0, -hy + R - 0.0005, vx, vy, w)
  const c = cushionContact(b, bottom, R)!
  expect(c).not.toBeNull()
  bounceCushion(b, c.n, c.depth, R, m, ph)
  return b
}
const deg = (b: Ball) => (Math.atan2(Math.abs(b.v.x), b.v.y) * 180) / Math.PI

describe('cushion', () => {
  it('Kontakt: Innenpunkt, Abstand, kein Kontakt', () => {
    const c = cushionContact(mk(1, -hy + R - 0.001, 0, 0), bottom, R)!
    expect(c.n).toEqual({ x: 0, y: 1 })
    expect(c.depth).toBeCloseTo(0.001, 12)
    expect(cushionContact(mk(1, -hy + R + 0.001, 0, 0), bottom, R)).toBeNull()
  })

  it('senkrechter Aufprall, rollende Kugel 1 m/s', () => {
    // Mathavan et al. 2010 (e 0.98, μ 0.14, fitted to measured rebounds): a rolling ball keeps most of its speed;
    // measured here 0.955 (pool, sin θ 0.27); the snooker cushion (sin θ 0.4) 0.92, see the next test
    const b = hit(0, -1, rolling(0, -1))
    expect(b.v.y).toBeGreaterThanOrEqual(0.9)
    expect(b.v.y).toBeLessThanOrEqual(0.98)
  })

  it('Kugel ohne Drall unter 45°', () => {
    const a = deg(hit(-1, -1))
    // with the measured cushion (restitution 0.98) friction at the nose dominates: the stun ball comes off shorter
    // than it came in, measured 35.1° from the normal (the old e 0.75 gave 42°: the lost normal speed widened it)
    expect(a).toBeGreaterThanOrEqual(30)
    expect(a).toBeLessThan(45)
  })

  it('Snooker: höhere Bande (sin θ 2/5), rollend senkrecht 1 m/s → ~0.92 zurück', () => {
    const s = makeTable('snooker')
    expect(s.physics.noseH / s.R - 1).toBeCloseTo(0.4, 12)
    const sy = s.width / 2
    const seg = s.cushions.filter((c) => c.kind === 'cushion' && c.a.y === -sy && c.b.y === -sy)[1]!
    const b = mk(1.0, -sy + s.R - 0.0005, 0, -1, { x: 1 / s.R, y: 0, z: 0 })
    const c = cushionContact(b, seg, s.R)!
    bounceCushion(b, c.n, c.depth, s.R, s.m, s.physics)
    expect(b.v.y).toBeGreaterThan(0.88)
    expect(b.v.y).toBeLessThan(0.95)
  })

  it('Effet ändert den Winkel', () => {
    // travel towards -x: w.z > 0 moves the nose contact point against travel = running english
    const run = deg(hit(-1, -1, { x: 0, y: 0, z: 40 }))
    const rev = deg(hit(-1, -1, { x: 0, y: 0, z: -40 }))
    expect(run - rev).toBeGreaterThan(5)
  })

  it('Gegeneffet verkürzt den Winkel', () => {
    // 45°, 1 m/s: reverse english (w.z = -40) must shorten the exit angle against no english
    const stun = deg(hit(-1 / Math.SQRT2, -1 / Math.SQRT2))
    const rev = deg(hit(-1 / Math.SQRT2, -1 / Math.SQRT2, { x: 0, y: 0, z: -40 }))
    // measured 1.5° with the measured cushion (2.8° with the old e 0.75 / μ 0.18)
    expect(stun - rev).toBeGreaterThanOrEqual(1)
  })

  it('Effet-Rangfolge über Tempi', () => {
    // Review Focus 5: reverse < none < running at slow and fast approach, each at least 1° apart
    for (const sp of [0.5, 3]) {
      const c = sp / Math.SQRT2
      const rev = deg(hit(-c, -c, { x: 0, y: 0, z: -40 }))
      const none = deg(hit(-c, -c))
      const run = deg(hit(-c, -c, { x: 0, y: 0, z: 40 }))
      expect(none - rev, `reverse vs none at ${sp} m/s`).toBeGreaterThanOrEqual(1)
      expect(run - none, `running vs none at ${sp} m/s`).toBeGreaterThanOrEqual(1)
    }
  })

  it('Inkremente: höchstens 2·CUSHION_STEPS + 2 je Stoß (kein Rundungsschwanz)', () => {
    // the restitution ends with the exactly solved increment; a rounding remainder of e²·Wc must not
    // start a tail of vanishing increments up to the iteration cap
    hit(-1, -1, { x: 0, y: 0, z: 40 }) // running english at 45°: used to run into the cap
    expect(cushionIterations()).toBeLessThanOrEqual(2 * CUSHION_STEPS + 2)
    const r = rng(31)
    let worst = 0
    for (let i = 0; i < 500; i++) {
      const sp = 0.3 + 5 * r()
      const ang = 0.1 + 2.9 * r()
      hit(sp * Math.cos(ang), -sp * Math.sin(ang), { x: 60 * (r() - 0.5), y: 60 * (r() - 0.5), z: 60 * (r() - 0.5) })
      worst = Math.max(worst, cushionIterations())
    }
    expect(worst).toBeGreaterThan(CUSHION_STEPS / 2)
    expect(worst).toBeLessThanOrEqual(2 * CUSHION_STEPS + 2)
  })

  it('Ecktreffer ohne NaN', () => {
    const jaw = t.cushions.find((s) => s.kind === 'jaw')!
    const d = { x: jaw.b.x - jaw.a.x, y: jaw.b.y - jaw.a.y }
    // aim along the segment axis at its endpoint b: exact endpoint hit, from outside the pocket
    const L = Math.sqrt(d.x * d.x + d.y * d.y)
    const u = { x: d.x / L, y: d.y / L }
    const b = mk(jaw.b.x + u.x * (R - 1e-4), jaw.b.y + u.y * (R - 1e-4), -u.x * 2, -u.y * 2)
    const c = cushionContact(b, jaw, R)!
    expect(c).not.toBeNull()
    expect(c.n.x).toBeCloseTo(u.x, 6)
    bounceCushion(b, c.n, c.depth, R, m, ph)
    for (const v of [b.p.x, b.p.y, b.v.x, b.v.y, b.w.x, b.w.y, b.w.z]) expect(Number.isFinite(v)).toBe(true)
    expect(b.v.x * c.n.x + b.v.y * c.n.y).toBeGreaterThan(0)
  })

  it('Energie steigt nie (20 Zufallseinfälle)', () => {
    const r = rng(7)
    for (let i = 0; i < 20; i++) {
      const sp = 0.3 + 4 * r()
      const ang = 0.1 + 2.9 * r()
      const b = mk(1.0, -hy + R - 0.0005, sp * Math.cos(ang), -sp * Math.sin(ang), {
        x: 60 * (r() - 0.5),
        y: 60 * (r() - 0.5),
        z: 60 * (r() - 0.5),
      })
      const e0 = energy(b)
      const c = cushionContact(b, bottom, R)!
      bounceCushion(b, c.n, c.depth, R, m, ph)
      expect(energy(b)).toBeLessThanOrEqual(e0 * (1 + 1e-9))
    }
  })

  const finiteBall = (b: Ball) => [b.p.x, b.p.y, b.v.x, b.v.y, b.w.x, b.w.y, b.w.z].every(Number.isFinite)
  const rot = (n: { x: number; y: number }, a: number) => ({
    x: n.x * Math.cos(a) - n.y * Math.sin(a),
    y: n.x * Math.sin(a) + n.y * Math.cos(a),
  })

  it('schräger Treffer auf Backen-Endpunkt mit Drall', () => {
    const r = rng(11)
    const jaws = t.cushions.filter((s) => s.kind === 'jaw')
    for (let i = 0; i < 50; i++) {
      const jaw = jaws[Math.floor(r() * jaws.length)]!
      const end = r() < 0.5 ? jaw.a : jaw.b
      const other = end === jaw.a ? jaw.b : jaw.a
      const dx = end.x - other.x
      const dy = end.y - other.y
      const L = Math.sqrt(dx * dx + dy * dy)
      const out = rot({ x: dx / L, y: dy / L }, (r() - 0.5) * 2 * 1.0) // approach side, up to 57 deg off the axis
      const b = mk(end.x + out.x * (R - 1e-4), end.y + out.y * (R - 1e-4), 0, 0)
      const c = cushionContact(b, jaw, R)!
      expect(c).not.toBeNull()
      const sp = 0.3 + 4 * r()
      const dir = rot({ x: -c.n.x, y: -c.n.y }, (r() - 0.5) * 2 * 1.2)
      b.v = { x: sp * dir.x, y: sp * dir.y }
      const wm = sp / R
      b.w = { x: wm * (2 * r() - 1), y: wm * (2 * r() - 1), z: wm * (2 * r() - 1) }
      const e0 = energy(b)
      bounceCushion(b, c.n, c.depth, R, m, ph)
      expect(finiteBall(b)).toBe(true)
      expect(energy(b)).toBeLessThanOrEqual(e0 * (1 + 1e-9))
    }
  })

  it('Energie 200 Fälle inkl. Backen', () => {
    const r = rng(23)
    for (let i = 0; i < 200; i++) {
      const seg = t.cushions[Math.floor(r() * t.cushions.length)]!
      const f = r()
      const px = seg.a.x + f * (seg.b.x - seg.a.x)
      const py = seg.a.y + f * (seg.b.y - seg.a.y)
      const b = mk(px + seg.n.x * (R - 0.0005), py + seg.n.y * (R - 0.0005), 0, 0)
      const c = cushionContact(b, seg, R)!
      expect(c).not.toBeNull()
      const sp = 0.3 + 5 * r()
      const dir = rot({ x: -c.n.x, y: -c.n.y }, (r() - 0.5) * 2 * 1.4)
      b.v = { x: sp * dir.x, y: sp * dir.y }
      b.w = { x: 60 * (r() - 0.5), y: 60 * (r() - 0.5), z: 60 * (r() - 0.5) }
      const e0 = energy(b)
      bounceCushion(b, c.n, c.depth, R, m, ph)
      expect(finiteBall(b)).toBe(true)
      expect(energy(b)).toBeLessThanOrEqual(e0 * (1 + 1e-9))
    }
  })

  it('Haftfall: Schlupf an der Bandennase danach ≈ 0', () => {
    // The nose slip drifts with every increment: the tilted normal impulse and the slate friction move
    // it by about 0.38 dP/m here (analytic estimate, not measured). The nose friction holds it at zero
    // once muCushion * k2 exceeds that drift. At 0.18 (capacity 0.46 dP/m) it catches the initial slip and
    // sticks (0.12 slides: 0.17 m/s left; the table's 0.14: 0.075 m/s left). It acts last in each
    // increment, so the slip at the nose (final horizontal velocity and spin, vertical velocity
    // discarded = 0) ends at zero.
    const sinT = ph.noseH / R - 1
    const cosT = Math.sqrt(1 - sinT * sinT)
    const rr = { x: 0, y: -R * cosT, z: R * sinT } // contact vector for n = +y
    const slipAt = (b: Ball) => {
      const wr = { x: b.w.y * rr.z - b.w.z * rr.y, y: b.w.z * rr.x - b.w.x * rr.z, z: b.w.x * rr.y - b.w.y * rr.x }
      let sx = b.v.x + wr.x
      let sy = b.v.y + wr.y
      let sz = wr.z
      const sr = (sx * rr.x + sy * rr.y + sz * rr.z) / (R * R)
      sx -= sr * rr.x
      sy -= sr * rr.y
      sz -= sr * rr.z
      return Math.sqrt(sx * sx + sy * sy + sz * sz)
    }
    const b = mk(1.0, -hy + R - 0.0005, 0.1, -3)
    const before = slipAt(b)
    expect(before).toBeGreaterThan(0.5)
    const c = cushionContact(b, bottom, R)!
    // the mechanism at a friction above the drift (0.18 here; the table's measured 0.14 is just below it and the
    // nose slides a little: 0.075 m/s left)
    bounceCushion(b, c.n, c.depth, R, m, { ...ph, muCushion: 0.18 })
    expect(b.v.y).toBeGreaterThan(0)
    expect(slipAt(b)).toBeLessThan(1e-6)
    // control: with almost no cushion friction the nose keeps slipping (the check above can fail)
    const b2 = mk(1.0, -hy + R - 0.0005, 0.1, -3)
    bounceCushion(b2, c.n, c.depth, R, m, { ...ph, muCushion: 0.001 })
    expect(slipAt(b2)).toBeGreaterThan(1e-3)
  })
})
