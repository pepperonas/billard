import type { Game } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { firstContact } from './predict.ts'

const FINE_FACTOR = 0.1

export type SnapTarget = {
  angle: number
  dir: Vec2
  ballId: number
}

/** Enter magnetic lock within ±1.8°, break free past ±2.6° of accumulated turn. */
export const SNAP_ENTER = 0.032
export const SNAP_EXIT = 0.045

function wrapAngle(a: number): number {
  let d = a
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

/** Ball IDs the active player is allowed to hit first (all object balls in training). */
export function legalTargetIds(game: Game, training: boolean): Set<number> {
  const onTable = game.world.balls.filter((b) => b.id !== 0 && !b.potted)
  if (training) return new Set(onTable.map((b) => b.id))
  const r = game.rules
  if (r.kind === '8ball') {
    if (r.phase === 'open' || r.phase === 'break') return new Set(onTable.filter((b) => b.id !== 8).map((b) => b.id))
    const grp = r.groups[r.turn]
    if (!grp) return new Set(onTable.filter((b) => b.id !== 8).map((b) => b.id))
    const mine = onTable.filter((b) => (grp === 'solids' ? b.id >= 1 && b.id <= 7 : b.id >= 9 && b.id <= 15))
    return new Set((mine.length > 0 ? mine : onTable.filter((b) => b.id === 8)).map((b) => b.id))
  }
  // snooker
  if (r.on === 'red') return new Set(onTable.filter((b) => b.id >= 1 && b.id <= 15).map((b) => b.id))
  if (r.on === 'colour') return new Set(onTable.filter((b) => b.id >= 16).map((b) => b.id))
  return new Set(onTable.filter((b) => b.id === r.on).map((b) => b.id))
}

/**
 * Computes clear ghost-ball pocket aim angles for every legal target ball and pocket:
 * cue ball has unobstructed line of sight to the ghost ball, cut angle < ~82°, and the
 * object ball has a clear path to the pocket.
 */
export function computeSnapTargets(game: Game, table: Table, cuePos: Vec2, training: boolean): SnapTarget[] {
  const legal = legalTargetIds(game, training)
  const balls = game.world.balls.map((b) => (b.id === 0 ? { ...b, p: { x: cuePos.x, y: cuePos.y }, potted: false } : b))
  const R = table.R
  const out: SnapTarget[] = []
  for (const b of balls) {
    if (!legal.has(b.id) || b.potted) continue
    for (const pk of table.pockets) {
      const px = pk.c.x - b.p.x
      const py = pk.c.y - b.p.y
      const pDist = Math.hypot(px, py)
      if (pDist < R) continue
      const ux = px / pDist
      const uy = py / pDist
      // ghost ball centre
      const gx = b.p.x - ux * 2 * R
      const gy = b.p.y - uy * 2 * R
      const dx = gx - cuePos.x
      const dy = gy - cuePos.y
      const gDist = Math.hypot(dx, dy)
      if (gDist < 1e-4) continue
      const dir = { x: dx / gDist, y: dy / gDist }
      // cut angle check (dot > 0.14 => < ~82°)
      if (dir.x * ux + dir.y * uy < 0.14) continue
      // cue ball must hit this object ball first
      const c1 = firstContact({ balls }, table, 0, dir, cuePos)
      if (!c1 || c1.kind !== 'ball' || c1.id !== b.id) continue
      // object ball path to pocket must not be blocked by another ball
      const others = balls.filter((o) => o.id !== 0 && o.id !== b.id && !o.potted)
      const c2 = firstContact({ balls: [b, ...others] }, table, b.id, { x: ux, y: uy }, b.p)
      if (c2 && c2.kind === 'ball' && c2.t < pDist - R) continue
      out.push({ angle: Math.atan2(dir.y, dir.x), dir, ballId: b.id })
    }
  }
  return out
}

/**
 * Stateful magnetic detent for aiming: locks onto the exact pocket line when sweeping within SNAP_ENTER,
 * holds rock-solid against jitter until the user pushes past SNAP_EXIT, and steps aside during fine aim.
 */
export class MagneticSnap {
  private locked: SnapTarget | null = null
  private escape = 0

  get snapped(): boolean {
    return this.locked !== null
  }

  reset(): void {
    this.locked = null
    this.escape = 0
  }

  turn(curDir: Vec2, rawAngle: number, fine: boolean, targets: readonly SnapTarget[]): Vec2 {
    const step = fine ? rawAngle * FINE_FACTOR : rawAngle
    if (fine || targets.length === 0) {
      this.locked = null
      this.escape = 0
      const a = Math.atan2(curDir.y, curDir.x) + step
      return { x: Math.cos(a), y: Math.sin(a) }
    }
    if (this.locked) {
      // keep locked while accumulated push stays inside SNAP_EXIT
      this.escape += step
      if (Math.abs(this.escape) < SNAP_EXIT) return this.locked.dir
      const a = this.locked.angle + this.escape
      this.locked = null
      this.escape = 0
      return { x: Math.cos(a), y: Math.sin(a) }
    }
    const nextAngle = Math.atan2(curDir.y, curDir.x) + step
    let best: SnapTarget | null = null
    let bestDiff = SNAP_ENTER
    for (const t of targets) {
      const diff = Math.abs(wrapAngle(nextAngle - t.angle))
      if (diff < bestDiff) {
        bestDiff = diff
        best = t
      }
    }
    if (best) {
      this.locked = best
      this.escape = 0
      return best.dir
    }
    return { x: Math.cos(nextAngle), y: Math.sin(nextAngle) }
  }
}
