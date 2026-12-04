import type { Ball, ClothDivot, CushionDefect, Physics, Vec2 } from './types.ts'
import type { World } from './world.ts'
import { clothStep } from './cloth.ts'
import { flightPosition, flightVelocity, onTable } from './flight.ts'
import { CUE } from './cue.ts'
import { collideBalls, touching } from './ball-ball.ts'
import { bounceCushion, cushionContact } from './cushion.ts'

/**
 * Contact events have ONSET semantics: a `ball` / `cushion` event is emitted only when the
 * pair (ball-ball pair, or ball-segment pair) was not in contact in the previous substep,
 * where "in contact" lasts until the surfaces are more than CONTACT_RELEASE (1 mm) apart.
 * So a ball pressed against a rail or a settling cluster yields one event, not one per
 * micro-bounce. Impulses are applied every substep regardless. Within one substep a pair can
 * be resolved several times (the predictive airborne pass and up to 4 regular passes): it yields
 * at most ONE event per ball pair / ball-segment pair and substep, whose `speed` is the largest
 * impact speed of that pair in the substep (the event keeps the position of the first impact).
 *
 * `speed` (m/s): normal impact speed (approach speed along the contact normal) for `ball`
 * and `cushion`; the ball's speed at capture for `pocket`. `b` is set only for `ball`
 * (a < b, array order). `pocket` is set only for `pocket` (index into `table.pockets`). `seg` is set only for `cushion`: the index into `table.cushions` of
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
  /** Index into `table.pockets` of the pocket that captured the ball; set only for `pocket`. */
  pocket?: number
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
 * Applies smooth shallow bowl gravity & frayed-cloth rolling drag from worn dive-bar divots.
 * Uses a C1-smooth bowl profile h(d) = -D(1-(d/r)^2)^2 (slope 0 at centre and rim). Only acts on moving balls
 * above the static rolling-friction threshold so balls always come to rest cleanly without oscillating.
 */
function applyDivots(b: Ball, R: number, ph: Physics, divots: readonly ClothDivot[], h: number): void {
  const speed = Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y)
  if (!(speed > 0.025)) return
  for (let d = 0; d < divots.length; d++) {
    const dv = divots[d]!
    const dx = b.p.x - dv.x
    const dy = b.p.y - dv.y
    const r2 = dv.r * dv.r
    const dist2 = dx * dx + dy * dy
    if (!(dist2 < r2) || dist2 < 1e-12) continue
    const dist = Math.sqrt(dist2)
    const u = dist / dv.r
    const oneMinusU2 = 1 - u * u
    // inward gravitational pull along the bowl slope
    const aSlope = dv.slope * u * oneMinusU2
    const inv = 1 / dist
    const vx0 = b.v.x
    const vy0 = b.v.y
    let vx = vx0 - dx * inv * aSlope * h
    let vy = vy0 - dy * inv * aSlope * h
    // extra frayed-cloth rolling drag inside the hollow
    const sp2 = Math.sqrt(vx * vx + vy * vy)
    if (sp2 > 0) {
      const decel = dv.drag * oneMinusU2 * h
      const scale = Math.max(0, sp2 - decel) / sp2
      vx *= scale
      vy *= scale
    }
    // keep rolling spin consistent with the slight velocity bend
    const dvx = vx - vx0
    const dvy = vy - vy0
    b.v.x = vx
    b.v.y = vy
    b.w.x -= dvy / R
    b.w.y += dvx / R
  }
  void ph
}

/**
 * Modulates cushion restitution and contact normal when a ball strikes a worn/dented dead spot on a dive-bar rail.
 * Smooth bell-curve blend (1 - u^2)^2 ensures continuous response with zero sharp edges or energy gain.
 */
