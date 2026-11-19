import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { bounceCushion, cushionContact } from '../../shared/sim/cushion.ts'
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
    const b = hit(0, -1, rolling(0, -1))
    expect(b.v.y).toBeGreaterThanOrEqual(0.7)
    expect(b.v.y).toBeLessThanOrEqual(0.9)
  })

  it('Kugel ohne Drall unter 45°', () => {
    const a = deg(hit(-1, -1))
    expect(a).toBeGreaterThanOrEqual(45)
    expect(a).toBeLessThanOrEqual(65)
  })

  it('Effet ändert den Winkel', () => {
    // travel towards -x: w.z > 0 moves the nose contact point against travel = running english
    const run = deg(hit(-1, -1, { x: 0, y: 0, z: 40 }))
    const rev = deg(hit(-1, -1, { x: 0, y: 0, z: -40 }))
    expect(run - rev).toBeGreaterThan(5)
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

  it('Haftfall: Schlupf danach ≈ 0', () => {
    // small tangential slip, fast normal approach: |s| 2m/7 < muCushion * Jn, so friction sticks
    const sinT = ph.noseH / R - 1
    const cosT = Math.sqrt(1 - sinT * sinT)
    const rr = { x: 0, y: -R * cosT, z: R * sinT } // contact vector for n = +y
    // bounceCushion discards the vertical velocity (the cloth absorbs it), so the sticking condition
    // holds for the full 3D impulse: pass the vertical velocity that impulse would have given.
    const slipAt = (b: Ball, vz = 0) => {
      const wr = { x: b.w.y * rr.z - b.w.z * rr.y, y: b.w.z * rr.x - b.w.x * rr.z, z: b.w.x * rr.y - b.w.y * rr.x }
      let sx = b.v.x + wr.x
      let sy = b.v.y + wr.y
      let sz = vz + wr.z
      const sr = (sx * rr.x + sy * rr.y + sz * rr.z) / (R * R)
      sx -= sr * rr.x
      sy -= sr * rr.y
      sz -= sr * rr.z
      return Math.sqrt(sx * sx + sy * sy + sz * sz)
    }
    const b = mk(1.0, -hy + R - 0.0005, 0.1, -3)
    const vn = 3
    const before = slipAt(b)
    expect((before * 2 * m) / 7).toBeLessThan(ph.muCushion * (1 + ph.eCushion) * m * vn)
    const c = cushionContact(b, bottom, R)!
    const w0 = b.w.z
    bounceCushion(b, c.n, c.depth, R, m, ph)
    // sticking impulse: J.z/m = -(1+e) vn tanT - (2/7) s_z, where s_z is the vertical part of the slip
    // left after removing the contact-normal component: -vn cosT sinT (v = (vx, -vn, 0), w = 0)
    expect(w0).toBe(0)
    const sz = -vn * cosT * sinT
    const vzIdeal = (-(1 + ph.eCushion) * vn * sinT) / cosT - (2 / 7) * sz
    expect(slipAt(b, vzIdeal)).toBeLessThan(1e-9)
  })
})
