import { describe, expect, it } from 'vitest'
import { gameHash, newGame, play, type Game } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import type { SnookerState } from '../../shared/rules/snooker.ts'
import {
  candidates,
  chooseShot,
  gauss,
  LEVELS,
  perturb,
  positionValue,
  score,
  simulateMove,
  type AiLevel,
  type Outcome,
} from '../../shared/ai/index.ts'
import { pocketAim } from '../../shared/ai/geometry.ts'
import { rng } from '../../shared/rng.ts'
import { ball, poolWorld } from '../helpers/rules.ts'

const SLOW = 180_000
const eight = (g: Game) => g.rules as EightState
const snk = (g: Game) => g.rules as SnookerState
const LEVELS_ALL: AiLevel[] = [0, 1, 2, 3]

/** 8-ball, groups: player 0 solids. `balls` = id → position; every other object ball is potted. */
function groupsGame(balls: Record<number, { x: number; y: number }>, cue: { x: number; y: number }): Game {
  const g = newGame('8ball', 1, 0)
  const r = eight(g)
  r.phase = 'groups'
  r.groups = ['solids', 'stripes']
  r.ballInHand = 'none'
  r.turn = 0
  const w = poolWorld([], {})
  w.balls = [ball(0, cue.x, cue.y)]
  for (let id = 1; id <= 15; id++) {
    const p = balls[id]
    w.balls.push(p ? ball(id, p.x, p.y) : ball(id, 0, 0, true))
  }
  g.world = w
  g.shotNo = 6
  return g
}

/** Ball 1 0.5 m from the top-right corner aim, cue 0.5 m behind on the same line; the 8 far away. */
function straightIn(): Game {
  const base = newGame('8ball', 1, 0)
  const t = base.world.table
  const pk = t.pockets.findIndex((p) => p.kind === 'corner' && p.c.x > 0 && p.c.y > 0)
  const aim = pocketAim(t, t.pockets[pk]!)
  const l = Math.sqrt(aim.x * aim.x + aim.y * aim.y)
  const u = { x: aim.x / l, y: aim.y / l }
  return groupsGame(
    { 1: { x: aim.x - 0.5 * u.x, y: aim.y - 0.5 * u.y }, 8: { x: -0.9, y: -0.45 }, 9: { x: -1.0, y: 0.45 } },
    { x: aim.x - 1.0 * u.x, y: aim.y - 1.0 * u.y },
  )
}

/** Ball 1 (the only solid) inside a ring of 7 stripes open to the left; the cue ball to the left. */
function blocked(): Game {
  const R = newGame('8ball', 1, 0).world.table.R
  const c = { x: 0.3, y: 0 }
  const balls: Record<number, { x: number; y: number }> = { 1: c, 8: { x: -1.0, y: 0.5 } }
  // ring at 3R, angles −120…120° every 40°
  const ang = [-120, -80, -40, 0, 40, 80, 120].map((d) => (d * Math.PI) / 180)
  ang.forEach((a, k) => (balls[9 + k] = { x: c.x + 3 * R * Math.cos(a), y: c.y + 3 * R * Math.sin(a) }))
  return groupsGame(balls, { x: -0.5, y: 0 })
}

/** Open 8-ball table, object balls spread out, cue at (-0.9, 0.1). */
function openEight(): Game {
  const pos: Record<number, { x: number; y: number }> = {}
  for (let id = 1; id <= 15; id++) pos[id] = { x: -0.6 + ((id - 1) % 5) * 0.4, y: -0.55 + Math.floor((id - 1) / 5) * 0.45 }
  const g = groupsGame(pos, { x: -0.9, y: 0.1 })
  eight(g).phase = 'open'
  eight(g).groups = [null, null]
  return g
}

const pottedIds = (g: Game) => g.world.balls.filter((b) => b.potted).map((b) => b.id)

