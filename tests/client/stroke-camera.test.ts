import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import {
  CAM_HOLD,
  CameraRig,
  frameInsideRoom,
  LEAN_LOOK_MAX,
  LEAN_SLOW,
  OVERVIEW_SHARE,
  poseFor,
  projectPose,
  SPRING,
  tableCorners,
  SPRING_RETURN,
  SPRING_STROKE,
  STROKE_PITCH,
  STROKE_VMAX,
  strokeBox,
  strokeBoxPose,
  type Box,
  type Safe,
} from '../../client/src/render/camera.ts'

const tables = [makeTable('pool'), makeTable('snooker')]
const ASPECTS = [16 / 9, 16 / 10, 390 / 844]
type B = { id: number; x: number; y: number; potted?: boolean; out?: boolean }
const snap = (balls: B[]) => ({ balls: balls.map((b) => ({ potted: false, out: false, ...b })) })

/** The padded box corners at ball-centre height (three space), as the fit uses them. */
const corners = (t: { R: number }, b: Box) => {
  const pad = t.R
  return [
    [b.x0 - pad, b.y0 - pad],
    [b.x1 + pad, b.y0 - pad],
    [b.x1 + pad, b.y1 + pad],
    [b.x0 - pad, b.y1 + pad],
  ].map(([x, y]) => new THREE.Vector3(x!, t.R, -y!))
}

describe('strokeBox (the moving balls over the whole stroke)', () => {
  it('spans every position of every ball that moves, and leaves the still ones out', () => {
    const snaps = [
      snap([{ id: 0, x: -0.5, y: 0 }, { id: 1, x: 0.3, y: 0 }, { id: 2, x: 1, y: -0.5 }]),
      snap([{ id: 0, x: -0.1, y: 0.05 }, { id: 1, x: 0.3, y: 0 }, { id: 2, x: 1, y: -0.5 }]),
      snap([{ id: 0, x: 0.2, y: 0.1 }, { id: 1, x: 0.9, y: 0.3 }, { id: 2, x: 1, y: -0.5 }]),
    ]
    expect(strokeBox(snaps)).toEqual({ x0: -0.5, y0: 0, x1: 0.9, y1: 0.3 })
  })
  it('a potted ball counts until it drops, a ball off the table until it leaves', () => {
    const snaps = [
      snap([{ id: 0, x: 0, y: 0 }, { id: 3, x: 0.5, y: 0 }]),
      snap([{ id: 0, x: 0.1, y: 0 }, { id: 3, x: 1.2, y: 0.6 }]),
      snap([{ id: 0, x: 0.1, y: 0 }, { id: 3, x: 0, y: 0, potted: true }]),
      snap([{ id: 0, x: 0.1, y: -0.2, out: true }, { id: 3, x: 0, y: 0, potted: true }]),
    ]
    expect(strokeBox(snaps)).toEqual({ x0: 0, y0: 0, x1: 1.2, y1: 0.6 })
  })
  it('nothing moves: null', () => {
    expect(strokeBox([snap([{ id: 0, x: 0, y: 0 }]), snap([{ id: 0, x: 0, y: 0 }])])).toBeNull()
    expect(strokeBox([])).toBeNull()
  })
})

