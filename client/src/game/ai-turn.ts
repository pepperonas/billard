import type { Game, PlayInput, Player } from '../../../shared/game/index.ts'
import type { EightOption, SnookerOption } from '../../../shared/game/index.ts'
import type { AiLevel, AiMove } from '../../../shared/ai/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { pullFor } from '../input/aim.ts'
import type { ShotPhase } from './controller.ts'

/** Seconds the cue eases from where it points to the computer's aim. */
export const AIM_TIME = 0.7
/** Seconds the cue is drawn back to the pull of the chosen power. */
export const PULL_TIME = 0.5
/** Seconds „Computer denkt …“ shows at least, even when the answer is there at once. */
export const MIN_THINK = 0.8

/** What the computer does next on the table; the session applies it through the same calls a person's input uses. */
export type AiAction =
  | { kind: 'place'; at: Vec2 }
  | { kind: 'call'; pocket: number }
  | { kind: 'nominate'; id: number }
  | { kind: 'aim'; dir: Vec2; a: number; b: number; elev: number; pull: number }
  | { kind: 'strike'; input: PlayInput }
  | { kind: 'decide'; option: EightOption | SnookerOption }

/** The aim on the table now (where the eased aim starts). */
export type AimNow = { dir: Vec2; a: number; b: number; elev: number }
export type AiContext = { game: Game; phase: ShotPhase; blocked: boolean; aim?: AimNow }
export type AiThinker = { think(game: Game, level: AiLevel, seed: number): Promise<AiMove | null>; cancel(): void }

/** Phases in which the player on turn acts (place, call, nominate, aim, decide). */
const ACTING: ReadonlySet<ShotPhase> = new Set(['aim', 'place', 'call', 'nominate', 'decide'])

type Aiming = { t: number; from: AimNow | null; to: AimNow; pull: number; full: boolean; input: PlayInput }
type State =
  | { s: 'idle' }
  | { s: 'thinking'; key: string; gen: number; t: number; move: AiMove | null | undefined }
  | { s: 'acting'; key: string; queue: AiAction[]; aiming: Aiming | null }
  | { s: 'done'; key: string }

const smooth = (k: number) => k * k * (3 - 2 * k)

/**
 * The computer's turn as a pure state machine (no DOM, no clock of its own: `update(dt)` once per frame). On its turn
 * it asks the runner for a move (seed = the game's seed), shows „thinking“ for at least `minThink`, then gives the
 * actions one per frame: place → call / nominate → the aim easing over AIM_TIME → the pull over PULL_TIME → strike
 * (or one decide). While `blocked` (a dialog, the pause menu, a replay) every timer stands still. A position that is
 * no longer the computer's (another phase, another stroke number, the other player) or a `reset` drops a pending
 * answer: each request carries a generation, a late answer of an older one is ignored.
 */
export class AiTurn {
  private state: State = { s: 'idle' }
  private gen = 0
  readonly player: Player
  readonly level: AiLevel
  private readonly runner: AiThinker
  private readonly minThink: number

  constructor(o: { player: Player; level: AiLevel; runner: AiThinker; minThink: number }) {
    this.player = o.player
    this.level = o.level
    this.runner = o.runner
    this.minThink = o.minThink
  }

  /** „Computer denkt …“: a request is out, or its answer waits for the minimum think time. */
  get thinking(): boolean {
    return this.state.s === 'thinking'
  }

  /** The computer is on turn in this position (the person's input on the table is locked). */
  owns(ctx: { game: Game; phase: ShotPhase }): boolean {
    return ACTING.has(ctx.phase) && ctx.game.rules.phase !== 'over' && ctx.game.rules.turn === this.player
  }

  /** Forgets the turn: a pending answer is dropped, the next update starts afresh. */
  reset(): void {
    this.drop()
  }

  private drop(): void {
    if (this.state.s === 'thinking' && this.state.move === undefined) this.runner.cancel()
    this.gen++
    this.state = { s: 'idle' }
  }

