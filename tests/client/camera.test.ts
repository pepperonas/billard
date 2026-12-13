import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { troughBounds, troughFor } from '../../client/src/render/ball-return.ts'
import { AIM_PITCH, CameraRig, MAX_FOV, TOP_ZOOM_MAX, frameInsideRoom, poseFor, projectPose, tableCorners, type Pose } from '../../client/src/render/camera.ts'

const tables = [makeTable('pool'), makeTable('snooker')]
const ASPECTS: [string, number][] = [['16:9', 16 / 9], ['4:3', 4 / 3], ['9:19.5', 9 / 19.5]]

describe('room clearance at extreme zoom', () => {
  for (const table of tables) {
    it(`${table.kind}: a shallow view backs away without leaving the room or blowing out the lens`, () => {
      const room = frameInsideRoom({
        pos: new THREE.Vector3(-15, 2, 0), look: new THREE.Vector3(.2, 0, 0),
        fov: 40, up: new THREE.Vector3(0, 1, 0),
      }, table)
      expect(room.pos.x).toBeCloseTo(-(table.length / 2 + 2.8 - .72))
      expect(room.pos.y).toBeGreaterThan(0)
      expect(room.fov).toBeGreaterThan(40)
      expect(room.fov).toBeLessThanOrEqual(78)
    })
    it(`${table.kind}: steep views keep the full table in view at the zoom-out limit`, () => {
      const aspect = 9 / 19.5
      const pose = frameInsideRoom(poseFor('side', table, aspect, { zoom: 3.2 }), table, aspect)
      expect(pose.pos.y).toBeGreaterThan(2.5)
      expect(projectPose(pose, aspect, tableCorners(table)).every(({ x, y }) => Math.abs(x) < 1 && Math.abs(y) < 1)).toBe(true)
    })
    it(`${table.kind}: at the default zoom the room limit never pushes a rail corner out of an overview`, () => {
      // e2e found it: the snooker tv view at 1280×800 lost its near corner when the ceiling stopped the camera.
      const safe = { top: .12, bottom: .1, left: 0, right: .2 }
      for (const aspect of [1.6, 16 / 9, 4 / 3])
        for (const s of [undefined, safe])
          for (const mode of ['tv', 'side', 'far', 'corner', 'end'] as const) {
            const pose = frameInsideRoom(poseFor(mode, table, aspect, { safe: s }), table, aspect)
            for (const { x, y } of projectPose(pose, aspect, tableCorners(table))) {
              expect(Math.abs(x)).toBeLessThanOrEqual(.97)
              expect(Math.abs(y)).toBeLessThanOrEqual(.97)
            }
          }
    })
    it(`${table.kind}: landscape views cap wide-angle horizontal stretch while keeping the full table inside`, () => {
      const aspect = 16 / 9
      for (const mode of ['tv', 'side', 'far', 'corner', 'end'] as const) {
        const pose = frameInsideRoom(poseFor(mode, table, aspect, { zoom: 3.2 }), table, aspect)
        expect(pose.fov).toBeLessThanOrEqual(64)
        expect(projectPose(pose, aspect, tableCorners(table)).every(({ x, y }) => Math.abs(x) < 1 && Math.abs(y) < 1)).toBe(true)
      }
    })
  }
})

describe('camera fit: the pool ball return', () => {
  const t = makeTable('pool')
  const box = troughBounds(troughFor(t, t.R), t.R).map((p) => new THREE.Vector3(p.x, p.z, -p.y))
  for (const [name, aspect] of ASPECTS)
    for (const mode of ['top', 'tv', 'side', 'far', 'corner', 'end'] as const)
      it(`${mode} ${name}: the overview keeps the ball return at the head end in the picture`, () => {
        for (const p of projectPose(poseFor(mode, t, aspect, {}), aspect, box)) {
          expect(Math.abs(p.x)).toBeLessThanOrEqual(0.96)
          expect(Math.abs(p.y)).toBeLessThanOrEqual(0.96)
        }
      })
})

