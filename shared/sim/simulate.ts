import type { Ball } from './types.ts'
import type { World } from './world.ts'
import { clothStep } from './cloth.ts'
import { flightStep, onTable } from './flight.ts'
import { CUE } from './cue.ts'
import { collideBalls, touching } from './ball-ball.ts'
import { bounceCushion, cushionContact } from './cushion.ts'

/**
 * Contact events have ONSET semantics: a `ball` / `cushion` event is emitted only when the
 * pair (ball-ball pair, or ball-segment pair) was not in contact in the previous substep,
 * where "in contact" lasts until the surfaces are more than CONTACT_RELEASE (1 mm) apart.
 * So a ball pressed against a rail or a settling cluster yields one event, not one per
 * micro-bounce. Impulses are applied every substep regardless.
 *
 * `speed` (m/s): normal impact speed (approach speed along the contact normal) for `ball`
 * and `cushion`; the ball's speed at capture for `pocket`. `b` is set only for `ball`
 * (a < b, array order). `seg` is set only for `cushion`: the index into `table.cushions` of
 * the segment (cushion or jaw) that was hit. `t` (s) is the end of the substep in which the event happened.
 *
 * `land`: an airborne ball hits the cloth, `speed` = vertical impact speed (only emitted above
 * CUE.restVz). `offTable`: the ball left the table (it is then `potted`), `speed` = its
 * horizontal speed at that moment.
 */
export type SimEvent = {
  t: number
  type: 'ball' | 'cushion' | 'pocket' | 'land' | 'offTable'
  a: number
  b?: number
  seg?: number
  speed: number
}

export const DT = 1 / 1000
export const MAX_TIME = 60
const PASSES = 4
/**
 * Contact memory is released only once the surfaces are more than this far apart (m), not
 * the instant they separate: a ball driven into a rail by spin bounces in micro-hops of a
 * few tenths of a millimetre, and each hop must not count as a new impact.
 */
export const CONTACT_RELEASE = 1e-3

const still = (b: Ball) =>
  b.v.x === 0 && b.v.y === 0 && b.w.x === 0 && b.w.y === 0 && b.w.z === 0 && b.z === 0 && b.vz === 0

/**
 * Per-simulation scratch and contact memory (no module-level state). Allocated once per
 * `simulate` call; `step` creates a throwaway one when called without it (every contact then
 * counts as an onset on that call).
 */
export type SimScratch = {
  /** ball and segment count the scratch was created for */
  nb: number
  ns: number
  dirty: Uint8Array
  wasMoving: Uint8Array
  /** ball was off the cloth at some point in the current substep */
  air: Uint8Array
  /** ball-ball contact flags, index i * nb + j (i < j), last substep / current substep */
  pair: Uint8Array
  pairNow: Uint8Array
  /** ball-segment contact flags, index i * ns + k */
  seg: Uint8Array
  segNow: Uint8Array
}

export function createScratch(w: World): SimScratch {
  const nb = w.balls.length
  const ns = w.table.cushions.length
  return {
    nb,
    ns,
    dirty: new Uint8Array(nb),
    wasMoving: new Uint8Array(nb),
    air: new Uint8Array(nb),
    pair: new Uint8Array(nb * nb),
    pairNow: new Uint8Array(nb * nb),
    seg: new Uint8Array(nb * ns),
    segNow: new Uint8Array(nb * ns),
  }
}

/**
 * Advances the world by `dt`, starting at time `t`, appending events. Substeps so that no
 * ball moves more than R/4 per substep. Per substep: cloth for every moving ball, contacts
 * in fixed order (ball pairs i<j, then ball x segment in index order, up to 4 passes while
 * impacts occur), then pockets. Resting balls skip the cloth but take part in contacts.
 *
 * Airborne balls (z > 0 or vz !== 0, see `flightStep`) fly instead of taking the cloth step;
 * the substep count includes |vz|. Cushions and jaws act only on balls with z <= railH.
 * Pockets capture only balls with z < R. A ball that was off the cloth in this substep and
 * whose centre is more than R beyond a cushion line (|x| > L/2 + R or |y| > W/2 + R) leaves
 * the table (`offTable`, potted, all speeds 0) — unless its centre is inside a pocket's
 * capture circle: there the pocket rule always has priority (a ball high over the pocket
 * keeps flying and is potted once z < R), so a ball ends with at most one of pocket/offTable.
 * Note: the brief only demands offTable for z > railH; a lower airborne ball beyond the line
 * (e.g. dropping onto the rail top, or out through a throat outside the capture circle) is
 * also off the table, so no ball can come to rest outside the field without an event.
 */
