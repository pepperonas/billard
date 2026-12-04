import type { Game } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { firstContact } from './predict.ts'
import type { ShotVerdict } from './trajectory.ts'

const FINE_FACTOR = 0.1

export type SnapTarget = {
  angle: number
  dir: Vec2
  ballId: number
}

export type HazardZone = {
  angle: number
  halfWidth: number
  severity: 'foul' | 'skull'
}

/** Magnetic pull-in zone (±6.6°), lock-in (±3.0°), and hold before clean release (±4.9°). */
export const SNAP_ATTRACT = 0.115
export const SNAP_ENTER = 0.052
export const SNAP_EXIT = 0.085

/** Detent hold for any physics-verified hit (bank/combo/cut shot, ±3.9°) and free-move margin after release. */
export const VERDICT_EXIT = 0.068
const RELEASE_CLEAR = 0.045

/** Tactile resistance barrier when pushing into a foul (~2.75°) or illegal 8-ball skull (~4.3°). */
export const FOUL_BARRIER = 0.048
export const SKULL_BARRIER = 0.075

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
export function computeSnapTargets(game: Game, table: Table, cuePos: Vec2, training: boolean, calledPocket: number | null = null): SnapTarget[] {
  const legal = legalTargetIds(game, training)
  const balls = game.world.balls.map((b) => (b.id === 0 ? { ...b, p: { x: cuePos.x, y: cuePos.y }, potted: false } : b))
  const R = table.R
  const out: SnapTarget[] = []
  for (const b of balls) {
    if (!legal.has(b.id) || b.potted) continue
    for (let pkIdx = 0; pkIdx < table.pockets.length; pkIdx++) {
      // When the 8-ball is on in 8-ball match play, only snap onto the called pocket
      if (!training && game.rules.kind === '8ball' && b.id === 8 && calledPocket !== null && pkIdx !== calledPocket) continue
      const pk = table.pockets[pkIdx]!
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
 * Computes angular hazard zones that cause fouls/errors:
 * - Direct unobstructed cue-ball scratch lines into pockets ('foul')
 * - Unobstructed first-contact arcs onto illegal balls ('foul', or 'skull' for an illegal 8-ball).
 */
export function computeHazardZones(game: Game, table: Table, cuePos: Vec2, training: boolean): HazardZone[] {
  const legal = legalTargetIds(game, training)
  const balls = game.world.balls.map((b) => (b.id === 0 ? { ...b, p: { x: cuePos.x, y: cuePos.y }, potted: false } : b))
  const R = table.R
  const out: HazardZone[] = []

  // 1. Direct pocket scratch lines
  for (const pk of table.pockets) {
    const dx = pk.c.x - cuePos.x
    const dy = pk.c.y - cuePos.y
    const dist = Math.hypot(dx, dy)
    if (dist < R * 2) continue
    const dir = { x: dx / dist, y: dy / dist }
    const c = firstContact({ balls }, table, 0, dir, cuePos)
    if (c && c.kind === 'ball' && c.t < dist - R) continue
    const halfWidth = Math.min(0.16, Math.atan2(pk.r * 0.9, dist))
    out.push({ angle: Math.atan2(dir.y, dir.x), halfWidth, severity: 'foul' })
  }

  if (training) return out

  // 2. Illegal first-contact balls (opponent's group, illegal 8-ball, wrong snooker colour)
  const is8Ball = game.rules.kind === '8ball'
  for (const b of balls) {
    if (b.id === 0 || b.potted || legal.has(b.id)) continue
    const dx = b.p.x - cuePos.x
    const dy = b.p.y - cuePos.y
    const dist = Math.hypot(dx, dy)
    if (dist < 2 * R) continue
    const dir = { x: dx / dist, y: dy / dist }
    const c = firstContact({ balls }, table, 0, dir, cuePos)
    if (!c || c.kind !== 'ball' || c.id !== b.id) continue
    const halfWidth = Math.min(0.22, Math.atan2(1.92 * R, dist))
    const severity: 'foul' | 'skull' = is8Ball && b.id === 8 ? 'skull' : 'foul'
    out.push({ angle: Math.atan2(dir.y, dir.x), halfWidth, severity })
  }
  return out
}

/**
 * Stateful magnetic detent & foul-resistance controller for aiming:
 * - Snaps cleanly onto direct pocket lines (SnapTarget) AND onto any physics-verified hit (verdict === 'good',
 *   including bank/combo/cut shots), holding rock-solid against jitter until the user pushes past the break-free threshold.
 * - Releases smoothly without immediately re-grabbing the same detent so sweeping to the next ball feels effortless.
 * - Creates a tactile barrier & heavy resistance when pushing into fouls/errors (scratch, wrong ball, illegal 8-ball),
 *   while letting the player glide freely back out of any hazard.
 */
export class MagneticSnap {
  private locked: SnapTarget | null = null
  private verdictLock: { angle: number; dir: Vec2 } | null = null
  private escape = 0
  private releasedTarget: SnapTarget | null = null
  private releasedAngle: number | null = null
  private prevVerdict: ShotVerdict = 'neutral'
  private barrier = 0
  private barrierHazard: HazardZone | null = null

  get snapped(): boolean {
    return this.locked !== null || this.verdictLock !== null
  }

  reset(): void {
    this.locked = null
    this.verdictLock = null
    this.escape = 0
    this.releasedTarget = null
    this.releasedAngle = null
    this.prevVerdict = 'neutral'
    this.barrier = 0
    this.barrierHazard = null
  }

  turn(
    curDir: Vec2,
    rawAngle: number,
    fine: boolean,
    targets: readonly SnapTarget[],
    hazards: readonly HazardZone[] = [],
    curVerdict: ShotVerdict = 'neutral',
    exitScale = 1,
  ): Vec2 {
    const step = fine ? rawAngle * FINE_FACTOR : rawAngle
    const curAngle = Math.atan2(curDir.y, curDir.x)
    const snapExit = SNAP_EXIT * exitScale
    const verdictExit = VERDICT_EXIT * exitScale

    // Fine aim always gives unobstructed manual micro-control
    if (fine) {
      this.reset()
      this.prevVerdict = curVerdict
      const a = curAngle + step
      return { x: Math.cos(a), y: Math.sin(a) }
    }

    // Clear release cooldown once the cue has moved cleanly away from the released detent
    if (this.releasedTarget && Math.abs(wrapAngle(curAngle - this.releasedTarget.angle)) > SNAP_ATTRACT) {
      this.releasedTarget = null
    }
    if (this.releasedAngle !== null && (curVerdict !== 'good' || Math.abs(wrapAngle(curAngle - this.releasedAngle)) > RELEASE_CLEAR)) {
      this.releasedAngle = null
    }

    // 1a. Currently locked onto a geometric pocket target
    if (this.locked) {
      this.barrier = 0
      this.barrierHazard = null
      this.escape += step
      if (Math.abs(this.escape) < snapExit) {
        this.prevVerdict = curVerdict
        return this.locked.dir
      }
      // Clean break-free: nudge smoothly out without snapping right back into the same target
      const outDir = Math.sign(this.escape) || 1
      const a = this.locked.angle + outDir * (SNAP_ENTER + 0.012) + (this.escape - outDir * snapExit)
      this.releasedTarget = this.locked
      this.releasedAngle = this.locked.angle
      this.locked = null
      this.escape = 0
      this.prevVerdict = curVerdict
      return { x: Math.cos(a), y: Math.sin(a) }
    }

    // 1b. Currently locked onto a physics-verified hit (bank/combo/cut shot where verdict === 'good')
    if (this.verdictLock) {
      if (curVerdict !== 'good') {
        this.verdictLock = null
        this.escape = 0
      } else {
        this.barrier = 0
        this.barrierHazard = null
        this.escape += step
        if (Math.abs(this.escape) < verdictExit) {
          this.prevVerdict = curVerdict
          return this.verdictLock.dir
        }
        // Clean break-free from the hit detent
        const outDir = Math.sign(this.escape) || 1
        const a = this.verdictLock.angle + outDir * 0.018 + (this.escape - outDir * verdictExit)
        this.releasedAngle = this.verdictLock.angle
        this.verdictLock = null
        this.escape = 0
        this.prevVerdict = curVerdict
        return { x: Math.cos(a), y: Math.sin(a) }
      }
    }

    // 1c. Just entered a physics-verified hit ('good') -> snap cleanly into detent!
    if (curVerdict === 'good' && this.prevVerdict !== 'good' && this.releasedAngle === null) {
      this.verdictLock = { angle: curAngle, dir: { x: curDir.x, y: curDir.y } }
      this.escape = step
      this.barrier = 0
      this.barrierHazard = null
      this.prevVerdict = curVerdict
      if (Math.abs(this.escape) < verdictExit) return this.verdictLock.dir
      // Very fast swipe in a single frame: still let it break free cleanly
      const outDir = Math.sign(this.escape) || 1
      const a = curAngle + outDir * 0.018 + (this.escape - outDir * verdictExit)
      this.releasedAngle = curAngle
      this.verdictLock = null
      this.escape = 0
      return { x: Math.cos(a), y: Math.sin(a) }
    }

    // 2. Check if pushing into or deeper inside a geometric hazard zone (foul / skull resistance)
    const curHazard = this.findHazard(curAngle, hazards)
    const rawNext = curAngle + step
    const nextHazard = this.findHazard(rawNext, hazards)

    if (!curHazard && nextHazard) {
      const limit = nextHazard.severity === 'skull' ? SKULL_BARRIER : FOUL_BARRIER
      if (this.barrierHazard !== nextHazard) {
        this.barrierHazard = nextHazard
        this.barrier = 0
      }
      const towardHazard = wrapAngle(nextHazard.angle - curAngle)
      if (step * towardHazard < 0) {
        this.barrier = 0
        this.barrierHazard = null
      } else {
        this.barrier += step
        if (Math.abs(this.barrier) < limit) {
          this.prevVerdict = curVerdict
          return curDir
        }
        const damp = nextHazard.severity === 'skull' ? 0.15 : 0.25
        this.barrier = 0
        this.barrierHazard = null
        this.prevVerdict = curVerdict
        const a = curAngle + step * damp
        return { x: Math.cos(a), y: Math.sin(a) }
      }
    } else {
      this.barrier = 0
      this.barrierHazard = null
    }

    // 3. Apply directional resistance while inside a geometric hazard or physics-detected foul/skull
    let effStep = step
    if (curHazard) {
      const toCenter = wrapAngle(curHazard.angle - curAngle)
      if (step * toCenter > 0) {
        effStep = step * (curHazard.severity === 'skull' ? 0.14 : 0.24)
      }
    } else if (curVerdict === 'skull') {
      effStep = step * 0.28
    } else if (curVerdict === 'foul') {
      effStep = step * 0.42
    }

    let nextAngle = curAngle + effStep

    // 4. Strong magnetic attraction & lock-in onto valid direct pocket targets
    if (targets.length > 0) {
      // Catch targets swept across in a single event (e.g. mouse drag) so fast movement never tunnels past a pocket line
      if (Math.abs(effStep) > 1e-6) {
        let crossed: SnapTarget | null = null
        let crossedDist = Infinity
        const dirSign = Math.sign(effStep)
        const sweep = Math.abs(effStep)
        for (const t of targets) {
          if (t === this.releasedTarget) continue
          const toT = wrapAngle(t.angle - curAngle)
          if (toT * dirSign > 0 && Math.abs(toT) <= sweep && Math.abs(toT) < crossedDist) {
            crossedDist = Math.abs(toT)
            crossed = t
          }
        }
        if (crossed) {
          this.locked = crossed
          this.escape = 0
          this.prevVerdict = curVerdict
          return crossed.dir
        }
      }

      let best: SnapTarget | null = null
      let bestDiff = SNAP_ATTRACT
      for (const t of targets) {
        if (t === this.releasedTarget) continue
        const diff = Math.abs(wrapAngle(nextAngle - t.angle))
        if (diff < bestDiff) {
          bestDiff = diff
          best = t
        }
      }
      if (best) {
        if (bestDiff < SNAP_ENTER) {
          this.locked = best
          this.escape = 0
          this.prevVerdict = curVerdict
          return best.dir
        }
        const toTarget = wrapAngle(best.angle - nextAngle)
        if (effStep * toTarget > 0) {
          const proximity = 1 - (bestDiff - SNAP_ENTER) / (SNAP_ATTRACT - SNAP_ENTER)
          const pull = Math.min(Math.abs(toTarget), Math.abs(effStep) * (0.5 + 0.9 * proximity))
          nextAngle += Math.sign(toTarget) * pull
          if (Math.abs(wrapAngle(nextAngle - best.angle)) < SNAP_ENTER) {
            this.locked = best
            this.escape = 0
            this.prevVerdict = curVerdict
            return best.dir
          }
        }
      }
    }

    this.prevVerdict = curVerdict
    return { x: Math.cos(nextAngle), y: Math.sin(nextAngle) }
  }

  private findHazard(angle: number, hazards: readonly HazardZone[]): HazardZone | null {
    let found: HazardZone | null = null
    for (const h of hazards) {
      if (Math.abs(wrapAngle(angle - h.angle)) <= h.halfWidth) {
        if (!found || h.severity === 'skull') found = h
      }
    }
    return found
  }
}