describe('camera fit', () => {
  for (const t of tables)
    for (const [name, aspect] of ASPECTS)
      for (const mode of ['top', 'tv', 'side', 'far', 'corner', 'end'] as const)
        it(`${t.kind} ${mode} ${name}: the four rail corners are inside the image with ≥ 2 % margin`, () => {
          const pose = poseFor(mode, t, aspect, {})
          const ndc = projectPose(pose, aspect, tableCorners(t))
          // 2 % of the image = 0.04 in normalised device coordinates (-1 … 1)
          for (const p of ndc) {
            expect(Math.abs(p.x)).toBeLessThanOrEqual(0.96)
            expect(Math.abs(p.y)).toBeLessThanOrEqual(0.96)
            expect(p.z).toBeLessThan(1) // in front of the camera
          }
          // and the table is not a stamp in the middle: it reaches at least 80 % of the frame in one direction
          const reach = Math.max(...ndc.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))
          expect(reach).toBeGreaterThan(0.8)
        })

  it('portrait turns the table: in the top view its long side runs up the screen', () => {
    for (const t of tables) {
      const pose = poseFor('top', t, 9 / 19.5, {})
      const ndc = projectPose(pose, 9 / 19.5, tableCorners(t))
      // screen extents in pixels of a 9 × 19.5 frame
      const w = (Math.max(...ndc.map((p) => p.x)) - Math.min(...ndc.map((p) => p.x))) * 9
      const h = (Math.max(...ndc.map((p) => p.y)) - Math.min(...ndc.map((p) => p.y))) * 19.5
      expect(h).toBeGreaterThan(1.6 * w)
      // landscape: the long side across
      const l = projectPose(poseFor('top', t, 16 / 9, {}), 16 / 9, tableCorners(t))
      const lw = (Math.max(...l.map((p) => p.x)) - Math.min(...l.map((p) => p.x))) * 16
      const lh = (Math.max(...l.map((p) => p.y)) - Math.min(...l.map((p) => p.y))) * 9
      expect(lw).toBeGreaterThan(1.6 * lh)
    }
  })

  it('the tv camera keeps the whole table in view while it follows a ball near a corner', () => {
    for (const t of tables)
      for (const [, aspect] of ASPECTS) {
        const corner = new THREE.Vector3(t.length / 2 - 0.05, 0, t.width / 2 - 0.05)
        const ndc = projectPose(poseFor('tv', t, aspect, { follow: corner }), aspect, tableCorners(t))
        for (const p of ndc) expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThanOrEqual(0.96)
      }
  })

  it('no wide-angle distortion: vertical field of view ≤ 45° in every mode', () => {
    for (const t of tables)
      for (const mode of ['top', 'aim', 'tv'] as const)
        expect(poseFor(mode, t, 16 / 9, { cue: { x: 0, y: 0 }, dir: { x: 1, y: 0 } }).fov).toBeLessThanOrEqual(MAX_FOV)
    expect(MAX_FOV).toBeLessThanOrEqual(45)
  })
})

