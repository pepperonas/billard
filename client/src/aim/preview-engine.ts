import type { Game } from '../../../shared/game/index.ts'
import type { Shot, Vec2 } from '../../../shared/sim/index.ts'
import { snapTargetSteps, type ShotBase, type SnapTarget } from './snap.ts'
import { computeTrajectory, safetySteps, type TrajectoryData } from './trajectory.ts'

/** The position a preview is made for: plain data, so it travels to a worker. */
export type PreviewPos = { game: Game; cue: Vec2; training: boolean; call: number | null; nominate: number | null }
export type ToPreview =
  | { id: number; kind: 'traj'; pos: PreviewPos; shot: Shot; powerPct: number; safety: boolean }
  | { id: number; kind: 'targets'; pos: PreviewPos; base: ShotBase }
/** A stroke's preview comes at once and, with `safety`, a second time with the scores. */
export type FromPreview = { id: number; kind: 'traj'; data: TrajectoryData } | { id: number; kind: 'targets'; targets: SnapTarget[] }

/**
 * The aim preview's work, cut into single simulations. Only the newest request of each kind counts. The most urgent goes
 * first: the stroke's path and verdict, then its safety scores, then the magnet's targets — so a target search of half a
 * second never holds up the line the player is looking at. `step()` does one piece and says whether more is left.
 */
export class PreviewEngine {
  private traj: Extract<ToPreview, { kind: 'traj' }> | null = null
  private safety: { id: number; it: Generator<void, TrajectoryData> } | null = null
  private targets: { id: number; it: Generator<void, SnapTarget[]> } | null = null

  constructor(private readonly emit: (m: FromPreview) => void) {}

  push(m: ToPreview): void {
    if (m.kind === 'traj') {
      this.traj = m
      this.safety = null
    } else {
      const { game, cue, training, call, nominate } = m.pos
      this.targets = { id: m.id, it: snapTargetSteps(game, game.world.table, cue, training, call, m.base, nominate) }
    }
  }

  step(): boolean {
    if (this.traj) {
      const m = this.traj
      this.traj = null
      const { game, cue, training, call, nominate } = m.pos
      const table = game.world.table
      const data = computeTrajectory(game.world, table, cue, m.shot, m.powerPct, false, game, training, call, nominate)
      if (m.safety && data.tracks.some((t) => t.potted && !t.cue)) this.safety = { id: m.id, it: safetySteps(data, game.world, table, cue, m.shot, training ? null : call) }
      this.emit({ id: m.id, kind: 'traj', data })
    } else if (this.safety) {
      const s = this.safety
      const r = s.it.next()
      if (r.done) {
        this.safety = null
        this.emit({ id: s.id, kind: 'traj', data: r.value })
      }
    } else if (this.targets) {
      const s = this.targets
      const r = s.it.next()
      if (r.done) {
        this.targets = null
        this.emit({ id: s.id, kind: 'targets', targets: r.value })
      }
    }
    return this.busy
  }

  get busy(): boolean {
    return this.traj !== null || this.safety !== null || this.targets !== null
  }

  /** Drops everything (a step threw, or nobody waits any more). */
  clear(): void {
    this.traj = this.safety = this.targets = null
  }
}

/** Runs `engine` piece by piece; `later` lets waiting messages (or a frame) in between two pieces. */
export function pump(engine: PreviewEngine, later: (f: () => void) => void): () => void {
  let going = false
  const run = () => {
    let more = false
    try {
      more = engine.step()
    } catch (e) {
      // a preview that cannot be simulated is no preview: the game goes on without it
      console.error('aim preview failed', e)
      engine.clear()
    }
    if (more) later(run)
    else going = false
  }
  return () => {
    if (going) return
    going = true
    later(run)
  }
}

/** Fingerprint of a position: another ball position, stroke number, call or nomination is another preview. */
export function positionKey(p: PreviewPos): string {
  let h = 0
  for (const b of p.game.world.balls) h = (Math.imul(h, 31) + (b.id === 0 ? 0 : b.potted ? 7 : Math.round(b.p.x * 1e5) * 65537 + Math.round(b.p.y * 1e5))) | 0
  return `${p.game.seed}:${p.game.shotNo}:${p.game.rules.turn}:${p.game.world.table.defects ? 1 : 0}:${h}:${p.call ?? 'n'}:${p.nominate ?? 'n'}:${p.cue.x.toFixed(5)}:${p.cue.y.toFixed(5)}`
}