function cushionWithDefects(
  b: Ball,
  segIdx: number,
  n: Vec2,
  ph: Physics,
  deadSpots: readonly CushionDefect[],
): { n: Vec2; ph: Physics } {
  for (let i = 0; i < deadSpots.length; i++) {
    const ds = deadSpots[i]!
    if (ds.seg !== segIdx) continue
    // seg 0..3 are long rails along x; seg 4..5 are short rails along y
    const coord = segIdx < 4 ? b.p.x : b.p.y
    const u = Math.abs(coord - ds.pos) / ds.half
    if (!(u < 1)) continue
    const w = (1 - u * u) * (1 - u * u)
    const eEff = ph.eCushion + (ds.eCushion - ph.eCushion) * w
    // Algebraic unit-vector rotation (zero trig: cross-engine IEEE-754 bit-exact)
    const t = ds.skew * w
    const inv = 1 / Math.sqrt(1 + t * t)
    const cs = inv
    const sn = t * inv
    return {
      n: { x: n.x * cs - n.y * sn, y: n.x * sn + n.y * cs },
      ph: { ...ph, eCushion: eEff },
    }
  }
  return { n, ph }
}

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
  /** airborne ball was in ball contact before its position update (semi-implicit flight) */
  touched: Uint8Array
  /** height and vertical speed of airborne balls at the start of the substep */
  z0: Float64Array
  vz0: Float64Array
  /** ball-ball contact flags, index i * nb + j (i < j), last substep / current substep */
  pair: Uint8Array
  pairNow: Uint8Array
  /** ball-segment contact flags, index i * ns + k */
  seg: Uint8Array
  segNow: Uint8Array
  /**
   * Events already emitted in the current substep: index into the `events` array + 1 (0 = none),
   * per ball pair (i * nb + j) and per ball-segment pair (i * ns + k). Cleared every substep.
   */
  pairEv: Int32Array
  segEv: Int32Array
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
    touched: new Uint8Array(nb),
    z0: new Float64Array(nb),
    vz0: new Float64Array(nb),
    pair: new Uint8Array(nb * nb),
    pairNow: new Uint8Array(nb * nb),
    seg: new Uint8Array(nb * ns),
    segNow: new Uint8Array(nb * ns),
    pairEv: new Int32Array(nb * nb),
    segEv: new Int32Array(nb * ns),
  }
}