describe('aim camera', () => {
  for (const t of tables)
    it(`${t.kind}: stands behind the cue ball, opposite the stroke direction, pitched 25°`, () => {
      for (const [cue, dir] of [
        [{ x: -0.6, y: 0.1 }, { x: 1, y: 0 }],
        [{ x: 0.3, y: -0.2 }, { x: -0.3, y: 0.8 }],
        [{ x: 0, y: 0 }, { x: 0, y: -1 }],
      ] as const) {
        const pose = poseFor('aim', t, 16 / 9, { cue, dir })
        const l = Math.hypot(dir.x, dir.y)
        // sim → three: x = x, z = −y
        const d3 = new THREE.Vector3(dir.x / l, 0, -dir.y / l)
        const cue3 = new THREE.Vector3(cue.x, t.R, -cue.y)
        const back = pose.pos.clone().sub(cue3).setY(0)
        expect(back.length()).toBeGreaterThan(0.2)
        expect(back.normalize().dot(d3)).toBeLessThan(-0.999)
        const view = pose.look.clone().sub(pose.pos).normalize()
        expect(view.clone().setY(0).normalize().dot(d3)).toBeGreaterThan(0.999)
        expect((Math.asin(-view.y) * 180) / Math.PI).toBeCloseTo(AIM_PITCH, 3)
        // the cue ball is in the picture
        const [c] = projectPose(pose, 16 / 9, [cue3])
        expect(Math.abs(c!.x)).toBeLessThan(0.9)
        expect(Math.abs(c!.y)).toBeLessThan(0.9)
      }
    })
  it('a raised cue lifts the aim camera above it (14° steeper), a low one keeps 25°', () => {
    const t = tables[0]!
    const pitch = (elev: number) => {
      const p = poseFor('aim', t, 16 / 9, { cue: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, elev })
      const v = p.look.clone().sub(p.pos).normalize()
      return (Math.asin(-v.y) * 180) / Math.PI
    }
    expect(pitch(0.087)).toBeCloseTo(25, 6)
    expect(pitch(Math.sin((40 * Math.PI) / 180))).toBeCloseTo(54, 6)
  })
  for (const t of tables)
    for (const aspect of [16 / 9, 390 / 844])
      it(`${t.kind} ${aspect < 1 ? 'portrait' : 'landscape'}: the cue tip drawn fully back stays in the picture`, () => {
        const cue = { x: 0, y: 0 }
        const pose = poseFor('aim', t, aspect, { cue, dir: { x: 1, y: 0 } })
        // tip 0.35 m pull + 1 cm gap behind the ball's back, at the default elevation (sine 0.087)
        const back = t.R + 0.36
        const tip = new THREE.Vector3(-back * Math.sqrt(1 - 0.087 ** 2), t.R + back * 0.087, 0)
        const [p] = projectPose(pose, aspect, [tip])
        expect(Math.abs(p!.x)).toBeLessThan(0.9)
        expect(p!.y).toBeGreaterThan(-0.92)
      })
  it('portrait pulls further back and pitches steeper than landscape for wider table visibility', () => {
    const t = tables[0]!
    const ctx = { cue: { x: -0.6, y: 0 }, dir: { x: 1, y: 0 } }
    const land = poseFor('aim', t, 16 / 9, ctx)
    const port = poseFor('aim', t, 390 / 844, ctx)
    expect(port.pos.distanceTo(port.look)).toBeGreaterThan(land.pos.distanceTo(land.look) * 1.4)
    const pitchOf = (p: Pose) => (Math.asin(-p.look.clone().sub(p.pos).normalize().y) * 180) / Math.PI
    expect(pitchOf(port)).toBeGreaterThan(pitchOf(land) + 5)
  })
})

describe('CameraRig', () => {
  const t = tables[0]!
  const at = (cam: THREE.PerspectiveCamera, p: Pose) => cam.position.distanceTo(p.pos)
  it('jumps on the first update, then glides with a damped spring to a new mode', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, 16 / 9)
    rig.mode = 'top'
    rig.update(0.016)
    const top = poseFor('top', t, 16 / 9, {})
    expect(at(cam, top)).toBeLessThan(1e-9)
    expect(rig.settled).toBe(true)
    rig.mode = 'tv'
    rig.update(0.016)
    const tv = poseFor('tv', t, 16 / 9, {})
    const d0 = at(cam, tv)
    expect(d0).toBeGreaterThan(0.1) // moving, not jumped
    expect(rig.settled).toBe(false)
    let last = d0
    let overshoot = 0
    for (let i = 0; i < 300; i++) {
      rig.update(1 / 60)
      const d = at(cam, tv)
      if (d > last + 1e-9) overshoot++
      last = d
    }
    expect(last).toBeLessThan(1e-3)
    expect(overshoot).toBe(0) // critically damped: no bounce
    expect(rig.settled).toBe(true)
  })
  it('with reduced motion it jumps', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => true)
    rig.fit(t, 16 / 9)
    rig.mode = 'top'
    rig.update(0.016)
    rig.mode = 'tv'
    rig.update(0.016)
    expect(at(cam, poseFor('tv', t, 16 / 9, {}))).toBeLessThan(1e-9)
  })
  it('with reduced motion the tv camera stands still while the balls move (no lean, no per-frame jerk)', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => true)
    rig.fit(t, 16 / 9)
    rig.mode = 'tv'
    rig.update(0.016)
    const p0 = cam.position.clone()
    const q0 = cam.quaternion.clone()
    for (let i = 0; i < 30; i++) {
      // the moving balls' centre wanders across the table
      rig.follow(new THREE.Vector3(-1 + i * 0.07, 0, 0.5 - i * 0.03))
      rig.update(1 / 60)
      expect(cam.position.distanceTo(p0)).toBeLessThan(1e-9)
      expect(cam.quaternion.angleTo(q0)).toBeLessThan(1e-9)
    }
  })
  it('without reduced motion the tv camera does lean towards the action', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, 16 / 9)
    rig.mode = 'tv'
    rig.update(0.016)
    const p0 = cam.position.clone()
    rig.follow(new THREE.Vector3(1, 0, 0.5))
    for (let i = 0; i < 60; i++) rig.update(1 / 60)
    expect(cam.position.distanceTo(p0)).toBeGreaterThan(0.05)
  })
  it('a long frame (tab in the background) does not explode the spring', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, 16 / 9)
    rig.mode = 'top'
    rig.update(0.016)
    rig.mode = 'aim'
    rig.aim({ x: -0.6, y: 0 }, { x: 1, y: 0 })
    const aim = poseFor('aim', t, 16 / 9, { cue: { x: -0.6, y: 0 }, dir: { x: 1, y: 0 } })
    const d0 = at(cam, aim)
    rig.update(5)
    for (const v of [cam.position.x, cam.position.y, cam.position.z]) expect(Number.isFinite(v)).toBe(true)
    // a 5 s frame is taken as at most 0.1 s: a short step towards the goal, no jump past it
    const d1 = at(cam, aim)
    expect(d1).toBeLessThan(d0)
    expect(d1).toBeGreaterThan(0.5 * d0)
  })
  it('follows the aspect: fit for portrait changes the camera aspect and the top pose', () => {
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => true)
    rig.mode = 'top'
    rig.fit(t, 9 / 19.5)
    rig.update(0.016)
    expect(cam.aspect).toBeCloseTo(9 / 19.5, 9)
    const ndc = tableCorners(t).map((p) => p.clone().project(cam))
    for (const p of ndc) expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThanOrEqual(0.96)
  })
})