describe('noise', () => {
  it('gauss has mean 0 and σ 1', () => {
    const r = rng(7)
    let s = 0
    let s2 = 0
    const n = 20000
    for (let i = 0; i < n; i++) {
      const x = gauss(r)
      s += x
      s2 += x * x
    }
    expect(Math.abs(s / n)).toBeLessThan(0.03)
    expect(Math.abs(Math.sqrt(s2 / n - (s / n) * (s / n)) - 1)).toBeLessThan(0.03)
  })
  it('perturb with level 3: direction deviation mean ≤ 0.002 rad, σ within 20 % of its angleSigma; spin stays in the 0.6 disc', () => {
    const p = LEVELS[3]
    const r = rng(11)
    const shot = { dir: { x: 0.6, y: 0.8 }, power: 4, a: 0.55, b: -0.2, elev: 0.087 }
    const devs: number[] = []
    for (let i = 0; i < 1000; i++) {
      const s = perturb(shot, p, r)
      const l = Math.sqrt(s.dir.x * s.dir.x + s.dir.y * s.dir.y)
      expect(l).toBeCloseTo(1, 12)
      devs.push((shot.dir.x * s.dir.y - shot.dir.y * s.dir.x) / l) // sin of the signed deviation
      expect(s.a * s.a + s.b * s.b).toBeLessThanOrEqual(0.36 + 1e-12)
      expect(s.power).toBeGreaterThan(0)
      expect(s.power).toBeLessThanOrEqual(8)
      expect(s.elev).toBe(shot.elev)
    }
    const mean = devs.reduce((a, b) => a + b, 0) / devs.length
    const sd = Math.sqrt(devs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / devs.length)
    expect(Math.abs(mean)).toBeLessThanOrEqual(0.002)
    expect(Math.abs(sd - p.angleSigma)).toBeLessThanOrEqual(0.2 * p.angleSigma)
  })
  it('perturb clamps the power to 8', () => {
    const r = rng(3)
    for (let i = 0; i < 200; i++) expect(perturb({ dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.087 }, LEVELS[0], r).power).toBeLessThanOrEqual(8)
  })
})

describe('simulateMove / score', () => {
  it('does not touch the game; a rejected input is a foul with the unchanged state', () => {
    const g = straightIn()
    const h = gameHash(g)
    const o = simulateMove(g, { shot: { dir: { x: 0, y: 0 }, power: 4, a: 0, b: 0, elev: 0.087 } })
    expect(o.foul).toBe(true)
    expect(o.legalPot).toBe(false)
    expect(gameHash(o.after)).toBe(h)
    expect(gameHash(g)).toBe(h)
    // a real stroke changes only the copy
    const pot = candidates(g, g.world.balls[0]!.p).find((c) => c.kind === 'pot' && c.target === 1)!
    const real = simulateMove(g, { shot: pot.shot })
    expect(gameHash(real.after)).not.toBe(h)
    expect(gameHash(g)).toBe(h)
  })
  it('a pot on a foul is no legal pot', () => {
    // the straight-in ball is the opponent's 9: first contact with the wrong group
    const g = straightIn()
    const b1 = g.world.balls.find((b) => b.id === 1)!
    const b9 = g.world.balls.find((b) => b.id === 9)!
    const p1 = { ...b1.p }
    b1.p = { ...b9.p }
    b9.p = p1
    const pot = candidates({ ...g, rules: { ...eight(g), groups: ['stripes', 'solids'] } }, g.world.balls[0]!.p).find((c) => c.kind === 'pot' && c.target === 9)!
    const o = simulateMove(g, { shot: pot.shot })
    expect(pottedIds(o.after)).toContain(9)
    expect(o.foul).toBe(true)
    expect(o.legalPot).toBe(false)
  })
  it('score: won 10, lost −10, foul below −1, continue above 1', () => {
    const g = straightIn()
    const base: Outcome = { legalPot: false, continues: false, foul: false, frameLost: false, frameWon: false, points: 0, after: g }
    const p = LEVELS[3]
    expect(score({ ...base, frameWon: true }, 0, p)).toBe(10)
    expect(score({ ...base, frameLost: true }, 0, p)).toBe(-10)
    expect(score({ ...base, foul: true }, 0, p)).toBeLessThanOrEqual(-1)
    expect(score({ ...base, continues: true, legalPot: true, points: 5 }, 0, p)).toBeGreaterThanOrEqual(1.5)
    expect(score(base, 0, LEVELS[0])).toBe(-0.5)
    expect(score(base, 0, p)).toBe(-positionValue(g, 1))
  })
  it('positionValue: 0 when the frame is over, > 0 with an easy pot', () => {
    const g = straightIn()
    expect(positionValue(g, 0)).toBeGreaterThan(0.3)
    const over = structuredClone(g)
    eight(over).phase = 'over'
    eight(over).winner = 0
    expect(positionValue(over, 0)).toBe(0)
  })
})

