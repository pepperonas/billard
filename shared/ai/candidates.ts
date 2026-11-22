import type { Game } from '../game/game.ts'
import { needsCall, needsNomination } from '../game/game.ts'
import { eightIsOn, groupOf, type EightState } from '../rules/eightball.ts'
import { clearPath, inD, inKitchen, placementFree } from '../rules/geometry.ts'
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
  const extras = (target: number, pocket: number): Partial<Candidate> => {
    const e: Partial<Candidate> = {}
    if (needCall) e.call = pocket
    if (nominate && isColour(target)) e.nominate = target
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
    const safetyExtras: Partial<Candidate> = { ...(needCall ? { call: near } : {}), ...(nominate && isColour(id) ? { nominate: id } : {}) }
    const dc = { x: tg.p.x - cue.x, y: tg.p.y - cue.y }
    if (len(dc) < 1e-9) continue
    const d = unit(dc)
    const stop = { x: tg.p.x - d.x * 2 * R, y: tg.p.y - d.y * 2 * R }
    if (clearPath(w, cue, stop, [0, id]))
      out.push(withPlace({ kind: 'safety', target: id, pocket: null, shot: shotAt(dc, SAFETY_FULL_POWER), ease: 0, ...safetyExtras }))
    for (const sgn of [1, -1]) {
      const aimAt = { x: tg.p.x - sgn * d.y * 1.6 * R, y: tg.p.y + sgn * d.x * 1.6 * R }
      if (!clearPath(w, cue, aimAt, [0, id])) continue
      out.push(withPlace({ kind: 'safety', target: id, pocket: null, shot: shotAt({ x: aimAt.x - cue.x, y: aimAt.y - cue.y }, SAFETY_THIN_POWER), ease: 0, ...safetyExtras }))
      break
    }
  }
  return out
}

/** Ball in hand: good cue-ball spots (6 best pot lines from 0.25 m behind the ghost ball) plus the first free point of a 5 cm grid scan. */
export function placements(g: Game): Vec2[] {
  if (!inHand(g)) return []
  const w = g.world
  const t = w.table
  const zone = g.rules.ballInHand
  const inZone = (p: Vec2) => (zone === 'anywhere' ? true : zone === 'kitchen' ? inKitchen(t, p) : inD(t, p))
  const ok = (p: Vec2) => inZone(p) && placementFree(w, 0, p)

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
  const out: Vec2[] = scored.slice(0, 6).map((s) => s.p)

  const hx = t.length / 2 - t.R
  const hy = t.width / 2 - t.R
  scan: for (let x = -hx; x <= hx + 1e-9; x += GRID)
    for (let y = -hy; y <= hy + 1e-9; y += GRID) {
      const p = { x, y }
      if (ok(p)) {
        out.push(p)
        break scan
      }
    }
  return out
}
