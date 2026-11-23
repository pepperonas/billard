import { decide, needsCall, needsNomination, newGame, type Game, type GameKind, type PlayInput, type World } from '../../shared/game/index.ts'
import { inD, inKitchen, placementFree } from '../../shared/rules/geometry.ts'
import { baulkX, D_RADIUS } from '../../shared/rules/spots.ts'
import { rng } from '../../shared/rng.ts'
import type { SimEvent } from '../../shared/sim/simulate.ts'
import type { Vec2 } from '../../shared/sim/types.ts'
import { Playback, recordSnaps } from '../../client/src/playback.ts'

/**
 * A seeded set of recorded strokes for playback properties (slow motion, camera): whole games of random strokes —
 * 70 % aimed roughly at a ball, power 0.3–8, spin a, b ∈ [−0.6, 0.6], 5 % jumps — each recorded as the worker does
 * (`recordSnaps`). The same set the slow-motion investigation of 2026-11-23 measured (2785 strokes over 30 seeds);
 * `seededStrokes(n)` takes seeds 1, 2, … until it has at least `n` strokes.
 */
export type RecordedStroke = { tag: string; pb: Playback; events: SimEvent[]; world: World }

const unit = (v: Vec2): Vec2 => {
  const l = Math.hypot(v.x, v.y)
  return { x: v.x / l, y: v.y / l }
}

function randomPlace(g: Game, r: () => number): Vec2 {
  const t = g.world.table
  const R = t.R
  const zone = g.rules.ballInHand
  for (let k = 0; k < 1000; k++) {
    const p: Vec2 = zone === 'd' ? { x: baulkX(t) - r() * D_RADIUS, y: (2 * r() - 1) * D_RADIUS } : { x: (2 * r() - 1) * (t.length / 2 - R), y: (2 * r() - 1) * (t.width / 2 - R) }
    if (zone === 'd' && !inD(t, p)) continue
    if (zone === 'kitchen' && !inKitchen(t, p)) continue
    if (placementFree(g.world, 0, p)) return p
  }
  throw new Error('no free placement found')
}

function game(kind: GameKind, seed: number, cap: number, out: RecordedStroke[]): void {
  const g = newGame(kind, seed, 0)
  const r = rng((seed * 7919 + 77) >>> 0)
  let shots = 0
  while (g.rules.phase !== 'over' && shots < cap) {
    if (g.rules.phase === 'decision') {
      const o = g.rules.options as string[]
      decide(g, o[Math.floor(r() * o.length)] as never)
      continue
    }
    const place = g.rules.ballInHand !== 'none' ? randomPlace(g, r) : undefined
    const cue = place ?? g.world.balls.find((b) => b.id === 0)!.p
    const others = g.world.balls.filter((b) => b.id !== 0 && !b.potted)
    const tgt = others[Math.floor(r() * others.length)]
    const dir = r() < 0.7 && tgt ? unit({ x: tgt.p.x - cue.x + (r() - 0.5) * 0.04, y: tgt.p.y - cue.y + (r() - 0.5) * 0.04 }) : unit({ x: r() - 0.5, y: r() - 0.5 })
    const jump = r() < 0.05
    const input: PlayInput = { shot: { dir, power: 0.3 + 7.7 * r() ** 1.5, a: (2 * r() - 1) * 0.6, b: (2 * r() - 1) * 0.6, elev: jump ? 0.5 + 0.4 * r() : 0.087 + 0.3 * r() * r() } }
    if (place) input.place = place
    if (needsCall(g)) input.call = Math.floor(r() * 6)
    if (needsNomination(g.rules)) {
      const cols = [16, 17, 18, 19, 20, 21].filter((id) => g.world.balls.some((b) => b.id === id && !b.potted))
      input.nominate = cols[0] ?? 21
    }
    const { result, snaps } = recordSnaps(g, input)
    if (!result.ok) break
    out.push({ tag: `${kind}:${seed}:${shots}`, pb: new Playback(snaps, result.events), events: result.events, world: structuredClone(g.world) })
    shots++
  }
}

export function seededStrokes(min: number): RecordedStroke[] {
  const out: RecordedStroke[] = []
  for (let seed = 1; out.length < min; seed++) {
    game('8ball', seed, 80, out)
    game('snooker', seed, 120, out)
  }
  return out
}
