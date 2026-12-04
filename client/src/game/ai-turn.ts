import type { Game, PlayInput, Player } from '../../../shared/game/index.ts'
import type { EightOption, SnookerOption } from '../../../shared/game/index.ts'
import type { AiLevel, AiMove } from '../../../shared/ai/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { pullFor } from '../input/aim.ts'
import type { ShotPhase } from './controller.ts'
import { fallbackMove } from './ai-fallback.ts'

/** Seconds the cue eases from where it points to the computer's aim. */
export const AIM_TIME = 0.7
/** Seconds the cue is drawn back to the pull of the chosen power. */
export const PULL_TIME = 0.5
/** Snappy online-opponent cue handoff (live pose already streamed while they aimed). */
export const REMOTE_AIM_TIME = 0.1
export const REMOTE_PULL_TIME = 0.06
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
/**
 * Where the moves come from: the computer's search, or (online) the server, which answers with the opponent's move
 * once it was played. `null` is no move (a failed search; a cancelled wait).
 */
export type AiThinker = { think(game: Game, level: AiLevel, seed: number): Promise<AiMove | null>; cancel(): void }

/** Phases in which the player on turn acts (place, call, nominate, aim, decide). */
const ACTING: ReadonlySet<ShotPhase> = new Set(['aim', 'place', 'call', 'nominate', 'decide'])

type Aiming = { t: number; from: AimNow | null; to: AimNow; pull: number; full: boolean; input: PlayInput }
type State =
  | { s: 'idle' }
  | { s: 'thinking'; key: string; gen: number; t: number; move: AiMove | null | undefined }
  | { s: 'acting'; key: string; queue: AiAction[]; aiming: Aiming | null }
  | { s: 'done'; key: string }

/** A position: the stroke number, decision or stroke, the player on turn. */
const keyOf = (ctx: { game: Game; phase: ShotPhase }) => `${ctx.game.shotNo}|${ctx.phase === 'decide' ? 'd' : 's'}|${ctx.game.rules.turn}`

const smooth = (k: number) => k * k * (3 - 2 * k)

/**
 * The computer's turn as a pure state machine (no DOM, no clock of its own: `update(dt)` once per frame). On its turn
 * it asks the runner for a move (seed = the game's seed), shows „thinking“ for at least `minThink`, then gives the
 * actions one per frame: place → call / nominate → the aim easing over AIM_TIME → the pull over PULL_TIME → strike
 * (or one decide). While `blocked` (a dialog, the pause menu, a replay) every timer stands still. A position that is
 * no longer the computer's (another phase, another stroke number, the other player) or a `reset` drops a pending
 * answer: each request carries a generation, a late answer of an older one is ignored.
 *
 * Failures are counted per position (ruling R9): a null or rejected answer from the runner, or an action the table
 * refused (`refused()`, told by the session). The first failure asks again with another seed (`game.seed + 1`), the
 * second plays the deterministic fallback (`fallbackMove`: first decision option, the suggested free spot, a
 * medium-power centre hit at the nearest ball on), the third releases the position: `owns` is false there, so the
 * person can act (one console warning). The next position starts from zero.
 *
 * `remote` (online, the opponent's turn): the moves come from the server, they are whatever it sent. None of R9
 * applies — no other seed, no fallback, no release: a null answer or a refusal only asks again (and waits for the
 * server). `thinking` stays false (no „Computer denkt …“); `opponentThinking` says the opponent's move is awaited.
 */
export class AiTurn {
  private state: State = { s: 'idle' }
  private gen = 0
  readonly player: Player
  readonly level: AiLevel
  private readonly runner: AiThinker
  private readonly minThink: number
  private readonly fallback: (g: Game) => AiMove
  /** Failures in the position `key` (R9). */
  private fails = { key: '', n: 0 }
  /** The position given up on (the person may act there), or null. */
  private released: string | null = null
  /** The session reported a refused action; counted at the next update (it has the position). */
  private refusal = false
  /** The moves come from the server (the online opponent): no R9. */
  readonly remote: boolean

  constructor(o: { player: Player; level: AiLevel; runner: AiThinker; minThink: number; fallback?: (g: Game) => AiMove; remote?: boolean }) {
    this.player = o.player
    this.level = o.level
    this.runner = o.runner
    this.minThink = o.minThink
    this.fallback = o.fallback ?? fallbackMove
    this.remote = o.remote ?? false
  }

  /** The table refused the last action (placement, decision or stroke): counted as a failure of this position (remote: drops to idle and asks the server again). */
  refused(): void {
    if (this.remote) this.drop()
    else this.refusal = true
  }