describe('strokeBoxPose (box → pose)', () => {
  it('is computed once per box, aspect, heading, elevation and safe area (the same pose object), anew when one changes', () => {
    const t = makeTable('pool')
    const box = { x0: -0.4, y0: -0.2, x1: 0.3, y1: 0.25 }
    const dir = { x: 1, y: 0.1 }
    const safe = { top: 0.1, bottom: 0.05, left: 0, right: 0 }
    const a = strokeBoxPose(t, 16 / 9, box, dir, 0.1, safe)
    expect(strokeBoxPose(t, 16 / 9, { ...box }, { ...dir }, 0.1, { ...safe })).toBe(a)
    const variants: (() => ReturnType<typeof strokeBoxPose>)[] = [
      () => strokeBoxPose(t, 4 / 3, box, dir, 0.1, safe),
      () => strokeBoxPose(t, 16 / 9, { ...box, x1: 0.5 }, dir, 0.1, safe),
      () => strokeBoxPose(t, 16 / 9, box, { x: 1, y: -0.1 }, 0.1, safe),
      () => strokeBoxPose(t, 16 / 9, box, dir, 0.5, safe),
      () => strokeBoxPose(t, 16 / 9, box, dir, 0.1, { ...safe, top: 0.2 }),
      () => strokeBoxPose(t, 16 / 9, box, dir, 0.1),
      () => strokeBoxPose(makeTable('snooker'), 16 / 9, box, dir, 0.1, safe),
    ]
    for (const v of variants) {
      const prime = strokeBoxPose(t, 16 / 9, box, dir, 0.1, safe)
      // one input changed right after the first: a stale memo would hand back the first pose
      expect(v()).not.toBe(prime)
    }
    // back to the first inputs: the same values again
    const again = strokeBoxPose(t, 16 / 9, box, dir, 0.1, safe)
    expect(again.pos.toArray()).toEqual(a.pos.toArray())
    expect(again.look.toArray()).toEqual(a.look.toArray())
  })
  const box: Box = { x0: -0.4, y0: -0.2, x1: 0.5, y1: 0.15 }
  const dir = { x: 1, y: 0.1 }
  for (const t of tables)
    for (const aspect of ASPECTS)
      for (const safe of [undefined, { top: 0.18, bottom: aspect < 1 ? 0.17 : 0, left: 0, right: 0 } as Safe])
        it(`${t.kind} ${aspect.toFixed(2)} ${safe ? 'with HUD' : 'no HUD'}: every padded corner of the box is in the free part of the image`, () => {
          const p = strokeBoxPose(t, aspect, box, dir, 0, safe)
          const s = safe ?? { top: 0, bottom: 0, left: 0, right: 0 }
          for (const q of projectPose(p, aspect, corners(t, box))) {
            expect(q.z).toBeLessThan(1)
            expect(Math.abs(q.x)).toBeLessThanOrEqual(1)
            const fy = (1 - q.y) / 2
            expect(fy).toBeGreaterThanOrEqual(s.top - 1e-6)
            expect(fy).toBeLessThanOrEqual(1 - s.bottom + 1e-6)
          }
        })
  it('landscape: behind the stroke, at least STROKE_PITCH steep', () => {
    const t = tables[0]!
    const p = strokeBoxPose(t, 16 / 9, box, dir, 0)
    const view = p.look.clone().sub(p.pos).normalize()
    const d3 = new THREE.Vector3(dir.x, 0, -dir.y).normalize()
    expect(view.clone().setY(0).normalize().dot(d3)).toBeGreaterThan(0.999)
    expect((Math.asin(-view.y) * 180) / Math.PI).toBeGreaterThanOrEqual(STROKE_PITCH - 1e-6)
  })
  it('the box fills the picture (not a stamp): ≥ 60 % of the width or height of the free part', () => {
    for (const t of tables)
      for (const aspect of ASPECTS) {
        const ndc = projectPose(strokeBoxPose(t, aspect, box, dir, 0), aspect, corners(t, box))
        const w = Math.max(...ndc.map((q) => q.x)) - Math.min(...ndc.map((q) => q.x))
        const h = Math.max(...ndc.map((q) => q.y)) - Math.min(...ndc.map((q) => q.y))
        expect(Math.max(w, h) / 2).toBeGreaterThan(0.6)
      }
  })
  it('portrait (E): a stroke across the table does not put the camera metres high', () => {
    const t = tables[0]!
    const aspect = 390 / 844
    const safe: Safe = { top: 0.2, bottom: 0.17, left: 0, right: 0 }
    // the old pose for the same stroke: cue start and object ball, sideways on a phone
    const old = poseFor('aim', t, aspect, { cue: { x: -0.7, y: 0.1 }, dir: { x: 1, y: -0.2 }, stroke: { from: { x: -0.7, y: 0.1 }, to: { x: 0.6, y: -0.15 } }, safe })
    const p = strokeBoxPose(t, aspect, { x0: -0.7, y0: -0.25, x1: 0.7, y1: 0.15 }, { x: 1, y: -0.2 }, 0, safe)
    expect(old.pos.y).toBeGreaterThan(2.5)
    expect(p.pos.y).toBeLessThan(0.75 * old.pos.y)
  })
  it('portrait: a stroke across a long box turns the camera along the table (closer, the box fills the picture)', () => {
    const t = tables[0]!
    const aspect = 390 / 844
    const safe: Safe = { top: 0.2, bottom: 0.17, left: 0, right: 0 }
    // aimed across the table, the balls run along it: seen along the stroke the box lies across a narrow picture
    const b: Box = { x0: -0.8, y0: -0.1, x1: 0.2, y1: 0.1 }
    const p = strokeBoxPose(t, aspect, b, { x: 0.1, y: 1 }, 0, safe)
    expect(p.pos.y).toBeLessThan(2) // 2.72 m when it keeps looking along the stroke
    const view = p.look.clone().sub(p.pos).setY(0).normalize()
    expect(Math.abs(view.x)).toBeGreaterThan(0.999) // along the long axis
    for (const q of projectPose(p, aspect, corners(t, b))) expect(Math.abs(q.x)).toBeLessThanOrEqual(1)
  })
  it(`a box over ${OVERVIEW_SHARE * 100} % of the table: the overview (every rail corner in the free part, from behind the stroke)`, () => {
    for (const t of tables)
      for (const aspect of ASPECTS) {
        const safe: Safe = { top: 0.15, bottom: aspect < 1 ? 0.17 : 0, left: 0, right: 0 }
        const big: Box = { x0: -0.45 * t.length, y0: -0.4 * t.width, x1: 0.45 * t.length, y1: 0.4 * t.width }
        const bigger: Box = { x0: -0.5 * t.length, y0: -0.5 * t.width, x1: 0.5 * t.length, y1: 0.5 * t.width }
        const p = strokeBoxPose(t, aspect, big, dir, 0, safe)
        // seen from behind the stroke (held upright: possibly along the long axis), not from the tv camera's side
        const view = p.look.clone().sub(p.pos).setY(0).normalize()
        const d3 = new THREE.Vector3(dir.x, 0, -dir.y).normalize()
        expect(Math.max(view.dot(d3), aspect < 1 ? Math.abs(view.x) : -1)).toBeGreaterThan(0.99)
        // the whole table, whatever the box: the same pose for any box over the share
        expect(p.pos.distanceTo(strokeBoxPose(t, aspect, bigger, dir, 0, safe).pos)).toBeLessThan(1e-9)
        for (const q of projectPose(p, aspect, tableCorners(t))) {
          expect(q.z).toBeLessThan(1)
          expect(Math.abs(q.x)).toBeLessThanOrEqual(1)
          const fy = (1 - q.y) / 2
          expect(fy).toBeGreaterThanOrEqual(safe.top - 1e-6)
          expect(fy).toBeLessThanOrEqual(1 - safe.bottom + 1e-6)
        }
        // just under the share: the fitted box pose, not the overview
        const a = Math.sqrt(0.55)
        const under: Box = { x0: -a * t.length / 2, y0: -a * t.width / 2, x1: a * t.length / 2, y1: a * t.width / 2 }
        expect(strokeBoxPose(t, aspect, under, dir, 0, safe).pos.distanceTo(p.pos)).toBeGreaterThan(0.01)
      }
  })
  it('the user zoom does not change the stroke pose (it applies to the aim pose only)', () => {
    const t = tables[0]!
    const a = poseFor('aim', t, 16 / 9, { cue: { x: -0.4, y: 0 }, dir, stroke: { box, dir }, zoom: 0.5 })
    const b = poseFor('aim', t, 16 / 9, { cue: { x: -0.4, y: 0 }, dir, stroke: { box, dir }, zoom: 2 })
    expect(a.pos.distanceTo(b.pos)).toBeLessThan(1e-9)
    expect(a.pos.distanceTo(strokeBoxPose(t, 16 / 9, box, dir, 0)!.pos)).toBeLessThan(1e-9)
  })
})

