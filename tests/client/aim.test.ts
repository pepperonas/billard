import { describe, expect, it } from 'vitest'
import { newGame, type Game } from '../../shared/game/index.ts'
import type { World } from '../../shared/sim/index.ts'
import {
  Aim,
  aimToShot,
  CANCEL_PULL,
  clampSpin,
  cueClears,
  DEFAULT_ELEV,
  ELEV_MAX,
  ELEV_MAX_DEG,
  TAP_PX,
  tapGuard,
  FINE,
  minElevation,
  power,
  POWER_MAX,
  PULL_MAX,
  PullGesture,
  pullOf,
  rotate,
  SPIN_MAX,
  type AimState,
} from '../../client/src/input/aim.ts'

const base: AimState = { dir: { x: 1, y: 0 }, pull: 0, a: 0, b: 0, elev: DEFAULT_ELEV, fine: false }

/** A pool table with only the cue ball (and the listed balls) on it. */
function lone(at: { x: number; y: number }, others: { id: number; x: number; y: number }[] = []): World {
  const g: Game = newGame('8ball', 1, 0)
  for (const b of g.world.balls) {
    b.potted = b.id !== 0
    b.p = { x: 0, y: 0 }
  }
  g.world.balls.find((b) => b.id === 0)!.p = { ...at }
  for (const o of others) Object.assign(g.world.balls.find((b) => b.id === o.id)!, { p: { x: o.x, y: o.y }, potted: false })
  return g.world
}

describe('power curve', () => {
  it('is 0 at no pull, POWER_MAX (8) at PULL_MAX (0.35 m), monotone and fine at the low end (exponent 1.4)', () => {
    expect(POWER_MAX).toBe(8)
    expect(PULL_MAX).toBe(0.35)
    expect(power(0)).toBe(0)
    expect(power(PULL_MAX)).toBeCloseTo(8, 12)
    expect(power(PULL_MAX / 2)).toBeCloseTo(8 * 0.5 ** 1.4, 12)
    expect(power(PULL_MAX / 2)).toBeLessThan(4) // below linear: the low end is finer
    let last = -1
    for (let p = 0; p <= PULL_MAX; p += 0.001) {
      expect(power(p)).toBeGreaterThan(last)
      last = power(p)
    }
    expect(power(1)).toBe(8) // clamped
    expect(power(-0.1)).toBe(0)
  })
  it('aimToShot: power from the pull length only (not its speed), unit direction, elevation as given', () => {
    const s = aimToShot({ ...base, dir: { x: 3, y: 4 }, pull: 0.2, elev: 0.3 })
    expect(s.dir.x).toBeCloseTo(0.6, 12)
    expect(s.dir.y).toBeCloseTo(0.8, 12)
    expect(s.power).toBeCloseTo(power(0.2), 12)
    expect(s.elev).toBe(0.3)
    expect(aimToShot({ ...base, pull: 0.2 }, 0.1).power).toBe(aimToShot({ ...base, pull: 0.2 }, 5).power)
    expect(DEFAULT_ELEV).toBe(0.087)
  })
})

describe('spin disc', () => {
  it('clamps a point outside the disc (radius 0.6) onto its rim, keeps points inside', () => {
    expect(SPIN_MAX).toBe(0.6)
    const c = clampSpin(1, 1)
    expect(Math.hypot(c.a, c.b)).toBeCloseTo(0.6, 12)
    expect(c.a).toBeCloseTo(c.b, 12)
    expect(clampSpin(0.2, -0.3)).toEqual({ a: 0.2, b: -0.3 })
    const s = aimToShot({ ...base, a: 0.9, b: 0, pull: 0.1 })
    expect(s.a).toBeCloseTo(0.6, 12)
  })
})

describe('pull-back gesture', () => {
  const back = { x: 0, y: 1 } // the backward axis on screen points down
  it('counts the movement against the aim (along the backward axis), not the sideways part', () => {
    expect(pullOf({ x: 0, y: 100 }, back, 1000)).toBeCloseTo(0.1, 12)
    expect(pullOf({ x: 300, y: 100 }, back, 1000)).toBeCloseTo(0.1, 12)
    expect(pullOf({ x: 300, y: 0 }, back, 1000)).toBe(0)
    expect(pullOf({ x: 0, y: -100 }, back, 1000)).toBe(0) // forward: no pull
    expect(pullOf({ x: 0, y: 5000 }, back, 1000)).toBe(PULL_MAX)
  })
  it('strikes with the largest pull; pushed back under 1 cm before the release cancels', () => {
    expect(CANCEL_PULL).toBe(0.01)
    const g = new PullGesture()
    g.move(0.1)
    g.move(0.25)
    g.move(0.2)
    expect(g.now).toBe(0.2)
    expect(g.release()).toBe(0.25)
    const c = new PullGesture()
    c.move(0.3)
    c.move(0.005)
    expect(c.release()).toBeNull()
    const tap = new PullGesture()
    tap.move(0.004)
    expect(tap.release()).toBeNull()
  })
})

describe('fine aim', () => {
  it('turns by a tenth of the angle', () => {
    expect(FINE).toBe(0.1)
    const coarse = rotate({ x: 1, y: 0 }, 0.5, false)
    const fine = rotate({ x: 1, y: 0 }, 0.5, true)
    expect(Math.atan2(coarse.y, coarse.x)).toBeCloseTo(0.5, 12)
    expect(Math.atan2(fine.y, fine.x)).toBeCloseTo(0.05, 12)
    expect(Math.hypot(fine.x, fine.y)).toBeCloseTo(1, 12)
  })
})

