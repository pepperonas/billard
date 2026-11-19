import type { Table, Vec2 } from '../sim/types.ts'
import type { World } from '../sim/world.ts'
import { baulkX, D_RADIUS, poolSpots } from './spots.ts'

const EPS = 1e-6
const NUDGE = 1e-9

const onTable = (t: Table, p: Vec2) =>
  Math.abs(p.x) <= t.length / 2 - t.R && Math.abs(p.y) <= t.width / 2 - t.R

/** Pool kitchen: behind the head string (`x < -L/4`, strict) and the ball wholly on the playing surface. */
export function inKitchen(t: Table, p: Vec2): boolean {
  return p.x < poolSpots(t).headX && onTable(t, p)
}

/** Snooker D: on or inside the semicircle (radius 0.292) around the brown spot, on the baulk side of the baulk line (line and arc included). */
export function inD(t: Table, p: Vec2): boolean {
  const dx = p.x - baulkX(t)
  return dx <= 0 && dx * dx + p.y * p.y <= D_RADIUS * D_RADIUS && onTable(t, p)
}

/** True if a ball `id` placed at `p` would lie on the playing surface (centre ≥ R from the cushion lines) and overlap no resting ball (touching is fine). */
export function placementFree(w: World, id: number, p: Vec2): boolean {
  const { R } = w.table
  if (!onTable(w.table, p)) return false
  for (const b of w.balls) {
    if (b.id === id || b.potted) continue
    const dx = b.p.x - p.x
    const dy = b.p.y - p.y
    if (dx * dx + dy * dy < 4 * R * R) return false
  }
  return true
}

/**
 * True if the cue ball (radius R) can travel its centre from `from` to `to` without touching
 * another ball: no ball outside `ignore` (potted balls are skipped) has its centre closer than
 * 2R to the segment (the corridor is the cue ball's width 2R, swept against balls of radius R).
 */
export function clearPath(w: World, from: Vec2, to: Vec2, ignore: number[]): boolean {
  const lim = 4 * w.table.R * w.table.R
  const sx = to.x - from.x
  const sy = to.y - from.y
  const len2 = sx * sx + sy * sy
  for (const b of w.balls) {
    if (b.potted || ignore.includes(b.id)) continue
    let u = len2 > 0 ? ((b.p.x - from.x) * sx + (b.p.y - from.y) * sy) / len2 : 0
    u = Math.max(0, Math.min(1, u))
    const dx = b.p.x - (from.x + u * sx)
    const dy = b.p.y - (from.y + u * sy)
    if (dx * dx + dy * dy < lim) return false
  }
  return true
}

/**
 * WPBSA snooker: the cue ball is snookered if NO ball "on" can be hit directly at BOTH extreme
 * edges. For each ball on, the two extreme edges are the two tangent lines from the cue centre
 * to the circle of radius 2R·(1 − 1e-6) around the target centre (the cue centre paths that
 * just graze the target's left and right side). Each line runs from the cue centre to its
 * true tangent contact point Q = T + (r²·d ± r·s·d⊥)/l² (d = C − T, l = |d|, s = sqrt(l² − r²),
 * no trig) and is free if `clearPath` finds no ball other than cue and target within its
 * corridor, so nothing behind or beside the target can block it. Snookered = for no ball on are
 * both lines free. A ball on that the cue ball touches or overlaps (l ≤ 2R) is directly
 * playable (not snookered). No valid ball on / no cue ball → not snookered. Other balls frozen
 * to the cue ball block only if they lie closer than 2R to the path (a ball touching the cue sideways blocks the edge line tilting
 * towards it; one a hair further out does not).
 */
export function snookered(w: World, onIds: number[]): boolean {
  const cue = w.balls.find((b) => b.id === 0)
  if (!cue || cue.potted) return false
  let any = false
  for (const id of onIds) {
    const lines = aimLines(w, cue.p, id)
    if (lines === null) continue
    any = true
    if (lines === 'touching') return false
    if (clearPath(w, cue.p, lines.qa, [0, id]) && clearPath(w, cue.p, lines.qb, [0, id])) return false
  }
  return any
}