describe('CameraRig: into the stroke fast, hold, back slowly', () => {
  const t = tables[0]!
  const box: Box = { x0: -0.6, y0: -0.1, x1: 0.8, y1: 0.4 }
  const dir = { x: 1, y: 0.2 }
  const make = (reduced = false) => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => reduced)
    rig.fit(t, 16 / 9)
    rig.aim({ x: -0.6, y: 0 }, dir)
    rig.update(0)
    return { cam, rig }
  }
  const timeTo = (rig: CameraRig, cam: THREE.PerspectiveCamera, goal: THREE.Vector3, share: number) => {
    const d0 = cam.position.distanceTo(goal)
    let tt = 0
    while (cam.position.distanceTo(goal) > (1 - share) * d0 && tt < 10) {
      rig.update(1 / 120)
      tt += 1 / 120
    }
    return tt
  }
  it('the spring rates: stroke 4× faster, return 2× slower', () => {
    expect(SPRING_STROKE).toBeCloseTo(4 * SPRING, 9)
    expect(SPRING_RETURN).toBeCloseTo(SPRING / 2, 9)
  })
  it('eases into the stroke pose 4× faster than a mode change', () => {
    const { cam, rig } = make()
    rig.strokeBox(box, dir)
    const goal = strokeBoxPose(t, 16 / 9, box, dir, 0).pos
    const fast = timeTo(rig, cam, goal, 0.95)
    const ref = make()
    ref.rig.stroke({ x: -0.6, y: 0 }, { x: 0.5, y: 0 }) // the old stroke pose on the base spring
    const oldGoal = poseFor('aim', t, 16 / 9, { cue: { x: -0.6, y: 0 }, dir, stroke: { from: { x: -0.6, y: 0 }, to: { x: 0.5, y: 0 } } }).pos
    const slow = timeTo(ref.rig, ref.cam, oldGoal, 0.95)
    expect(fast).toBeLessThan(0.3 * slow)
    expect(fast).toBeLessThan(0.45)
  })
  it(`holds still for ${CAM_HOLD} s after the balls rest, whatever the goal does, then returns`, () => {
    const { cam, rig } = make()
    rig.strokeBox(box, dir)
    for (let i = 0; i < 240; i++) rig.update(1 / 60)
    rig.hold(CAM_HOLD)
    expect(rig.holding).toBe(true)
    const p0 = cam.position.clone()
    // the stroke ends and the next aim is set during the hold (as shotDone does at +0.5 s)
    let tt = 0
    for (; tt < CAM_HOLD - 1e-9; tt += 1 / 60) {
      if (tt > 0.5) {
        rig.stroke(null)
        rig.aim({ x: 0.7, y: 0.3 }, { x: -1, y: 0 })
      }
      rig.update(1 / 60)
      expect(cam.position.distanceTo(p0)).toBeLessThan(1e-9)
      expect(rig.settledMode).toBeNull() // checks waiting for the aim pose must not see the held stroke pose
    }
    rig.update(1 / 60)
    expect(rig.holding).toBe(false)
    for (let i = 0; i < 30; i++) rig.update(1 / 60)
    expect(cam.position.distanceTo(p0)).toBeGreaterThan(0.01) // on its way back
  })
  it('the return after the hold is slower than a normal glide (lower peak speed)', () => {
    const peak = (hold: boolean) => {
      const { cam, rig } = make()
      rig.strokeBox(box, dir)
      for (let i = 0; i < 240; i++) rig.update(1 / 60)
      // as in play: the stroke ends and the next aim is set while the camera holds (shotDone at +0.5 s, hold 0.8 s)
      if (hold) rig.hold(0.1)
      rig.stroke(null)
      rig.aim({ x: 0.7, y: 0.3 }, { x: -1, y: 0 })
      let prev = cam.position.clone()
      let v = 0
      for (let i = 0; i < 600; i++) {
        rig.update(1 / 60)
        v = Math.max(v, cam.position.distanceTo(prev) * 60)
        prev = cam.position.clone()
      }
      return v
    }
    expect(peak(true)).toBeLessThan(0.6 * peak(false))
  })
  it('the hold may end before the stroke pose is dropped (slow motion at the end): the return is still slow', () => {
    const peak = (hold: boolean) => {
      const { cam, rig } = make()
      rig.strokeBox(box, dir)
      for (let i = 0; i < 240; i++) rig.update(1 / 60)
      // the hold runs out with the stroke pose still the goal (shotDone comes later in real time)
      if (hold) rig.hold(0.1)
      for (let i = 0; i < 30; i++) rig.update(1 / 60)
      expect(rig.holding).toBe(false)
      rig.stroke(null)
      rig.aim({ x: 0.7, y: 0.3 }, { x: -1, y: 0 })
      let prev = cam.position.clone()
      let v = 0
      for (let i = 0; i < 600; i++) {
        rig.update(1 / 60)
        v = Math.max(v, cam.position.distanceTo(prev) * 60)
        prev = cam.position.clone()
      }
      // and once back, the next glide is normal again
      return v
    }
    expect(peak(true)).toBeLessThan(0.6 * peak(false))
  })
  it('a mode change (the player picks another camera) ends the hold at once', () => {
    const { rig } = make()
    rig.hold(CAM_HOLD)
    rig.mode = 'tv'
    expect(rig.holding).toBe(false)
  })
  it('with reduced motion: holds too, then jumps (no easing)', () => {
    const { cam, rig } = make(true)
    rig.strokeBox(box, dir)
    rig.update(1 / 60)
    expect(cam.position.distanceTo(strokeBoxPose(t, 16 / 9, box, dir, 0).pos)).toBeLessThan(1e-9)
    rig.hold(0.2)
    rig.stroke(null)
    const p0 = cam.position.clone()
    for (let i = 0; i < 11; i++) {
      rig.update(1 / 60)
      expect(cam.position.distanceTo(p0)).toBeLessThan(1e-9)
    }
    for (let i = 0; i < 2; i++) rig.update(1 / 60)
    expect(cam.position.distanceTo(poseFor('aim', t, 16 / 9, { cue: { x: -0.6, y: 0 }, dir }).pos)).toBeLessThan(1e-9)
  })
})

