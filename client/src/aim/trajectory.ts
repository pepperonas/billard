import type { Game } from '../../../shared/game/index.ts'
import { copyWorld, judgeStroke } from '../../../shared/game/index.ts'
import { simulate, strikeCue, type Ball, type Shot, type SimEvent, type Table, type Vec2, type World } from '../../../shared/sim/index.ts'

export type ShotVerdict = 'good' | 'foul' | 'skull' | 'neutral'

export type BallTrack = {
  id: number
  cue: boolean
  points: Vec2[]
  potted: boolean
  /** 0–100 confidence that this object ball drops even with slight aim/power jitter. */
  safety?: number
  /** Speed (m/s) at which a potted ball reached the pocket. */
  potSpeed?: number
}

/** What the shooter announced: the called pocket (8-ball), the nominated colour (snooker). */
export type Said = { call: number | null; nominate: number | null }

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

/** Where every ball that drops falls (id → pocket) when `shot` is played. */
function pottedMapOf(world: World, table: Table, cuePos: Vec2, shot: Shot): Map<number, number | undefined> {
  const w = cloneWorld(world, table, cuePos)
  strikeCue(w, shot)
  const { events } = simulate(w, undefined, 16, MAX_PREVIEW_TIME)
  const out = new Map<number, number | undefined>()
  for (const e of events) if (e.type === 'pocket' && !out.has(e.a)) out.set(e.a, e.pocket)
  return out
}

/**
 * What the stroke would be worth. In a game the rules themselves judge it (`judgeStroke`, the same code `play` runs), so
 * the preview knows every foul they know: `skull` = the frame is lost with this 8-ball stroke, `foul` = any foul,
 * `good` = something drops and the shooter stays on. In training only a lost ball is a foul and any pot is good.
 */
function assessVerdict(events: SimEvent[], before: World, after: World, game: Game | undefined, training: boolean, said: Said): ShotVerdict {
  const potted = events.some((e) => e.type === 'pocket' && e.a !== 0)
  if (training || !game || game.rules.phase === 'over' || game.rules.phase === 'decision') {
    const lost = events.some((e) => e.type === 'offTable' || (e.type === 'pocket' && e.a === 0))
    return lost ? 'foul' : potted ? 'good' : 'neutral'
  }
  const me = game.rules.turn
  const v = judgeStroke(game.rules, events, before, after, { call: said.call ?? undefined, nominate: said.nominate ?? undefined })
  if (v.state.kind === '8ball' && v.state.phase === 'over') return v.state.winner === me ? 'good' : 'skull'
  if (v.foul !== null) return 'foul'
  return potted && (v.continues || v.state.phase === 'over' || v.state.turn === me) ? 'good' : 'neutral'
}

/**
 * Fast single-run physics verdict without polyline sampling or safety perturbations.
 * Used to verify real potting angles for the magnetic aim (including throw, spin, squirt, and jaws).
 */
export function quickVerdict(
  world: World,
  table: Table,
  cuePos: Vec2,
  shot: Shot,
  game?: Game,
  training = false,
  calledPocket: number | null = null,
  nominated: number | null = null,
): ShotVerdict {
  const simWorld = cloneWorld(world, table, cuePos)
  const before = copyWorld(simWorld)
  strikeCue(simWorld, shot)
  const { events } = simulate(simWorld, undefined, 16, MAX_PREVIEW_TIME)
  return assessVerdict(events, before, simWorld, game, training, { call: calledPocket, nominate: nominated })
}

/** Largest distance (m) a dropped sample may lie off the drawn line. */
const SIMPLIFY_EPS = 0.0008
/** Longest run of samples one drawn segment may replace (keeps the check cheap). */
const SIMPLIFY_RUN = 80

/** Drops the samples a straight line covers, so a long roll fits the guide's fixed line buffer. Ends stay. */
export function simplifyPath(pts: readonly Vec2[]): Vec2[] {
  if (pts.length < 3) return [...pts]
  const out: Vec2[] = [pts[0]!]
  let a = 0
  for (let i = 2; i < pts.length; i++) {
    const p = pts[a]!
    const q = pts[i]!
    const dx = q.x - p.x
    const dy = q.y - p.y
    const len2 = dx * dx + dy * dy
    let ok = i - a <= SIMPLIFY_RUN && len2 > 0
    for (let k = a + 1; ok && k < i; k++) {
      const mx = pts[k]!.x - p.x
      const my = pts[k]!.y - p.y
      const along = mx * dx + my * dy
      const off = mx * dy - my * dx
      // off the line, or beyond its ends (a ball that came straight back)
      if (along < 0 || along > len2 || off * off > SIMPLIFY_EPS * SIMPLIFY_EPS * len2) ok = false
    }
    if (!ok) {
      a = i - 1
      out.push(pts[a]!)
    }
  }
  out.push(pts[pts.length - 1]!)
  return out
}

/**
 * How surely each potted ball drops (0–100), from four small variations of the stroke (±6 % power, ±0.35° aim). Yields
 * after every simulation, so a caller can put something more urgent in between. The result is `data` with the scores.
 */
export function* safetySteps(
  data: TrajectoryData,
  world: World,
  table: Table,
  cuePos: Vec2,
  shot: Shot,
  calledPocket: number | null = null,
): Generator<void, TrajectoryData> {
  const ids = data.tracks.filter((t) => t.potted && !t.cue)
  if (ids.length === 0) return data
  const variants: Shot[] = [
    { ...shot, power: Math.max(0.1, shot.power * (1 - PERTURB_POWER)) },
    { ...shot, power: Math.min(8, shot.power * (1 + PERTURB_POWER)) },
    { ...shot, dir: rotateDir(shot.dir, -PERTURB_ANGLE) },
    { ...shot, dir: rotateDir(shot.dir, PERTURB_ANGLE) },
  ]
  const runs: Map<number, number | undefined>[] = []
  for (const v of variants) {
    runs.push(pottedMapOf(world, table, cuePos, v))
    yield
  }
  const tracks = data.tracks.map((t) => {
    if (!t.potted || t.cue) return t
    const hits = runs.filter((r) => r.has(t.id) && !(t.id === 8 && calledPocket !== null && r.get(8) !== calledPocket)).length
    const speedScore = Math.min(1, (t.potSpeed ?? 0) / 0.5) * 20
    return { ...t, safety: Math.round(Math.max(5, Math.min(100, hits * 20 + speedScore))) }
  })
  return { ...data, tracks }
}

/**
 * Simulates the current shot on a cloned world and returns the full polyline path of every ball that moves
 * (cue ball and struck object balls, including spin, cushion bounces, pocketed flags and verdict). One simulation; the
 * safety scores are `safetySteps`.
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
  nominated: number | null = null,
): TrajectoryData {
  const simWorld = cloneWorld(world, table, cuePos)
  const before = copyWorld(simWorld)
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
      points: simplifyPath(list),
      potted: isPotted,
      ...(isPotted && id !== 0 ? { potSpeed: potSpeed.get(id) ?? 0 } : {}),
    })
  }
  const verdict = assessVerdict(events, before, simWorld, game, training, { call: calledPocket, nominate: nominated })
  return { tracks, powerPct, snapped, verdict }
}
