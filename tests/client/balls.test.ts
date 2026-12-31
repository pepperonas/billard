import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { trayRest, troughFor } from '../../client/src/render/ball-return.ts'
import { toThree } from '../../client/src/render/coords.ts'
import { BallSet, ballLook, netSlot, flight, FLY_FADE, FLY_MAX, flyPose, integrateSpin, shadowFade, simOmegaToThree } from '../../client/src/render/balls.ts'
import { BALL_TEX, NUMBER_RADIUS, paintBall, STRIPE_HALF } from '../../client/src/render/balltex.ts'
import type { Snapshot } from '../../client/src/playback.ts'

describe('spin integration', () => {
  it('omega along sim z at 2π rad/s brings the orientation back after 1 s', () => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.1, -0.4))
    const start = q.clone()
    const w = simOmegaToThree({ x: 0, y: 0, z: 2 * Math.PI })
    for (let i = 0; i < 60; i++) integrateSpin(q, w, 1 / 60)
    // q and −q are the same rotation
    expect(Math.abs(q.dot(start))).toBeCloseTo(1, 3)
    // and after half the time it is really turned (the test is not trivially passed by doing nothing)
    const h = start.clone()
    for (let i = 0; i < 30; i++) integrateSpin(h, w, 1 / 60)
    expect(Math.abs(h.dot(start))).toBeLessThan(0.5)
  })

  it('spin is about the table axes, whatever the ball orientation (world frame, not body frame)', () => {
    const R = 0.03
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.7, -1.2, 2.1))
    // the material point that touches the cloth now
    const local = new THREE.Vector3(0, -R, 0).applyQuaternion(q.clone().invert())
    const w = simOmegaToThree({ x: 0, y: 1 / R, z: 0 })
    for (let i = 0; i < 50; i++) integrateSpin(q, w, (Math.PI / 2) * R / 50)
    const p = local.applyQuaternion(q)
    expect(p.x).toBeCloseTo(-R, 9)
    expect(p.y).toBeCloseTo(0, 9)
  })

  it('maps sim axes like positions: sim (x, y, z) → three (x, z, −y)', () => {
    expect(simOmegaToThree({ x: 1, y: 2, z: 3 }).toArray()).toEqual([1, 3, -2])
  })

  it('rolling without slipping: a surface point travels the same arc as the ball', () => {
    const R = 0.028575
    const v = 1.2 // m/s along sim +x, rolling: w.y = v / R
    const w = simOmegaToThree({ x: 0, y: v / R, z: 0 })
    const q = new THREE.Quaternion()
    const T = (Math.PI / 2) * (R / v) // a quarter turn
    const n = 100
    // the point touching the cloth at the start (three: straight down from the centre)
    const p0 = new THREE.Vector3(0, -R, 0)
    for (let i = 0; i < n; i++) integrateSpin(q, w, T / n)
    const p1 = p0.clone().applyQuaternion(q)
    // arc length of the point round the centre equals the distance travelled
    expect(R * p0.angleTo(p1)).toBeCloseTo(v * T, 9)
    // and the bottom point went BACK (−x, against the travel) and up: no slip, not the opposite roll
    expect(p1.x).toBeCloseTo(-R, 9)
    expect(p1.y).toBeCloseTo(0, 9)
    expect(p1.z).toBeCloseTo(0, 9)
  })
})

describe('ball look', () => {
  it('pool set: classic colours, 1–7 solid, 8 black, 9–15 striped in the same order, cue plain', () => {
    const names = ['#f2b705', '#1f45b0', '#c8161d', '#4e2a84', '#f26a12', '#0f6b3c', '#7b1e22']
    for (let i = 1; i <= 7; i++) {
      expect(ballLook('8ball', i)).toEqual({ color: names[i - 1], stripe: false, number: i })
      expect(ballLook('8ball', i + 8)).toEqual({ color: names[i - 1], stripe: true, number: i + 8 })
    }
    expect(ballLook('8ball', 8)).toEqual({ color: '#141414', stripe: false, number: 8 })
    expect(ballLook('8ball', 0).number).toBeNull()
    expect(ballLook('8ball', 0).stripe).toBe(false)
  })

  it('snooker set: WPBSA colours, no numbers', () => {
    for (let i = 1; i <= 15; i++) expect(ballLook('snooker', i)).toEqual({ color: '#b3121b', stripe: false, number: null })
    const col = ['#f3c400', '#0d6b33', '#6e3b1c', '#1a47ad', '#e06a92', '#121212']
    for (let i = 16; i <= 21; i++) expect(ballLook('snooker', i)).toEqual({ color: col[i - 16], stripe: false, number: null })
    expect(ballLook('snooker', 0).number).toBeNull()
  })
})

