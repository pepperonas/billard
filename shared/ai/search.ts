import { needsCall, needsNomination, type Game, type PlayInput } from '../game/game.ts'
import { rng } from '../rng.ts'
import type { Vec2 } from '../sim/types.ts'
import { cueClears, CUE_LENGTH, ELEV_MAX, minElevation } from '../game/cue-reach.ts'
import type { Shot } from '../sim/cue.ts'
import type { World } from '../sim/world.ts'
import { ballsOn, candidates, ELEV, placements, withCue } from './candidates.ts'
import { len, unit } from './geometry.ts'
import { LEVELS } from './levels.ts'
import { perturb } from './noise.ts'
import { score, simulateMove, type Outcome } from './score.ts'
import type { AiLevel, Candidate } from './types.ts'

export type Searched = { input: PlayInput; value: number; sims: number }

/** Placements tried with ball in hand (the best by ease first). */
const MAX_STARTS = 4
/** Candidates that get the lookahead, and its simulations per candidate. */
const LOOK_TOP = 3
const LOOK_SIMS = 30
const LOOK_WEIGHT = 0.5
const FALLBACK_POWER = 4

const inputOf = (c: Candidate, shot = c.shot): PlayInput => {
  const i: PlayInput = { shot }
  if (c.place) i.place = { x: c.place.x, y: c.place.y }
  if (c.call !== undefined) i.call = c.call
  if (c.nominate !== undefined) i.nominate = c.nominate
  return i
}

/** Pots and banks by ease (stable), safeties and the break after them. */
function order(cs: Candidate[]): Candidate[] {
  const rank = (c: Candidate) => (c.kind === 'pot' || c.kind === 'bank' ? 0 : 1)
  return cs
    .map((c, k) => ({ c, k }))
    .sort((x, y) => rank(x.c) - rank(y.c) || y.c.ease - x.c.ease || x.k - y.k)
    .map((x) => x.c)
}

function startsOf(g: Game): Vec2[] {
  if (g.rules.ballInHand !== 'none') return placements(g).slice(0, MAX_STARTS)
  const cue = g.world.balls.find((b) => b.id === 0)
  return cue && !cue.potted ? [cue.p] : []
}

/** Medium-power centre hit at the nearest ball on (any object ball if none is on). */
function fallback(g: Game, starts: Vec2[]): Candidate {
  const w = g.world
  const t = w.table
  const cue = starts[0] ?? placements(g)[0] ?? { x: 0, y: 0 }
  const on = ballsOn(g)
  const pool = w.balls.filter((b) => b.id !== 0 && !b.potted && (on.length === 0 || on.includes(b.id)))
  let target = pool[0]
  for (const b of pool) if (len({ x: b.p.x - cue.x, y: b.p.y - cue.y }) < len({ x: target!.p.x - cue.x, y: target!.p.y - cue.y })) target = b
  const to = target ? target.p : { x: cue.x + 1, y: cue.y }
  const c: Candidate = { kind: 'safety', target: target ? target.id : null, pocket: null, shot: { dir: unit({ x: to.x - cue.x, y: to.y - cue.y }), power: FALLBACK_POWER, a: 0, b: 0, elev: ELEV }, ease: 0 }
  if (g.rules.ballInHand !== 'none') c.place = { x: cue.x, y: cue.y }
  if (g.rules.kind === '8ball' && needsCall(g)) {
    let near = 0
    t.pockets.forEach((pk, pi) => {
      if (len({ x: pk.c.x - to.x, y: pk.c.y - to.y }) < len({ x: t.pockets[near]!.c.x - to.x, y: t.pockets[near]!.c.y - to.y })) near = pi
    })
    c.call = near
  }
  if (g.rules.kind === 'snooker' && needsNomination(g.rules) && target && target.id >= 16 && target.id <= 21 && !(g.rules.freeBall && target.id === g.rules.on))
    c.nominate = target.id
  return c
}

/**
 * The stroke as it will be played (ruling R10): the cue never sinks below the lowest elevation that clears the rails
 * and balls behind the cue ball (`minElevation`, the same limit the person's controls keep), so `elev` becomes
 * max(elev, minimum). `null` when no elevation up to ELEV_MAX clears (no stroke in that direction).
 */
export function reachable(w: World, shot: Shot): Shot | null {
  const tip = { a: shot.a, b: shot.b }
  if (cueClears(w, 0, shot.dir, shot.elev, CUE_LENGTH, tip)) return shot
  const m = minElevation(w, 0, shot.dir, CUE_LENGTH, tip)
  if (m === Infinity) return null
  return m > shot.elev ? { ...shot, elev: m } : shot
}

/** The last-resort stroke (no candidate at all): lifted, or blocked: the cue as high as it goes. */
const lifted = (w: World, shot: Shot): Shot => reachable(w, shot) ?? { ...shot, elev: ELEV_MAX }

/**
 * Value of a perturbed sample whose direction no elevation clears: the cue cannot strike there, so it counts as the
 * worst foul (−1 and the opponent's best position, 1). No simulation is run for it.
 */
export const BLOCKED_VALUE = -2
/** The executed stroke draws its error again (up to this often) while the drawn direction is blocked. */
const REDRAWS = 8

/** The candidates from `start`, each lifted to the elevation it will be played with; blocked ones are dropped. */
export function reachOf(g: Game, start: Vec2): { cs: Candidate[]; world: World } {
  const world = withCue(g.world, start)
  const cs: Candidate[] = []
  for (const c of candidates(g, start)) {
    const shot = reachable(world, c.shot)
    if (shot) cs.push(shot === c.shot ? c : { ...c, shot })
  }
  return { cs, world }
}

