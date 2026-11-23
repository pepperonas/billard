import type { World } from '../sim/world.ts'
import { respotOnAxis } from './geometry.ts'
import { poolSpots } from './spots.ts'
import type { FoulCode, NoteCode, Placement, Player, ShotFacts, Verdict } from './types.ts'

/**
 * Eight-ball after the WPA rules, as pure functions over `ShotFacts`.
 *
 * Interpretations (binding for this implementation):
 * - `phase: 'break'` means the next shot is the break. After every legal break the table is
 *   open; groups are assigned only on a later shot (WPA: the table is always open after the break).
 * - Simultaneous first contact (`firstHitTie`): the shot is legal if ANY of the tied balls is
 *   legal for the shooter (WPBSA-style, applied to eight-ball too). The same holds for the
 *   kitchen rule: it is only violated if every tied ball lay in the kitchen.
 * - Kitchen rule (ball in hand behind the head string) is approximated by the POSITION BEFORE THE
 *   SHOT of the first ball hit: foul if it lay in the kitchen (`x < headX`). WPA judges whether
 *   the cue ball crosses the head string before the first contact; a ball outside the kitchen
 *   hit by a cue ball that curved back is not detected. The kitchen rule does not apply on the
 *   break (a racked table has no ball in the kitchen; pinned by a test).
 * - Groups are assigned by the FIRST POCKETED group ball (by `t`, then id) on a legal shot at the
 *   open table, not by a called shot (WPA plays call-shot; this implementation does not ask for
 *   calls except for the 8). Balls potted on a foul assign nothing.
 * - Dead end: an open table with no group ball left (all lost on fouls / off the table) makes
 *   the 8 the ball on: it may (must) be hit first, potting it with the right call wins, and the
 *   game layer requires a call (`eightIsOn`, `needsCall`).
 * - "Own group cleared" is judged on `ctx.before`: potting the last group ball and the 8 in the
 *   same shot loses (`eightEarly`).
 * - The call (pocket index) only matters when the 8 is legally the ball on; an 8 potted without
 *   a call counts as `eightWrongPocket`.
 * - Only one foul code is reported, by priority: cue ball potted / off table, no ball hit,
 *   wrong ball first, kitchen violation, no rail after contact, object ball off table. On the
 *   break `noBallHit` / `noRailAfterContact` are not fouls (the legal-break test covers them);
 *   an object ball off the table is then still reported.
 * - Legal break with a scratch (cue ball potted / off): the foul code is the cue ball's; an
 *   object ball that also left the table stays off (not reported, not respotted unless it is the
 *   8), the table stays open and the opponent has ball in hand in the kitchen.
 * - On the break, any foul together with the 8 pocketed gives the opponent the choice
 *   `reRack | spotEightAndShoot` with ball in hand in the kitchen (the brief names the scratch;
 *   an object ball off the table is treated the same). An illegal break with a foul keeps the
 *   illegal-break options, but the opponent then has ball in hand in the kitchen.
 * - Placements are only ever made for the 8 (foot spot, then along the long axis). When the 8
 *   is pocketed on the break its foot-spot placement is emitted at once; on `reRack` the game
 *   layer re-racks anyway. A potted cue ball is put back by the game layer, not here.
 *
 * Rule variant „Kneipe“ (`variant: 'pub'`; absent = WPA, so a WPA state and its `gameHash` are unchanged). Only the
 * break differs, everything else (including the call for the 8) is WPA:
 * - legal break WITHOUT a foul that pots balls of ONE group only: the breaker gets that group and stays at the table
 *   (`phase: 'groups'`, note `groupAssigned`); balls of both groups: the table stays open as in WPA;
 * - the 8 potted on the break without a foul: the breaker wins (notes `legalBreak`, `eightOnBreak`, `won`);
 * - the 8 potted on the break with any foul: the breaker loses (foul `eightOnFoul`, notes `eightOnBreak`, `lost`).
 *   No placement then: the frame is over.
 * - the 8 off the table on the break is not „potted“: WPA (foul, the 8 on the foot spot, the opponent decides).
 * The variant is carried through every judgement and decision (spread of the state).
 */

export type Group = 'solids' | 'stripes'
export type EightOption = 'acceptTable' | 'reBreakSelf' | 'reBreakOpponent' | 'spotEightAndShoot' | 'reRack' | 'bihKitchen'
/** The rules of an 8-ball frame: the WPA rules, or the pub variant (only the break differs, see above). */
export type EightRules = 'wpa' | 'pub'
export type EightState = {
  kind: '8ball'
  /** Only present for the pub variant; absent = WPA (keeps WPA states, and their hashes, as they were). */
  variant?: 'pub'
  turn: Player
  phase: 'break' | 'open' | 'groups' | 'decision' | 'over'
  groups: [Group | null, Group | null]
  ballInHand: 'none' | 'kitchen' | 'anywhere'
  winner: Player | null
  options: EightOption[]
}
/** `call` = index into `table.pockets`; needed when the 8 is played. */
export type EightShot = { call?: number }