describe('ball texture (equirectangular, three.js sphere UVs)', () => {
  const W = 256
  const H = 128
  // a direction on the unit sphere → texel (same mapping as THREE.SphereGeometry: u = φ/2π, v = 1 − θ/π, row 0 = v 0)
  const texel = (d: THREE.Vector3) => {
    const theta = Math.acos(d.y)
    let phi = Math.atan2(d.z, -d.x)
    if (phi < 0) phi += 2 * Math.PI
    const i = Math.min(W - 1, Math.floor((phi / (2 * Math.PI)) * W))
    const j = Math.min(H - 1, Math.floor((1 - theta / Math.PI) * H))
    return (j * W + i) * 4
  }
  const rgb = (px: Uint8Array, d: THREE.Vector3) => {
    const k = texel(d.clone().normalize())
    return [px[k]!, px[k + 1]!, px[k + 2]!]
  }

  it('solid: the number circle is round on the ball (same angular size along and across the equator)', () => {
    const px = paintBall({ color: '#1f45b0', stripe: false, number: 2 }, W, H, () => 0)
    const c = new THREE.Vector3(0, 0, 1)
    const at = (yaw: number, pitch: number) => new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    const inside = NUMBER_RADIUS * 0.85
    const outside = NUMBER_RADIUS * 1.2
    for (const [y, p] of [[inside, 0], [-inside, 0], [0, inside], [0, -inside]] as const) expect(rgb(px, at(y, p))).toEqual([255, 255, 255])
    for (const [y, p] of [[outside, 0], [0, outside], [0, -outside]] as const) expect(rgb(px, at(y, p))).not.toEqual([255, 255, 255])
    // both sides carry the circle
    expect(rgb(px, c.clone().negate())).toEqual([255, 255, 255])
    // the poles are the ball colour
    expect(rgb(px, new THREE.Vector3(0, 1, 0))).toEqual([0x1f, 0x45, 0xb0])
  })

  it('stripe: coloured band round the equator, white caps', () => {
    const px = paintBall({ color: '#c8161d', stripe: true, number: 11 }, W, H, () => 0)
    expect(rgb(px, new THREE.Vector3(1, 0, 0))).toEqual([0xc8, 0x16, 0x1d])
    expect(rgb(px, new THREE.Vector3(1, Math.tan(STRIPE_HALF * 1.2), 0))).toEqual([255, 255, 255])
    expect(rgb(px, new THREE.Vector3(1, Math.tan(STRIPE_HALF * 0.8), 0))).toEqual([0xc8, 0x16, 0x1d])
    expect(rgb(px, new THREE.Vector3(0, -1, 0))).toEqual([255, 255, 255])
  })

  it('number glyph sits upright and unmirrored in the circle seen from outside', () => {
    // glyph: dark only in the top-right quadrant of its box (sx > 0, sy > 0)
    const px = paintBall({ color: '#f2b705', stripe: false, number: 1 }, W, H, (sx, sy) => (sx > 0.1 && sy > 0.1 ? 1 : 0))
    const r = NUMBER_RADIUS * 0.4
    // seen from +z (three), right is +x and up is +y
    expect(rgb(px, new THREE.Vector3(Math.sin(r), Math.sin(r), 1))[0]).toBeLessThan(60)
    expect(rgb(px, new THREE.Vector3(-Math.sin(r), Math.sin(r), 1))).toEqual([255, 255, 255])
    // seen from −z right is −x
    expect(rgb(px, new THREE.Vector3(-Math.sin(r), Math.sin(r), -1))[0]).toBeLessThan(60)
  })
})