describe('CameraRig.settledMode', () => {
  const t = makeTable('pool')
  const rig = () => {
    const r = new CameraRig(new THREE.PerspectiveCamera(40, 16 / 9, 0.02, 50), () => false)
    r.fit(t, 16 / 9)
    return r
  }
  it('is set only once the pose has converged, and resets at once on a mode change', () => {
    const r = rig()
    r.mode = 'top'
    r.update(0) // the first update jumps to the goal
    expect(r.settledMode).toBe('top')
    r.mode = 'tv'
    // before any update: not the old mode's value any more
    expect(r.settledMode).toBeNull()
    expect(r.settled).toBe(false)
    r.update(1 / 60)
    expect(r.settledMode).toBeNull() // still on its way
    let n = 0
    while (r.settledMode === null && n++ < 2000) r.update(1 / 60)
    expect(r.settledMode).toBe('tv')
    expect(r.settled).toBe(true)
    // the same mode again changes nothing
    r.mode = 'tv'
    expect(r.settledMode).toBe('tv')
  })
  it('a moving goal (tv leaning towards the balls) unsettles it', () => {
    const r = rig()
    r.mode = 'tv'
    r.update(0)
    expect(r.settledMode).toBe('tv')
    r.follow(new THREE.Vector3(0.8, 0, 0.3))
    r.update(1 / 60)
    expect(r.settledMode).toBeNull()
  })
  it('the debug pose hook changes the goal', () => {
    const r = rig()
    r.mode = 'tv'
    r.update(0)
    const x0 = r.camera.position.x
    r.poseHook = (m, p) => (m === 'tv' ? { ...p, pos: p.pos.clone().add(new THREE.Vector3(2, 0, 0)) } : p)
    for (let i = 0; i < 600; i++) r.update(1 / 60)
    expect(r.camera.position.x).toBeCloseTo(x0 + 2, 3)
  })
})

// --- step 5 / task 6: zoom, the aim camera during a stroke, portrait framing, the HUD's safe area ---------------------
import { clampZoom, ZOOM_MAX, ZOOM_MIN, type Safe } from '../../client/src/render/camera.ts'

const span = (ndc: THREE.Vector3[], k: 'x' | 'y') => Math.max(...ndc.map((p) => p[k])) - Math.min(...ndc.map((p) => p[k]))
const dist = (p: Pose) => p.pos.distanceTo(p.look)

