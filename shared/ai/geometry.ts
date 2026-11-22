import type { Pocket, Table, Vec2 } from '../sim/types.ts'
import type { World } from '../sim/world.ts'
import { clearPath } from '../rules/geometry.ts'

export const len = (a: Vec2) => Math.sqrt(a.x * a.x + a.y * a.y)
export const unit = (a: Vec2): Vec2 => {
  const l = len(a)
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 1, y: 0 }
}

/** cos 80°: cuts at or beyond this are not attempted. */
const COS_MAX_CUT = 0.17364817766693033

/** Ghost ball: the cue ball's centre at the moment of impact, 2R from the target on the side opposite the pocket aim. */
export function ghostBall(target: Vec2, pocketAim: Vec2, R: number): Vec2 {
  const d = unit({ x: target.x - pocketAim.x, y: target.y - pocketAim.y })
  return { x: target.x + 2 * R * d.x, y: target.y + 2 * R * d.y }
}

/** Cosine of the cut angle: between the cue's travel (cue → ghost) and the target's travel (target → pocket aim). */
export function cutCos(cue: Vec2, ghost: Vec2, target: Vec2, pocketAim: Vec2): number {
  const a = unit({ x: ghost.x - cue.x, y: ghost.y - cue.y })
  const b = unit({ x: pocketAim.x - target.x, y: pocketAim.y - target.y })
  return a.x * b.x + a.y * b.y
}

/** The point the target's centre is aimed at: the pocket's capture centre moved 0.5 R into the table along its bisector (corners: towards the table centre, middles: ±y). */
export function pocketAim(t: Table, pocket: Pocket): Vec2 {
  const inward =
    pocket.kind === 'middle' ? { x: 0, y: pocket.c.y > 0 ? -1 : 1 } : unit({ x: -pocket.c.x, y: -pocket.c.y })
  return { x: pocket.c.x + 0.5 * t.R * inward.x, y: pocket.c.y + 0.5 * t.R * inward.y }
}

/** Ease of a pot along the polyline cue → ghost, then target → via… → aim. 0 when blocked or cut ≥ 80°. */
export function lineEase(w: World, cueId: number, cue: Vec2, targetId: number, target: Vec2, aim: Vec2, via: Vec2[] = []): number {
  const R = w.table.R
  // the line the target travels first: towards the first via point or straight to the aim
  const first = via.length > 0 ? via[0]! : aim
  const ghost = ghostBall(target, first, R)
  const cos = cutCos(cue, ghost, target, first)
  if (!(cos > COS_MAX_CUT)) return 0
  const ignore = [cueId, targetId]
  if (!clearPath(w, cue, ghost, ignore)) return 0
  let from = target
  let dist = len({ x: target.x - cue.x, y: target.y - cue.y })
  for (const p of [...via, aim]) {
    if (!clearPath(w, from, p, ignore)) return 0
    dist += len({ x: p.x - from.x, y: p.y - from.y })
    from = p
  }
  const cutFactor = (cos - COS_MAX_CUT) / (1 - COS_MAX_CUT)
  return cutFactor / (1 + dist / 1.5)
}

/**
 * Geometric ease (0–1) of potting `targetId` with `cueId` in `pocket`: 0 when the path cue → ghost
 * or target → pocket is blocked or the cut is ≥ 80°; else falls with the cut angle and both distances.
 */
export function potEase(w: World, cueId: number, targetId: number, pocket: number): number {
  const cue = w.balls.find((b) => b.id === cueId)
  const target = w.balls.find((b) => b.id === targetId)
  const pk = w.table.pockets[pocket]
  if (!cue || !target || !pk || cue.potted || target.potted) return 0
  return lineEase(w, cueId, cue.p, targetId, target.p, pocketAim(w.table, pk))
}

export type Rail = { axis: 'x' | 'y'; at: number }

/** Centre-path reflection lines, R inside the four cushion lines (a ball's centre bounces there). */
export function rails(t: Table): Rail[] {
  return [
    { axis: 'x', at: t.length / 2 - t.R },
    { axis: 'x', at: -(t.length / 2 - t.R) },
    { axis: 'y', at: t.width / 2 - t.R },
    { axis: 'y', at: -(t.width / 2 - t.R) },
  ]
}

/** `aim` mirrored in `rail`. */
export function mirror(aim: Vec2, rail: Rail): Vec2 {
  return rail.axis === 'x' ? { x: 2 * rail.at - aim.x, y: aim.y } : { x: aim.x, y: 2 * rail.at - aim.y }
}

/** Where a target at `from` bounces off `rail` on its way to `aim`; null when the bounce is not between them or off the rail's length. */
export function bankPoint(t: Table, from: Vec2, aim: Vec2, rail: Rail): Vec2 | null {
  const m = mirror(aim, rail)
  const dx = m.x - from.x
  const dy = m.y - from.y
  const den = rail.axis === 'x' ? dx : dy
  if (den === 0) return null
  const u = (rail.at - (rail.axis === 'x' ? from.x : from.y)) / den
  if (!(u > 0 && u < 1)) return null
  const q = { x: from.x + u * dx, y: from.y + u * dy }
  if (Math.abs(q.x) > t.length / 2 - t.R || Math.abs(q.y) > t.width / 2 - t.R) return null
  return q
}
