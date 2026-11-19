import type { Ball, Table, Vec2 } from './types.ts'

/** A table with its balls. Ball `id 0` is the cue ball; `balls` is kept in id order. */
export type World = { table: Table; balls: Ball[] }

/**
 * Testhilfe (test and bench helper): sets the cue ball's velocity to `speed` along `dir`,
 * without spin. Real strokes use `strikeCue` (cue.ts).
 */
export function strike(w: World, dir: Vec2, speed: number): void {
  const cue = w.balls.find((b) => b.id === 0)
  if (!cue) throw new Error('no cue ball')
  const l = Math.sqrt(dir.x * dir.x + dir.y * dir.y)
  if (!(l > 0)) throw new Error('strike direction must be non-zero')
  cue.v.x = (dir.x / l) * speed
  cue.v.y = (dir.y / l) * speed
  cue.w.x = 0
  cue.w.y = 0
  cue.w.z = 0
}

/**
 * Puts the cue ball back after it was potted: on the head spot (-L/4, 0); if that is
 * occupied, on the first free point along the head string (x = -L/4), stepping 2R
 * alternately to +y and -y.
 */
export function respotCue(w: World): void {
  const cue = w.balls.find((b) => b.id === 0)
  if (!cue) throw new Error('no cue ball')
  const { R, length, width } = w.table
  const x = -length / 4
  const free = (y: number) =>
    w.balls.every((b) => {
      if (b === cue || b.potted) return true
      const dx = b.p.x - x
      const dy = b.p.y - y
      return dx * dx + dy * dy >= 4 * R * R
    })
  let y = 0
  for (let k = 1; !free(y); k++) {
    y = (k % 2 === 1 ? 1 : -1) * 2 * R * Math.ceil(k / 2)
    if (Math.abs(y) > width / 2 - R) throw new Error('no free point on the head string')
  }
  cue.p = { x, y }
  cue.v = { x: 0, y: 0 }
  cue.w = { x: 0, y: 0, z: 0 }
  cue.z = 0
  cue.vz = 0
  cue.potted = false
}
