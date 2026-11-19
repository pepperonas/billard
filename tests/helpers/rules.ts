import { makeTable } from '../../shared/sim/table.ts'
import type { World } from '../../shared/sim/world.ts'
import type { Ball } from '../../shared/sim/types.ts'
import type { ShotFacts } from '../../shared/rules/types.ts'

export const pool = makeTable('pool')

export const ball = (id: number, x: number, y: number, potted = false): Ball => ({
  id, p: { x, y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted,
})

/** Hand-built facts: an ordinary shot that hit ball `firstHit` (default none) and touched a cushion afterwards. */
export function facts(f: Partial<ShotFacts> = {}): ShotFacts {
  const firstHit = f.firstHit ?? null
  return {
    firstHit,
    firstHitTie: f.firstHitTie ?? (firstHit === null ? [] : [firstHit]),
    railAfterContact: f.railAfterContact ?? firstHit !== null,
    railBallsOnBreak: f.railBallsOnBreak ?? 0,
    potted: f.potted ?? [],
    offTable: f.offTable ?? [],
    cueGone: f.cueGone ?? false,
    cueOffTable: f.cueOffTable ?? false,
    cueLandedBeforeContact: f.cueLandedBeforeContact ?? false,
  }
}

/**
 * Small pool world: cue ball at (−0.5, 0), the given object balls on a grid between x 0 and 0.3
 * (away from the foot spot and the kitchen). `pos` overrides single positions.
 */
export function poolWorld(ids: number[], pos: Record<number, { x: number; y: number }> = {}): World {
  const balls = [ball(0, -0.5, 0)]
  ids.forEach((id, k) => {
    const p = pos[id] ?? { x: (k % 5) * 0.07, y: -0.3 + Math.floor(k / 5) * 0.1 }
    balls.push(ball(id, p.x, p.y))
  })
  balls.sort((a, b) => a.id - b.id)
  return { table: pool, balls }
}

/** Copy of `w` with the given balls marked potted (the cue ball included if `cue`). */
export function afterPotting(w: World, ids: number[], cue = false): World {
  return {
    table: w.table,
    balls: w.balls.map((b) => ({ ...b, p: { ...b.p }, potted: b.potted || ids.includes(b.id) || (cue && b.id === 0) })),
  }
}

export const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
