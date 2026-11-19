import { rng } from '../rng.ts'
import type { World } from '../sim/world.ts'
import { anyPartVisible, respotColour, snookered } from './geometry.ts'
import { snookerSpots } from './spots.ts'
import type { FoulCode, NoteCode, Placement, Player, ShotFacts, Verdict } from './types.ts'

/**
 * Snooker after the WPBSA rules, as pure functions over `ShotFacts`.
 * Ids: 0 cue ball, 1–15 reds, 16 yellow … 21 black (values 1, 2 … 7).
 *
 * Interpretations (binding for this implementation):
 * - `on`: `'red'` while reds are on, `'colour'` for the colour after a red (also after the last
 *   red), then the colours in order 16 … 21 (`on` = the lowest colour left).
 * - Nomination (simplified): with a colour on, `shot.nominate` names the colour; if it is missing
 *   (or not a colour on the table) the first colour contacted counts as nominated. Nothing
 *   contacted → `noBallHit`, valued 4 or the nominated value.
 * - Simultaneous first contact (`firstHitTie`): legal if ANY tied ball is a ball on (WPBSA
 *   "hit simultaneously": two reds, or the free ball with the ball on).
 * - Foul value = max(4, value of the ball on, value of every ball wrongly hit first, wrongly
 *   potted or forced off the table). A potted cue ball counts with the value of the ball on.
 *   Only one foul code is reported, by priority: cue ball potted / off table, no ball hit, jump
 *   shot, wrong ball first, wrong ball potted (`colourPotted` with reds on, else `wrongColour`),
 *   object ball off table.
 * - Respotting: every colour potted or off the table on a foul is respotted; on a legal shot
 *   every potted colour is respotted except the ball on in the colour sequence (16 … 21). Reds
 *   are never respotted. Several colours are respotted highest value first (WPBSA).
 * - Free ball: the nominated free ball counts as a ball on. It must not be a ball on itself (with
 *   reds on it must be a colour). Without (valid) nomination the first colour contacted that is
 *   not on counts. A potted free ball is always respotted and scores the value of the ball on;
 *   if it and the ball on are potted together, only the ball on counts per ball (reds on: each
 *   red 1, the free ball 1; colour on: the value of the ball on once).
 * - After a foul the opponent (`turn` in phase `decision`) chooses `playOn | putBack`, plus
 *   `replace` after a miss, plus `freeBall` if he is snookered on all balls on (`snookered` on
 *   the world after the shot incl. respots) and the cue ball is not in hand.
 * - Miss: the first contact was not a ball on, unless EITHER player needs snookers before the
 *   stroke (`pointsRemaining(before) < |score difference|`) or as a result of it (penalty added,
 *   points remaining on the table after the respots, with the incoming player's ball on), or
 *   only the black was left (that foul ends the frame).
 *   A miss counts in `misses[turn]` only if any part of a ball on was directly hittable before
 *   the shot (`anyPartVisible`: one edge line or the full-ball line free; for a colour on: of any
 *   colour). Free ball uses the stricter `snookered` (both edges). The 2nd counted miss in a row gives `threeMissWarning`, the 3rd
 *   loses the frame. A legal shot, a foul that is not a counted miss, or a decision other than
 *   `replace` resets the offender's counter.
 * - `replace`: the game layer restores the world from before the shot (it holds the snapshot;
 *   rules only return state). The offender plays again with the ball on, free ball and ball in
 *   hand he had (`replay`, an addition to the brief's state type): a miss played from the D is
 *   replayed from the D (the game layer then marks the cue ball potted so it is placed again).
 * - Frame end: the black legally potted as the last ball, or a foul with only the black left.
 *   Tie → `respottedBlack`: black on its spot (the cue ball is in hand and never blocks the
 *   respot), ball in hand in the D, the starter is drawn with
 *   `rng(seed)` and `seed` advances by one mulberry32 step (rng(newSeed) continues the stream).
 *   There the first pot or the first foul ends the frame. Winner = higher score.
 */

