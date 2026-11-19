import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { collideBalls, touching } from '../../shared/sim/ball-ball.ts'
import { rng } from '../../shared/rng.ts'
import type { Ball } from '../../shared/sim/types.ts'

const t = makeTable('pool')
const { R, m, physics: ph } = t
const I = 0.4 * m * R * R
const mk = (id: number, x: number, y: number, vx = 0, vy = 0, w = { x: 0, y: 0, z: 0 }): Ball => ({
  id,
  p: { x, y },
  v: { x: vx, y: vy },
  w,
  z: 0,
  vz: 0,
  potted: false,
})
const energy = (...bs: Ball[]) =>
  bs.reduce(
    (e, b) => e + 0.5 * m * (b.v.x ** 2 + b.v.y ** 2) + 0.5 * I * (b.w.x ** 2 + b.w.y ** 2 + b.w.z ** 2),
    0,
  )

describe('ball-ball', () => {
  it('voller Treffer ohne Drall: Spielball steht', () => {
    const a = mk(0, 0, 0, 2)
    const b = mk(1, 2 * R, 0)
    const vn = collideBalls(a, b, R, m, ph)
    expect(vn).toBeCloseTo(2, 12)
    expect(Math.abs(a.v.x)).toBeLessThan(0.06)
    expect(b.v.x).toBeGreaterThanOrEqual(1.9)
    expect(b.v.x).toBeLessThanOrEqual(1.96)
  })

  it('Impuls bleibt erhalten', () => {
    const rnd = rng(7)
    for (let i = 0; i < 20; i++) {
      const ang = (rnd() - 0.5) * 2.5
      const a = mk(0, 0, 0, 2 * Math.cos(ang), 2 * Math.sin(ang), { x: rnd() * 20, y: rnd() * 20, z: rnd() * 20 })
      const b = mk(1, 2 * R, 0)
      const px = m * (a.v.x + b.v.x)
      const py = m * (a.v.y + b.v.y)
      collideBalls(a, b, R, m, ph)
      expect(Math.abs(m * (a.v.x + b.v.x) - px)).toBeLessThan(1e-12)
      expect(Math.abs(m * (a.v.y + b.v.y) - py)).toBeLessThan(1e-12)
    }
  })

  it('Energie steigt nie', () => {
    const rnd = rng(1)
    for (let i = 0; i < 20; i++) {
      const th = rnd() * 6.28
      const nx = Math.cos(th)
      const ny = Math.sin(th)
      const a = mk(0, 0, 0, (nx + (rnd() - 0.5)) * 3, (ny + (rnd() - 0.5)) * 3, {
        x: (rnd() - 0.5) * 100,
        y: (rnd() - 0.5) * 100,
        z: (rnd() - 0.5) * 100,
      })
      const b = mk(1, 2 * R * nx, 2 * R * ny, -nx * rnd(), -ny * rnd(), {
        x: (rnd() - 0.5) * 100,
        y: (rnd() - 0.5) * 100,
        z: (rnd() - 0.5) * 100,
      })
      const before = energy(a, b)
      collideBalls(a, b, R, m, ph)
      expect(energy(a, b)).toBeLessThanOrEqual(before + 1e-12)
    }
  })

  it('Throw beim halben Ball', () => {
    const c = Math.cos(Math.PI / 6)
    const s = Math.sin(Math.PI / 6)
    const a = mk(0, 0, 0, 2)
    const b = mk(1, 2 * R * c, 2 * R * s)
    collideBalls(a, b, R, m, ph)
    const ang = Math.atan2(c * b.v.y - s * b.v.x, c * b.v.x + s * b.v.y) // b.v relative to n
    // cue's tangential velocity direction: v - (v.n)n = (2, 0) - 2c(c, s)  -> y component negative
    expect(ang).toBeLessThan(0)
    expect(Math.abs(ang) * (180 / Math.PI)).toBeGreaterThan(1)
    expect(Math.abs(ang) * (180 / Math.PI)).toBeLessThan(4)
  })

  it('Nachlauf/Rückläufer mindern den Throw', () => {
    const c = Math.cos(Math.PI / 6)
    const s = Math.sin(Math.PI / 6)
    const throwDeg = (w: { x: number; y: number; z: number }) => {
      const a = mk(0, 0, 0, 2, 0, w)
      const b = mk(1, 2 * R * c, 2 * R * s)
      collideBalls(a, b, R, m, ph)
      return Math.abs(Math.atan2(c * b.v.y - s * b.v.x, c * b.v.x + s * b.v.y)) * (180 / Math.PI)
    }
    const stun = throwDeg({ x: 0, y: 0, z: 0 })
    const follow = throwDeg({ x: 0, y: 2 / R, z: 0 })
    const draw = throwDeg({ x: 0, y: -2 / R, z: 0 })
    expect(follow).toBeLessThan(stun)
    expect(draw).toBeLessThan(stun)
  })

  it('Seitendrall erzeugt Throw beim vollen Treffer', () => {
    const angs: number[] = []
    for (const wz of [40, -40]) {
      const a = mk(0, 0, 0, 2, 0, { x: 0, y: 0, z: wz })
      const b = mk(1, 2 * R, 0)
      collideBalls(a, b, R, m, ph)
      angs.push((Math.atan2(b.v.y, b.v.x) * 180) / Math.PI)
    }
    expect(Math.abs(angs[0]!)).toBeGreaterThan(0.5)
    expect(Math.abs(angs[1]!)).toBeGreaterThan(0.5)
    expect(Math.sign(angs[0]!)).toBe(-Math.sign(angs[1]!))
  })

  it('trennende Kugeln: kein Stoß', () => {
    const a = mk(0, 0, 0, -1, 0.3)
    const b = mk(1, 2 * R, 0, 1, 0)
    expect(collideBalls(a, b, R, m, ph)).toBe(0)
    expect(a.v).toEqual({ x: -1, y: 0.3 })
    expect(b.v).toEqual({ x: 1, y: 0 })
  })

  it('Überlappung wird je zur Hälfte aufgelöst, auch ohne Stoß', () => {
    const a = mk(0, 0, 0)
    const b = mk(1, 2 * R - 0.002, 0)
    expect(collideBalls(a, b, R, m, ph)).toBe(0)
    expect(a.p.x).toBeCloseTo(-0.001, 12)
    expect(b.p.x).toBeCloseTo(2 * R - 0.001, 12)
    expect(touching(a, b, R)).toBe(true)
  })

  it('identische Mittelpunkte: kein NaN', () => {
    const a = mk(0, 0, 0, 1, 0)
    const b = mk(1, 0, 0)
    collideBalls(a, b, R, m, ph)
    for (const x of [a.p.x, a.p.y, a.v.x, a.v.y, b.p.x, b.p.y, b.v.x, b.v.y]) expect(Number.isNaN(x)).toBe(false)
  })

  it('vorausschauender Durchgang (correct = false) mit z = 0 bei beiden: kein Stoß, keine Korrektur, auch bei vz ≠ 0', () => {
    // a ball lifting off (z = 0, vz > 0) next to a resting ball: the airborne contact is resolved after the move
    const a = mk(0, 0, 0, 1, 0)
    a.vz = 0.4
    const b = mk(1, 2 * R - 1e-4, 0)
    const before = JSON.stringify([a, b])
    expect(collideBalls(a, b, R, m, ph, false, 0)).toBe(0)
    expect(JSON.stringify([a, b])).toBe(before)
  })
})
