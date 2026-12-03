import { simulate, strikeCue, type Ball, type Shot, type Table, type Vec2, type World } from '../../../shared/sim/index.ts'

export type BallTrack = {
  id: number
  cue: boolean
  points: Vec2[]
  potted: boolean
}

export type TrajectoryData = {
  tracks: BallTrack[]
}

/** Minimum movement (m) between sampled points along a ball's path to keep polylines smooth yet compact. */
const STEP_DIST2 = 0.014 * 0.014
/** A ball that moved less than this (m) from its start is treated as undisturbed. */
const MOVE_EPS2 = 0.002 * 0.002
const MAX_PREVIEW_TIME = 8

/**
 * Simulates the current shot on a cloned world and returns the full polyline path of every ball that moves
 * (cue ball and struck object balls, including spin, cushion bounces and whether each ball drops into a pocket).
 */
export function computeTrajectory(world: World, table: Table, cuePos: Vec2, shot: Shot): TrajectoryData {
  const balls: Ball[] = world.balls.map((b) =>
    b.id === 0
      ? { ...b, p: { x: cuePos.x, y: cuePos.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false, pocket: undefined }
      : { ...b, p: { x: b.p.x, y: b.p.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0 },
  )
  const simWorld: World = { ...world, table, balls }
  const start = new Map<number, Vec2>()
  const pts = new Map<number, Vec2[]>()
  const potted = new Set<number>()
  for (const b of balls) {
    if (b.potted) continue
    const p0 = { x: b.p.x, y: b.p.y }
    start.set(b.id, p0)
    pts.set(b.id, [p0])
  }

  strikeCue(simWorld, shot)

  simulate(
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
    tracks.push({ id, cue: id === 0, points: list, potted: potted.has(id) })
  }
  return { tracks }
}