/**
 * Cue-centre end points of the three aim lines at ball `id`: the two extreme edges `qa`/`qb`
 * (tangent contact points, see `snookered`) and the full-ball line `qc` (cue centre stops 2R in
 * front of the target centre). `'touching'` if the cue ball touches/overlaps it, null if the
 * ball is missing or potted.
 */
function aimLines(w: World, c: Vec2, id: number): { qa: Vec2; qb: Vec2; qc: Vec2 } | 'touching' | null {
  const tg = w.balls.find((b) => b.id === id)
  if (!tg || tg.potted) return null
  const dx = c.x - tg.p.x
  const dy = c.y - tg.p.y
  const l2 = dx * dx + dy * dy
  if (!(l2 > 4 * w.table.R * w.table.R)) return 'touching'
  const r = 2 * w.table.R * (1 - EPS)
  const s = Math.sqrt(l2 - r * r)
  const k1 = (r * r) / l2
  const k2 = (r * s) / l2
  const kc = r / Math.sqrt(l2)
  return {
    qa: { x: tg.p.x + k1 * dx - k2 * dy, y: tg.p.y + k1 * dy + k2 * dx },
    qb: { x: tg.p.x + k1 * dx + k2 * dy, y: tg.p.y + k1 * dy - k2 * dx },
    qc: { x: tg.p.x + kc * dx, y: tg.p.y + kc * dy },
  }
}

/**
 * True if ANY part of some ball on can be hit directly: for at least one ball on, one of its
 * two extreme edge lines or its full-ball centre line is free (same lines and corridor as
 * `snookered`; a touching ball on counts as visible). Used for the snooker miss counter (WPBSA:
 * a miss counts towards the three-miss rule when the striker had a clear view of any part of a
 * ball on); `snookered` (both edges) stays the free-ball definition. No cue ball or no valid ball
 * on → false.
 */
export function anyPartVisible(w: World, onIds: number[]): boolean {
  const cue = w.balls.find((b) => b.id === 0)
  if (!cue || cue.potted) return false
  for (const id of onIds) {
    const lines = aimLines(w, cue.p, id)
    if (lines === null) continue
    if (lines === 'touching') return true
    for (const q of [lines.qa, lines.qb, lines.qc]) if (clearPath(w, cue.p, q, [0, id])) return true
  }
  return false
}

/**
 * WPBSA respot of colour `id`: its own spot if free; else the highest-value free spot (black
 * down to yellow); if all are taken, the nearest free point on the line through its own spot
 * towards the top cushion (+x); if none, towards the baulk cushion (−x). `spots` = `snookerSpots`.
 */
export function respotColour(w: World, id: number, spots: Record<number, Vec2>): Vec2 {
  const own = spots[id]
  if (!own) throw new Error(`no spot for ball ${id}`)
  if (placementFree(w, id, own)) return own
  for (let c = 21; c >= 16; c--) {
    const s = spots[c]
    if (s && c !== id && placementFree(w, id, s)) return s
  }
  return respotOnAxis(w, id, own)
}

/**
 * Places ball `id` at `from` if free; else at the nearest free point on the line through `from`
 * parallel to the long axis towards +x (top/foot cushion); if none, towards −x. Used for the
 * snooker colours (via `respotColour`) and the pool 8 (foot spot). Throws if no point is free.
 */
export function respotOnAxis(w: World, id: number, from: Vec2): Vec2 {
  if (placementFree(w, id, from)) return from
  const R = w.table.R
  const along = (dir: 1 | -1): Vec2 | null => {
    const xs: number[] = []
    for (const b of w.balls) {
      if (b.id === id || b.potted) continue
      const dy = b.p.y - from.y
      const r2 = 4 * R * R - dy * dy
      if (r2 <= 0) continue
      xs.push(b.p.x + dir * (Math.sqrt(r2) + NUDGE))
    }
    xs.sort((a, b) => dir * (a - b))
    for (const x of xs) {
      if (dir * (x - from.x) < 0) continue
      const p = { x, y: from.y }
      if (placementFree(w, id, p)) return p
    }
    return null
  }
  const p = along(1) ?? along(-1)
  if (!p) throw new Error(`no free respot position for ball ${id}`)
  return p
}