const EIGHT = 8

export function groupOf(id: number): Group | null {
  if (id >= 1 && id <= 7) return 'solids'
  if (id >= 9 && id <= 15) return 'stripes'
  return null
}

const other = (p: Player): Player => (p === 0 ? 1 : 0)
const otherGroup = (g: Group): Group => (g === 'solids' ? 'stripes' : 'solids')

export function newEight(first: Player, rules: EightRules = 'wpa'): EightState {
  const s: EightState = { kind: '8ball', turn: first, phase: 'break', groups: [null, null], ballInHand: 'kitchen', winner: null, options: [] }
  if (rules === 'pub') s.variant = 'pub'
  return s
}

/** The rules a frame is played with. */
export const eightRulesOf = (s: EightState): EightRules => (s.variant === 'pub' ? 'pub' : 'wpa')

/**
 * The 8 is the shooter's ball on: his group is cleared from `w`, or the table is open and no
 * group ball (solid or stripe) is left on it (dead end after balls were lost on fouls). A call
 * is then required. Not meaningful on the break.
 */
export function eightIsOn(s: EightState, w: World): boolean {
  const mine = s.groups[s.turn]
  return !w.balls.some((b) => !b.potted && (mine === null ? groupOf(b.id) !== null : groupOf(b.id) === mine))
}

/** The 8 back on the foot spot (or the nearest free point on the long axis), in the world after the shot. */
function spotEight(w: World): Placement {
  return { id: EIGHT, p: respotOnAxis(w, EIGHT, poolSpots(w.table).foot) }
}

/** Foul common to every shot (break included), by priority; null = none. */
function baseFoul(s: EightState, f: ShotFacts, before: World, legal: (id: number) => boolean): FoulCode | null {
  if (f.cueGone) return f.cueOffTable ? 'cueBallOffTable' : 'cueBallPotted'
  if (f.firstHit === null) return 'noBallHit'
  if (!f.firstHitTie.some(legal)) return 'wrongBallFirst'
  if (s.ballInHand === 'kitchen') {
    const headX = poolSpots(before.table).headX
    const inKitchen = (id: number) => {
      const b = before.balls.find((x) => x.id === id)
      return b !== undefined && b.p.x < headX
    }
    if (f.firstHitTie.every(inKitchen)) return 'kitchenViolation'
  }
  if (!f.railAfterContact) return 'noRailAfterContact'
  if (f.offTable.length > 0) return 'objectBallOffTable'
  return null
}

function judgeBreak(s: EightState, f: ShotFacts, ctx: { before: World; after: World }): Verdict<EightState> {
  const me = s.turn
  const opp = other(me)
  const anyObject = (id: number) => id !== 0
  // the break may hit any ball; the kitchen rule cannot apply to a racked table
  let foul = baseFoul({ ...s, ballInHand: 'none' }, f, ctx.before, anyObject)
  if (foul === 'noBallHit' || foul === 'noRailAfterContact') {
    // covered by the legal-break test; a lower-priority object ball off the table must still count
    foul = f.offTable.length > 0 ? 'objectBallOffTable' : null
  }
  const eightPotted = f.potted.some((p) => p.id === EIGHT)
  const eightOff = f.offTable.includes(EIGHT)
  const legal = f.potted.length > 0 || f.railBallsOnBreak >= 4
  const placements: Placement[] = eightPotted || eightOff ? [spotEight(ctx.after)] : []
  const base = { ...s, groups: [null, null] as [null, null], winner: null }

  if (eightPotted && s.variant === 'pub') {
    // pub: the 8 on the break decides the frame at once
    const won = foul === null
    return {
      state: { ...base, phase: 'over', winner: won ? me : opp, ballInHand: 'none', options: [] },
      foul: won ? null : 'eightOnFoul', continues: false, placements: [],
      notes: won ? ['legalBreak', 'eightOnBreak', 'won'] : ['eightOnBreak', 'lost'],
    }
  }
  if (eightPotted) {
    const notes: NoteCode[] = ['legalBreak', 'eightOnBreak']
    if (foul !== null)
      return {
        state: { ...base, phase: 'decision', turn: opp, ballInHand: 'kitchen', options: ['reRack', 'spotEightAndShoot'] },
        foul, continues: false, placements, notes,
      }
    return {
      state: { ...base, phase: 'decision', turn: me, ballInHand: 'none', options: ['spotEightAndShoot', 'reRack'] },
      foul: null, continues: true, placements, notes,
    }
  }
  if (!legal)
    return {
      state: {
        ...base, phase: 'decision', turn: opp, ballInHand: foul === null ? 'none' : 'kitchen',
        options: ['acceptTable', 'reBreakSelf', 'reBreakOpponent'],
      },
      foul, continues: false, placements, notes: ['illegalBreak'],
    }
  if (foul === 'cueBallPotted' || foul === 'cueBallOffTable')
    return { state: { ...base, phase: 'open', turn: opp, ballInHand: 'kitchen', options: [] }, foul, continues: false, placements, notes: ['legalBreak'] }
  if (foul === 'objectBallOffTable')
    return {
      state: { ...base, phase: 'decision', turn: opp, ballInHand: 'none', options: ['acceptTable', 'bihKitchen'] },
      foul, continues: false, placements, notes: ['legalBreak'],
    }
  const continues = f.potted.length > 0
  if (s.variant === 'pub') {
    // pub: pots of one group only give the breaker that group
    const gs = new Set(f.potted.map((p) => groupOf(p.id)).filter((g): g is Group => g !== null))
    if (gs.size === 1) {
      const g = [...gs][0]!
      const groups: [Group, Group] = me === 0 ? [g, otherGroup(g)] : [otherGroup(g), g]
      return {
        state: { ...base, phase: 'groups', groups, turn: me, ballInHand: 'none', options: [] },
        foul: null, continues: true, placements, notes: ['legalBreak', 'groupAssigned'],
      }
    }
  }
  return {
    state: { ...base, phase: 'open', turn: continues ? me : opp, ballInHand: 'none', options: [] },
    foul: null, continues, placements, notes: ['legalBreak'],
  }
}