describe('chooseShot', () => {
  it(
    'level 3 pots a straight-in ball',
    () => {
      const g = straightIn()
      const res = chooseShot(g, 3, 1)
      const o = simulateMove(g, res.input)
      expect(o.legalPot).toBe(true)
      expect(pottedIds(o.after)).toContain(1)
      expect(res.sims).toBeLessThanOrEqual(LEVELS[3].budget['8ball'])
      const pot = candidates(g, g.world.balls[0]!.p).find((c) => c.kind === 'pot' && c.target === 1)!
      const d = res.input.shot.dir
      expect(d.x * pot.shot.dir.x + d.y * pot.shot.dir.y).toBeGreaterThan(0.9999)
    },
    SLOW,
  )

  it(
    'deterministic per seed, different seed changes the level-0 aim; the game is untouched',
    () => {
      const g = openEight()
      const h = gameHash(g)
      const a = chooseShot(g, 0, 5)
      const b = chooseShot(g, 0, 5)
      expect(b.input).toEqual(a.input)
      expect(gameHash(g)).toBe(h)
      const c = chooseShot(g, 0, 6)
      expect(c.input.shot.dir).not.toEqual(a.input.shot.dir)
    },
    SLOW,
  )

  it(
    'never more simulations than the budget (8-ball after the break, snooker with reds)',
    () => {
      const p8 = newGame('8ball', 3, 0)
      const br = candidates(p8, { x: -0.8, y: 0.02 }).find((c) => c.kind === 'break')!
      expect(play(p8, { shot: br.shot, place: br.place }).ok).toBe(true)
      const sn = newGame('snooker', 2, 0)
      const sb = candidates(sn, sn.world.balls[0]!.p).find((c) => c.kind === 'break')!
      expect(play(sn, { shot: sb.shot, place: sb.place }).ok).toBe(true)
      for (const g of [p8, sn]) {
        expect(g.rules.phase).not.toBe('decision')
        for (const lv of LEVELS_ALL) {
          const count = { sims: 0 }
          const res = chooseShot(g, lv, 9, count)
          expect(count.sims).toBeLessThanOrEqual(LEVELS[lv].budget[g.kind])
          expect(count.sims).toBeGreaterThan(0)
          expect(res.sims).toBe(count.sims)
          expect(play(structuredClone(g), res.input).ok).toBe(true)
        }
      }
      // budget override (5th parameter)
      const count = { sims: 0 }
      chooseShot(p8, 3, 9, count, 100)
      expect(count.sims).toBeLessThanOrEqual(100)
    },
    SLOW,
  )

  it(
    'pot blocked everywhere: levels ≥ 1 play a safety without a foul, level 0 a valid stroke',
    () => {
      const g = blocked()
      expect(candidates(g, g.world.balls[0]!.p).filter((c) => c.kind === 'pot' || c.kind === 'bank')).toHaveLength(0)
      // eight seeds each (one seed hid it: with the measured cushions of 1.8.0 a single full-hit stun safety
      // scratched now and then; softer and followed variants keep every level clean here)
      for (const lv of [1, 2, 3] as AiLevel[])
        for (let seed = 1; seed <= 8; seed++) expect(simulateMove(g, chooseShot(g, lv, seed).input).foul, `level ${lv} seed ${seed}`).toBe(false)
      const res0 = chooseShot(g, 0, 4)
      expect(play(structuredClone(g), res0.input).ok).toBe(true)
    },
    SLOW,
  )

  it(
    '8-ball with the 8 on carries a call; snooker with a colour on carries a nomination',
    () => {
      const g = groupsGame({ 8: { x: 0.3, y: 0.1 }, 9: { x: -0.8, y: -0.4 } }, { x: -0.3, y: 0 })
      const res = chooseShot(g, 0, 2)
      expect(Number.isInteger(res.input.call)).toBe(true)
      expect(res.input.call).toBeGreaterThanOrEqual(0)
      expect(res.input.call).toBeLessThan(6)
      expect(play(structuredClone(g), res.input).ok).toBe(true)

      const s = newGame('snooker', 1, 0)
      snk(s).ballInHand = 'none'
      snk(s).on = 'colour'
      for (const b of s.world.balls) if (b.id >= 1 && b.id <= 14) b.potted = true
      s.world.balls[0]!.p = { x: -0.9, y: 0.05 }
      s.shotNo = 5
      const rs = chooseShot(s, 0, 2)
      expect(Number.isInteger(rs.input.nominate)).toBe(true)
      expect(rs.input.nominate).toBeGreaterThanOrEqual(16)
      expect(rs.input.nominate).toBeLessThanOrEqual(21)
      expect(play(structuredClone(s), rs.input).ok).toBe(true)
    },
    SLOW,
  )

  it(
    'ball in hand: the input carries a place that play accepts',
    () => {
      const g = openEight()
      eight(g).ballInHand = 'anywhere'
      g.world.balls[0]!.potted = true
      const res = chooseShot(g, 1, 3)
      expect(res.input.place).toBeDefined()
      expect(play(structuredClone(g), res.input).ok).toBe(true)
    },
    SLOW,
  )
})
