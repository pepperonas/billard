import { decide, gameHash, needsCall, needsNomination, newGame, play, type Game, type GameKind, type NewGameOptions, type PlayInput } from '../../shared/game/index.ts'
import type { SnookerState } from '../../shared/game/index.ts'
import { groupOf } from '../../shared/rules/eightball.ts'
import { inD, inKitchen, placementFree } from '../../shared/rules/geometry.ts'
import { baulkX, D_RADIUS } from '../../shared/rules/spots.ts'
import { rng } from '../../shared/rng.ts'
import type { Vec2 } from '../../shared/sim/types.ts'

/**
 * Seeded whole-game fuzz: a bot driven only by `rng(seed)` plays complete games through the
 * public game API. Most shots aim (ghost ball) at a random ball on towards the best pocket with
 * random jitter, power and spin; the rest are fully random strokes (some of them jumps).
 * Placements are random valid points in the zone, calls / nominations are given when needed
 * (sometimes a random colour), decisions are random among the offered options.
 * Every game must reach `over` within the shot cap, nothing may throw, and a second run with the
 * same seed must end with the identical `gameHash`.
 */

/** Shot caps (strokes, decisions not counted); measured maxima: snooker 194, 8-ball 56 (see CLAUDE.md). */
export const CAP: Record<GameKind, number> = { snooker: 400, '8ball': 200 }

const REDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
const COLOURS = [16, 17, 18, 19, 20, 21]

const unit = (v: Vec2): Vec2 => {
  const l = Math.sqrt(v.x * v.x + v.y * v.y)
  return { x: v.x / l, y: v.y / l }
}
const up = (g: Game, id: number) => g.world.balls.some((b) => b.id === id && !b.potted)

/** Random valid cue ball placement in the current ball-in-hand zone. */
function randomPlace(g: Game, r: () => number): Vec2 {
  const t = g.world.table
  const R = t.R
  const zone = g.rules.ballInHand
  for (let k = 0; k < 1000; k++) {
    let p: Vec2
    if (zone === 'd') p = { x: baulkX(t) - r() * D_RADIUS, y: (2 * r() - 1) * D_RADIUS }
    else p = { x: (2 * r() - 1) * (t.length / 2 - R), y: (2 * r() - 1) * (t.width / 2 - R) }
    if (zone === 'd' && !inD(t, p)) continue
    if (zone === 'kitchen' && !inKitchen(t, p)) continue
    if (placementFree(g.world, 0, p)) return p
  }
  throw new Error('no free placement found')
}

/** Ids the shooter may legally hit first (approximation for aiming only). */
function targets(g: Game): number[] {
  const r = g.rules
  if (r.kind === '8ball') {
    if (needsCall(g)) return [8]
    const mine = r.groups[r.turn]
    return [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].filter((id) => up(g, id) && (mine === null || groupOf(id) === mine))
  }
  if (r.on === 'red') return REDS.filter((id) => up(g, id))
  if (r.on === 'colour') return COLOURS.filter((id) => up(g, id))
  return [r.on]
}

/** One bot stroke input (the cue ball position is `cue`). */
function botInput(g: Game, r: () => number, cue: Vec2): { input: PlayInput; aimedPocket: number | null; target: number | null } {
  const t = g.world.table
  const spin = () => (2 * r() - 1) * 0.3
  const rules = g.rules
  if (rules.kind === '8ball' && rules.phase === 'break')
    return { input: { shot: { dir: unit({ x: 1, y: (2 * r() - 1) * 0.02 }), power: 6 + 2 * r(), a: spin(), b: spin(), elev: 0 } }, aimedPocket: null, target: null }
  const ids = targets(g)
  if (r() < 0.85 && ids.length > 0) {
    const id = ids[Math.floor(r() * ids.length)]!
    const T = g.world.balls.find((b) => b.id === id)!.p
    let best = -2
    let dir: Vec2 = unit({ x: T.x - cue.x, y: T.y - cue.y })
    let pocket = 0
    t.pockets.forEach((pk, k) => {
      const u = unit({ x: pk.c.x - T.x, y: pk.c.y - T.y })
      const G = { x: T.x - 2 * t.R * u.x, y: T.y - 2 * t.R * u.y }
      const a = { x: G.x - cue.x, y: G.y - cue.y }
      if (a.x * a.x + a.y * a.y < 1e-8) return
      const ua = unit(a)
      const q = ua.x * u.x + ua.y * u.y
      if (q > best) {
        best = q
        dir = ua
        pocket = k
      }
    })
    const j = (2 * r() - 1) * 0.004
    dir = unit({ x: dir.x - j * dir.y, y: dir.y + j * dir.x })
    const jump = r() < 0.03
    return {
      input: { shot: { dir, power: 1 + 3 * r(), a: spin(), b: spin(), elev: jump ? 0.5 + 0.3 * r() : 0.15 * r() } },
      aimedPocket: pocket,
      target: id,
    }
  }
  const ang = { x: 2 * r() - 1, y: 2 * r() - 1 }
  const dir = ang.x === 0 && ang.y === 0 ? { x: 1, y: 0 } : unit(ang)
  const jump = r() < 0.1
  return {
    input: { shot: { dir, power: 0.3 + 5 * r(), a: spin() * 2, b: spin() * 2, elev: jump ? 0.5 + 0.4 * r() : 0.3 * r() } },
    aimedPocket: null,
    target: null,
  }
}

export type Run = { hash: string; shots: number; decisions: number; over: boolean; winner: number | null; scores?: [number, number] }

export function runGame(kind: GameKind, seed: number, opts: NewGameOptions = {}): Run {
  const g = newGame(kind, seed, (seed & 1) as 0 | 1, opts)
  const r = rng((seed * 7919 + (kind === 'snooker' ? 13 : 0)) >>> 0)
  let shots = 0
  let decisions = 0
  while (g.rules.phase !== 'over' && shots < CAP[kind]) {
    if (g.rules.phase === 'decision') {
      const opts = g.rules.options as string[]
      const res = decide(g, opts[Math.floor(r() * opts.length)] as never)
      if (!res.ok) throw new Error(`decision refused: ${res.reason}`)
      decisions++
      if (decisions > 10 * CAP[kind]) throw new Error('decision loop')
      continue
    }
    const place = g.rules.ballInHand !== 'none' ? randomPlace(g, r) : undefined
    const cue = place ?? g.world.balls.find((b) => b.id === 0)!.p
    const { input, aimedPocket, target } = botInput(g, r, cue)
    if (place) input.place = place
    if (needsCall(g)) input.call = aimedPocket ?? Math.floor(r() * g.world.table.pockets.length)
    if (needsNomination(g.rules)) {
      const cols = COLOURS.filter((id) => up(g, id))
      input.nominate = target !== null && target >= 16 && r() < 0.9 ? target : (cols[Math.floor(r() * cols.length)] ?? 21)
    }
    const res = play(g, input)
    if (!res.ok) throw new Error(`shot refused: ${res.reason} (shot ${shots})`)
    shots++
  }
  const rules = g.rules
  return {
    hash: gameHash(g), shots, decisions, over: rules.phase === 'over', winner: rules.winner,
    scores: rules.kind === 'snooker' ? (rules as SnookerState).scores : undefined,
  }
}