export type SnookerOn = 'red' | 'colour' | 16 | 17 | 18 | 19 | 20 | 21
export type SnookerOption = 'playOn' | 'putBack' | 'replace' | 'freeBall'
export type SnookerState = {
  kind: 'snooker'
  turn: Player
  scores: [number, number]
  breakPoints: number
  on: SnookerOn
  phase: 'play' | 'decision' | 'respottedBlack' | 'over'
  ballInHand: 'none' | 'd'
  freeBall: boolean
  misses: [number, number]
  options: SnookerOption[]
  seed: number
  winner: Player | null
  /**
   * Set while a decision with `replace` is pending: what the offender plays again, including his
   * ball in hand (a miss played from the D is replayed from the D).
   */
  replay: { on: SnookerOn; freeBall: boolean; ballInHand: 'none' | 'd' } | null
}
/** `nominate` = colour id when a colour is on, or the free ball. */
export type SnookerShot = { nominate?: number }

const BLACK = 21
const MULBERRY_STEP = 0x6d2b79f5

const isRed = (id: number) => id >= 1 && id <= 15
const isColour = (id: number) => id >= 16 && id <= 21
/** Point value of a ball: red 1, yellow 2 … black 7, cue ball 0. */
export const VALUE = (id: number): number => (isRed(id) ? 1 : isColour(id) ? id - 14 : 0)
const other = (p: Player): Player => (p === 0 ? 1 : 0)
const present = (w: World, id: number) => w.balls.some((b) => b.id === id && !b.potted)
const objects = (w: World) => w.balls.filter((b) => b.id !== 0 && !b.potted).map((b) => b.id)
const add = (t: [number, number], p: Player, n: number): [number, number] =>
  p === 0 ? [t[0] + n, t[1]] : [t[0], t[1] + n]
const setAt = (t: [number, number], p: Player, n: number): [number, number] => (p === 0 ? [n, t[1]] : [t[0], n])

export function newSnooker(first: Player, seed: number): SnookerState {
  return {
    kind: 'snooker', turn: first, scores: [0, 0], breakPoints: 0, on: 'red', phase: 'play', ballInHand: 'd',
    freeBall: false, misses: [0, 0], options: [], seed, winner: null, replay: null,
  }
}

/**
 * Points still on the table: 8 per red (red + black), the colours on the table, and 7 for a
 * pending colour when `on` is `'colour'` (the standard "maximum remaining" formula).
 */
export function pointsRemaining(s: SnookerState, after: World): number {
  let n = 0
  for (const id of objects(after)) n += isRed(id) ? 8 : VALUE(id)
  return s.on === 'colour' ? n + 7 : n
}

/** Copy of `w` with each placement applied (ball back on the table at `p`). */
function placed(w: World, pl: Placement[]): World {
  return {
    table: w.table,
    balls: w.balls.map((b) => {
      const q = pl.find((x) => x.id === b.id)
      return q ? { ...b, p: { ...q.p }, potted: false } : b
    }),
  }
}

/** Ball on for a player coming to the table: red while reds remain, else the lowest colour; null = none left. */
function nextOn(w: World): SnookerOn | null {
  const ids = objects(w)
  if (ids.some(isRed)) return 'red'
  const c = ids.filter(isColour).sort((a, b) => a - b)[0]
  return c === undefined ? null : (c as SnookerOn)
}

/** WPBSA respot of the given colours into `after`, highest value first. */
function respot(after: World, ids: number[]): Placement[] {
  const spots = snookerSpots(after.table)
  const out: Placement[] = []
  let w = after
  for (const id of [...new Set(ids)].filter(isColour).sort((a, b) => b - a)) {
    const p = respotColour(w, id, spots)
    out.push({ id, p })
    w = placed(w, [{ id, p }])
  }
  return out
}

