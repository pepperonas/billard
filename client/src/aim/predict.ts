import type { Ball, Table, Vec2 } from '../../../shared/sim/index.ts'

/**
 * The aim guides' geometry, pure (no DOM, no Three.js, no simulation): where a cue ball sent along `dir` first touches
 * something — a swept circle of radius R against the other balls (centre distance 2R) and against the cushion and jaw
 * segments (distance R from the segment, its end points included) — and the short lines drawn from that contact.
 * Spin, throw, and the cue ball's own rolling are ignored: this is a guide, the simulation decides.
 */

export type BallContact = { kind: 'ball'; id: number; t: number; /** cue ball centre at contact */ ghost: Vec2; /** the object ball's centre */ ball: Vec2 }
export type CushionContact = { kind: 'cushion'; seg: number; t: number; /** cue ball centre at contact */ ghost: Vec2; /** the touched point on the segment */ point: Vec2; /** unit, towards the cue ball */ normal: Vec2 }
export type Contact = BallContact | CushionContact

/** Lengths of the short guide lines (m): after a ball hit, after a cushion hit. */
export const OBJECT_LEN = 0.25
export const CUE_AFTER_LEN = 0.25
export const BOUNCE_LEN = 0.4
/** A cut thinner than this (|sin of the cut angle|) leaves the cue ball standing: no line for it. */
const MIN_TANGENT = 0.06
const EPS = 1e-9

/**
 * The first thing the cue ball touches along `dir` (unit) from `from` (default: the cue ball's position), or null
 * (nothing in reach — on a closed table that does not happen). Potted balls are ignored. `t` is the distance the cue
 * ball's centre travels; a ball already touching the cue ball in the line of fire gives `t = 0`.
 */
export function firstContact(world: { balls: readonly Pick<Ball, 'id' | 'p' | 'potted'>[] }, table: Table, cueId: number, dir: Vec2, from?: Vec2): Contact | null {
  const cue = world.balls.find((b) => b.id === cueId)
  const p = from ?? cue?.p
  if (!p) return null
  const l = Math.hypot(dir.x, dir.y)
  if (!(l > 0)) return null
  const d = { x: dir.x / l, y: dir.y / l }
  const R = table.R
  let best: Contact | null = null
  let bestT = Infinity

  for (const o of world.balls) {
    if (o.id === cueId || o.potted) continue
    const mx = o.p.x - p.x
    const my = o.p.y - p.y
    const b = d.x * mx + d.y * my
    if (b < 0) continue // behind the line of fire (a ball already touching beside it is not in the way either)
    const c = mx * mx + my * my - 4 * R * R
    const disc = b * b - c
    if (disc < 0) continue
    const t = c <= 0 ? 0 : b - Math.sqrt(disc)
    if (t < bestT) {
      bestT = t
      best = { kind: 'ball', id: o.id, t, ghost: { x: p.x + d.x * t, y: p.y + d.y * t }, ball: { x: o.p.x, y: o.p.y } }
    }
  }

  table.cushions.forEach((s, i) => {
    const ex = s.b.x - s.a.x
    const ey = s.b.y - s.a.y
    const len2 = ex * ex + ey * ey
    if (len2 < EPS) return
    // the swept circle meets the segment's offset line (the side the cue ball is on)
    const d0 = (p.x - s.a.x) * s.n.x + (p.y - s.a.y) * s.n.y
    const side = d0 < 0 ? -1 : 1
    const dn = (d.x * s.n.x + d.y * s.n.y) * side
    if (dn < -EPS) {
      let t = (side * R - d0) / (dn * side)
      if (t < 0 && Math.abs(d0) <= R + 1e-6) t = 0 // already touching (or sunk into) the segment, aimed at it
      if (t >= 0 && t < bestT) {
        const gx = p.x + d.x * t
        const gy = p.y + d.y * t
        const k = ((gx - s.a.x) * ex + (gy - s.a.y) * ey) / len2
        if (k >= 0 && k <= 1) {
          bestT = t
          const nx = s.n.x * side
          const ny = s.n.y * side
          best = { kind: 'cushion', seg: i, t, ghost: { x: gx, y: gy }, point: { x: gx - nx * R, y: gy - ny * R }, normal: { x: nx, y: ny } }
        }
      }
    }
    // ... or one of its end points
    for (const e of [s.a, s.b]) {
      const mx = e.x - p.x
      const my = e.y - p.y
      const b = d.x * mx + d.y * my
      if (b < 0) continue
      const c = mx * mx + my * my - R * R
      const disc = b * b - c
      if (disc < 0) continue
      const t = c <= 0 ? 0 : b - Math.sqrt(disc)
      if (t < bestT) {
        bestT = t
        const gx = p.x + d.x * t
        const gy = p.y + d.y * t
        const nx = (gx - e.x) / R
        const ny = (gy - e.y) / R
        best = { kind: 'cushion', seg: i, t, ghost: { x: gx, y: gy }, point: { x: e.x, y: e.y }, normal: { x: nx, y: ny } }
      }
    }
  })
  return best
}