/**
 * Advances the world by `dt`, starting at time `t`, appending events. Substeps so that no
 * ball moves more than R/4 per substep. Per substep: cloth for every moving ball, contacts
 * in fixed order (ball pairs i<j, then ball x segment in index order, up to 4 passes while
 * impacts occur), then pockets. Resting balls skip the cloth but take part in contacts.
 *
 * Airborne balls (z > 0 or vz !== 0) fly instead of taking the cloth step, split in two
 * halves: gravity on the velocity first (`flightVelocity`), then, before they move, a single
 * velocity-only, predictive pass over every pair with an airborne ball that touches now or
 * would overlap after this substep's move (resting contact at velocity level: the normal
 * approach beyond gap/h is removed, restitution 0 below CUE.contactRestVz; impacts above it bounce;
 * see `collideBalls3`), then the position update (`flightPosition`: exact parabola if no contact
 * touched the ball, semi-implicit otherwise). The usual contact passes follow. A ball resting
 * on another ball therefore never sinks into it, and the normal force leaves exactly the
 * tangential component of gravity: it tips off at the physical rate. The substep count includes |vz|. Cushions and jaws act only on balls with z <= railH.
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
  const { dirty, wasMoving, air, touched, z0, vz0 } = sc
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
  const { pairEv, segEv } = sc
  /** onset event for ball pair `key`: once per substep, keeping the largest speed */
  const pairEvent = (key: number, ts: number, a: number, b: number, sp: number) => {
    const k = pairEv[key]!
    if (k > 0) {
      const e = events[k - 1]!
      if (sp > e.speed) e.speed = sp
    } else if (sc.pair[key] === 0) {
      pairEv[key] = events.push({ t: ts, type: 'ball', a, b, speed: sp })
    }
  }
  const segEvent = (key: number, ts: number, a: number, seg: number, sp: number) => {
    const k = segEv[key]!
    if (k > 0) {
      const e = events[k - 1]!
      if (sp > e.speed) e.speed = sp
    } else if (sc.seg[key] === 0) {
      segEv[key] = events.push({ t: ts, type: 'cushion', a, seg, speed: sp })
    }
  }

  for (let s = 0; s < n; s++) {
    const ts = t + (s + 1) * h
    let anyAir = false
    for (let i = 0; i < nb; i++) {
      const b = balls[i]!
      dirty[i] = 0
      wasMoving[i] = 0
      air[i] = 0
      touched[i] = 0
      if (!b.potted && !still(b)) {
        wasMoving[i] = 1
        if (onTable(b)) {
          clothStep(b, R, ph, h)
          if (table.defects?.divots.length) applyDivots(b, R, ph, table.defects.divots, h)
        } else {
          air[i] = 1
          anyAir = true
          z0[i] = b.z
          vz0[i] = b.vz
          flightVelocity(b, ph, h)
        }
      }
    }
    // contact memory: `pair`/`seg` = previous substep; `*Now` is rebuilt (entries of skipped resting pairs are carried over)
    sc.pairNow.set(sc.pair)
    sc.segNow.set(sc.seg)
    pairEv.fill(0)
    segEv.fill(0)

    if (anyAir) {
      // velocity-level contact of airborne balls, before they move
      for (let i = 0; i < nb; i++) {
        const a = balls[i]!
        if (a.potted) continue
        for (let j = i + 1; j < nb; j++) {
          const b = balls[j]!
          if (b.potted || (air[i] === 0 && air[j] === 0)) continue
          // predictive: positions after this substep's flight move (resting balls do not move any more)
          const ex = b.p.x - a.p.x
          const ey = b.p.y - a.p.y
          const ez = b.z - a.z
          const fx = ex + (air[j] === 1 ? b.v.x * h : 0) - (air[i] === 1 ? a.v.x * h : 0)
          const fy = ey + (air[j] === 1 ? b.v.y * h : 0) - (air[i] === 1 ? a.v.y * h : 0)
          const fz = ez + (air[j] === 1 ? b.vz * h : 0) - (air[i] === 1 ? a.vz * h : 0)
          const lim = 2 * R + 1e-9
          if (!(fx * fx + fy * fy + fz * fz < lim * lim) && !touching(a, b, R)) continue
          const gap = Math.sqrt(ex * ex + ey * ey + ez * ez) - 2 * R
          const sp = collideBalls(a, b, R, m, ph, false, gap > 0 ? gap / h : 0)
          if (!(sp > 0)) continue
          if (air[i] === 1) touched[i] = 1
          if (air[j] === 1) touched[j] = 1
          dirty[i] = 1
          dirty[j] = 1
          const key = i * nb + j
          sc.pairNow[key] = 1
          pairEvent(key, ts, a.id, b.id, sp)
        }
      }
      for (let i = 0; i < nb; i++) {
        if (air[i] === 0) continue
        const b = balls[i]!
        const landed = flightPosition(b, ph, h, z0[i]!, vz0[i]!, touched[i] === 0)
        if (landed > CUE.restVz) events.push({ t: ts, type: 'land', a: b.id, speed: landed })
      }
    }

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
          const sp = collideBalls(a, b, R, m, ph, true, 0, h)
          if (sp > 0) {
            pairEvent(key, ts, a.id, b.id, sp)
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
          const eff = table.defects?.deadSpots.length ? cushionWithDefects(b, k, c.n, ph, table.defects.deadSpots) : { n: c.n, ph }
          const sp = bounceCushion(b, eff.n, c.depth, R, m, eff.ph)
          if (sp > 0) {
            segEvent(i * ns + k, ts, b.id, k, sp)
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
          events.push({ t: ts, type: 'pocket', a: b.id, pocket: k, speed })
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