describe('zoom', () => {
  it('clamps to [0.35, 3.2] of the base distance', () => {
    expect([ZOOM_MIN, ZOOM_MAX]).toEqual([0.35, 3.2])
    expect(clampZoom(0.1)).toBe(0.35)
    expect(clampZoom(5)).toBe(3.2)
    expect(clampZoom(1.3)).toBe(1.3)
    expect(clampZoom(Number.NaN)).toBe(1)
  })
  for (const t of tables)
    for (const mode of ['top', 'aim', 'tv'] as const)
      it(`${t.kind} ${mode}: the zoom scales the distance from the look point`, () => {
        const ctx = { cue: { x: -0.3, y: 0.1 }, dir: { x: 1, y: 0.2 } }
        const base = dist(poseFor(mode, t, 16 / 9, ctx))
        expect(dist(poseFor(mode, t, 16 / 9, { ...ctx, zoom: 0.5 }))).toBeCloseTo(0.5 * base, 6)
        expect(dist(poseFor(mode, t, 16 / 9, { ...ctx, zoom: 2 }))).toBeCloseTo(2 * base, 6)
        // out of range: clamped
        expect(dist(poseFor(mode, t, 16 / 9, { ...ctx, zoom: 9 }))).toBeCloseTo(ZOOM_MAX * base, 6)
      })
  it('the rig keeps a zoom per mode for the session, clamped', () => {
    const rig = new CameraRig(new THREE.PerspectiveCamera(), () => true)
    rig.fit(tables[0]!, 16 / 9)
    rig.mode = 'aim'
    rig.zoomBy(0.5)
    rig.zoomBy(0.5)
    expect(rig.zoom).toBe(ZOOM_MIN) // 0.5 × 0.5 = 0.25, clamped
    for (let i = 0; i < 10; i++) rig.zoomBy(0.5)
    expect(rig.zoom).toBe(ZOOM_MIN)
    rig.mode = 'top'
    expect(rig.zoom).toBe(1)
    rig.zoomBy(1.5)
    rig.mode = 'aim'
    expect(rig.zoom).toBe(ZOOM_MIN)
    rig.mode = 'top'
    expect(rig.zoom).toBe(1.5)
    for (let i = 0; i < 10; i++) rig.zoomBy(3)
    expect(rig.zoom).toBe(TOP_ZOOM_MAX)
    rig.resetZoom()
    expect(rig.zoom).toBe(1)
  })
  it('top view zoomed in shifts focus smoothly toward the cue ball while keeping distance scaled', () => {
    const t = tables[0]!
    const cue = { x: -0.8, y: 0.25 }
    const base = poseFor('top', t, 390 / 844, { cue, zoom: 1 })
    const zoomed = poseFor('top', t, 390 / 844, { cue, zoom: 0.5 })
    expect(dist(zoomed)).toBeCloseTo(0.5 * dist(base), 6)
    // look point moved toward cue (three: x = cue.x, z = -cue.y)
    expect(zoomed.look.x).toBeLessThan(-0.3)
    expect(zoomed.look.z).toBeLessThan(-0.1)
  })
})

describe('portrait tv', () => {
  for (const t of tables)
    it(`${t.kind} 390×844: the table fills ≥ 70 % of the image height, all corners inside`, () => {
      const aspect = 390 / 844
      for (const safe of [undefined, { top: 0.16, bottom: 0.03, left: 0, right: 0 }]) {
        const ndc = projectPose(poseFor('tv', t, aspect, { safe }), aspect, tableCorners(t))
        expect(span(ndc, 'y') / 2).toBeGreaterThanOrEqual(0.7)
        for (const p of ndc) expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThanOrEqual(0.97)
      }
    })
})

describe('safe area (the HUD over the picture)', () => {
  // 390×844: the top bar with the scoreboard ~ 150 px, the spin panel ~ 130 px at the bottom
  const safe: Safe = { top: 150 / 844, bottom: 130 / 844, left: 0, right: 0 }
  for (const t of tables)
    for (const mode of ['top', 'tv', 'side', 'far', 'corner', 'end'] as const)
      it(`${t.kind} ${mode} portrait: every rail corner lies between the top bar and the spin panel`, () => {
        const aspect = 390 / 844
        const ndc = projectPose(poseFor(mode, t, aspect, { safe }), aspect, tableCorners(t))
        for (const p of ndc) {
          // screen y from the top, in fractions of the height
          const fy = (1 - p.y) / 2
          expect(fy).toBeGreaterThanOrEqual(safe.top)
          expect(fy).toBeLessThanOrEqual(1 - safe.bottom)
          expect(Math.abs(p.x)).toBeLessThanOrEqual(0.97)
        }
        // still large: not shrunk to a stamp
        expect(span(ndc, 'y') / 2).toBeGreaterThan(0.55)
      })
  it('landscape top with a top bar: the table moves down instead of shrinking much', () => {
    const t = tables[0]!
    const free = projectPose(poseFor('top', t, 16 / 10, {}), 16 / 10, tableCorners(t))
    const s: Safe = { top: 0.12, bottom: 0, left: 0, right: 0 }
    const ndc = projectPose(poseFor('top', t, 16 / 10, { safe: s }), 16 / 10, tableCorners(t))
    for (const p of ndc) expect((1 - p.y) / 2).toBeGreaterThanOrEqual(0.12)
    expect(span(ndc, 'x')).toBeGreaterThan(0.9 * span(free, 'x'))
  })
})

