import { baulkX, decide, inD, inKitchen, needsCall, needsNomination, newGame, placementFree, poolSpots, type Game, type PlayInput } from '../../shared/game/index.ts'
import type { Shot, Vec2 } from '../../shared/sim/index.ts'
import type { ShotController } from './game/controller.ts'

/**
 * The temporary sandbox stroke (replaced by the real cue controls in step 5): drag away from the cue ball, release to
 * strike the opposite way, centred, with the default elevation. Everything the rules ask for before a stroke (ball in
 * hand, an 8-ball call, a snooker nomination, a pending decision) is picked automatically — sandbox only.
 */
export const MAX_POWER = 8
/** Cue speed per metre of drag on the cloth: half a metre gives the full 8 m/s. */
export const POWER_PER_M = 16
/** A shorter drag (a click on the ball) is no stroke. */
export const MIN_DRAG = 0.01
export const SANDBOX_ELEV = 0.087
/** Grab radius round the cue ball's picture (CSS px): at least a fingertip, more round a big ball close up. */
export const GRAB_PX = 44

const CUE = 0

export function dragToShot(cue: Vec2, pointer: Vec2): Shot | null {
  const dx = cue.x - pointer.x
  const dy = cue.y - pointer.y
  const l = Math.hypot(dx, dy)
  if (!(l >= MIN_DRAG)) return null
  return { dir: { x: dx / l, y: dy / l }, power: Math.min(MAX_POWER, l * POWER_PER_M), a: 0, b: 0, elev: SANDBOX_ELEV }
}

export function grabs(pxDist: number, ballRadiusPx: number): boolean {
  return pxDist <= Math.max(GRAB_PX, ballRadiusPx * 2.5)
}

/** The game layer's placement rule (zone + free spot), with a millimetre of air so the stroke never starts in a contact. */
function fits(g: Game, p: Vec2): boolean {
  const t = g.world.table
  const zone = g.rules.ballInHand
  if (zone === 'kitchen' && !inKitchen(t, p)) return false
  if (zone === 'd' && !inD(t, p)) return false
  if (!placementFree(g.world, CUE, p)) return false
  const min = 2 * t.R + 0.001
  return g.world.balls.every((b) => b.id === CUE || b.potted || (b.p.x - p.x) ** 2 + (b.p.y - p.y) ** 2 >= min * min)
}

/**
 * A free, valid spot for the cue ball when the rules give ball in hand: where it lies now if that is allowed,
 * else the natural spot of the zone (behind the head string / in the D / the baulk end), else the nearest free
 * point of a 1 cm grid round it. Null when no ball in hand is due (or, in theory, nothing is free).
 */
export function freeSpot(g: Game): Vec2 | null {
  if (g.rules.ballInHand === 'none') return null
  const t = g.world.table
  const cue = g.world.balls.find((b) => b.id === CUE)
  if (cue && !cue.potted && fits(g, cue.p)) return { ...cue.p }
  const zone = g.rules.ballInHand
  const want = zone === 'kitchen' ? { x: poolSpots(t).headX - 0.06, y: 0 } : zone === 'd' ? { x: baulkX(t) - 0.12, y: 0.08 } : { x: -t.length / 4, y: 0 }
  if (fits(g, want)) return want
  let best: Vec2 | null = null
  let bestD = Infinity
  const step = 0.01
  for (let x = -t.length / 2; x <= t.length / 2; x += step)
    for (let y = -t.width / 2; y <= t.width / 2; y += step) {
      const d = (x - want.x) ** 2 + (y - want.y) ** 2
      if (d < bestD && fits(g, { x, y })) {
        best = { x, y }
        bestD = d
      }
    }
  return best
}

/** The stroke input with whatever the rules require, picked automatically. */
export function sandboxInput(g: Game, shot: Shot, place?: Vec2 | null): PlayInput {
  const input: PlayInput = { shot }
  if (g.rules.ballInHand !== 'none') input.place = place ?? freeSpot(g) ?? undefined
  if (needsCall(g)) {
    // the pocket nearest the 8
    const eight = g.world.balls.find((b) => b.id === 8)!
    let best = 0
    g.world.table.pockets.forEach((pk, i) => {
      const a = g.world.table.pockets[best]!.c
      if (Math.hypot(pk.c.x - eight.p.x, pk.c.y - eight.p.y) < Math.hypot(a.x - eight.p.x, a.y - eight.p.y)) best = i
    })
    input.call = best
  }
  if (needsNomination(g.rules)) {
    // the first colour still on the table (yellow, green, … black)
    const colour = g.world.balls.filter((b) => b.id >= 16 && b.id <= 21 && !b.potted).sort((a, b) => a.id - b.id)[0]
    input.nominate = colour?.id ?? 16
  }
  return input
}

/** Ready for a stroke: a pending decision takes its first option; a finished game is replaced by a new one. */
export function ready(g: Game): Game {
  if (g.rules.phase === 'over') return newGame(g.kind, (g.seed + 1) >>> 0, 0)
  if (g.rules.phase === 'decision') {
    const first = g.rules.options[0]
    if (first !== undefined) decide(g, first)
  }
  return g
}

/**
 * `ready` on the controller, before a stroke and after one: a pending decision takes its first option, a finished
 * game is replaced by a new one (next seed), and a cue ball in hand is placed on its free spot.
 */
export function prepare(c: ShotController): void {
  const g = c.game
  if (g.rules.phase === 'over') c.reset((g.seed + 1) >>> 0)
  else if (g.rules.phase === 'decision') {
    const first = g.rules.options[0]
    if (first !== undefined) c.decide(first)
  }
  const spot = freeSpot(c.game)
  if (spot) c.placeCue(spot)
}

/**
 * The default stroke direction for the aim camera: towards the nearest object ball on the table (snooker with a red
 * on: the nearest red, not the baulk colours beside the D), else along +x.
 */
export function aimDir(g: Game, cue: Vec2): Vec2 {
  let best: Vec2 = { x: 1, y: 0 }
  let bestD = Infinity
  const r = g.rules
  const redOn = r.kind === 'snooker' && r.on === 'red' && g.world.balls.some((b) => b.id >= 1 && b.id <= 15 && !b.potted)
  for (const b of g.world.balls) {
    if (b.id === CUE || b.potted || (redOn && b.id > 15)) continue
    const d = Math.hypot(b.p.x - cue.x, b.p.y - cue.y)
    if (d > 1e-9 && d < bestD) {
      bestD = d
      best = { x: (b.p.x - cue.x) / d, y: (b.p.y - cue.y) / d }
    }
  }
  return best
}