/** Frame over (higher score wins) or, on a tie, the re-spotted black. */
function endFrame(s: SnookerState, scores: [number, number], after: World, foul: FoulCode | null, misses: [number, number]): Verdict<SnookerState> {
  if (scores[0] === scores[1]) {
    const starter: Player = rng(s.seed)() < 0.5 ? 0 : 1
    // the cue ball is in hand (D) from here on: it must not block the black's own spot
    const free: World = { table: after.table, balls: after.balls.map((b) => (b.id === 0 ? { ...b, potted: true } : b)) }
    const p = respotColour(free, BLACK, snookerSpots(after.table))
    return {
      state: {
        ...s, scores, misses: [0, 0], breakPoints: 0, on: BLACK, phase: 'respottedBlack', ballInHand: 'd', freeBall: false,
        options: [], turn: starter, seed: (s.seed + MULBERRY_STEP) >>> 0, winner: null, replay: null,
      },
      foul, continues: false, placements: [{ id: BLACK, p }], notes: ['respottedBlack'],
    }
  }
  return {
    state: {
      ...s, scores, misses, breakPoints: 0, phase: 'over', ballInHand: 'none', freeBall: false, options: [],
      winner: scores[0] > scores[1] ? 0 : 1, replay: null,
    },
    foul, continues: false, placements: [], notes: ['frameOver'],
  }
}