export function step(w: World, dt: number, t: number, events: SimEvent[], scratch?: SimScratch): void {
  const { balls, table } = w
  const { R, m, physics: ph, cushions, pockets } = table
  const nb = balls.length
  const ns = cushions.length
  const sc = scratch ?? createScratch(w)
  if (sc.nb !== nb || sc.ns !== ns) throw new Error('scratch does not match world')
  const { dirty, wasMoving, air } = sc
  const { railH } = table
  const hx = table.length / 2 + R
  const hy = table.width / 2 + R
  // segments all lie on or outside the cushion lines: a centre further than R inside cannot touch one
  const sx = table.length / 2 - R - CONTACT_RELEASE
  const sy = table.width / 2 - R - CONTACT_RELEASE
  const nearPair = (2 * R + CONTACT_RELEASE) * (2 * R + CONTACT_RELEASE)

  let maxV = 0
  for (let i = 0; i < nb; i++) {
    const b = balls[i]!
    if (b.potted) continue
    maxV = Math.max(maxV, Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y + b.vz * b.vz))
  }
  const n = Math.max(1, Math.ceil((maxV * dt) / (R / 4)))
  const h = dt / n

  for (let s = 0; s < n; s++) {
    const ts = t + (s + 1) * h
    for (let i = 0; i < nb; i++) {
      const b = balls[i]!
      dirty[i] = 0
      wasMoving[i] = 0
      air[i] = 0
      if (!b.potted && !still(b)) {
        wasMoving[i] = 1
        if (onTable(b)) clothStep(b, R, ph, h)
        else {
          air[i] = 1
          const { landed } = flightStep(b, ph, h)
          if (landed > CUE.restVz) events.push({ t: ts, type: 'land', a: b.id, speed: landed })
        }
      }
    }
    // contact memory: `pair`/`seg` = previous substep; `*Now` is rebuilt (entries of skipped resting pairs are carried over)
    sc.pairNow.set(sc.pair)
    sc.segNow.set(sc.seg)

    for (let pass = 0; pass < PASSES; pass++) {
      let hit = false
      for (let i = 0; i < nb; i++) {
        const a = balls[i]!
        if (a.potted) continue
        for (let j = i + 1; j < nb; j++) {
          const b = balls[j]!
          // fresh check: a may have been hit by an earlier j in this pass
          if (b.potted || (dirty[i] === 0 && dirty[j] === 0 && still(a) && still(b))) continue
          const key = i * nb + j
          if (!touching(a, b, R)) {
            if (pass === 0) {
              const dx = b.p.x - a.p.x
              const dy = b.p.y - a.p.y
              const dz = b.z - a.z
              if (!(dx * dx + dy * dy + dz * dz < nearPair)) sc.pairNow[key] = 0
            }
            continue
          }
          dirty[i] = 1
          dirty[j] = 1
          sc.pairNow[key] = 1
          const sp = collideBalls(a, b, R, m, ph)
          if (sp > 0) {
            if (sc.pair[key] === 0) events.push({ t: ts, type: 'ball', a: a.id, b: b.id, speed: sp })
            hit = true
          }
        }
      }
      for (let i = 0; i < nb; i++) {
        const b = balls[i]!
        if (b.potted) continue
        if ((Math.abs(b.p.x) < sx && Math.abs(b.p.y) < sy) || b.z > railH) {
          if (pass === 0) for (let k = 0; k < ns; k++) sc.segNow[i * ns + k] = 0
          continue
        }
        for (let k = 0; k < ns; k++) {
          const c = cushionContact(b, cushions[k]!, R)
          if (!c) {
            // hysteresis: the flag is only cleared beyond the release distance, and only set by real contact
            if (pass === 0 && !cushionContact(b, cushions[k]!, R + CONTACT_RELEASE)) sc.segNow[i * ns + k] = 0
            continue
          }
          dirty[i] = 1
          sc.segNow[i * ns + k] = 1
          const sp = bounceCushion(b, c.n, c.depth, R, m, ph)
          if (sp > 0) {
            if (sc.seg[i * ns + k] === 0) events.push({ t: ts, type: 'cushion', a: b.id, seg: k, speed: sp })
            hit = true
          }
        }
      }
      if (!hit) break
    }
    sc.pair.set(sc.pairNow)
    sc.seg.set(sc.segNow)

    for (let i = 0; i < nb; i++) {
      const b = balls[i]!
      // a ball that came to rest in this very substep (wasMoving) still counts for the pocket check
      if (b.potted || (still(b) && dirty[i] === 0 && wasMoving[i] === 0)) continue
      if (!onTable(b)) air[i] = 1
      let inPocket = false
      for (let k = 0; k < pockets.length; k++) {
        const p = pockets[k]!
        const dx = b.p.x - p.c.x
        const dy = b.p.y - p.c.y
        if (dx * dx + dy * dy < p.r * p.r) {
          inPocket = true
          if (!(b.z < R)) break // high over the pocket: keeps flying
          const speed = Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y)
          b.potted = true
          b.v.x = 0
          b.v.y = 0
          b.w.x = 0
          b.w.y = 0
          b.w.z = 0
          b.vz = 0
          events.push({ t: ts, type: 'pocket', a: b.id, speed })
          break
        }
      }
      if (!inPocket && air[i] === 1 && (Math.abs(b.p.x) > hx || Math.abs(b.p.y) > hy)) {
        const speed = Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y)
        b.potted = true
        b.v.x = 0
        b.v.y = 0
        b.w.x = 0
        b.w.y = 0
        b.w.z = 0
        b.vz = 0
        events.push({ t: ts, type: 'offTable', a: b.id, speed })
      }
    }
  }
}

/**
 * Steps with DT until every unpotted ball rests or `maxTime` is reached. `onFrame` is called
 * at t = 0 before stepping, then every `frameEvery` steps (about 60 Hz at the default 16),
 * and once more with the final state if the last step was not already delivered: in total
 * 1 + ceil(steps / frameEvery) calls. `timedOut` is true iff `maxTime` was reached while
 * balls were still moving.
 */
export function simulate(
  w: World,
  onFrame?: (t: number, w: World) => void,
  frameEvery = 16,
  maxTime = MAX_TIME,
): { events: SimEvent[]; time: number; timedOut: boolean } {
  const events: SimEvent[] = []
  const scratch = createScratch(w)
  const maxSteps = Math.floor(maxTime / DT + 0.5)
  const allRest = () => w.balls.every((b) => b.potted || still(b))
  let k = 0
  if (onFrame) onFrame(0, w)
  while (k < maxSteps) {
    if (allRest()) break
    step(w, DT, k * DT, events, scratch)
    k++
    if (onFrame && k % frameEvery === 0) onFrame(k * DT, w)
  }
  if (onFrame && k > 0 && k % frameEvery !== 0) onFrame(k * DT, w)
  return { events, time: k * DT, timedOut: k >= maxSteps && !allRest() }
}