export function judgeEight(s: EightState, f: ShotFacts, shot: EightShot, ctx: { before: World; after: World }): Verdict<EightState> {
  if (s.phase === 'over') throw new Error('frame is over')
  if (s.phase === 'decision') throw new Error('a decision is pending')
  if (s.phase === 'break') return judgeBreak(s, f, ctx)

  const me = s.turn
  const opp = other(me)
  const mine = s.groups[me]
  const cleared = eightIsOn(s, ctx.before)
  const legalFirst = (id: number) => (cleared ? id === EIGHT : mine === null ? groupOf(id) !== null : groupOf(id) === mine)
  const foul = baseFoul(s, f, ctx.before, legalFirst)

  const eightPotted = f.potted.find((p) => p.id === EIGHT)
  const eightOff = f.offTable.includes(EIGHT)
  if (eightPotted || eightOff) {
    let code: FoulCode | null
    if (eightOff) code = 'objectBallOffTable'
    else if (foul !== null) code = 'eightOnFoul'
    else if (!cleared) code = 'eightEarly'
    else if (shot.call === undefined || shot.call !== eightPotted!.pocket) code = 'eightWrongPocket'
    else code = null
    const winner = code === null ? me : opp
    return {
      state: { ...s, phase: 'over', winner, ballInHand: 'none', options: [] },
      foul: code, continues: false, placements: [], notes: [code === null ? 'won' : 'lost'],
    }
  }

  if (foul !== null)
    return { state: { ...s, turn: opp, ballInHand: 'anywhere', options: [] }, foul, continues: false, placements: [], notes: [] }

  if (mine === null) {
    const first = f.potted.find((p) => groupOf(p.id) !== null)
    if (!first) return { state: { ...s, turn: opp, ballInHand: 'none', options: [] }, foul: null, continues: false, placements: [], notes: [] }
    const g = groupOf(first.id)!
    const groups: [Group, Group] = me === 0 ? [g, otherGroup(g)] : [otherGroup(g), g]
    return {
      state: { ...s, phase: 'groups', groups, turn: me, ballInHand: 'none', options: [] },
      foul: null, continues: true, placements: [], notes: ['groupAssigned'],
    }
  }

  const continues = f.potted.some((p) => groupOf(p.id) === mine)
  return {
    state: { ...s, turn: continues ? me : opp, ballInHand: 'none', options: [] },
    foul: null, continues, placements: [], notes: [],
  }
}

export function decideEight(s: EightState, o: EightOption): EightState {
  if (s.phase !== 'decision') throw new Error('no decision pending')
  if (!s.options.includes(o)) throw new Error(`option ${o} not offered`)
  const base = { ...s, options: [] as EightOption[], groups: [null, null] as [null, null] }
  switch (o) {
    case 'acceptTable':
    case 'spotEightAndShoot':
      return { ...base, phase: 'open' }
    case 'bihKitchen':
      return { ...base, phase: 'open', ballInHand: 'kitchen' }
    case 'reBreakSelf':
    case 'reRack':
      return { ...base, phase: 'break', ballInHand: 'kitchen' }
    case 'reBreakOpponent':
      return { ...base, phase: 'break', turn: other(s.turn), ballInHand: 'kitchen' }
  }
}
