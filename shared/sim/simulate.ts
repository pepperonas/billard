import type { Ball } from './types.ts'
import type { World } from './world.ts'
import { clothStep } from './cloth.ts'
import { collideBalls, touching } from './ball-ball.ts'
import { bounceCushion, cushionContact } from './cushion.ts'

/**
 * `speed` is the impact normal speed for `ball`/`cushion` and the ball's speed at capture
 * for `pocket`. `b` is set only for `ball` (a < b, array order). `t` is the end of the
 * substep in which the event happened.
 */
export type SimEvent = { t: number; type: 'ball' | 'cushion' | 'pocket'; a: number; b?: number; speed: number }

export const DT = 1 / 1000
export const MAX_TIME = 60
const PASSES = 4

const still = (b: Ball) => b.v.x === 0 && b.v.y === 0 && b.w.x === 0 && b.w.y === 0 && b.w.z === 0

let dirty = new Uint8Array(0)

/**
 * Advances the world by `dt`, starting at time `t`, appending events. Substeps so that no
 * ball moves more than R/4 per substep. Per substep: cloth for every moving ball, contacts
 * in fixed order (ball pairs i<j, then ball x segment in index order, up to 4 passes while
 * impacts occur), then pockets. Resting balls skip the cloth but take part in contacts.
 */
export function step(w: World, dt: number, t: number, events: SimEvent[]): void {
  const { balls, table } = w
  const { R, m, physics: ph, cushions, pockets } = table
  const nb = balls.length
  if (dirty.length < nb) dirty = new Uint8Array(nb)
  // segments all lie on or outside the cushion lines: a centre further than R inside cannot touch one
  const sx = table.length / 2 - R
  const sy = table.width / 2 - R

  let maxV = 0
  for (let i = 0; i < nb; i++) {
    const b = balls[i]!
    if (b.potted) continue
    maxV = Math.max(maxV, Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y))
  }
  const n = Math.max(1, Math.ceil((maxV * dt) / (R / 4)))
  const h = dt / n

  for (let s = 0; s < n; s++) {
    const ts = t + (s + 1) * h
    for (let i = 0; i < nb; i++) {
      const b = balls[i]!
      dirty[i] = 0
      if (!b.potted && !still(b)) clothStep(b, R, ph, h)
    }

    for (let pass = 0; pass < PASSES; pass++) {
      let hit = false
      for (let i = 0; i < nb; i++) {
        const a = balls[i]!
        if (a.potted) continue
        for (let j = i + 1; j < nb; j++) {
          const b = balls[j]!
          // fresh check: a may have been hit by an earlier j in this pass
          if (b.potted || (dirty[i] === 0 && dirty[j] === 0 && still(a) && still(b)) || !touching(a, b, R)) continue
          dirty[i] = 1
          dirty[j] = 1
          const sp = collideBalls(a, b, R, m, ph)
          if (sp > 0) {
            events.push({ t: ts, type: 'ball', a: a.id, b: b.id, speed: sp })
            hit = true
          }
        }
      }
      for (let i = 0; i < nb; i++) {
        const b = balls[i]!
        if (b.potted || (Math.abs(b.p.x) < sx && Math.abs(b.p.y) < sy)) continue
        for (let k = 0; k < cushions.length; k++) {
          const c = cushionContact(b, cushions[k]!, R)
          if (!c) continue
          dirty[i] = 1
          const sp = bounceCushion(b, c.n, c.depth, R, m, ph)
          if (sp > 0) {
            events.push({ t: ts, type: 'cushion', a: b.id, speed: sp })
            hit = true
          }
        }
      }
      if (!hit) break
    }

    for (let i = 0; i < nb; i++) {
      const b = balls[i]!
      if (b.potted || (still(b) && dirty[i] === 0)) continue
      for (let k = 0; k < pockets.length; k++) {
        const p = pockets[k]!
        const dx = b.p.x - p.c.x
        const dy = b.p.y - p.c.y
        if (dx * dx + dy * dy < p.r * p.r) {
          const speed = Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y)
          b.potted = true
          b.v.x = 0
          b.v.y = 0
          b.w.x = 0
          b.w.y = 0
          b.w.z = 0
          events.push({ t: ts, type: 'pocket', a: b.id, speed })
          break
        }
      }
    }
  }
}

/**
 * Steps with DT until every unpotted ball rests or MAX_TIME is reached. `onFrame` is
 * called every `frameEvery` steps (about 60 Hz at the default 16).
 */
export function simulate(
  w: World,
  onFrame?: (t: number, w: World) => void,
  frameEvery = 16,
): { events: SimEvent[]; time: number } {
  const events: SimEvent[] = []
  const maxSteps = Math.floor(MAX_TIME / DT + 0.5)
  let k = 0
  while (k < maxSteps) {
    if (w.balls.every((b) => b.potted || still(b))) break
    step(w, DT, k * DT, events)
    k++
    if (onFrame && k % frameEvery === 0) onFrame(k * DT, w)
  }
  return { events, time: k * DT }
}