describe('off-table flight', () => {
  const t = makeTable('pool')
  const hx = t.length / 2
  // cloth inside the cushion lines, rail top over the rail, nothing outside (as in BallSet)
  const surface = (x: number, y: number) => (Math.abs(x) < hx && Math.abs(y) < t.width / 2 ? 0 : Math.abs(x) < hx + 0.128 && Math.abs(y) < t.width / 2 + 0.128 ? t.railH : -Infinity)
  const floor = -0.79

  it('flies on ballistically, ends below the floor, fading over the last 0.3 s', () => {
    const f = flight({ x: hx + 0.2, y: 0, z: 0.03, vx: 2, vy: 0, vz: 1 }, surface, floor)
    const a = flyPose(f, 0.1)
    expect(a.x).toBeCloseTo(hx + 0.4)
    expect(a.z).toBeCloseTo(0.03 + 0.1 - 0.5 * 9.81 * 0.01)
    // free fall from 0.03 m with vz 1 to −0.79 m: t = (1 + √(1 + 2·9.81·0.82)) / 9.81
    const tFloor = (1 + Math.sqrt(1 + 2 * 9.81 * 0.82)) / 9.81
    expect(f.end).toBeCloseTo(tFloor, 2)
    expect(flyPose(f, f.end - FLY_FADE - 0.01).opacity).toBe(1)
    expect(flyPose(f, f.end - FLY_FADE / 2).opacity).toBeCloseTo(0.5, 1)
    expect(flyPose(f, f.end - 0.001).visible).toBe(true)
    expect(flyPose(f, f.end + 0.001).visible).toBe(false)
  })

  it('a ball high above lands on the rail and bounces; it never leaves before FLY_MAX if it stays up', () => {
    const f = flight({ x: hx + 0.05, y: 0, z: 0.1, vx: 0, vy: 0, vz: 0 }, surface, floor)
    // stays on the rail top (no horizontal speed): never below it, flight capped at FLY_MAX
    for (let k = 0; k <= 30; k++) expect(flyPose(f, (k / 30) * f.end).z).toBeGreaterThanOrEqual(t.railH - 1e-12)
    expect(f.end).toBeCloseTo(FLY_MAX, 2)
  })

  it('a low ball crossing the cushion line is not lifted onto the rail: it drops past', () => {
    const f = flight({ x: hx - 0.01, y: 0, z: 0.005, vx: 1, vy: 0, vz: 0 }, surface, floor)
    for (let k = 0; k <= 60; k++) {
      const p = flyPose(f, (k / 60) * f.end)
      expect(p.z).toBeLessThanOrEqual(0.005 + 1e-12)
    }
    expect(f.end).toBeLessThan(FLY_MAX)
  })
})

describe('contact shadow', () => {
  it('is strongest on the cloth and fades with height, gone below the cloth', () => {
    const R = 0.028575
    expect(shadowFade(0, R)).toBe(1)
    expect(shadowFade(R, R)).toBeLessThan(shadowFade(0.2 * R, R))
    expect(shadowFade(6 * R, R)).toBeLessThan(0.1)
    expect(shadowFade(-0.5 * R, R)).toBe(0)
  })
})