describe('aim camera during a stroke', () => {
  for (const t of tables)
    it(`${t.kind}: stays behind the stroke, raised, with the cue ball and the first object ball in view`, () => {
      const from = { x: -0.7, y: 0.1 }
      const to = { x: 0.6, y: -0.15 }
      const dir = { x: to.x - from.x, y: to.y - from.y }
      for (const aspect of [16 / 9, 390 / 844]) {
        const p = poseFor('aim', t, aspect, { cue: from, dir, stroke: { from, to } })
        const d3 = new THREE.Vector3(dir.x, 0, -dir.y).normalize()
        const view = p.look.clone().sub(p.pos).normalize()
        expect(view.clone().setY(0).normalize().dot(d3)).toBeGreaterThan(0.99) // still looking along the stroke
        expect((Math.asin(-view.y) * 180) / Math.PI).toBeGreaterThan(40) // raised
        const ndc = projectPose(p, aspect, [new THREE.Vector3(from.x, t.R, -from.y), new THREE.Vector3(to.x, t.R, -to.y)])
        for (const q of ndc) {
          expect(Math.abs(q.x)).toBeLessThan(0.85)
          expect(Math.abs(q.y)).toBeLessThan(0.85)
          expect(q.z).toBeLessThan(1)
        }
      }
    })
  it('portrait with the HUD: both balls between the top bar and the bottom', () => {
    const t = tables[0]!
    const from = { x: -0.7, y: 0 }
    const to = { x: 0.65, y: 0.02 }
    const aspect = 390 / 844
    const safe: Safe = { top: 0.23, bottom: 0.17, left: 0, right: 0 }
    const p = poseFor('aim', t, aspect, { cue: from, dir: { x: 1, y: 0.01 }, stroke: { from, to }, safe })
    for (const q of projectPose(p, aspect, [new THREE.Vector3(from.x, t.R, -from.y), new THREE.Vector3(to.x, t.R, -to.y)])) {
      const fy = (1 - q.y) / 2
      expect(fy).toBeGreaterThan(safe.top)
      expect(fy).toBeLessThan(1 - safe.bottom)
    }
  })
  it('without an object ball (a stroke into the cushion) it frames the way ahead', () => {
    const t = tables[0]!
    const p = poseFor('aim', t, 16 / 9, { cue: { x: 0, y: 0 }, dir: { x: 0, y: 1 }, stroke: { from: { x: 0, y: 0 }, to: null } })
    const [c] = projectPose(p, 16 / 9, [new THREE.Vector3(0, t.R, 0)])
    expect(Math.abs(c!.y)).toBeLessThan(0.85)
  })
  it('the rig glides there (no cut) and back after the stroke', () => {
    const t = tables[0]!
    const cam = new THREE.PerspectiveCamera()
    const rig = new CameraRig(cam, () => false)
    rig.fit(t, 16 / 9)
    rig.aim({ x: -0.6, y: 0 }, { x: 1, y: 0 })
    rig.update(0)
    const rest = cam.position.clone()
    rig.stroke({ x: -0.6, y: 0 }, { x: 0.5, y: 0 })
    rig.update(1 / 60)
    const goal = poseFor('aim', t, 16 / 9, { cue: { x: -0.6, y: 0 }, dir: { x: 1, y: 0 }, stroke: { from: { x: -0.6, y: 0 }, to: { x: 0.5, y: 0 } } })
    expect(cam.position.distanceTo(rest)).toBeLessThan(0.1) // one frame: a small step, not a cut
    for (let i = 0; i < 400; i++) rig.update(1 / 60)
    expect(cam.position.distanceTo(goal.pos)).toBeLessThan(1e-3)
    rig.stroke(null)
    for (let i = 0; i < 400; i++) rig.update(1 / 60)
    expect(cam.position.distanceTo(rest)).toBeLessThan(1e-3)
  })
})
