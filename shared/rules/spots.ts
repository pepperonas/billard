import type { Table, Vec2 } from '../sim/types.ts'

/** Snooker: distance of the baulk line from the baulk cushion (m). */
export const BAULK_FROM_CUSHION = 0.737
/** Snooker: radius of the D around the brown spot (m). */
export const D_RADIUS = 0.292
/** Snooker: distance of the black spot from the top cushion (m). */
export const BLACK_FROM_CUSHION = 0.324

/** x of the snooker baulk line (origin = table centre, +x towards the black). */
export function baulkX(t: Table): number {
  return -t.length / 2 + BAULK_FROM_CUSHION
}

/** Pool: head string `x = -L/4`, head spot `(-L/4, 0)`, foot spot `(+L/4, 0)`. */
export function poolSpots(t: Table): { headX: number; head: Vec2; foot: Vec2 } {
  return { headX: -t.length / 4, head: { x: -t.length / 4, y: 0 }, foot: { x: t.length / 4, y: 0 } }
}

/**
 * Snooker colour spots by ball id: 16 yellow `(baulk, -0.292)`, 17 green `(baulk, +0.292)`,
 * 18 brown `(baulk, 0)`, 19 blue `(0, 0)`, 20 pink `(+L/4, 0)`, 21 black `(+L/2 - 0.324, 0)`.
 */
export function snookerSpots(t: Table): Record<number, Vec2> {
  const baulk = baulkX(t)
  return {
    16: { x: baulk, y: -D_RADIUS },
    17: { x: baulk, y: D_RADIUS },
    18: { x: baulk, y: 0 },
    19: { x: 0, y: 0 },
    20: { x: t.length / 4, y: 0 },
    21: { x: t.length / 2 - BLACK_FROM_CUSHION, y: 0 },
  }
}