describe('into the stroke pose: fast, but never a whip', () => {
  const t = tables[0]!
  const aspect = 390 / 844
  const safe: Safe = { top: 0.2, bottom: 0.17, left: 0, right: 0 }
  const peakInto = (b: Box, d: { x: number; y: number }, cue: { x: number; y: number }) => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, aspect)
    rig.safe(safe)
    rig.aim(cue, d)
    rig.update(0)
    rig.strokeBox(b, d)
    const framed = frameInsideRoom(strokeBoxPose(t, aspect, b, d, 0, safe), t, aspect)
    for (const point of projectPose(framed, aspect, corners(t, b))) {
      expect(Math.abs(point.x)).toBeLessThan(1)
      expect(Math.abs(point.y)).toBeLessThan(1)
    }
    const goal = framed.pos
    const d0 = cam.position.distanceTo(goal)
    let prev = cam.position.clone()
    let v = 0
    let t95 = Infinity
    let back = 0
    let last = d0
    for (let i = 1; i <= 600; i++) {
      rig.update(1 / 120)
      v = Math.max(v, cam.position.distanceTo(prev) * 120)
      const dd = cam.position.distanceTo(goal)
      back = Math.max(back, dd - last) // moving away from the goal again: an overshoot
      last = dd
      prev = cam.position.clone()
      if (t95 === Infinity && cam.position.distanceTo(goal) < 0.05 * d0) t95 = i / 120
    }
    return { v, d0, t95, back, end: last }
  }
  it(`390 px, a long stroke (the overview): peak camera speed ≤ ${STROKE_VMAX} m/s, 95 % of the way within 2 s, no overshoot`, () => {
    // the e2e 'long' stroke: ball 1 down the table, the cue ball after it
    const r = peakInto({ x0: -0.7, y0: -0.5, x1: 1.2, y1: 0.55 }, { x: 0.95, y: 0.317 }, { x: -0.7, y: -0.35 })
    process.stderr.write(`\noverview at 390: ${r.d0.toFixed(2)} m, peak ${r.v.toFixed(2)} m/s, 95 % after ${r.t95.toFixed(2)} s\n`)
    expect(r.v).toBeLessThanOrEqual(STROKE_VMAX * 1.02)
    expect(r.t95).toBeLessThan(2)
    expect(r.back).toBeLessThan(1e-6) // no overshoot after the steady glide
    expect(r.end).toBeLessThan(1e-3)
  })
  it('a short box keeps the fast stroke spring (4× SPRING)', () => {
    const { cam, rig } = (() => {
      const cam = new THREE.PerspectiveCamera()
      const rig = new CameraRig(cam, () => false)
      rig.fit(t, 16 / 9)
      rig.aim({ x: -0.2, y: 0.1 }, { x: 1, y: 0 })
      rig.update(0)
      return { cam, rig }
    })()
    const b: Box = { x0: -0.2, y0: 0.0, x1: 0.3, y1: 0.12 }
    rig.strokeBox(b, { x: 1, y: 0 })
    const goal = strokeBoxPose(t, 16 / 9, b, { x: 1, y: 0 }, 0).pos
    const d0 = cam.position.distanceTo(goal)
    for (let i = 0; i < 30; i++) rig.update(1 / 120) // 0.25 s
    expect(cam.position.distanceTo(goal)).toBeLessThan(0.1 * d0) // SPRING_STROKE: e^-4.5 (1 + 4.5) ≈ 6 % left
  })
})