  /** „Computer denkt …“: a request is out, or its answer waits for the minimum think time. Never for a remote move. */
  get thinking(): boolean {
    return !this.remote && this.state.s === 'thinking'
  }

  /** Seconds the computer has been shown thinking about this position (its clock stands still while blocked). */
  get thinkTime(): number {
    return this.state.s === 'thinking' ? this.state.t : 0
  }

  /** Online: the opponent's move is awaited from the server. */
  get opponentThinking(): boolean {
    return this.remote && this.state.s === 'thinking'
  }

  /** The computer is on turn in this position (the person's input on the table is locked). */
  owns(ctx: { game: Game; phase: ShotPhase }): boolean {
    return ACTING.has(ctx.phase) && ctx.game.rules.phase !== 'over' && ctx.game.rules.turn === this.player && keyOf(ctx) !== this.released
  }

  /** Forgets the turn (a new game): a pending answer is dropped, a released position is the computer's again. */
  reset(): void {
    this.refusal = false
    this.released = null
    this.drop()
  }

  private drop(): void {
    if (this.state.s === 'thinking' && this.state.move === undefined) this.runner.cancel()
    this.gen++
    this.state = { s: 'idle' }
  }

  update(dt: number, ctx: AiContext): AiAction | null {
    if (!this.owns(ctx)) {
      // a refusal reported for a position that is no longer the computer's must not count against the next one
      this.refusal = false
      if (this.state.s !== 'idle') this.drop()
      return null
    }
    const key = keyOf(ctx)
    if (this.fails.key !== key) this.fails = { key, n: 0 }
    if (this.state.s !== 'idle' && this.state.key !== key) this.drop()
    if (this.refusal) {
      this.refusal = false
      if (this.fail(ctx.game, key, 0)) return null
    }
    if (this.state.s === 'idle') this.ask(ctx.game, key, ctx.game.seed)
    if (ctx.blocked) return null
    const st = this.state
    if (st.s === 'thinking') {
      st.t += dt
      // no move from the runner (null or an error; a drop never lands here): another seed, then the fallback; a remote
      // source is asked again (the server's move is the only one there is)
      if (st.move === null && this.remote) {
        this.ask(ctx.game, key, ctx.game.seed, st.t)
        return null
      }
      if (st.move === null && this.fail(ctx.game, key, st.t)) return null
      const now = this.state
      if (now.s !== 'thinking' || now.move == null || now.t < this.minThink - 1e-9) return null
      this.state = { s: 'acting', key, ...plan(now.move) }
      return this.act(ctx, 0)
    }
    if (st.s === 'acting') return this.act(ctx, dt)
    return null
  }

  /**
   * One more failure in position `key` (R9). Returns true when the position is given up (released). `t`: the thinking
   * time already shown (it carries over, the minimum is not shown twice).
   */
  private fail(game: Game, key: string, t: number): boolean {
    this.gen++
    const n = ++this.fails.n
    if (n === 1) {
      this.ask(game, key, (game.seed + 1) >>> 0, t)
      return false
    }
    if (n === 2) {
      let move: AiMove | null = null
      try {
        move = this.fallback(game)
      } catch (e) {
        console.warn('the computer has no fallback move', e)
      }
      if (move) {
        this.state = { s: 'thinking', key, gen: this.gen, t, move }
        return false
      }
    }
    console.warn('the computer gives this position up: the player at the table may act', key)
    this.released = key
    this.state = { s: 'idle' }
    return true
  }

  private ask(game: Game, key: string, seed: number, t = 0): void {
    const gen = ++this.gen
    this.state = { s: 'thinking', key, gen, t, move: undefined }
    let p: Promise<AiMove | null>
    try {
      p = this.runner.think(game, this.level, seed)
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
    let aimT = AIM_TIME
    let pullT = PULL_TIME
    if (this.remote) {
      const aligned = a.from.dir.x * a.to.dir.x + a.from.dir.y * a.to.dir.y > 0.999
      aimT = aligned ? 0.03 : REMOTE_AIM_TIME
      pullT = REMOTE_PULL_TIME
    }
    if (a.t < aimT) return { kind: 'aim', ...blend(a.from, a.to, smooth(a.t / aimT)), pull: 0 }
    if (a.t < aimT + pullT) return { kind: 'aim', ...a.to, dir: { ...a.to.dir }, pull: a.pull * smooth((a.t - aimT) / pullT) }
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
