import type { Game } from '../../../shared/game/index.ts'
import { simulate, strikeCue, type Ball, type Shot, type SimEvent, type Table, type Vec2, type World } from '../../../shared/sim/index.ts'
import { legalTargetIds } from './snap.ts'

export type ShotVerdict = 'good' | 'foul' | 'skull' | 'neutral'

export type BallTrack = {
  id: number
  cue: boolean
  points: Vec2[]
  potted: boolean
  /** 0–100 confidence that this object ball drops even with slight aim/power jitter. */
  safety?: number
}

export type TrajectoryData = {
  tracks: BallTrack[]
  /** Stroke power percentage (0–100) this preview was simulated at. */
  powerPct: number
  /** True when the magnetic aim detent is currently locked onto a pocket line. */
  snapped?: boolean
  /** Live outcome assessment of the simulated stroke. */
  verdict: ShotVerdict
}

/** Minimum movement (m) between sampled points along a ball's path to keep polylines smooth yet compact. */
const STEP_DIST2 = 0.014 * 0.014
/** A ball that moved less than this (m) from its start is treated as undisturbed. */
const MOVE_EPS2 = 0.002 * 0.002
const MAX_PREVIEW_TIME = 15
const PERTURB_ANGLE = 0.0061 // ~0.35°
const PERTURB_POWER = 0.06 // ±6%

function cloneWorld(world: World, table: Table, cuePos: Vec2): World {
  const balls: Ball[] = world.balls.map((b) =>
    b.id === 0
      ? { ...b, p: { x: cuePos.x, y: cuePos.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false, pocket: undefined }
      : { ...b, p: { x: b.p.x, y: b.p.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0 },
  )
  return { ...world, table, balls }
}

function rotateDir(dir: Vec2, rad: number): Vec2 {
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return { x: dir.x * c - dir.y * s, y: dir.x * s + dir.y * c }
}

function pottedMapOf(world: World, table: Table, cuePos: Vec2, shot: Shot): Map<number, number | undefined> {
  const w = cloneWorld(world, table, cuePos)
  strikeCue(w, shot)
  const { events } = simulate(w, undefined, 16, 12)
  const out = new Map<number, number | undefined>()
  for (const e of events) if (e.type === 'pocket' && !out.has(e.a)) out.set(e.a, e.pocket)
  return out
}

function assessVerdict(events: readonly SimEvent[], potted: ReadonlySet<number>, game: Game | undefined, training: boolean, calledPocket: number | null): ShotVerdict {
  const scratch = potted.has(0)
  const offTable = events.some((e) => e.type === 'offTable')
  const firstBallEv = events.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0))
  const firstHit = firstBallEv ? (firstBallEv.a === 0 ? firstBallEv.b! : firstBallEv.a) : null
  const legal = game ? legalTargetIds(game, training) : null
  const wrongFirst = !training && legal !== null && firstHit !== null && !legal.has(firstHit)
  const noHit = firstHit === null

  // 8-ball potted illegally (or into a non-called pocket) -> skull (instant loss)
  if (potted.has(8) && game?.rules.kind === '8ball') {
    const eightLegal = legal?.has(8) ?? false
    if (!eightLegal || scratch || wrongFirst || offTable) return 'skull'
    if (!training) {
      const eightEv = events.find((e) => e.type === 'pocket' && e.a === 8)
      if (calledPocket === null || eightEv?.pocket !== calledPocket) return 'skull'
    }
    return 'good'
  }

  // any foul -> red cross
  if (scratch || offTable || (!training && (noHit || wrongFirst))) return 'foul'
  if (!training && game?.rules.kind === '8ball' && game.rules.phase !== 'break' && potted.size === 0 && firstBallEv) {
    const cushionAfter = events.some((e) => e.t >= firstBallEv.t && e.type === 'cushion')
    if (!cushionAfter) return 'foul'
  }

  // legal shot potting at least one legal target ball -> green arrow
  const pottedObjects = [...potted].filter((id) => id !== 0)
  if (pottedObjects.length > 0) {
    if (training || !legal || pottedObjects.some((id) => legal.has(id))) return 'good'
  }
  return 'neutral'
}

