import { rng } from '../rng.ts'
import { strikeCue, type Shot } from '../sim/cue.ts'
import { hashWorld } from '../sim/hash.ts'
import { rackPool, rackSnooker } from '../sim/racks.ts'
import { simulate, type SimEvent } from '../sim/simulate.ts'
import { makeTable } from '../sim/table.ts'
import type { Vec2 } from '../sim/types.ts'
import type { World } from '../sim/world.ts'
import { decideEight, eightIsOn, judgeEight, newEight, type EightOption, type EightRules, type EightState } from '../rules/eightball.ts'
import { factsFrom } from '../rules/facts.ts'
import { inD, inKitchen, placementFree, respotOnAxis } from '../rules/geometry.ts'
import { decideSnooker, judgeSnooker, newSnooker, type SnookerOption, type SnookerState } from '../rules/snooker.ts'
import { poolSpots } from '../rules/spots.ts'
import type { Placement, Player, Verdict } from '../rules/types.ts'

/**
 * Game layer: turns a shot into simulation → facts → rules → world updates. Deterministic (no
 * clock, no `Math.random`; re-racks draw from `rng` with a seed derived from `seed` and `shotNo`).
 *
 * - Untrusted input never throws: `play` returns `{ ok: false, reason }` and `decide` returns
 *   `{ ok: false, reason }` without touching the game (`gameHash` and `shotNo` unchanged). Throws
 *   remain only for invariant violations (a bug) and simulation timeouts; both happen before the
 *   game is changed. The server must check that the acting player is `rules.turn`.
 * - `play` reasons, checked in this order: `gameOver`, `decisionPending`, `shotInvalid` (input
 *   or `shot` not an object; `dir` not finite or of zero / non-finite length; `power`, `a`, `b`,
 *   `elev` not finite numbers; in snooker a `nominate` that is not an integer colour id 16–21 or
 *   any `call`; in 8-ball any `nominate`), `placementRequired`, `placementInvalid`,
 *   `callInvalid` (a given `call` that is not an integer pocket index), `callRequired` (8-ball:
 *   no call although `needsCall`).
 * - On success `play` replaces `world`, `rules`, `before` and increments `shotNo`.
 * - Ball in hand (`rules.ballInHand !== 'none'`) requires `place` in the zone (`anywhere`,
 *   `kitchen` = `inKitchen`, `d` = `inD`) and free (`placementFree`); a `place` without ball in
 *   hand is `placementInvalid`. The cue ball is put there at rest before the stroke.
 * - Whenever the rules give ball in hand after a stroke, the cue ball is marked `potted` (it is
 *   in hand, off the table, and never blocks a respot); the next player places it with his next
 *   `play`. A gone cue ball without ball in hand (game not over) is an invariant violation.
 * - 8-ball call: required when `needsCall(g)` (the 8 is the ball on: own group cleared, or open
 *   table without group balls). Snooker `nominate`: optional, `needsNomination(rules)` tells the
 *   UI when it matters (colour on or free ball).
 * - Game end, both games: `rules.phase === 'over'`, the winner in `rules.winner`.
 * - `before` = deep copy of the world just before the stroke (cue ball already placed); the
 *   snooker `replace` restores it. If the restored rules give ball in hand in the D (a miss
 *   played from the D), the restored cue ball is marked potted so `play` asks for a placement.
 * - A simulation that times out (balls still moving after `MAX_TIME`) throws; the rules assume
 *   a table at rest.
 */

export type GameKind = '8ball' | 'snooker'
export type Game = {
  kind: GameKind
  world: World
  rules: EightState | SnookerState
  seed: number
  shotNo: number
  /** World before the last stroke (cue ball at its placed position), for `replace`. */
  before: World | null
}
export type PlayInput = { shot: Shot; place?: Vec2; call?: number; nominate?: number }
export type PlayReason =
  | 'gameOver'
  | 'decisionPending'
  | 'shotInvalid'
  | 'placementRequired'
  | 'placementInvalid'
  | 'callRequired'
  | 'callInvalid'
