import type { Vec2 } from './types.ts'
import type { World } from './world.ts'
import { cross3 } from './vec.ts'

/**
 * Cue and table-bed constants. `mass` = effective cue tip mass (kg), `eTip` = tip
 * restitution, `squirt` = squirt factor (tan of the deflection ≈ squirt · a, a = tip offset
 * in R fractions), `miscue` = miscue limit for sqrt(a² + b²), `miscueKeep` = fraction of the
 * speed kept on a miscue, `tableE` = restitution cloth/slate when a ball lands, `restVz` =
 * vertical speed (m/s) below which a LANDING ball stays on the cloth (also the threshold for
 * emitting `land` events), `contactRestVz` = approach speed (m/s) below which a ball-ball contact
 * with an airborne ball is resting contact (restitution 0) instead of an impact, `jumpE` =
 * restitution of the slate while the cue presses the ball into it (the cue stroke's slate
 * reaction; lower than `tableE` because the tip is still on the ball and the cloth is
 * compressed), `jumpMinVz` = launch speed (m/s) a stroke must give the ball to leave the cloth:
 * below it the slate reaction's vz is dropped and the ball stays on the cloth (so strokes at the
 * default elevation 0.087 never hop at any power; centre hit, the ball leaves the cloth from
 * elev ≈ 0.90/power: 0.45 at power 2, 0.113 at power 8).
 */
export const CUE = {
  mass: 0.54,
  eTip: 0.75,
  squirt: 0.07,
  miscue: 0.55,
  miscueKeep: 0.3,
  tableE: 0.5,
  restVz: 0.05,
  contactRestVz: 0.05,
  jumpE: 0.25,
  jumpMinVz: 0.3,
}

/**
 * A cue stroke. `dir` = horizontal aim direction (normalised, must be non-zero), `power` = cue
 * tip speed (m/s, clamped to 0–8), `a` = sideways tip offset in R fractions (+ = right of the
 * aim direction), `b` = vertical tip offset (+ = above centre), both clamped to |·| ≤ 0.6,
 * `elev` = sine of the cue elevation (clamped to 0–0.95; normal strokes use 0.087 ≈ 5°).
 */
export type Shot = { dir: Vec2; power: number; a: number; b: number; elev: number }

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/**
 * Strikes the cue ball (id 0, must exist and be on the table) as an impulse along the cue
 * axis c = (d·cosE, −elev) through the tip contact point r = R·(a·rgt + b·up' − √(1−a²−b²)·c)
 * (rgt = d rotated −90°, up' = rgt × c). P = (1 + eTip)·power / (1/M + 1/mEff) with
 * 1/mEff = 1/m + |r × c|²/I; v_xy = J_xy/m, w = (r × J)/I. The downward part of J presses the
 * ball into the slate. The slate reaction is its own impulse at the contact point (0, 0, −R):
 * normal part N = m·(1 + jumpE)·|J_z|/m, so vz = jumpE·|J_z|/m (a jump, only if at least
 * CUE.jumpMinVz, else vz = 0; z = 0 at the start), plus impulsive cloth friction F = min(muSlide·N, 2/7·m·|u|) against the
 * contact slip u = v_xy + ω × (0, 0, −R) (2/7·m·|u| stops the slip exactly), Δv = F/m,
 * Δω = (r × F)/I. A massé therefore starts curving during the stroke. Squirt turns v_xy by tan ≈ squirt·a away from the hit side.
 * Miscue (√(a² + b²) > CUE.miscue after clamping): v and vz × miscueKeep (vz again dropped below
 * jumpMinVz), no spin.
 * The ball's previous motion is replaced; other balls are untouched. power 0 changes nothing.
 * `speed` = horizontal ball speed afterwards.
 */
export function strikeCue(w: World, shot: Shot): { miscue: boolean; speed: number } {
  const cue = w.balls.find((b) => b.id === 0)
  if (!cue || cue.potted) throw new Error('no cue ball on the table')
  const { dir } = shot
  if (![dir.x, dir.y, shot.power, shot.a, shot.b, shot.elev].every(Number.isFinite))
    throw new Error('shot values must be finite')
  const l = Math.sqrt(dir.x * dir.x + dir.y * dir.y)
  if (!(l > 0)) throw new Error('shot direction must be non-zero')
  const power = clamp(shot.power, 0, 8)
  if (power === 0) return { miscue: false, speed: 0 }
  const a = clamp(shot.a, -0.6, 0.6)
  const b = clamp(shot.b, -0.6, 0.6)
  const elev = clamp(shot.elev, 0, 0.95)

  const { R, m } = w.table
  const I = 0.4 * m * R * R
  const cosE = Math.sqrt(1 - elev * elev)
  const dx = dir.x / l
  const dy = dir.y / l
  const rgt = { x: dy, y: -dx, z: 0 }
  const c = { x: dx * cosE, y: dy * cosE, z: -elev }
  const up = cross3(rgt, c)
  const s = Math.sqrt(1 - a * a - b * b)
  const r = {
    x: R * (a * rgt.x + b * up.x - s * c.x),
    y: R * (a * rgt.y + b * up.y - s * c.y),
    z: R * (a * rgt.z + b * up.z - s * c.z),
  }
  const rc = cross3(r, c)
  const invEff = 1 / m + (rc.x * rc.x + rc.y * rc.y + rc.z * rc.z) / I
  const P = ((1 + CUE.eTip) * power) / (1 / CUE.mass + invEff)

  // horizontal velocity along d, turned by the squirt angle away from the hit side
  const vh = (P * cosE) / m
  let sx = dx - CUE.squirt * a * rgt.x
  let sy = dy - CUE.squirt * a * rgt.y
  const sl = Math.sqrt(sx * sx + sy * sy)
  sx /= sl
  sy /= sl
  let vx = vh * sx
  let vy = vh * sy
  const k = P / I
  let wx = k * rc.x
  let wy = k * rc.y
  let wz = k * rc.z
  // slate reaction at the contact point (0, 0, -R)
  const down = (P * elev) / m
  let vz = CUE.jumpE * down
  if (vz < CUE.jumpMinVz) vz = 0
  const ux = vx - R * wy
  const uy = vy + R * wx
  const ul = Math.sqrt(ux * ux + uy * uy)
  if (down > 0 && ul > 0) {
    const N = m * (1 + CUE.jumpE) * down
    const f = Math.min(w.table.physics.muSlide * N, (2 / 7) * m * ul)
    const fx = (-f * ux) / ul
    const fy = (-f * uy) / ul
    vx += fx / m
    vy += fy / m
    // r × F with r = (0, 0, -R), F = (fx, fy, 0): (R·fy, -R·fx, 0)
    wx += (R * fy) / I
    wy -= (R * fx) / I
  }

  const miscue = a * a + b * b > CUE.miscue * CUE.miscue
  if (miscue) {
    vx *= CUE.miscueKeep
    vy *= CUE.miscueKeep
    vz *= CUE.miscueKeep
    if (vz < CUE.jumpMinVz) vz = 0
    wx = 0
    wy = 0
    wz = 0
  }
  cue.v = { x: vx, y: vy }
  cue.w = { x: wx, y: wy, z: wz }
  cue.z = 0
  cue.vz = vz
  return { miscue, speed: Math.sqrt(vx * vx + vy * vy) }
}
