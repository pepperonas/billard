import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { AIM_PITCH, CameraRig, MAX_FOV, poseFor, projectPose, tableCorners, type Pose } from '../../client/src/render/camera.ts'

const tables = [makeTable('pool'), makeTable('snooker')]
const ASPECTS: [string, number][] = [['16:9', 16 / 9], ['4:3', 4 / 3], ['9:19.5', 9 / 19.5]]

describe('camera fit', () => {
  for (const t of tables)
    for (const [name, aspect] of ASPECTS)
      for (const mode of ['top', 'tv'] as const)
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