export type PlayResult =
  | { ok: true; events: SimEvent[]; verdict: Verdict<EightState> | Verdict<SnookerState> }
  | { ok: false; reason: PlayReason }

export type DecideReason = 'noDecision' | 'decisionInvalid'
export type DecideResult = { ok: true } | { ok: false; reason: DecideReason }

const CUE_ID = 0
const POOL_OPTIONS: readonly string[] = ['acceptTable', 'reBreakSelf', 'reBreakOpponent', 'spotEightAndShoot', 'reRack', 'bihKitchen']
const SNOOKER_OPTIONS: readonly string[] = ['playOn', 'putBack', 'replace', 'freeBall']

/** Deep copy of a world (the table is shared: it is never mutated). */
export function copyWorld(w: World): World {
  return {
    table: w.table,
    balls: w.balls.map((b) => ({ id: b.id, p: { ...b.p }, v: { ...b.v }, w: { ...b.w }, z: b.z, vz: b.vz, potted: b.potted })),
  }
}

/** Puts ball `id` at rest at `p` on the cloth. */
function putAt(w: World, id: number, p: Vec2): void {
  const b = w.balls.find((x) => x.id === id)
  if (!b) throw new Error(`no ball ${id}`)
  b.p = { x: p.x, y: p.y }
  b.v = { x: 0, y: 0 }
  b.w = { x: 0, y: 0, z: 0 }
  b.z = 0
  b.vz = 0
  b.potted = false
}

function applyPlacements(w: World, pl: Placement[]): void {
  for (const q of pl) putAt(w, q.id, q.p)
}

/** Seed for a re-rack, from the game seed and the shot number (never the opening rack's seed for shotNo ≥ 1). */
const rackSeed = (g: Game) => (g.seed + Math.imul(g.shotNo, 0x9e3779b9)) >>> 0

/** Options of a new game: `eightRules` = the 8-ball rules (WPA by default); `worn` = Rocker-Kneipe table defects. */
export type NewGameOptions = { eightRules?: EightRules; worn?: boolean }

/**
 * A new game. 8-ball with `eightRules: 'pub'` stores the variant in its rules state (`variant: 'pub'`), so `play`,
 * `decide`, the AI's search and `gameHash` all see it; WPA stores nothing (its states and hashes are unchanged).
 */
export function newGame(kind: GameKind, seed: number, first: Player, opts: NewGameOptions = {}): Game {
  const s = seed >>> 0
  const table = makeTable(kind === '8ball' ? 'pool' : 'snooker', opts.worn === true)
  const balls = kind === '8ball' ? rackPool(table, rng(s)) : rackSnooker(table)
  const rules = kind === '8ball' ? newEight(first, opts.eightRules === 'pub' ? 'pub' : 'wpa') : newSnooker(first, s)
  return { kind, world: { table, balls }, rules, seed: s, shotNo: 0, before: null }
}

function placementOk(g: Game, p: Vec2): boolean {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false
  const zone = g.rules.ballInHand
  const t = g.world.table
  if (zone === 'kitchen' && !inKitchen(t, p)) return false
  if (zone === 'd' && !inD(t, p)) return false
  return placementFree(g.world, CUE_ID, p)
}

