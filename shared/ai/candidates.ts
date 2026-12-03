import type { Game } from '../game/game.ts'
import { needsCall, needsNomination } from '../game/game.ts'
import { eightIsOn, groupOf, type EightState } from '../rules/eightball.ts'
import { clearPath, inD, inKitchen, placementFree } from '../rules/geometry.ts'
import { baulkX, D_RADIUS, poolSpots } from '../rules/spots.ts'
import type { SnookerState } from '../rules/snooker.ts'
import type { Shot } from '../sim/cue.ts'
import type { Ball, Vec2 } from '../sim/types.ts'
import type { World } from '../sim/world.ts'
import { bankPoint, ghostBall, len, lineEase, pocketAim, potEase, rails, unit } from './geometry.ts'
import type { Candidate } from './types.ts'

/** Default cue elevation (sine, ≈ 5°) of the client's `aimToShot`. */
export const ELEV = 0.087
/** Cue tip speeds (m/s, range 0–8): soft / medium / firm. */
export const POWERS = [2, 4, 6] as const
const BANK_POWER = 5
const POOL_BREAK_POWER = 8
const SNOOKER_BREAK_POWER = 2
const SAFETY_THIN_POWER = 1.5
const SAFETY_FULL_POWER = 4
/** The full-hit safeties: [power, vertical spin]. */
const SAFETY_FULL: readonly (readonly [number, number])[] = [[SAFETY_FULL_POWER, 0], [2.5, 0], [SAFETY_FULL_POWER, 0.3]]
const SPINS = [-0.4, 0, 0.4] as const
const GRID = 0.05
const BEHIND = 0.25

const isRed = (id: number) => id >= 1 && id <= 15
const isColour = (id: number) => id >= 16 && id <= 21

const alive = (w: World) => w.balls.filter((b) => b.id !== 0 && !b.potted)

/** Ids the shooter may legally hit first. */
export function ballsOn(g: Game): number[] {
  const objs = alive(g.world).map((b) => b.id)
  if (g.rules.kind === '8ball') {
    const r: EightState = g.rules
    if (r.phase === 'break') return objs.filter((id) => id !== 8)
    if (eightIsOn(r, g.world)) return objs.filter((id) => id === 8)
    const mine = r.groups[r.turn]
    return objs.filter((id) => (mine === null ? groupOf(id) !== null : groupOf(id) === mine))
  }
  const r: SnookerState = g.rules
  const base = r.on === 'red' ? objs.filter(isRed) : r.on === 'colour' ? objs.filter(isColour) : objs.filter((id) => id === r.on)
  if (!r.freeBall) return base
  return [...new Set([...base, ...objs.filter(isColour)])].sort((a, b) => a - b)
}

