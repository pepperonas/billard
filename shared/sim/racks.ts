import type { Ball, Table } from './types.ts'

const mk = (id: number, x: number, y: number): Ball => ({
  id,
  p: { x, y },
  v: { x: 0, y: 0 },
  w: { x: 0, y: 0, z: 0 },
  z: 0,
  vz: 0,
  potted: false,
})

const SQRT3 = Math.sqrt(3)

/**
 * 8-ball rack: 15 balls in a triangle with the apex on the foot spot (+L/4, 0), rows
 * towards +x, the 8 in the middle of row 3. Neighbour distance d = 2R + jitter()*1e-5
 * (one draw per rack, so every neighbour pair is exactly d apart and never overlaps).
 * Cue ball (id 0) on the head spot (-L/4, 0). Returns ids 0..15 in order.
 */
export function rackPool(t: Table, jitter: () => number): Ball[] {
  const d = 2 * t.R + jitter() * 1e-5
  const fx = t.length / 4
  const ids = [1, 2, 3, 4, 8, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15] // row-major; index 4 = row 3 middle
  const balls: Ball[] = [mk(0, -t.length / 4, 0)]
  let k = 0
  for (let row = 0; row < 5; row++)
    for (let i = 0; i <= row; i++) {
      const id = ids[k++]!
      balls.push(mk(id, fx + row * d * (SQRT3 / 2), (i - row / 2) * d))
    }
  return balls.sort((a, b) => a.id - b.id)
}

/**
 * Snooker rack (WPBSA, from the table centre, x towards the black end).
 * Ids: 0 cue, 1-15 reds, 16 yellow, 17 green, 18 brown, 19 blue, 20 pink, 21 black.
 * Baulk line x = -L/2 + 0.737; D radius 0.292. Looking from the baulk end up the table
 * (+x), yellow is on the right (y = -0.292) and green on the left (y = +0.292); brown on
 * the baulk line centre, blue at the centre, pink at +L/4, black at L/2 - 0.324.
 * Reds: 5-row triangle towards +x, apex red 2R + 1e-3 behind the pink, rows sqrt(3)*R
 * apart, neighbours in a row 2R + 1e-5 apart. Cue ball in the D at (baulk - 0.15, 0.1).
 */
export function rackSnooker(t: Table): Ball[] {
  const R = t.R
  const baulk = -t.length / 2 + 0.737
  const pink = t.length / 4
  const balls: Ball[] = [mk(0, baulk - 0.15, 0.1)]
  const ax = pink + 2 * R + 1e-3
  const dy = 2 * R + 1e-5
  let id = 1
  for (let row = 0; row < 5; row++)
    for (let i = 0; i <= row; i++) balls.push(mk(id++, ax + row * SQRT3 * R, (i - row / 2) * dy))
  balls.push(mk(16, baulk, -0.292))
  balls.push(mk(17, baulk, 0.292))
  balls.push(mk(18, baulk, 0))
  balls.push(mk(19, 0, 0))
  balls.push(mk(20, pink, 0))
  balls.push(mk(21, t.length / 2 - 0.324, 0))
  return balls
}