export type GuideLines = {
  /** The cue ball's path: from → contact (→ after a cushion: the mirrored continuation, BOUNCE_LEN long). */
  cuePath: Vec2[]
  /** After a ball hit: the object ball's travel (drawn from its centre, OBJECT_LEN long) along the line of centres. */
  objectDir?: Vec2
  /** After a ball hit: the cue ball's travel (drawn from the ghost position, CUE_AFTER_LEN long) along the tangent. */
  cueAfter?: Vec2
}

/**
 * The lines for a contact. After a ball hit the cue ball is shown going along the tangent (the stun approximation: no
 * follow or draw, which a guide cannot promise); a full-ball hit has none. After a cushion: the mirror reflection.
 * `contact` null (nothing hit): a straight line of `far` metres. With `table` every line ends where its ball would meet
 * a cushion (none is drawn through the rail).
 */
export function guideLines(from: Vec2, contact: Contact | null, dir: Vec2, far = 3, table?: Table): GuideLines {
  /** `v` from `p` on, no further than to the next cushion; null when the ball already lies against it. */
  const upTo = (p: Vec2, v: Vec2): Vec2 | null => {
    const want = Math.hypot(v.x, v.y)
    let way = want
    if (table && want > 0) {
      way = Math.min(want, firstContact({ balls: [] }, table, -1, v, p)?.t ?? want)
      // a pocket on the way ends it as well
      for (const k of table.pockets) {
        const b = ((k.c.x - p.x) * v.x + (k.c.y - p.y) * v.y) / want
        const off = (k.c.x - p.x) ** 2 + (k.c.y - p.y) ** 2 - b * b
        if (b > 0 && off < k.r * k.r) way = Math.min(way, b)
      }
    }
    return way > 0.004 ? { x: (v.x / want) * way, y: (v.y / want) * way } : null
  }
  const l = Math.hypot(dir.x, dir.y) || 1
  const d = { x: dir.x / l, y: dir.y / l }
  if (!contact) return { cuePath: [from, { x: from.x + d.x * far, y: from.y + d.y * far }] }
  const g = contact.ghost
  if (contact.kind === 'cushion') {
    const k = 2 * (d.x * contact.normal.x + d.y * contact.normal.y)
    const r = { x: d.x - k * contact.normal.x, y: d.y - k * contact.normal.y }
    const on = upTo({ x: g.x + contact.normal.x * 1e-5, y: g.y + contact.normal.y * 1e-5 }, { x: r.x * BOUNCE_LEN, y: r.y * BOUNCE_LEN })
    return { cuePath: on ? [from, g, { x: g.x + on.x, y: g.y + on.y }] : [from, g] }
  }
  const nx = contact.ball.x - g.x
  const ny = contact.ball.y - g.y
  const nl = Math.hypot(nx, ny) || 1
  const n = { x: nx / nl, y: ny / nl }
  const out: GuideLines = { cuePath: [from, g] }
  const object = upTo(contact.ball, { x: n.x * OBJECT_LEN, y: n.y * OBJECT_LEN })
  if (object) out.objectDir = object
  const k = d.x * n.x + d.y * n.y
  const tx = d.x - k * n.x
  const ty = d.y - k * n.y
  const tl = Math.hypot(tx, ty)
  const after = tl > MIN_TANGENT ? upTo(g, { x: (tx / tl) * CUE_AFTER_LEN, y: (ty / tl) * CUE_AFTER_LEN }) : null
  if (after) out.cueAfter = after
  return out
}