/** The world with the cue ball (alive, at rest) at `p`. */
export function withCue(w: World, p: Vec2): World {
  const cue: Ball = { id: 0, p: { x: p.x, y: p.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false }
  return { table: w.table, balls: [cue, ...w.balls.filter((b) => b.id !== 0)] }
}

const shotAt = (dir: Vec2, power: number, b = 0): Shot => ({ dir: unit(dir), power, a: 0, b, elev: ELEV })

const inHand = (g: Game) => g.rules.ballInHand !== 'none'

export function candidates(g: Game, cue: Vec2): Candidate[] {
  const w = withCue(g.world, cue)
  const t = w.table
  const R = t.R
  const hand = inHand(g)
  const withPlace = (c: Candidate): Candidate => (hand ? { ...c, place: { x: cue.x, y: cue.y } } : c)
  const out: Candidate[] = []

  // break: the frame's first stroke
  if (g.rules.kind === '8ball' && g.rules.phase === 'break') {
    const objs = alive(w)
    if (objs.length === 0) return out
    const apex = objs.reduce((m, b) => (b.p.x < m.p.x || (b.p.x === m.p.x && b.id < m.id) ? b : m))
    out.push(withPlace({ kind: 'break', target: apex.id, pocket: null, shot: shotAt({ x: apex.p.x - cue.x, y: apex.p.y - cue.y }, POOL_BREAK_POWER), ease: 0 }))
    return out
  }
  if (g.rules.kind === 'snooker' && g.shotNo === 0) {
    const reds = alive(w).filter((b) => isRed(b.id))
    if (reds.length === 0) return out
    // thin hit on the back-row end red (largest x, then largest y); `target` is the red the line actually meets first
    const end = reds.reduce((m, b) => (b.p.x > m.p.x || (b.p.x === m.p.x && (b.p.y > m.p.y || (b.p.y === m.p.y && b.id < m.id))) ? b : m))
    const d = unit({ x: end.p.x - cue.x, y: end.p.y - cue.y })
    const side = { x: -d.y, y: d.x }
    const aimAt = { x: end.p.x - side.x * 1.6 * R, y: end.p.y - side.y * 1.6 * R }
    const ad = unit({ x: aimAt.x - cue.x, y: aimAt.y - cue.y })
    let first = end
    let bestU = Infinity
    for (const r of reds) {
      const rx = r.p.x - cue.x
      const ry = r.p.y - cue.y
      const u = rx * ad.x + ry * ad.y
      const lat = Math.abs(rx * ad.y - ry * ad.x)
      if (u > 0 && lat < 2 * R && u < bestU) {
        bestU = u
        first = r
      }
    }
    out.push(withPlace({ kind: 'break', target: first.id, pocket: null, shot: shotAt({ x: aimAt.x - cue.x, y: aimAt.y - cue.y }, SNOOKER_BREAK_POWER), ease: 0 }))
    return out
  }

  const needCall = g.rules.kind === '8ball' && needsCall(g)
  const nominate = g.rules.kind === 'snooker' && needsNomination(g.rules)
  const canNominate = (id: number) => nominate && isColour(id) && !(g.rules.kind === 'snooker' && g.rules.freeBall && id === g.rules.on)
  const extras = (target: number, pocket: number): Partial<Candidate> => {
    const e: Partial<Candidate> = {}
    if (needCall) e.call = pocket
    if (canNominate(target)) e.nominate = target
    return e
  }

  for (const id of ballsOn(g)) {
    const tg = w.balls.find((b) => b.id === id)!
    t.pockets.forEach((pk, pi) => {
      const aim = pocketAim(t, pk)
      // direct pots
      const ease = potEase(w, 0, id, pi)
      if (ease > 0) {
        const gh = ghostBall(tg.p, aim, R)
        const dir = { x: gh.x - cue.x, y: gh.y - cue.y }
        for (const power of POWERS)
          for (const b of SPINS) out.push(withPlace({ kind: 'pot', target: id, pocket: pi, shot: shotAt(dir, power, b), ease, ...extras(id, pi) }))
      }
      // one-cushion banks
      for (const r of rails(t)) {
        const q = bankPoint(t, tg.p, aim, r)
        if (!q) continue
        const be = lineEase(w, 0, cue, id, tg.p, aim, [q]) * 0.5
        if (be <= 0) continue
        const gh = ghostBall(tg.p, q, R)
        out.push(withPlace({ kind: 'bank', target: id, pocket: pi, shot: shotAt({ x: gh.x - cue.x, y: gh.y - cue.y }, BANK_POWER), ease: be, ...extras(id, pi) }))
      }
    })

    // safeties: thin hit at low power, full hit at medium power (a required call names the pocket nearest the target)
    let near = 0
    t.pockets.forEach((pk, pi) => {
      if (len({ x: pk.c.x - tg.p.x, y: pk.c.y - tg.p.y }) < len({ x: t.pockets[near]!.c.x - tg.p.x, y: t.pockets[near]!.c.y - tg.p.y })) near = pi
    })
    const safetyExtras: Partial<Candidate> = { ...(needCall ? { call: near } : {}), ...(canNominate(id) ? { nominate: id } : {}) }
    const dc = { x: tg.p.x - cue.x, y: tg.p.y - cue.y }
    if (len(dc) < 1e-9) continue
    const d = unit(dc)
    const stop = { x: tg.p.x - d.x * 2 * R, y: tg.p.y - d.y * 2 * R }
    // a full hit at medium power, also softer and with a little follow: with lively (measured) cushions a stun cue
    // ball that comes back off a cluster runs far and may scratch, a softer or followed one stays near the target
    if (clearPath(w, cue, stop, [0, id]))
      for (const [power, b] of SAFETY_FULL)
        out.push(withPlace({ kind: 'safety', target: id, pocket: null, shot: shotAt(dc, power, b), ease: 0, ...safetyExtras }))
    for (const sgn of [1, -1]) {
      const aimAt = { x: tg.p.x - sgn * d.y * 1.6 * R, y: tg.p.y + sgn * d.x * 1.6 * R }
      if (!clearPath(w, cue, aimAt, [0, id])) continue
      out.push(withPlace({ kind: 'safety', target: id, pocket: null, shot: shotAt({ x: aimAt.x - cue.x, y: aimAt.y - cue.y }, SAFETY_THIN_POWER), ease: 0, ...safetyExtras }))
      break
    }
  }
  return out
}

/**
 * Grid offsets (in GRID steps) sorted outward by distance, ties by x then y: the fallback scan starts at the zone's
 * centre and runs outward. Large enough for a snooker table (≈ 72 × 36 steps) from any centre on it.
 */
const OUTWARD: readonly (readonly [number, number])[] = (() => {
  const o: [number, number][] = []
  for (let i = -80; i <= 80; i++) for (let j = -40; j <= 40; j++) o.push([i, j])
  return o.sort((p, q) => p[0] * p[0] + p[1] * p[1] - (q[0] * q[0] + q[1] * q[1]) || p[0] - q[0] || p[1] - q[1])
})()

/** Behind the head string, on the long axis (the client's natural kitchen spot, `freeSpot`). */
const KITCHEN_BACK = 0.06
/** In the D: behind the baulk line and beside the brown (the client's natural D spot), so the cue ball's path and the cue clear the brown. */
const D_BACK = 0.12
const D_SIDE = 0.08

/**
 * The zone's natural spot: kitchen = just behind the head string on the long axis (a straight break at the apex,
 * the cue low over the bed); D = behind the baulk line, beside the brown; anywhere = none. Null if not free.
 */
function zoneAnchor(g: Game, ok: (p: Vec2) => boolean): Vec2 | null {
  const t = g.world.table
  const zone = g.rules.ballInHand
  const p = zone === 'kitchen' ? { x: poolSpots(t).headX - KITCHEN_BACK, y: 0 } : zone === 'd' ? { x: baulkX(t) - D_BACK, y: D_SIDE } : null
  return p && ok(p) ? p : null
}

/** Centre of the zone, where the fallback grid scan starts. */
function zoneCentre(g: Game): Vec2 {
  const t = g.world.table
  const zone = g.rules.ballInHand
  if (zone === 'kitchen') return { x: (-(t.length / 2 - t.R) + poolSpots(t).headX) / 2, y: 0 }
  if (zone === 'd') return { x: baulkX(t) - D_RADIUS / 2, y: 0 }
  return { x: 0, y: 0 }
}

/**
 * Ball in hand: good cue-ball spots. On the break (8-ball break, snooker's first stroke) the zone's natural spot
 * comes first (no pot line exists there: a corner spot would need a raised cue, ruling R10, and jumps the ball off);
 * otherwise the 6 best pot lines (cue ball 0.25 m behind the ghost ball) first, then the zone's natural spot. Last
 * the first free point of a 5 cm grid scanned outward from the zone's centre.
 */
export function placements(g: Game): Vec2[] {
  if (!inHand(g)) return []
  const w = g.world
  const t = w.table
  const zone = g.rules.ballInHand
  const inZone = (p: Vec2) => (zone === 'anywhere' ? true : zone === 'kitchen' ? inKitchen(t, p) : inD(t, p))
  const ok = (p: Vec2) => inZone(p) && placementFree(w, 0, p)
  const breaking = (g.rules.kind === '8ball' && g.rules.phase === 'break') || (g.rules.kind === 'snooker' && g.shotNo === 0)

  const out: Vec2[] = []
  const anchor = zoneAnchor(g, ok)
  if (breaking && anchor) out.push(anchor)

  const scored: { ease: number; p: Vec2; k: number }[] = []
  let k = 0
  for (const id of ballsOn(g)) {
    const tg = w.balls.find((b) => b.id === id)
    if (!tg || tg.potted) continue
    t.pockets.forEach((pk, pi) => {
      const aim = pocketAim(t, pk)
      const gh = ghostBall(tg.p, aim, t.R)
      const d = unit({ x: gh.x - tg.p.x, y: gh.y - tg.p.y })
      const spot = { x: gh.x + d.x * BEHIND, y: gh.y + d.y * BEHIND }
      k++
      if (!ok(spot)) return
      const ease = potEase(withCue(w, spot), 0, id, pi)
      if (ease > 0) scored.push({ ease, p: spot, k })
    })
  }
  scored.sort((a, b) => b.ease - a.ease || a.k - b.k)
  for (const s of scored.slice(0, 6)) out.push(s.p)
  if (!breaking && anchor) out.push(anchor)

  const c = zoneCentre(g)
  for (const [i, j] of OUTWARD) {
    const p = { x: c.x + i * GRID, y: c.y + j * GRID }
    if (ok(p)) {
      out.push(p)
      break
    }
  }
  return out
}
