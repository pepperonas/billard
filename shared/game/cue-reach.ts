import type { Table, Vec2 } from '../sim/types.ts'
import type { World } from '../sim/world.ts'

/**
 * Where the cue can reach: the lowest elevation at which the cue clears the rails and the other balls behind the cue
 * ball. Shared by the person's controls (the client never lets the cue sink below it) and the computer's search (it
 * plans with the elevation it will really play, ruling R10). Pure, no trigonometry (the shared/game purity rules).
 */

/** The longest pull-back of the cue (m). */
export const PULL_MAX = 0.35
/** Radius of the spin disc (tip offset in ball radii; the simulation clamps |a|, |b| to it too). */
export const SPIN_MAX = 0.6
/**
 * Highest elevation the controls offer (degrees). Deviation from the brief's 80° (ruling, fix round 1): the simulation
 * clamps the sine at 0.95 ≈ 71.8°, so anything above would show an angle that is not the one struck.
 */
export const ELEV_MAX_DEG = 71
/** sin(71°) as a literal (shared/game has no trigonometry); a test pins it to Math.sin(71°) within 1e-15. */
export const ELEV_MAX = 0.9455185755993167
export const CUE_LENGTH = 1.45
/** Diameter of the tip and of the butt (m): the cue is a cone between them. */
export const TIP_D = 0.013
export const BUTT_D = 0.03
/** Gap between tip and ball while the cue rests (m). */
export const REST_GAP = 0.01
/** Air the cue keeps over a rail or a ball (m). */
export const CLEARANCE = 0.003
/** Height of the cushion rubber reaching the rail top, measured outward from the nose line (cushionProfile). */
export const NOSE_RAMP = 0.0095

/** From the nose line to the outer edge of the rail (m); the client's table geometry (`tableDims(t).rail`) agrees (pinned). */
export function railWidth(t: Table): number {
  return t.kind === 'pool' ? 0.128 : 0.112
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** A tip offset clamped onto the spin disc (radius SPIN_MAX): points outside move to the rim. */
export function clampSpin(a: number, b: number): { a: number; b: number } {
  const l = Math.sqrt(a * a + b * b)
  return l > SPIN_MAX ? { a: (a / l) * SPIN_MAX, b: (b / l) * SPIN_MAX } : { a, b }
}

/**
 * Whether a cue at elevation `elev` (sine) behind the ball `cueId`, aimed along `dir`, hitting at the tip offset
 * (a, b), clears the rails and the other balls. The cue is a cone (TIP_D at the tip, BUTT_D after `cueLength`) on the
 * stroke axis through the contact point (as `strikeCue`), checked from the contact (the moment of the strike) back to
 * the butt pulled fully back. Rails: beyond a cushion line the rubber rises from the nose height to the rail top
 * `railH` within ~1 cm and stays there across the rail (pockets are treated as rails: conservative); beyond the rail
 * nothing is in the way. Balls: every other ball on the table.
 */
export function cueClears(world: World, cueId: number, dir: Vec2, elev: number, cueLength = CUE_LENGTH, tip: { a: number; b: number } = { a: 0, b: 0 }): boolean {
  const cue = world.balls.find((b) => b.id === cueId)
  if (!cue || cue.potted) return true
  const t = world.table
  const R = t.R
  const l = Math.sqrt(dir.x * dir.x + dir.y * dir.y) || 1
  const dx = dir.x / l
  const dy = dir.y / l
  const e = clamp(elev, 0, 0.999)
  const cosE = Math.sqrt(1 - e * e)
  // c = cue axis towards the ball (down when raised), rgt = right of the aim, up = rgt × c (as in strikeCue)
  const c = { x: dx * cosE, y: dy * cosE, z: -e }
  const rgt = { x: dy, y: -dx, z: 0 }
  const up = { x: rgt.y * c.z - rgt.z * c.y, y: rgt.z * c.x - rgt.x * c.z, z: rgt.x * c.y - rgt.y * c.x }
  const { a, b } = clampSpin(tip.a, tip.b)
  const s0 = Math.sqrt(Math.max(0, 1 - a * a - b * b))
  const cz = R + cue.z
  // the tip's contact point; the axis runs back from it: P(s) = Q − s·c
  const Q = {
    x: cue.p.x + R * (a * rgt.x + b * up.x - s0 * c.x),
    y: cue.p.y + R * (a * rgt.y + b * up.y - s0 * c.y),
    z: cz + R * (a * rgt.z + b * up.z - s0 * c.z),
  }
  const sMax = cueLength + PULL_MAX + REST_GAP
  const radius = (s: number) => TIP_D / 2 + ((BUTT_D - TIP_D) / 2) * Math.min(1, s / cueLength)
  for (const o of world.balls) {
    if (o.id === cueId || o.potted) continue
    const B = { x: o.p.x, y: o.p.y, z: R + o.z }
    const s = clamp((Q.x - B.x) * c.x + (Q.y - B.y) * c.y + (Q.z - B.z) * c.z, 0, sMax)
    const ex = Q.x - s * c.x - B.x
    const ey = Q.y - s * c.y - B.y
    const ez = Q.z - s * c.z - B.z
    const d = Math.sqrt(ex * ex + ey * ey + ez * ez)
    if (d < R + radius(s) + CLEARANCE) return false
  }
  const hx = t.length / 2
  const hy = t.width / 2
  const rail = railWidth(t)
  const hn = t.physics.noseH
  // sampled every 2 mm along the cue (the rubber ramp is ~1 cm wide)
  for (let s = 0; s <= sMax; s += 0.002) {
    const x = Q.x - s * c.x
    const y = Q.y - s * c.y
    // the whole cross-section, not only the centre line: its outermost edge reaches `radius` further (conservatively
    // at the bottom's height)
    const u = Math.max(Math.abs(x) - hx, Math.abs(y) - hy) + radius(s)
    if (u <= 0 || u - radius(s) > rail) continue
    const h = u < NOSE_RAMP ? hn + ((t.railH - hn) * u) / NOSE_RAMP : t.railH
    const bottom = Q.z - s * c.z - radius(s) / cosE
    if (bottom < h + CLEARANCE) return false
  }
  return true
}

/**
 * The smallest elevation (sine) at which the cue clears rails and balls (`cueClears`): 0 when a level cue already
 * does, Infinity when not even ELEV_MAX does (no stroke is possible in that direction). Bisection on the sine
 * (raising the butt only ever lifts the cue away from what lies behind the ball).
 */
export function minElevation(world: World, cueId: number, dir: Vec2, cueLength = CUE_LENGTH, tip?: { a: number; b: number }): number {
  if (cueClears(world, cueId, dir, 0, cueLength, tip)) return 0
  if (!cueClears(world, cueId, dir, ELEV_MAX, cueLength, tip)) return Infinity
  let lo = 0
  let hi = ELEV_MAX
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (cueClears(world, cueId, dir, mid, cueLength, tip)) hi = mid
    else lo = mid
  }
  return hi
}
