import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { AIM_MARGIN, poseFor, projectPose, type Safe } from '../../client/src/render/camera.ts'
import { safeFrom } from '../../client/src/app/safe-area.ts'

const tables = [makeTable('pool'), makeTable('snooker')]
// phone upright with its tall top bar and spin panel, desktop with the spin panel at the right
const SAFES: [string, number, Safe][] = [
  ['phone', 390 / 844, { top: 0.24, bottom: 0.17, left: 0, right: 0 }],
  ['desktop', 1440 / 900, { top: 0.18, bottom: 0.04, left: 0, right: 0.12 }],
]

/** Long shots down the table, a raised cue at the rail, a cut shot: cue ball, ghost ball and object ball. */
function shots(L: number, W: number, R: number) {
  const out: { cue: { x: number; y: number }; ball: { x: number; y: number }; elev: number }[] = []
  for (const elev of [0, 0.5])
    for (const [cx, bx] of [[-0.45, 0.45], [0.45, -0.45], [-0.47, 0.2]] as [number, number][])
      for (const y of [-0.35, 0, 0.35]) out.push({ cue: { x: cx * L, y: y * W }, ball: { x: bx * L, y: -y * W * 0.5 }, elev })
  return out.map((s) => {
    const dx = s.ball.x - s.cue.x
    const dy = s.ball.y - s.cue.y
    const l = Math.hypot(dx, dy)
    return { ...s, dir: { x: dx / l, y: dy / l }, ghost: { x: s.ball.x - (dx / l) * 2 * R, y: s.ball.y - (dy / l) * 2 * R } }
  })
}

describe('aim camera: what the shot is about stays clear of the HUD', () => {
  for (const t of tables)
    for (const [name, aspect, safe] of SAFES)
      for (const zoom of [1, 2])
        it(`${t.kind} ${name} zoom ${zoom}: cue ball, ghost ball and object ball inside the free part of the image`, () => {
          for (const s of shots(t.length, t.width, t.R)) {
            const pose = poseFor('aim', t, aspect, { cue: s.cue, dir: s.dir, elev: s.elev, safe, zoom, targets: [s.ghost, s.ball] })
            const pts = [s.cue, s.ghost, s.ball].map((q) => new THREE.Vector3(q.x, t.R, -q.y))
            for (const q of projectPose(pose, aspect, pts)) {
              expect(q.z).toBeLessThan(1)
              expect(q.y).toBeLessThanOrEqual(1 - 2 * safe.top - 2 * AIM_MARGIN + 1e-6)
              expect(q.y).toBeGreaterThanOrEqual(-1 + 2 * safe.bottom + 2 * AIM_MARGIN - 1e-6)
              expect(q.x).toBeLessThanOrEqual(1 - 2 * safe.right - 2 * AIM_MARGIN + 1e-6)
              expect(q.x).toBeGreaterThanOrEqual(-1 + 2 * safe.left + 2 * AIM_MARGIN - 1e-6)
            }
          }
        })

  it('a short shot that already fits keeps the old pose exactly', () => {
    const t = tables[0]!
    const ctx = { cue: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, safe: SAFES[1]![2] }
    const old = poseFor('aim', t, 1.6, ctx)
    const now = poseFor('aim', t, 1.6, { ...ctx, targets: [{ x: 0.2, y: 0 }, { x: 0.257, y: 0 }] })
    expect(now.pos.distanceTo(old.pos)).toBe(0)
    expect(now.look.distanceTo(old.look)).toBe(0)
  })

  it('a long shot never brings the camera closer than the base pose', () => {
    const t = tables[1]!
    const ctx = { cue: { x: -1.6, y: 0 }, dir: { x: 1, y: 0 }, safe: SAFES[0]![2] }
    const old = poseFor('aim', t, 390 / 844, ctx)
    const now = poseFor('aim', t, 390 / 844, { ...ctx, targets: [{ x: 1.5, y: 0 }, { x: 1.55, y: 0 }] })
    expect(now.pos.distanceTo(now.look)).toBeGreaterThan(old.pos.distanceTo(old.look))
  })
})

describe('safeFrom: the HUD share per side', () => {
  const W = 1440
  const H = 900
  it('upper-half elements make the top band', () => {
    expect(safeFrom([{ left: 600, top: 12, right: 840, bottom: 160 }], W, H).top).toBeCloseTo(160 / 900, 2)
  })
  it('a corner panel takes the cheaper side: a strip at the right on a wide screen, a band at the bottom when upright', () => {
    const wide = safeFrom([{ left: 1258, top: 763, right: 1428, bottom: 888 }], W, H)
    expect(wide.right).toBeGreaterThan(0)
    expect(wide.bottom).toBe(0)
    const up = safeFrom([{ left: 206, top: 697, right: 378, bottom: 832 }], 390, 844)
    expect(up.bottom).toBeGreaterThan(0)
    expect(up.right).toBe(0)
  })
  it('a centred pill at the bottom is a bottom band', () => {
    const s = safeFrom([{ left: 600, top: 850, right: 840, bottom: 880 }], W, H)
    expect(s.bottom).toBeCloseTo(50 / 900, 2)
    expect(s.left + s.right).toBe(0)
  })
  it('each side is capped and empty boxes count for nothing', () => {
    const s = safeFrom([{ left: 0, top: 0, right: W, bottom: H * 0.49 }, { left: 0, top: 0, right: 0, bottom: 0 }], W, H)
    expect(s.top).toBe(0.32)
    expect(safeFrom([], 0, 0)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 })
  })
})

describe('aim camera: the zoom still works on a long shot', () => {
  it('zoom 0.5 brings the fitted camera closer, zoom 2 takes it further', () => {
    const t = tables[1]!
    const ctx = { cue: { x: -1.6, y: 0 }, dir: { x: 1, y: 0 }, safe: SAFES[0]![2], targets: [{ x: 1.5, y: 0 }, { x: 1.55, y: 0 }] }
    const d = (zoom: number) => { const p = poseFor('aim', t, 390 / 844, { ...ctx, zoom }); return p.pos.distanceTo(p.look) }
    expect(d(0.5)).toBeLessThan(0.6 * d(1))
    expect(d(2)).toBeGreaterThan(1.5 * d(1))
  })
})
