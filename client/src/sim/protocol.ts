import type { Game, PlayInput, PlayResult, SimEvent, World } from '../../../shared/game/index.ts'
import type { AiLevel, AiMove } from '../../../shared/ai/index.ts'
import type { Snapshot } from '../playback.ts'

/**
 * A game as it travels to the worker and back. `Game` is plain data (world, rules, seed, shot number, the world
 * before the last stroke; no functions, no class instances), so a structured clone is a complete, working copy:
 * `play`, `decide` and `gameHash` give the same on the clone as on the original (tests pin this).
 */
export type GameDTO = Game

/** Values per ball in a packed snapshot: x, y, z, wx, wy, wz, potted, out. */
export const PACK_PER_BALL = 8

/**
 * The snapshots of a stroke as ONE Float64Array (transferable, no per-ball objects in the message): per snapshot
 * a row of `1 + ids.length * PACK_PER_BALL` numbers, t first. The main thread builds `Snapshot` objects from it.
 */
export type PackedSnaps = { ids: number[]; count: number; data: Float64Array }

/** A free training stroke (no rules): the bare world, the shot and an optional cue ball placement. */
export type TrainInput = Pick<PlayInput, 'shot' | 'place'>
export type ToWorker = { id: number; game: GameDTO; input: PlayInput } | { id: number; train: World; input: TrainInput }
/** The answer to a training stroke: the world after it, the world just before it (cue ball placed) and the events. */
export type Trained = { world: World; before: World; events: SimEvent[] }
export type FromWorker =
  | { id: number; result: PlayResult; snaps: PackedSnaps; game: GameDTO }
  | { id: number; trained: Trained; snaps: PackedSnaps }
  | { id: number; error: string }

export function packSnaps(snaps: readonly Snapshot[]): PackedSnaps {
  const ids = snaps[0]?.balls.map((b) => b.id) ?? []
  const stride = 1 + ids.length * PACK_PER_BALL
  const data = new Float64Array(stride * snaps.length)
  snaps.forEach((s, i) => {
    let o = i * stride
    data[o++] = s.t
    for (const b of s.balls) {
      data[o++] = b.x
      data[o++] = b.y
      data[o++] = b.z
      data[o++] = b.wx
      data[o++] = b.wy
      data[o++] = b.wz
      data[o++] = b.potted ? 1 : 0
      data[o++] = b.out ? 1 : 0
    }
  })
  return { ids, count: snaps.length, data }
}

export function unpackSnaps(p: PackedSnaps): Snapshot[] {
  const { ids, data } = p
  const stride = 1 + ids.length * PACK_PER_BALL
  const out: Snapshot[] = []
  for (let i = 0; i < p.count; i++) {
    let o = i * stride
    const t = data[o++]!
    const balls = ids.map((id) => {
      const b = { id, x: data[o]!, y: data[o + 1]!, z: data[o + 2]!, wx: data[o + 3]!, wy: data[o + 4]!, wz: data[o + 5]!, potted: data[o + 6] === 1, out: data[o + 7] === 1 }
      o += PACK_PER_BALL
      return b
    })
    out.push({ t, balls })
  }
  return out
}

/** A request to the computer's worker: its move for the player on turn in `game`. */
export type ToAi = { id: number; game: GameDTO; level: AiLevel; seed: number }
export type FromAi = { id: number; move: AiMove } | { id: number; error: string }