describe('tv lean eases out (boost findings, item 4)', () => {
  const t = tables[0]!
  it(`once the fastest ball is under ${LEAN_SLOW} m/s the look point moves at most ${LEAN_LOOK_MAX} m/s`, () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, 16 / 9)
    rig.mode = 'tv'
    rig.follow(new THREE.Vector3(-1, 0, 0.4), 2)
    for (let i = 0; i < 600; i++) rig.update(1 / 60)
    let prev = rig.lookPoint.clone()
    // a ball stops: the moving balls' centre jumps across the table, and later the stroke ends (no follow)
    for (let i = 0; i < 600; i++) {
      if (i < 300) rig.follow(new THREE.Vector3(1.1, 0, -0.5), 0.2)
      else rig.follow(null)
      rig.update(1 / 60)
      const v = rig.lookPoint.distanceTo(prev) * 60
      expect(v).toBeLessThanOrEqual(LEAN_LOOK_MAX + 1e-6)
      prev = rig.lookPoint.clone()
    }
  })
  it('while the balls are fast it still follows them promptly', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, 16 / 9)
    rig.mode = 'tv'
    rig.update(0)
    const l0 = rig.lookPoint.clone()
    rig.follow(new THREE.Vector3(1.1, 0, -0.5), 2)
    for (let i = 0; i < 30; i++) rig.update(1 / 60)
    expect(rig.lookPoint.distanceTo(l0) * 2).toBeGreaterThan(LEAN_LOOK_MAX) // faster than the cap on average
  })
})