type Scored = { c: Candidate; base: number; out: Outcome; value: number }

/**
 * The computer's stroke: each candidate is simulated with the real physics and scored (success,
 * cue-ball position, risk). Deterministic per (game, level, seed). `budget` overrides the level's
 * simulation budget, which is a hard cap (lookahead included); `count.sims` receives the count, and `count.inputs`
 * (when given) every input simulated from this position, `count.ahead` every lookahead stroke with its position
 * (tests: each is a stroke as it will be played), `count.blocked` (when given) the perturbed samples that landed on a
 * blocked direction (scored BLOCKED_VALUE, not simulated).
 * The returned shot carries one more `perturb` (the execution error). Every stroke evaluated and returned is lifted
 * to the elevation it will really be played with (`reachable`, ruling R10).
 */
export function chooseShot(g: Game, level: AiLevel, seed: number, count?: { sims: number; inputs?: PlayInput[]; ahead?: { game: Game; input: PlayInput }[]; blocked?: number }, budget?: number): Searched {
  if (g.rules.phase === 'over' || g.rules.phase === 'decision') throw new Error(`chooseShot: no stroke in phase ${g.rules.phase}`)
  const p = LEVELS[level]
  const cap = Math.max(1, Math.floor(budget ?? p.budget[g.kind]))
  const r = rng((seed ^ Math.imul(g.shotNo + 1, 0x9e3779b9)) >>> 0)
  const me = g.rules.turn
  let sims = 0
  const sim = (input: PlayInput) => {
    sims++
    count?.inputs?.push(input)
    return simulateMove(g, input)
  }

  const starts = startsOf(g)
  // each candidate remembers the world it is struck from (the cue ball at its start), for lifting perturbed copies
  const from = new Map<Candidate, World>()
  let cs = order(
    starts.flatMap((st) => {
      const { cs: list, world } = reachOf(g, st)
      for (const c of list) from.set(c, world)
      return list
    }),
  )
  if (cs.length === 0) {
    const fb = fallback(g, starts)
    const world = withCue(g.world, fb.place ?? starts[0] ?? g.world.balls.find((b) => b.id === 0)!.p)
    const c = { ...fb, shot: lifted(world, fb.shot) }
    from.set(c, world)
    cs = [c]
  }
  // a perturbed copy lifted like the clean one; null when the error turned it into a blocked direction (R10)
  const noisy = (c: Candidate) => reachable(from.get(c)!, perturb(c.shot, p, r))
  // the stroke played: the error is drawn again while it lands on a blocked direction, at last the clean stroke
  const execute = (c: Candidate): Shot => {
    for (let i = 0; i < REDRAWS; i++) {
      const s = noisy(c)
      if (s) return s
    }
    return c.shot
  }

  // budget: top-k with `samples` noisy runs is reserved first, the rest goes to one clean run each
  const samples = Math.max(1, p.samples)
  const topK = Math.min(Math.ceil(cap / 3 / samples), Math.floor(cap / (samples + 1)))
  const first = Math.max(1, Math.min(cs.length, Math.floor(cap / samples), cap - topK * samples))
  const kept = cs.slice(0, first)

  // 1. one unperturbed run each
  const scored: Scored[] = kept.map((c) => {
    const out = sim(inputOf(c))
    const base = score(out, me, p)
    return { c, base, out, value: base }
  })
  const byBase = scored
    .map((s, k) => ({ s, k }))
    .sort((x, y) => y.s.base - x.s.base || x.k - y.k)
    .map((x) => x.s)

  // 2. risk: the best k with `samples` perturbed copies, value = mean score
  const k = Math.min(byBase.length, topK, Math.floor((cap - sims) / samples))
  const finalists = k > 0 ? byBase.slice(0, k) : byBase.slice(0, 1)
  if (k > 0)
    for (const s of finalists) {
      let sum = 0
      for (let i = 0; i < samples; i++) {
        const shot = noisy(s.c)
        if (!shot && count && count.blocked !== undefined) count.blocked++
        sum += shot ? score(sim(inputOf(s.c, shot)), me, p) : BLOCKED_VALUE
      }
      s.value = sum / samples
    }

  // 3. lookahead: the shooter's best clean next stroke from the clean outcome
  if (p.lookahead) {
    const top = finalists
      .map((s, i) => ({ s, i }))
      .sort((x, y) => y.s.value - x.s.value || x.i - y.i)
      .slice(0, LOOK_TOP)
      .map((x) => x.s)
    for (const s of top) {
      if (!s.out.continues || s.out.after.rules.phase === 'over' || s.out.after.rules.phase === 'decision') continue
      const left = Math.min(LOOK_SIMS, cap - sims)
      if (left <= 0) break
      const next = s.out.after
      const ncs = order(startsOf(next).flatMap((st) => reachOf(next, st).cs)).slice(0, left)
      let best = -Infinity
      for (const c of ncs) {
        sims++
        count?.ahead?.push({ game: next, input: inputOf(c) })
        best = Math.max(best, score(simulateMove(next, inputOf(c)), me, p))
      }
      if (best > -Infinity) s.value += LOOK_WEIGHT * best
    }
  }

  let pick = finalists[0]!
  for (const s of finalists) if (s.value > pick.value) pick = s
  if (count) count.sims = sims
  return { input: inputOf(pick.c, execute(pick.c)), value: pick.value, sims }
}