describe('Queue-Kollision (minElevation)', () => {
  it('free table: no raise needed beyond the default (0 with nothing behind)', () => {
    expect(minElevation(lone({ x: 1, y: 0 }), 0, { x: 1, y: 0 })).toBe(0)
    expect(minElevation(lone({ x: 0, y: 0 }), 0, { x: 1, y: 0 })).toBeLessThanOrEqual(DEFAULT_ELEV)
  })
  it('cue ball at the rail, aimed away from it: raised above the default, and the cue then clears', () => {
    const w = lone({ x: 0.3, y: w0().table.width / 2 - w0().table.R - 0.0005 })
    const dir = { x: 0, y: -1 }
    const e = minElevation(w, 0, dir)
    expect(e).toBeGreaterThan(DEFAULT_ELEV)
    expect(cueClears(w, 0, dir, e)).toBe(true)
    expect(cueClears(w, 0, dir, e - 0.01)).toBe(false)
    expect(cueClears(w, 0, dir, DEFAULT_ELEV)).toBe(false)
  })
  it('a ball right behind the cue ball raises the cue over it', () => {
    const R = w0().table.R
    const w = lone({ x: 0, y: 0 }, [{ id: 5, x: -2.3 * R, y: 0 }])
    const dir = { x: 1, y: 0 }
    const e = minElevation(w, 0, dir)
    expect(e).toBeGreaterThan(DEFAULT_ELEV)
    expect(cueClears(w, 0, dir, e)).toBe(true)
    expect(cueClears(w, 0, dir, DEFAULT_ELEV)).toBe(false)
    // the same ball beside the cue line does not
    const side = lone({ x: 0, y: 0 }, [{ id: 5, x: -2.3 * R, y: 0.2 }])
    expect(minElevation(side, 0, dir)).toBeLessThanOrEqual(DEFAULT_ELEV)
  })
  it('a low tip offset (b < 0) lowers the cue and needs more elevation at the rail', () => {
    const w = lone({ x: 0.3, y: w0().table.width / 2 - w0().table.R - 0.0005 })
    const dir = { x: 0, y: -1 }
    expect(minElevation(w, 0, dir, undefined, { a: 0, b: -0.5 })).toBeGreaterThan(minElevation(w, 0, dir))
  })
})

describe('fix round 1', () => {
  it('elevation cap: 71° (the simulation clamps the sine at 0.95), shared by the shot and the search', () => {
    expect(ELEV_MAX_DEG).toBe(71)
    expect(ELEV_MAX).toBeCloseTo(Math.sin((71 * Math.PI) / 180), 12)
    expect(ELEV_MAX).toBeLessThan(0.95)
    expect(aimToShot({ ...base, elev: 0.99, pull: 0.1 }).elev).toBe(ELEV_MAX)
  })
  it('a direction no elevation up to the cap clears is blocked (Infinity), Aim shows the cap and blocks', () => {
    const R = w0().table.R
    // a ball touching the cue ball from behind and a low tip (draw): even 71° does not clear it (centre tip: ~41°)
    const w = lone({ x: 0, y: 0 }, [{ id: 5, x: -2 * R - 0.0005, y: 0 }])
    expect(minElevation(w, 0, { x: 1, y: 0 }, undefined, { a: 0, b: -0.6 })).toBe(Infinity)
    expect(minElevation(w, 0, { x: 1, y: 0 })).toBeLessThan(ELEV_MAX)
    const a = new Aim({ x: 1, y: 0 })
    a.setMin(Infinity)
    expect(a.blocked).toBe(true)
    expect(a.state.elev).toBe(ELEV_MAX)
    a.setMin(0.2)
    expect(a.blocked).toBe(false)
  })
  it('the rail is checked under the whole cross-section: frozen on a rail, aimed along it with side spin towards it', () => {
    const t = w0().table
    // far from the end rail behind (the cue cannot reach it), against the long rail at +y, aimed along +x
    const w = lone({ x: 0.9, y: t.width / 2 - t.R - 0.0005 })
    const dir = { x: 1, y: 0 }
    expect(minElevation(w, 0, dir)).toBe(0)
    // a < 0 = left of the aim = towards +y: the tip moves 0.5 R towards the rail, the cue's side then overlaps the rubber
    expect(minElevation(w, 0, dir, undefined, { a: -0.5, b: 0 })).toBeGreaterThan(0)
  })
  it('tap guard: a pointer pull must exceed max(1 cm, 10 px on screen), also for the cancel check', () => {
    expect(TAP_PX).toBe(10)
    expect(tapGuard(2000)).toBe(0.01) // 10 px = 5 mm: the 1 cm rule
    expect(tapGuard(250)).toBeCloseTo(0.04, 12) // 10 px = 4 cm on a small screen
    const tap = new PullGesture(tapGuard(250))
    tap.move(3 / 250) // 3 px of drift
    expect(tap.release()).toBeNull()
    const back = new PullGesture(tapGuard(250))
    back.move(0.2)
    back.move(0.03) // pushed back under the guard
    expect(back.release()).toBeNull()
    const ok = new PullGesture(tapGuard(250))
    ok.move(0.05)
    expect(ok.release()).toBe(0.05)
  })
})

describe('Aim (state with the minimum elevation)', () => {
  it('the elevation never goes below the minimum; a rising minimum lifts it, a falling one gives the wish back', () => {
    const a = new Aim({ x: 1, y: 0 })
    expect(a.state.elev).toBe(DEFAULT_ELEV)
    a.setMin(0.3)
    expect(a.state.elev).toBe(0.3)
    a.setElev(0.1)
    expect(a.state.elev).toBe(0.3)
    a.setMin(0)
    expect(a.state.elev).toBe(0.1)
    a.setSpin(2, 0)
    expect(a.state.a).toBeCloseTo(0.6, 12)
  })
})

function w0(): World {
  return newGame('8ball', 1, 0).world
}