describe('BallSet', () => {
  const t = makeTable('pool')
  const snap = (tt: number, x: number, potted = false, out = false): Snapshot => ({
    t: tt,
    balls: [{ id: 3, x, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted, out }],
  })

  it('places balls with the coords mapping and hides a ball potted before the first frame', () => {
    const set = new BallSet('8ball', t.R, 'low', t, () => null)
    set.update({ t: 0, balls: [{ id: 3, x: 0.2, y: 0.1, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }, { id: 5, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0)
    const m3 = set.mesh(3)!
    expect(m3.position.toArray().map((v) => +v.toFixed(9))).toEqual([0.2, +t.R.toFixed(9), -0.1])
    expect(set.mesh(5)!.visible).toBe(false)
    set.dispose()
  })

  it('snooker: a ball potted during playback drops, then stays visible in the net, also through the next playback (it is still potted)', () => {
    const t = makeTable('snooker')
    const set = new BallSet('snooker', t.R, 'low', t, () => null)
    const c = t.pockets[4]!.c
    const y0 = c.y - Math.sign(c.y) * t.pockets[4]!.r * 0.95
    set.update({ t: 0, balls: [{ id: 3, x: c.x, y: y0 - Math.sign(c.y) * 0.02, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }, 0)
    set.update({ t: 0.016, balls: [{ id: 3, x: c.x, y: y0, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0.016)
    expect(set.mesh(3)!.visible).toBe(true)
    let tt = 0.016
    let low = Infinity
    for (let k = 0; k < 220; k++) {
      tt += 0.016
      set.update(snap(tt, c.x, true), 0.016)
      expect(set.mesh(3)!.visible, `frame ${k}`).toBe(true)
      low = Math.min(low, set.mesh(3)!.position.y)
      expect((set.mesh(3)!.material as THREE.MeshPhysicalMaterial).opacity).toBe(1)
    }
    // resting in the net, the first slot: at the bottom on the axis (three: x = sim x, z = −sim y)
    const slot = netSlot(t.pockets[4]!, t.R, 0)!
    expect(set.mesh(3)!.position.y).toBeCloseTo(slot.rest + t.R, 3)
    expect(low).toBeCloseTo(slot.rest + t.R, 2)
    expect(set.mesh(3)!.position.x).toBeCloseTo(slot.c.x, 2)
    expect(set.mesh(3)!.position.z).toBeCloseTo(-slot.c.y, 2)
    // the rest picture after the stroke (same time, the frames go on): still there
    for (let k = 0; k < 30; k++) set.update(snap(tt, c.x, true), 0.016)
    expect(set.mesh(3)!.visible).toBe(true)
    // the next stroke's playback starts (its clock back at 0): still lying there (a red stays potted; the world keeps
    // a potted ball where it was captured)
    set.update({ t: 0, balls: [{ id: 3, x: c.x, y: y0, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0)
    expect(set.mesh(3)!.visible).toBe(true)
    expect(set.mesh(3)!.position.y).toBeCloseTo(slot.rest + t.R, 3)
    set.dispose()
  })

  for (const kind of ['pool', 'snooker'] as const)
    it(`${kind}: a ball found potted after a jump in time (a skipped replay) is shown at rest at once (pool: in the ball return)`, () => {
      const tb = makeTable(kind)
      const c = tb.pockets[4]!.c
      const y0 = c.y - Math.sign(c.y) * tb.pockets[4]!.r * 0.95
      const set = new BallSet(kind === 'pool' ? '8ball' : 'snooker', tb.R, 'low', tb, () => null)
      set.update({ t: 1, balls: [{ id: 3, x: c.x - 0.3, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }, 0.016)
      set.update({ t: 2.5, balls: [{ id: 3, x: c.x, y: y0, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0.016)
      expect(set.mesh(3)!.visible).toBe(true)
      if (kind === 'pool') {
        const s0 = trayRest(troughFor(tb, tb.R), tb.R, 0)
        expect(set.mesh(3)!.position.toArray()).toEqual(toThree({ x: s0.x, y: s0.y }, s0.z, tb.R).toArray().map((v) => expect.closeTo(v, 9)))
      } else expect(set.mesh(3)!.position.y).toBeCloseTo(netSlot(tb.pockets[4]!, tb.R, 0)!.rest + tb.R, 9)
      set.dispose()
    })

  it('a ball-in-hand preview withdrawn at rest (potted again with no time passed) is hidden, not parked in a pocket', () => {
    const c = t.pockets[2]!.c
    const set = new BallSet('8ball', t.R, 'low', t, () => null)
    // the cue ball shown at its suggested spot (the preview), then back in the hand: potted, same rest time
    set.update({ t: 4, balls: [{ id: 0, x: -0.6, y: 0.1, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }, 0.016)
    for (let k = 0; k < 20; k++) {
      set.update({ t: 4, balls: [{ id: 0, x: c.x - 0.01, y: c.y - 0.01, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0.016)
      expect(set.mesh(0)!.visible, `frame ${k}`).toBe(false)
    }
    set.dispose()
  })

  it('pool: two balls into one pocket in one stroke drop out of sight and lie in the ball return in the order they fell', () => {
    const pk = t.pockets[0]!
    const set = new BallSet('8ball', t.R, 'low', t, () => null)
    const l = Math.hypot(pk.c.x, pk.c.y)
    const at = (d: number) => ({ x: pk.c.x - (pk.c.x / l) * d, y: pk.c.y - (pk.c.y / l) * d })
    const ball = (id: number, d: number, potted: boolean) => ({ id, ...at(d), z: 0, wx: 0, wy: 0, wz: 0, potted, out: false })
    set.update({ t: 0, balls: [ball(3, pk.r + 0.03, false), ball(5, pk.r + 0.08, false)] }, 0)
    set.update({ t: 0.02, balls: [ball(3, pk.r * 0.95, true), ball(5, pk.r + 0.06, false)] }, 0.02)
    set.update({ t: 0.04, balls: [ball(3, pk.r * 0.95, true), ball(5, pk.r * 0.95, true)] }, 0.02)
    for (let k = 0; k < 500; k++) set.update({ t: 0.06 + k * 0.016, balls: [ball(3, pk.r * 0.95, true), ball(5, pk.r * 0.95, true)] }, 0.016)
    expect(set.returned).toEqual([3, 5])
    set.dispose()
  })

  it('a new set (level swap, context restore) takes over orientations and a running drop from the old one', () => {
    const a = new BallSet('8ball', t.R, 'low', t, () => null, null)
    // spin every ball a while, so the orientations are far from the deterministic start ones
    const spin = (tt: number): Snapshot => ({ t: tt, balls: [...Array(16).keys()].map((id) => ({ id, x: -0.5 + id * 0.06, y: 0.2, z: 0, wx: 3 + id, wy: -2, wz: 1.5 * id, potted: false, out: false })) })
    for (let k = 0; k <= 40; k++) a.update(spin(k * 0.016), 0.016)
    // ball 3 starts dropping into a middle pocket
    const c = t.pockets[4]!.c
    const y0 = c.y - Math.sign(c.y) * t.pockets[4]!.r * 0.95
    a.update({ t: 0.7, balls: [{ id: 3, x: c.x, y: y0 - Math.sign(c.y) * 0.02, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }, 0.016)
    a.update({ t: 0.716, balls: [{ id: 3, x: c.x, y: y0, z: 0, wx: 0, wy: 0, wz: 0, potted: true, out: false }] }, 0.016)
    a.update(snap(0.732, c.x, true), 0.016)
    const b = new BallSet('8ball', t.R, 'medium', t, () => null, null)
    b.carry(a)
    for (let id = 0; id < 16; id++) expect(b.mesh(id)!.quaternion.toArray(), `ball ${id}`).toEqual(a.mesh(id)!.quaternion.toArray())
    // the drop goes on in the new set (it is not restarted, nor the ball shown back on the cloth)
    let low = Infinity
    for (let k = 1; k <= 30; k++) {
      a.update(snap(0.732 + k * 0.016, c.x, true), 0.016)
      b.update(snap(0.732 + k * 0.016, c.x, true), 0.016)
      expect(b.mesh(3)!.visible, `frame ${k}`).toBe(a.mesh(3)!.visible)
      if (b.mesh(3)!.visible) {
        expect(b.mesh(3)!.position.toArray(), `frame ${k}`).toEqual(a.mesh(3)!.position.toArray())
        low = Math.min(low, b.mesh(3)!.position.y)
      }
    }
    expect(low).toBeLessThan(0)
    // the copy is independent: spinning the old set further leaves the new one alone
    const q = b.mesh(1)!.quaternion.toArray()
    a.update(spin(0.8), 0.016)
    expect(b.mesh(1)!.quaternion.toArray()).toEqual(q)
    a.dispose()
    b.dispose()
  })

  it('dispose frees every geometry, material and texture exactly once', () => {
    const n = new Map<object, number>()
    const set = new BallSet('8ball', t.R, 'low', t, () => new THREE.Texture(), null)
    while (set.paintNext());
    const seen = new Set<object>()
    set.group.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      for (const x of [m.geometry, ...(Array.isArray(m.material) ? m.material : [m.material])]) seen.add(x)
      for (const mat of Array.isArray(m.material) ? m.material : [m.material])
        for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) seen.add(v)
    })
    for (const o of seen) {
      n.set(o, 0)
      ;(o as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => n.set(o, n.get(o)! + 1))
    }
    // 16 balls: shared sphere geometry, 16 materials, 15 numbered textures; plus the shadow quad and its material
    expect(seen.size).toBe(1 + 16 + 15 + 2)
    set.dispose()
    for (const [o, k] of n) expect(k, (o as { type?: string }).type).toBe(1)
  })

  it('paints textures lazily: plain colour through a placeholder first, one texture per paintNext', () => {
    let made = 0
    const set = new BallSet('8ball', t.R, 'low', t, () => (made++, new THREE.Texture()), null)
    expect(made).toBe(0)
    const m1 = set.mesh(1)!.material as THREE.MeshPhysicalMaterial
    const m9 = set.mesh(9)!.material as THREE.MeshPhysicalMaterial
    const placeholder = m1.map
    expect(placeholder).toBeTruthy()
    expect(m9.map).toBe(placeholder) // shared: swapping maps later needs no shader rebuild (map define already on)
    expect('#' + m1.color.getHexString(THREE.SRGBColorSpace)).toBe(ballLook('8ball', 1).color)
    expect((set.mesh(0)!.material as THREE.MeshPhysicalMaterial).map).toBeNull()
    expect(set.unpainted).toBe(15)
    let calls = 0
    while (set.paintNext()) calls++
    expect(calls + 1).toBe(15)
    expect(made).toBe(15)
    expect(m1.map).not.toBe(placeholder)
    set.dispose()
  })

  it('stops painting after dispose', () => {
    let made = 0
    const set = new BallSet('8ball', t.R, 'low', t, () => (made++, new THREE.Texture()), null)
    set.paintNext()
    set.dispose()
    expect(set.paintNext()).toBe(false)
    expect(made).toBe(1)
  })

  it('materials are transparent from the start and never switched; opacity alone drives the fade', () => {
    const set = new BallSet('8ball', t.R, 'low', t, () => null, null)
    const mats = [...Array(16).keys()].map((id) => set.mesh(id)!.material as THREE.MeshPhysicalMaterial)
    for (const m of mats) {
      expect(m.transparent).toBe(true)
      expect(m.opacity).toBe(1)
      // any later write to `transparent` is the silent no-op bug (it would need a program rebuild)
      Object.defineProperty(m, 'transparent', { get: () => true, set: () => { throw new Error('transparent switched') } })
    }
    // ball 3 flies off the long cushion (sim +y) at 2 m/s, 1 cm high
    const hy = t.width / 2
    const at = (tt: number, y: number, z: number, out: boolean): Snapshot => ({ t: tt, balls: [{ id: 3, x: 0, y, z, wx: 0, wy: 0, wz: 0, potted: out, out }] })
    set.update(at(0, hy - 0.02, 0.01, false), 0)
    set.update(at(0.01, hy + 0.0, 0.01, true), 0.01)
    const m3 = mats[3]!
    let tt = 0.01
    let sawFade = false
    while (set.mesh(3)!.visible && tt < 3) {
      tt += 1 / 60
      set.update(at(tt, hy, 0.01, true), 1 / 60)
      if (set.mesh(3)!.visible && m3.opacity > 0 && m3.opacity < 0.9) sawFade = true
    }
    expect(sawFade).toBe(true)
    expect(set.mesh(3)!.visible).toBe(false)
    expect(tt).toBeLessThan(0.01 + FLY_MAX + 0.05)
    set.dispose()
  })

  it('ball textures have their own budget per level', () => {
    expect(BALL_TEX).toEqual({ low: 256, medium: 512, high: 512, ultra: 1024 })
  })
})
