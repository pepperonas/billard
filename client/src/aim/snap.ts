import { bankPoint, pocketAim, rails } from '../../../shared/ai/geometry.ts'
import { ballsOn } from '../../../shared/ai/candidates.ts'
import { minElevation, type Game } from '../../../shared/game/index.ts'
import type { Shot, Table, Vec2 } from '../../../shared/sim/index.ts'
import { firstContact } from './predict.ts'
import { quickVerdict, type ShotVerdict } from './trajectory.ts'

/** What is known about the current aim: `unknown` while its simulation is still running. */
export type AimVerdict = ShotVerdict | 'unknown'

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

/** Magnetic pull-in zone (±7.7°), lock-in (±3.3°), and hold before clean release (±5.3°). */
export const SNAP_ATTRACT = 0.135
export const SNAP_ENTER = 0.058
export const SNAP_EXIT = 0.092

/** Detent hold for any physics-verified hit (bank/combo/cut shot, ±4.3°) and free-move margin after release. */
export const VERDICT_EXIT = 0.075
const RELEASE_CLEAR = 0.045
/** Two targets closer than this (rad) are the same line. */
const SAME_TARGET = 0.003

/** Tactile resistance barrier when pushing into a foul (~2.75°) or illegal 8-ball skull (~4.3°). */
export const FOUL_BARRIER = 0.048
export const SKULL_BARRIER = 0.075