export function judgeSnooker(s: SnookerState, f: ShotFacts, shot: SnookerShot, ctx: { before: World; after: World }): Verdict<SnookerState> {
  if (s.phase === 'over') throw new Error('frame is over')
  if (s.phase === 'decision') throw new Error('a decision is pending')
  const { before, after } = ctx
  const me = s.turn
  const opp = other(me)
  const tie = f.firstHitTie
  const potIds = f.potted.map((p) => p.id)

  // balls on, the nominated colour and the free ball
  let on: number[]
  let nominated: number | null = null
  if (s.on === 'red') on = objects(before).filter(isRed)
  else if (s.on === 'colour') {
    const n = shot.nominate
    nominated = n !== undefined && isColour(n) && present(before, n) ? n : (tie.find(isColour) ?? null)
    on = nominated === null ? [] : [nominated]
  } else on = [s.on]
  const onValue = s.on === 'red' ? 1 : s.on === 'colour' ? (nominated === null ? 0 : VALUE(nominated)) : VALUE(s.on)
  let free: number | null = null
  if (s.freeBall) {
    const cand = (id: number) => isColour(id) && present(before, id) && !on.includes(id)
    free = shot.nominate !== undefined && cand(shot.nominate) ? shot.nominate : (tie.find(cand) ?? null)
  }
  const legal = free === null ? on : [...on, free]
  const firstLegal = tie.some((id) => legal.includes(id))
  const allowedPot = (id: number) =>
    id === free || (s.on === 'red' ? isRed(id) : s.on === 'colour' ? id === nominated : id === s.on)
  const wrongPots = potIds.filter((id) => !allowedPot(id))

  let foul: FoulCode | null = null
  if (f.cueGone) foul = f.cueOffTable ? 'cueBallOffTable' : 'cueBallPotted'
  else if (f.firstHit === null) foul = 'noBallHit'
  else if (f.cueLandedBeforeContact) foul = 'jumpShot'
  else if (!firstLegal) foul = 'wrongBallFirst'
  else if (wrongPots.length > 0) foul = s.on === 'red' && wrongPots.some(isColour) ? 'colourPotted' : 'wrongColour'
  else if (f.offTable.length > 0) foul = 'objectBallOffTable'

  if (foul === null) {
    let pts: number
    if (s.on === 'red') pts = potIds.filter(isRed).length + (free !== null && potIds.includes(free) ? 1 : 0)
    else if (s.on === 'colour') pts = nominated !== null && potIds.includes(nominated) ? VALUE(nominated) : 0
    else pts = potIds.includes(s.on) || (free !== null && potIds.includes(free)) ? VALUE(s.on) : 0
    const scores = add(s.scores, me, pts)
    const misses = setAt(s.misses, me, 0)
    if (s.on === BLACK && potIds.includes(BLACK)) return endFrame(s, scores, after, null, misses)
    const placements = respot(after, potIds.filter((id) => id !== s.on))
    const w = placed(after, placements)
    const continues = pts > 0
    const next = continues && s.on === 'red' ? 'colour' : (nextOn(w) ?? BLACK)
    return {
      state: {
        ...s, scores, misses, on: next, turn: continues ? me : opp, breakPoints: continues ? s.breakPoints + pts : 0,
        ballInHand: 'none', freeBall: false, options: [], replay: null,
      },
      foul: null, continues, placements, notes: [],
    }
  }

  // foul
  let value = Math.max(4, onValue)
  if (!firstLegal) for (const id of tie) value = Math.max(value, VALUE(id))
  for (const id of [...wrongPots, ...f.offTable]) value = Math.max(value, VALUE(id))
  const scores = add(s.scores, opp, value)
  const lastBlack = s.phase === 'respottedBlack' || (objects(before).length === 1 && present(before, BLACK))
  if (lastBlack) return endFrame(s, scores, after, foul, setAt(s.misses, me, 0))

  // the table after the foul (respots applied) and the ball on for the incoming player
  const placements = respot(after, [...potIds, ...f.offTable])
  const w = placed(after, placements)
  const next = nextOn(w) ?? BLACK

  // WPBSA: no miss if EITHER player needs snookers before the stroke or as a result of it
  const needsSnookers = (sc: [number, number], left: number) => left < Math.abs(sc[0] - sc[1])
  const exempt = needsSnookers(s.scores, pointsRemaining(s, before)) || needsSnookers(scores, pointsRemaining({ ...s, on: next }, w))
  const miss = !firstLegal && !exempt
  const view = s.on === 'colour' ? objects(before).filter(isColour) : legal
  const counted = miss && anyPartVisible(before, view)
  const misses = setAt(s.misses, me, counted ? s.misses[me] + 1 : 0)
  const notes: NoteCode[] = miss ? ['miss'] : []
  if (counted && misses[me] >= 3) {
    return {
      state: {
        ...s, scores, misses, breakPoints: 0, phase: 'over', ballInHand: 'none', freeBall: false, options: [],
        winner: opp, replay: null,
      },
      foul, continues: false, placements: [], notes: [...notes, 'frameOver'],
    }
  }
  if (counted && misses[me] === 2) notes.push('threeMissWarning')

  const nextIds = next === 'red' ? objects(w).filter(isRed) : next === 'colour' ? objects(w).filter(isColour) : [next]
  const options: SnookerOption[] = ['playOn', 'putBack']
  if (miss) options.push('replace')
  if (!f.cueGone && snookered(w, nextIds)) {
    options.push('freeBall')
    notes.push('freeBall')
  }
  return {
    state: {
      ...s, scores, misses, breakPoints: 0, on: next, phase: 'decision', turn: opp, ballInHand: f.cueGone ? 'd' : 'none',
      freeBall: false, options, replay: miss ? { on: s.on, freeBall: s.freeBall, ballInHand: s.ballInHand } : null,
    },
    foul, continues: false, placements, notes,
  }
}

export function decideSnooker(s: SnookerState, o: SnookerOption): SnookerState {
  if (s.phase !== 'decision') throw new Error('no decision pending')
  if (!s.options.includes(o)) throw new Error(`option ${o} not offered`)
  const offender = other(s.turn)
  const base: SnookerState = { ...s, phase: 'play', options: [], replay: null, misses: setAt(s.misses, offender, 0) }
  switch (o) {
    case 'playOn':
      return base
    case 'freeBall':
      return { ...base, freeBall: true }
    case 'putBack':
      return { ...base, turn: offender }
    case 'replace':
      return {
        ...base, turn: offender, misses: s.misses, on: s.replay?.on ?? s.on, freeBall: s.replay?.freeBall ?? false,
        ballInHand: s.replay?.ballInHand ?? 'none',
      }
  }
}