/**
 * Simulates the current shot on a cloned world and returns the full polyline path of every ball that moves
 * (cue ball and struck object balls, including spin, cushion bounces, pocketed flags, safety score and verdict).
 */
export function computeTrajectory(
  world: World,
  table: Table,
  cuePos: Vec2,
  shot: Shot,
  powerPct = 55,
  snapped = false,
  game?: Game,
  training = false,
  calledPocket: number | null = null,
): TrajectoryData {
  const simWorld = cloneWorld(world, table, cuePos)
  const start = new Map<number, Vec2>()
  const pts = new Map<number, Vec2[]>()
  const potted = new Set<number>()
  for (const b of simWorld.balls) {
    if (b.potted) continue
    const p0 = { x: b.p.x, y: b.p.y }
    start.set(b.id, p0)
    pts.set(b.id, [p0])
  }

  strikeCue(simWorld, shot)

  const { events } = simulate(
    simWorld,
    (_t, w) => {
      for (const b of w.balls) {
        const list = pts.get(b.id)
        if (!list) continue
        if (b.potted) {
          if (!potted.has(b.id)) {
            potted.add(b.id)
            const last = list[list.length - 1]!
            const dx = b.p.x - last.x
            const dy = b.p.y - last.y
            if (dx * dx + dy * dy > 1e-6) list.push({ x: b.p.x, y: b.p.y })
          }
          continue
        }
        const last = list[list.length - 1]!
        const dx = b.p.x - last.x
        const dy = b.p.y - last.y
        if (dx * dx + dy * dy >= STEP_DIST2) list.push({ x: b.p.x, y: b.p.y })
      }
    },
    8,
    MAX_PREVIEW_TIME,
  )

  for (const b of simWorld.balls) {
    const list = pts.get(b.id)
    if (!list || b.potted) continue
    const last = list[list.length - 1]!
    const dx = b.p.x - last.x
    const dy = b.p.y - last.y
    if (dx * dx + dy * dy > 1e-6) list.push({ x: b.p.x, y: b.p.y })
  }

  // pocket entry speed per potted ball
  const potSpeed = new Map<number, number>()
  for (const e of events) if (e.type === 'pocket' && !potSpeed.has(e.a)) potSpeed.set(e.a, e.speed)

  // if any object ball is potted, run 4 fast micro-perturbations (±6% power, ±0.35° aim) to measure shot safety
  const pottedObjects = [...potted].filter((id) => id !== 0)
  const safetyMap = new Map<number, number>()
  if (pottedObjects.length > 0) {
    const variants: Shot[] = [
      { ...shot, power: Math.max(0.1, shot.power * (1 - PERTURB_POWER)) },
      { ...shot, power: Math.min(8, shot.power * (1 + PERTURB_POWER)) },
      { ...shot, dir: rotateDir(shot.dir, -PERTURB_ANGLE) },
      { ...shot, dir: rotateDir(shot.dir, PERTURB_ANGLE) },
    ]
    const runs = variants.map((v) => pottedMapOf(world, table, cuePos, v))
    const checkCalledEight = !training && game?.rules.kind === '8ball' && calledPocket !== null
    for (const id of pottedObjects) {
      let hits = 0
      for (const r of runs) {
        if (!r.has(id)) continue
        if (id === 8 && checkCalledEight && r.get(8) !== calledPocket) continue
        hits++
      }
      const spd = potSpeed.get(id) ?? 0
      const speedScore = Math.min(1, spd / 0.5) * 20
      const pct = Math.round(Math.max(5, Math.min(100, hits * 20 + speedScore)))
      safetyMap.set(id, pct)
    }
  }

  const tracks: BallTrack[] = []
  for (const [id, list] of pts) {
    if (list.length < 2) continue
    const p0 = start.get(id)!
    const moved = list.some((p) => {
      const dx = p.x - p0.x
      const dy = p.y - p0.y
      return dx * dx + dy * dy >= MOVE_EPS2
    })
    if (!moved) continue
    const isPotted = potted.has(id)
    tracks.push({
      id,
      cue: id === 0,
      points: list,
      potted: isPotted,
      ...(isPotted && id !== 0 ? { safety: safetyMap.get(id) } : {}),
    })
  }
  const verdict = assessVerdict(events, potted, game, training, calledPocket)
  return { tracks, powerPct, snapped, verdict }
}