function wrapAngle(a: number): number {
  let d = a
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

const dirFromAngle = (a: number): Vec2 => ({ x: Math.cos(a), y: Math.sin(a) })

/**
 * Ball IDs the active player is allowed to hit first (all object balls in training). A nominated snooker colour is the
 * only colour on; on a free ball it counts beside the ball that is on anyway.
 */
export function legalTargetIds(game: Game, training: boolean, nominated: number | null = null): Set<number> {
  if (training) return new Set(game.world.balls.filter((b) => b.id !== 0 && !b.potted).map((b) => b.id))
  const on = ballsOn(game)
  const r = game.rules
  if (r.kind !== 'snooker' || nominated === null) return new Set(on)
  if (r.freeBall) return new Set(on.filter((id) => id === nominated || id === r.on || (r.on === 'red' && id <= 15)))
  return new Set(r.on === 'colour' ? on.filter((id) => id === nominated) : on)
}

type RawCandidate = {
  angle: number
  dir: Vec2
  ballId: number
  ease: number
  sinCut: number
}

/** The stroke the targets are verified for: power, spin and the wished elevation (the cue is lifted where it must be). */
export type ShotBase = Omit<Shot, 'dir'>

/** At most this many candidates are verified by simulation, the easiest first. */
const MAX_VERIFIED = 9
/** The potting window moves by this much (rad per unit of side spin) against the spin: squirt less swerve, measured. */
const SPIN_SHIFT = -0.03
/** Offsets (rad) tried round the expected angle: the window is only a few milliradians wide. */
const PROBES = [0, 0.0025, -0.0025, 0.005, -0.005, 0.008, -0.008, 0.012, -0.012, 0.017, -0.017]
/** Step (rad) of the search for the window's edges, and how many steps it goes to each side. */
const EDGE_STEP = 0.002
const EDGE_STEPS = 3

/**
 * Computes clear ghost-ball pocket aim angles for every legal target ball and pocket:
 * cue ball has unobstructed line of sight to the ghost ball, cut angle < ~82°, and the
 * object ball has a clear path to the pocket mouth (`pocketAim`).
 *
 * With `shotBase` the easiest candidates (plus unobstructed one-cushion banks) are played through the simulation: only
 * angles that really pot are returned, centred in their potting window. That takes many simulations — the page runs it
 * as `snapTargetSteps` in the preview worker.
 */
export function computeSnapTargets(
  game: Game,
  table: Table,
  cuePos: Vec2,
  training: boolean,
  calledPocket: number | null = null,
  shotBase?: ShotBase,
  nominated: number | null = null,
): SnapTarget[] {
  const steps = snapTargetSteps(game, table, cuePos, training, calledPocket, shotBase, nominated)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/** `computeSnapTargets` in steps: yields after every simulation. */
export function* snapTargetSteps(
  game: Game,
  table: Table,
  cuePos: Vec2,
  training: boolean,
  calledPocket: number | null = null,
  shotBase?: ShotBase,
  nominated: number | null = null,
): Generator<void, SnapTarget[]> {
  const legal = legalTargetIds(game, training, nominated)
  const balls = game.world.balls.map((b) => (b.id === 0 ? { ...b, p: { x: cuePos.x, y: cuePos.y }, potted: false } : b))
  const R = table.R
  const cands: RawCandidate[] = []
  const tableRails = shotBase ? rails(table) : []

  for (const b of balls) {
    if (!legal.has(b.id) || b.potted) continue
    const others = balls.filter((o) => o.id !== 0 && o.id !== b.id && !o.potted)
    for (let pkIdx = 0; pkIdx < table.pockets.length; pkIdx++) {
      // When the 8-ball is on in 8-ball match play, only snap onto the called pocket
      if (!training && game.rules.kind === '8ball' && b.id === 8 && calledPocket !== null && pkIdx !== calledPocket) continue
      const pk = table.pockets[pkIdx]!
      const aim = pocketAim(table, pk)
      const px = aim.x - b.p.x
      const py = aim.y - b.p.y
      const pDist = Math.hypot(px, py)
      if (pDist < R * 0.5) continue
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
      const cutDot = dir.x * ux + dir.y * uy
      // cut angle check (dot > 0.14 => < ~82°)
      if (cutDot >= 0.14) {
        // cue ball must hit this object ball first
        const c1 = firstContact({ balls }, table, 0, dir, cuePos)
        if (c1 && c1.kind === 'ball' && c1.id === b.id) {
          // object ball path to pocket mouth must not be blocked by another ball or jaw/rail
          const c2 = firstContact({ balls: [b, ...others] }, table, b.id, { x: ux, y: uy }, b.p)
          const ballBlocked = c2 && c2.kind === 'ball' && c2.t < pDist - R
          const jawBlocked = c2 && c2.kind === 'cushion' && c2.t < pDist - pk.r * 1.15
          if (!ballBlocked && !jawBlocked) {
            const ease = cutDot / (1 + (gDist + pDist) / 1.5)
            const sinCut = ux * dir.y - uy * dir.x
            cands.push({ angle: Math.atan2(dir.y, dir.x), dir, ballId: b.id, ease, sinCut })
          }
        }
      }

      // Unobstructed 1-cushion bank candidates (only when physics verification is active)
      if (shotBase) {
        for (const r of tableRails) {
          const q = bankPoint(table, b.p, aim, r)
          if (!q) continue
          const bx = q.x - b.p.x
          const by = q.y - b.p.y
          const bDist = Math.hypot(bx, by)
          if (bDist < R) continue
          const bux = bx / bDist
          const buy = by / bDist
          const bgx = b.p.x - bux * 2 * R
          const bgy = b.p.y - buy * 2 * R
          const bdx = bgx - cuePos.x
          const bdy = bgy - cuePos.y
          const bgDist = Math.hypot(bdx, bdy)
          if (bgDist < 1e-4) continue
          const bdir = { x: bdx / bgDist, y: bdy / bgDist }
          const bCut = bdir.x * bux + bdir.y * buy
          if (bCut < 0.22) continue
          const bc1 = firstContact({ balls }, table, 0, bdir, cuePos)
          if (!bc1 || bc1.kind !== 'ball' || bc1.id !== b.id) continue
          const bc2 = firstContact({ balls: [b, ...others] }, table, b.id, { x: bux, y: buy }, b.p)
          if (bc2 && bc2.kind === 'ball' && bc2.t < bDist) continue
          const q2x = aim.x - q.x
          const q2y = aim.y - q.y
          const q2Dist = Math.hypot(q2x, q2y)
          if (q2Dist < R) continue
          const bc3 = firstContact({ balls: [b, ...others] }, table, b.id, { x: q2x / q2Dist, y: q2y / q2Dist }, q)
          if (bc3 && bc3.kind === 'ball' && bc3.t < q2Dist - R) continue
          const ease = (bCut / (1 + (bgDist + bDist + q2Dist) / 1.5)) * 0.45
          const sinCut = bux * bdir.y - buy * bdir.x
          cands.push({ angle: Math.atan2(bdir.y, bdir.x), dir: bdir, ballId: b.id, ease, sinCut })
        }
      }
    }
  }

  if (!shotBase) {
    return cands.map(({ angle, dir, ballId }) => ({ angle, dir, ballId }))
  }

  cands.sort((a, b) => b.ease - a.ease)
  const top = cands.slice(0, MAX_VERIFIED)
  const verified: SnapTarget[] = []
  const aimed = { ...game.world, balls }
  const pots = (a: number): boolean => {
    const dir = dirFromAngle(a)
    // the elevation the stroke is really played with in this direction
    const elev = Math.max(shotBase.elev, minElevation(aimed, 0, dir, undefined, { a: shotBase.a, b: shotBase.b }))
    if (!Number.isFinite(elev)) return false
    return quickVerdict(game.world, table, cuePos, { ...shotBase, elev, dir }, game, training, calledPocket, nominated) === 'good'
  }

  for (const c of top) {
    const from = c.angle + shotBase.a * SPIN_SHIFT
    if (verified.some((v) => Math.abs(wrapAngle(v.angle - from)) < 0.004)) continue
    let hit: number | null = null
    for (const o of PROBES) {
      const ok = pots(from + o)
      yield
      if (ok) {
        hit = from + o
        break
      }
    }
    if (hit === null) continue
    // the middle of the window, so a little less or more power still pots
    const edge = [0, 0]
    for (const side of [0, 1] as const) {
      for (let k = 1; k <= EDGE_STEPS; k++) {
        const ok = pots(hit + (side === 0 ? -k : k) * EDGE_STEP)
        yield
        if (!ok) break
        edge[side] = k
      }
    }
    let angle = hit
    const mid = hit + ((edge[1]! - edge[0]!) / 2) * EDGE_STEP
    if (mid !== hit) {
      if (pots(mid)) angle = mid
      yield
    }
    if (verified.some((v) => Math.abs(wrapAngle(v.angle - angle)) < 0.004)) continue
    verified.push({ angle, dir: dirFromAngle(angle), ballId: c.ballId })
  }
  return verified
}

/**
 * Computes angular hazard zones that cause fouls/errors:
 * - Direct unobstructed cue-ball scratch lines into pockets ('foul')
 * - Unobstructed first-contact arcs onto illegal balls ('foul', or 'skull' for an illegal 8-ball).
 */
export function computeHazardZones(game: Game, table: Table, cuePos: Vec2, training: boolean, nominated: number | null = null): HazardZone[] {
  const legal = legalTargetIds(game, training, nominated)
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
  private prevVerdict: AimVerdict = 'neutral'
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
    curVerdict: AimVerdict = 'neutral',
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
    if (this.releasedAngle !== null && ((curVerdict !== 'good' && curVerdict !== 'unknown') || Math.abs(wrapAngle(curAngle - this.releasedAngle)) > RELEASE_CLEAR)) {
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
      return this.catchBetween(this.releasedTarget, a, outDir, targets) ?? { x: Math.cos(a), y: Math.sin(a) }
    }

    // 1b. Currently locked onto a physics-verified hit (bank/combo/cut shot where verdict === 'good')
    if (this.verdictLock) {
      if (curVerdict !== 'good' && curVerdict !== 'unknown') {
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
          if (this.isReleased(t)) continue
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
        if (this.isReleased(t)) continue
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
          const pull = Math.min(Math.abs(toTarget), Math.abs(effStep) * (0.65 + 0.95 * proximity))
          nextAngle += Math.sign(toTarget) * pull
          if (Math.abs(wrapAngle(nextAngle - best.angle)) < SNAP_ENTER) {
            this.locked = best
            this.escape = 0
            this.prevVerdict = 'good'
            return best.dir
          }
        }
      }
    }

    this.prevVerdict = curVerdict
    return { x: Math.cos(nextAngle), y: Math.sin(nextAngle) }
  }

  /** The release jumps clear of the old target: a neighbour it would jump over catches the cue instead. */
  private catchBetween(from: SnapTarget, to: number, outDir: number, targets: readonly SnapTarget[]): Vec2 | null {
    const reach = Math.abs(wrapAngle(to - from.angle))
    let next: SnapTarget | null = null
    let nearest = reach
    for (const t of targets) {
      const d = wrapAngle(t.angle - from.angle) * outDir
      if (t === from || d <= SAME_TARGET || d > nearest) continue
      nearest = d
      next = t
    }
    if (!next) return null
    this.locked = next
    this.releasedAngle = null
    return next.dir
  }

  /** The target just left; compared by angle, because the list is renewed while the player aims. */
  private isReleased(t: SnapTarget): boolean {
    return this.releasedTarget !== null && Math.abs(wrapAngle(t.angle - this.releasedTarget.angle)) <= SAME_TARGET
  }

  /** A pot found at `angle` (its simulation answered a moment late) may still pull the cue in. */
  canGrab(angle: number): boolean {
    if (this.snapped || this.prevVerdict === 'good') return false
    if (this.releasedTarget && Math.abs(wrapAngle(angle - this.releasedTarget.angle)) < SNAP_ENTER) return false
    return this.releasedAngle === null || Math.abs(wrapAngle(angle - this.releasedAngle)) > RELEASE_CLEAR
  }

  /** The held line does not pot with the stroke as it is now (power or spin changed): let go where the cue points. */
  drop(): void {
    if (this.locked) this.releasedTarget = this.locked
    this.locked = null
    this.verdictLock = null
    this.escape = 0
    this.prevVerdict = 'neutral'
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
