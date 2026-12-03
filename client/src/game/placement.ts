import { baulkX, inD, inKitchen, placementFree, poolSpots, type World } from '../../../shared/game/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import type { Snapshot } from '../playback.ts'

/** Where a ball may be put by hand: `anywhere` on the cloth, behind the head string (`kitchen`) or in the D. */
export type Zone = 'anywhere' | 'kitchen' | 'd'

const CUE = 0

/** Debug only (`&floatcue=1`): the placed cue ball keeps the height it was lost at (the e2e check's broken variant). */
export const placementDebug = { floatCue: false }

/**
 * Whether ball `id` may be put at `p` by hand: a finite point inside the zone, on the cloth (the ball's whole
 * footprint inside the cushion noses) and free (`placementFree`: no overlap with another ball on the table). The game
 * layer checks zone + free for a cue ball in hand; the cloth bound matters for the training mode's free moves (the
 * game's zones lie on the cloth anyway).
 */
export function placeOk(w: World, zone: Zone, p: Vec2, id = CUE): boolean {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false
  const t = w.table
  if (Math.abs(p.x) > t.length / 2 - t.R || Math.abs(p.y) > t.width / 2 - t.R) return false
  if (zone === 'kitchen' && !inKitchen(t, p)) return false
  if (zone === 'd' && !inD(t, p)) return false
  return placementFree(w, id, p)
}

/** `placeOk` with a millimetre of air to every other ball, so a stroke never starts in a contact. */
function roomy(w: World, zone: Zone, p: Vec2, id: number): boolean {
  if (!placeOk(w, zone, p, id)) return false
  const min = 2 * w.table.R + 0.001
  return w.balls.every((b) => b.id === id || b.potted || (b.p.x - p.x) ** 2 + (b.p.y - p.y) ** 2 >= min * min)
}

/**
 * A suggested free spot for ball `id` in `zone` (the starting point of a placement): where it lies now if that is
 * allowed, else the natural spot of the zone (behind the head string / in the D / the baulk end), else the nearest
 * free point of a 1 cm grid round it; null if nothing is free.
 */
export function freeSpot(w: World, zone: Zone, id = CUE): Vec2 | null {
  const t = w.table
  const ball = w.balls.find((b) => b.id === id)
  if (ball && !ball.potted && roomy(w, zone, ball.p, id)) return { ...ball.p }
  const snooker = t.kind === 'snooker'
  const want = zone === 'kitchen' ? { x: poolSpots(t).headX - 0.06, y: 0 } : zone === 'd' || snooker ? { x: baulkX(t) - 0.12, y: 0.08 } : { x: -t.length / 4, y: 0 }
  if (roomy(w, zone, want, id)) return want
  const scan = (ok: (p: Vec2) => boolean): Vec2 | null => {
    let best: Vec2 | null = null
    let bestD = Infinity
    for (let x = -t.length / 2; x <= t.length / 2; x += 0.01)
      for (let y = -t.width / 2; y <= t.width / 2; y += 0.01) {
        const d = (x - want.x) ** 2 + (y - want.y) ** 2
        if (d < bestD && ok({ x, y })) {
          best = { x, y }
          bestD = d
        }
      }
    return best
  }
  return scan((p) => roomy(w, zone, p, id)) ?? (placeOk(w, zone, want, id) ? want : scan((p) => placeOk(w, zone, p, id)))
}

/**
 * The pockets in the order of their on-screen numbers 1–6 (keys 1–6 call them): the far long side (y > 0) from left
 * to right, then the near one. Values are indices into `table.pockets`.
 */
export function pocketOrder(w: World): number[] {
  const pk = w.table.pockets
  const idx = pk.map((_, i) => i)
  const far = idx.filter((i) => pk[i]!.c.y > 0).sort((a, b) => pk[a]!.c.x - pk[b]!.c.x)
  const near = idx.filter((i) => pk[i]!.c.y < 0).sort((a, b) => pk[a]!.c.x - pk[b]!.c.x)
  return [...far, ...near]
}

/**
 * The rest picture of the table with the cue ball in hand put at `placed` (null: nothing placed): every ball where the
 * world has it, the placed cue ball on the cloth (z = 0, not potted). The world keeps a cue ball in hand at the height
 * it was lost at (a ball that jumped off the table: several decimetres up), so its `z` must never be carried over.
 * The list and its balls are frozen (shared between calls).
 */
export function restBalls(w: World, placed: Vec2 | null): Snapshot['balls'] {
  const balls = w.balls.map((b) => {
    const put = b.id === CUE && placed !== null
    const at = put ? placed : b.p
    return Object.freeze({ id: b.id, x: at.x, y: at.y, z: put && !placementDebug.floatCue ? 0 : b.z, wx: 0, wy: 0, wz: 0, potted: put ? false : b.potted, out: false })
  })
  return Object.freeze(balls) as Snapshot['balls']
}