/** Throws on an inconsistent (world, rules) pair; called BEFORE committing it to the game. */
function checkInvariant(world: World, rules: EightState | SnookerState): void {
  const cue = world.balls.find((b) => b.id === CUE_ID)
  if (rules.phase !== 'over' && cue?.potted && rules.ballInHand === 'none')
    throw new Error('cue ball off the table without ball in hand')
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Shape and values of an untrusted `PlayInput` (game-independent part). */
function shotOk(input: unknown): input is PlayInput {
  if (!isObj(input) || !isObj(input.shot)) return false
  const { dir, power, a, b, elev } = input.shot
  if (!isObj(dir) || !finite(dir.x) || !finite(dir.y)) return false
  const l = Math.sqrt(dir.x * dir.x + dir.y * dir.y)
  if (!(Number.isFinite(l) && l > 0)) return false
  return [power, a, b, elev].every(finite)
}

/**
 * Judges a finished stroke by the game's rules without changing the game: `events` of the simulation, the world just
 * `before` the stroke (cue ball placed) and the world `after` it. `play` uses it, and so does the client's aim preview.
 */
export function judgeStroke(
  r: EightState | SnookerState,
  events: SimEvent[],
  before: World,
  after: World,
  said: { call?: number; nominate?: number },
): Verdict<EightState> | Verdict<SnookerState> {
  const facts = factsFrom(events, before)
  const ctx = { before, after }
  return r.kind === '8ball' ? judgeEight(r, facts, { call: said.call }, ctx) : judgeSnooker(r, facts, { nominate: said.nominate }, ctx)
}

/**
 * Plays one stroke (see the module comment). `input` is untrusted: malformed input is rejected
 * with a reason, never thrown. The SERVER must check that the acting player is `rules.turn`
 * before calling `play` / `decide` — the game layer does not know who sent the input.
 *
 * `onFrame(t, w)` receives the LIVE simulation world (no copy, for performance): it is
 * read-only for the callback. Mutating it changes the simulation and breaks determinism; copy
 * (`copyWorld`) what you keep. `frameEvery` = simulation steps between `onFrame` calls (default 16, about 60 Hz; 1 =
 * every 1 ms step, used by the client to record a snapshot at every event time). It never changes the simulation.
 */
export function play(g: Game, input: PlayInput, onFrame?: (t: number, w: World) => void, frameEvery = 16): PlayResult {
  const r = g.rules
  if (r.phase === 'over') return { ok: false, reason: 'gameOver' }
  if (r.phase === 'decision') return { ok: false, reason: 'decisionPending' }
  if (!shotOk(input)) return { ok: false, reason: 'shotInvalid' }
  if (r.kind === '8ball') {
    if (input.nominate !== undefined) return { ok: false, reason: 'shotInvalid' }
  } else {
    if (input.call !== undefined) return { ok: false, reason: 'shotInvalid' }
    const n = input.nominate
    if (n !== undefined && !(Number.isInteger(n) && n >= 16 && n <= 21)) return { ok: false, reason: 'shotInvalid' }
  }
  if (r.ballInHand !== 'none') {
    if (input.place === undefined || input.place === null) return { ok: false, reason: 'placementRequired' }
    if (!placementOk(g, input.place)) return { ok: false, reason: 'placementInvalid' }
  } else if (input.place !== undefined) return { ok: false, reason: 'placementInvalid' }
  if (r.kind === '8ball') {
    const c = input.call
    if (c !== undefined && !(Number.isInteger(c) && c >= 0 && c < g.world.table.pockets.length))
      return { ok: false, reason: 'callInvalid' }
    if (c === undefined && needsCall(g)) return { ok: false, reason: 'callRequired' }
  }

  // work on a copy so a throw (simulation timeout, invariant) leaves the game untouched
  const w = copyWorld(g.world)
  if (input.place) putAt(w, CUE_ID, input.place)
  const before = copyWorld(w)
  strikeCue(w, input.shot)
  const res = simulate(w, onFrame, frameEvery)
  if (res.timedOut) throw new Error('simulation timed out')
  const verdict = judgeStroke(r, res.events, before, w, input)
  applyPlacements(w, verdict.placements)
  // ball in hand: the cue ball is off the table until it is placed (it must not block a respot)
  if (verdict.state.ballInHand !== 'none') w.balls.find((b) => b.id === CUE_ID)!.potted = true
  checkInvariant(w, verdict.state)

  g.world = w
  g.rules = verdict.state
  g.before = before
  g.shotNo++
  return { ok: true, events: res.events, verdict }
}

/**
 * Applies a decision of the player at the table (`rules.turn`; the server checks who sent it).
 * Returns `{ ok: false, reason: 'noDecision' }` if no decision is pending and
 * `{ ok: false, reason: 'decisionInvalid' }` for an option that is not offered (or not an option
 * of this game at all), leaving the game unchanged. World effects: `reRack` / `reBreakSelf` /
 * `reBreakOpponent` rack anew (rng seeded from `seed` and `shotNo`), `spotEightAndShoot` makes
 * sure the 8 is on the table (foot spot or the nearest free point on the long axis), snooker
 * `replace` restores `before` (cue ball potted again if the replay is from the D). Other options
 * do not change the world. Throws only on an invariant violation (before changing the game).
 */
export function decide(g: Game, o: EightOption | SnookerOption): DecideResult {
  const r = g.rules
  if (r.phase !== 'decision') return { ok: false, reason: 'noDecision' }
  if (typeof o !== 'string' || !(r.options as string[]).includes(o)) return { ok: false, reason: 'decisionInvalid' }
  let world = g.world
  let rules: EightState | SnookerState
  if (r.kind === '8ball') {
    if (!POOL_OPTIONS.includes(o)) return { ok: false, reason: 'decisionInvalid' }
    rules = decideEight(r, o as EightOption)
    if (o === 'reRack' || o === 'reBreakSelf' || o === 'reBreakOpponent')
      world = { table: world.table, balls: rackPool(world.table, rng(rackSeed(g))) }
    else if (o === 'spotEightAndShoot') {
      const eight = world.balls.find((b) => b.id === 8)
      if (eight?.potted) {
        world = copyWorld(world)
        putAt(world, 8, respotOnAxis(world, 8, poolSpots(world.table).foot))
      }
    } else if (o === 'bihKitchen') {
      world = copyWorld(world)
      world.balls.find((b) => b.id === CUE_ID)!.potted = true
    }
  } else {
    if (!SNOOKER_OPTIONS.includes(o)) return { ok: false, reason: 'decisionInvalid' }
    rules = decideSnooker(r, o as SnookerOption)
    if (o === 'replace') {
      if (!g.before) throw new Error('nothing to replace')
      world = copyWorld(g.before)
      if (rules.ballInHand === 'd') world.balls.find((b) => b.id === CUE_ID)!.potted = true
    }
  }
  checkInvariant(world, rules)
  g.world = world
  g.rules = rules
  return { ok: true }
}

/** Canonical JSON: object keys sorted, recursively; keys with value `undefined` are skipped (as in JSON). */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/**
 * Hash of the full game situation for the online check: `hashWorld(world) + '|' +` canonical
 * JSON of `{ rules, seed, shotNo }` (keys sorted, so key order never matters; keys whose value
 * is `undefined` are skipped, as in JSON).
 */
export function gameHash(g: Game): string {
  return `${hashWorld(g.world)}|${canon({ rules: g.rules, seed: g.seed, shotNo: g.shotNo })}`
}

/**
 * 8-ball: the shooter must call a pocket with his next `play` (the 8 is his ball on: his group
 * is cleared, or the table is open and no group ball is left). False in snooker, on the break
 * and when no shot is due.
 */
export function needsCall(g: Game): boolean {
  const r = g.rules
  return r.kind === '8ball' && (r.phase === 'open' || r.phase === 'groups') && eightIsOn(r, g.world)
}

/**
 * Snooker: the shooter should nominate a colour (`nominate`) — a colour is on after a red, or
 * he plays a free ball. Without nomination the first colour contacted counts as nominated.
 */
export function needsNomination(r: EightState | SnookerState): boolean {
  return r.kind === 'snooker' && r.phase !== 'decision' && r.phase !== 'over' && (r.on === 'colour' || r.freeBall)
}