  update(dt: number, ctx: AiContext): AiAction | null {
    if (!this.owns(ctx)) {
      if (this.state.s !== 'idle') this.drop()
      return null
    }
    const key = `${ctx.game.shotNo}|${ctx.phase === 'decide' ? 'd' : 's'}|${ctx.game.rules.turn}`
    if (this.state.s !== 'idle' && this.state.key !== key) this.drop()
    if (this.state.s === 'idle') this.ask(ctx.game, key)
    if (ctx.blocked) return null
    const st = this.state
    if (st.s === 'thinking') {
      st.t += dt
      if (st.move === undefined || st.t < this.minThink - 1e-9) return null
      if (st.move === null) {
        this.state = { s: 'done', key } // dropped (cancelled): nothing until the position changes
        return null
      }
      this.state = { s: 'acting', key, ...plan(st.move) }
      return this.act(ctx, 0)
    }
    if (st.s === 'acting') return this.act(ctx, dt)
    return null
  }

  private ask(game: Game, key: string): void {
    const gen = ++this.gen
    this.state = { s: 'thinking', key, gen, t: 0, move: undefined }
    let p: Promise<AiMove | null>
    try {
      p = this.runner.think(game, this.level, game.seed)
    } catch (e) {
      p = Promise.reject(e)
    }
    // only the answer of the request now waited on lands: an older generation (reset, another position) is dropped
    const land = (m: AiMove | null) => {
      const now = this.state
      if (now.s === 'thinking' && now.gen === gen) now.move = m
    }
    p.then(land, (e) => {
      if (this.gen === gen) console.warn('the computer found no move', e)
      land(null)
    })
  }

  private act(ctx: AiContext, dt: number): AiAction | null {
    const st = this.state
    if (st.s !== 'acting') return null
    const next = st.queue.shift()
    if (next) {
      if (next.kind === 'decide' && !st.aiming && st.queue.length === 0) this.state = { s: 'done', key: st.key }
      return next
    }
    const a = st.aiming
    if (!a) {
      this.state = { s: 'done', key: st.key }
      return null
    }
    if (a.from === null) {
      // the first aim frame: the cue starts where it points now
      a.from = ctx.aim ? { dir: { ...ctx.aim.dir }, a: ctx.aim.a, b: ctx.aim.b, elev: ctx.aim.elev } : a.to
      a.t = 0
    } else a.t += dt
    if (a.t < AIM_TIME) return { kind: 'aim', ...blend(a.from, a.to, smooth(a.t / AIM_TIME)), pull: 0 }
    if (a.t < AIM_TIME + PULL_TIME) return { kind: 'aim', ...a.to, dir: { ...a.to.dir }, pull: a.pull * smooth((a.t - AIM_TIME) / PULL_TIME) }
    if (!a.full) {
      a.full = true
      return { kind: 'aim', ...a.to, dir: { ...a.to.dir }, pull: a.pull }
    }
    this.state = { s: 'done', key: st.key }
    return { kind: 'strike', input: a.input }
  }
}

/** The actions of a move: the instant ones in order, then the aim (a stroke) or nothing more (a decision). */
function plan(m: AiMove): { queue: AiAction[]; aiming: Aiming | null } {
  if (m.kind === 'decide') return { queue: [{ kind: 'decide', option: m.option }], aiming: null }
  const i = m.input
  const queue: AiAction[] = []
  if (i.place) queue.push({ kind: 'place', at: { x: i.place.x, y: i.place.y } })
  if (i.call !== undefined) queue.push({ kind: 'call', pocket: i.call })
  if (i.nominate !== undefined) queue.push({ kind: 'nominate', id: i.nominate })
  const s = i.shot
  const l = Math.hypot(s.dir.x, s.dir.y) || 1
  const to: AimNow = { dir: { x: s.dir.x / l, y: s.dir.y / l }, a: s.a, b: s.b, elev: s.elev }
  return { queue, aiming: { t: 0, from: null, to, pull: pullFor(s.power), full: false, input: i } }
}

/** The aim a share `k` of the way from `p` to `q`: the direction turns the short way round. */
function blend(p: AimNow, q: AimNow, k: number): AimNow {
  const a0 = Math.atan2(p.dir.y, p.dir.x)
  let d = Math.atan2(q.dir.y, q.dir.x) - a0
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  const a = a0 + d * k
  const mix = (x: number, y: number) => x + (y - x) * k
  return { dir: { x: Math.cos(a), y: Math.sin(a) }, a: mix(p.a, q.a), b: mix(p.b, q.b), elev: mix(p.elev, q.elev) }
}
