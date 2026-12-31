import { describe, expect, it } from 'vitest'
import { newGame, play, type Game } from '../../shared/game/index.ts'
import { inD, inKitchen, placementFree } from '../../shared/rules/geometry.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import type { SnookerState } from '../../shared/rules/snooker.ts'
import { ballsOn, candidates, cutCos, ghostBall, LEVELS, placements, pocketAim, potEase } from '../../shared/ai/index.ts'
import { bankPoint, mirror, rails } from '../../shared/ai/geometry.ts'
import { poolWorld } from '../helpers/rules.ts'

const eight = (g: Game) => g.rules as EightState
const snk = (g: Game) => g.rules as SnookerState
const cueOf = (g: Game) => g.world.balls.find((b) => b.id === 0)!.p

/** Open 8-ball table with the 15 object balls spread out and the cue ball at (-0.9, 0.1). */
function openEight(): Game {
  const g = newGame('8ball', 1, 0)
  const r = eight(g)
  r.phase = 'open'
  r.ballInHand = 'none'
  const pos: Record<number, { x: number; y: number }> = {}
  for (let id = 1; id <= 15; id++) pos[id] = { x: -0.6 + ((id - 1) % 5) * 0.4, y: -0.55 + Math.floor((id - 1) / 5) * 0.45 }
  const w = poolWorld([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], pos)
  w.balls[0]!.p = { x: -0.9, y: 0.1 }
  g.world = w
  g.shotNo = 4
  return g
}

describe('ballsOn', () => {
  it('8-ball open table excludes the 8', () => {
    const on = ballsOn(openEight())
    expect(on).toEqual([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15])
  })
  it('on the break the 8 is not on', () => {
    expect(ballsOn(newGame('8ball', 1, 0))).not.toContain(8)
  })
  it('groups: solids → 1–7, and the 8 when the group is gone', () => {
    const g = openEight()
    eight(g).phase = 'groups'
    eight(g).groups = ['solids', 'stripes']
    expect(ballsOn(g)).toEqual([1, 2, 3, 4, 5, 6, 7])
    for (const b of g.world.balls) if (b.id >= 1 && b.id <= 7) b.potted = true
    expect(ballsOn(g)).toEqual([8])
  })
  it('snooker: reds, colours, one colour, free ball', () => {
    const g = newGame('snooker', 1, 0)
    expect(ballsOn(g)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    snk(g).on = 'colour'
    expect(ballsOn(g)).toEqual([16, 17, 18, 19, 20, 21])
    snk(g).on = 19
    expect(ballsOn(g)).toEqual([19])
    snk(g).on = 'red'
    snk(g).freeBall = true
    const on = ballsOn(g)
    expect(on).toContain(1)
    for (const c of [16, 17, 18, 19, 20, 21]) expect(on).toContain(c)
    g.world.balls.find((b) => b.id === 1)!.potted = true
    expect(ballsOn(g)).not.toContain(1)
  })
})

describe('geometry', () => {
  const R = 0.0286
  it('ghostBall sits 2R from the target, opposite the pocket aim', () => {
    const t = { x: 0.3, y: 0.2 }
    const aim = { x: 1, y: 0.6 }
    const gb = ghostBall(t, aim, R)
    expect(Math.hypot(gb.x - t.x, gb.y - t.y)).toBeCloseTo(2 * R, 9)
    const toAim = { x: aim.x - t.x, y: aim.y - t.y }
    expect((gb.x - t.x) * toAim.x + (gb.y - t.y) * toAim.y).toBeLessThan(0)
    // collinear with the pocket line
    expect((gb.x - t.x) * toAim.y - (gb.y - t.y) * toAim.x).toBeCloseTo(0, 9)
  })
  it('a straight-in shot has cutCos ≈ 1', () => {
    const t = { x: 0, y: 0 }
    const aim = { x: 1, y: 0 }
    const gb = ghostBall(t, aim, R)
    expect(cutCos({ x: -1, y: 0 }, gb, t, aim)).toBeCloseTo(1, 9)
  })
  it('potEase: 0 when a ball is in the way, positive when free', () => {
    const w = poolWorld([1], { 1: { x: 0, y: 0 } })
    const eases = w.table.pockets.map((_, i) => potEase(w, 0, 1, i))
    expect(Math.max(...eases)).toBeGreaterThan(0)
    const w2 = poolWorld([1, 2], { 1: { x: 0, y: 0 }, 2: { x: -0.25, y: 0 } })
    const best = eases.indexOf(Math.max(...eases))
    expect(potEase(w2, 0, 1, best)).toBe(0)
  })
  it('potEase 0 for exactly an 85° cut (constructed)', () => {
    // target at the origin, pocket far along +x, cue 85° off that line
    const w = poolWorld([1], { 1: { x: 0, y: 0 } })
    const pk = w.table.pockets.findIndex((p) => p.kind === 'middle' && p.c.y > 0)
    // middle pocket is at (0, +hy): pocket line = +y. Cue at 85° from it: cue at (−sin85, −cos85)·0.5 relative … direction cue→ghost ≈ cue→target
    const a = (85 * Math.PI) / 180
    w.balls[0]!.p = { x: 0.5 * Math.sin(a), y: -2 * w.table.R - 0.5 * Math.cos(a) } // cue→ghost is 85° off the pocket line (+y)
    expect(potEase(w, 0, 1, pk)).toBe(0)
    // 20° cut is fine
    const b = (20 * Math.PI) / 180
    w.balls[0]!.p = { x: 0.5 * Math.sin(b), y: -2 * w.table.R - 0.5 * Math.cos(b) }
    expect(potEase(w, 0, 1, pk)).toBeGreaterThan(0)
  })
})

describe('candidates', () => {
  it('fresh pool rack in phase break: exactly one break candidate, no pots', () => {
    const g = newGame('8ball', 1, 0)
    const cs = candidates(g, cueOf(g))
    expect(cs.filter((c) => c.kind === 'break')).toHaveLength(1)
    expect(cs.filter((c) => c.kind === 'pot')).toHaveLength(0)
    const b = cs.find((c) => c.kind === 'break')!
    expect(b.shot.power).toBe(8)
    expect(b.place).toBeDefined()
    // aimed at the apex (smallest x of the rack)
    const apex = g.world.balls.filter((x) => x.id !== 0).reduce((m, x) => (x.p.x < m.p.x ? x : m))
    expect(b.target).toBe(apex.id)
  })
  it('open position: every pot target is in ballsOn, shots are normalised and in range', () => {
    const g = openEight()
    const on = ballsOn(g)
    const cs = candidates(g, cueOf(g))
    const pots = cs.filter((c) => c.kind === 'pot')
    expect(pots.length).toBeGreaterThan(0)
    for (const c of cs) {
      if (c.kind === 'pot' || c.kind === 'bank') expect(on).toContain(c.target!)
      expect(Math.hypot(c.shot.dir.x, c.shot.dir.y)).toBeCloseTo(1, 9)
      expect(c.shot.power).toBeGreaterThan(0)
      expect(c.shot.power).toBeLessThanOrEqual(8)
      expect(c.ease).toBeGreaterThanOrEqual(0)
      expect(c.ease).toBeLessThanOrEqual(1)
    }
    // 3 powers × 3 spins per (ball, pocket)
    const pairs = new Set(pots.map((c) => `${c.target}:${c.pocket}`))
    expect(pots.length).toBe(pairs.size * 9)
    expect(cs.some((c) => c.kind === 'safety')).toBe(true)
  })
  it('banks: the aim point lies on a nose line and the mirror is consistent', () => {
    const w = poolWorld([1], { 1: { x: 0.2, y: 0.2 } })
    const t = w.table
    const g: Game = { kind: '8ball', world: w, rules: { ...eight(openEight()) }, seed: 1, shotNo: 3, before: null }
    const cue = { x: -0.5, y: 0 }
    const banks = candidates(g, cue).filter((c) => c.kind === 'bank')
    expect(banks.length).toBeGreaterThan(0)
    const tg = w.balls.find((b) => b.id === 1)!.p
    for (const b of banks) {
      const aim = pocketAim(t, t.pockets[b.pocket!]!)
      // the shot's ghost ball belongs to a bounce point q on exactly one rail line
      const hits = rails(t).flatMap((r) => {
        const q = bankPoint(t, tg, aim, r)
        if (!q) return []
        const gh = ghostBall(tg, q, t.R)
        const d = { x: gh.x - cue.x, y: gh.y - cue.y }
        const l = Math.hypot(d.x, d.y)
        const same = Math.abs(d.x / l - b.shot.dir.x) < 1e-9 && Math.abs(d.y / l - b.shot.dir.y) < 1e-9
        return same ? [{ r, q }] : []
      })
      expect(hits.length).toBeGreaterThanOrEqual(1)
      const { r, q } = hits[0]!
      // q is R inside a cushion line of the table data (the nose line of a rail)
      const cushion = t.cushions.find((c) => c.kind === 'cushion' && (r.axis === 'x' ? c.a.x === c.b.x && Math.abs(c.a.x) - t.R === Math.abs(r.at) : c.a.y === c.b.y && Math.abs(c.a.y) - t.R === Math.abs(r.at)))
      expect(cushion).toBeDefined()
      expect(r.axis === 'x' ? Math.abs(q.x) : Math.abs(q.y)).toBeCloseTo(Math.abs(r.at), 12)
      // mirror consistency: target, bounce point and the mirrored aim are collinear, and the aim lies on the table side
      const m = mirror(aim, r)
      expect((q.x - tg.x) * (m.y - tg.y) - (q.y - tg.y) * (m.x - tg.x)).toBeCloseTo(0, 12)
      expect(mirror(m, r).x).toBeCloseTo(aim.x, 12)
      expect(mirror(m, r).y).toBeCloseTo(aim.y, 12)
      // the reflected leg q → aim has the rail-normal component reversed and the same tangential direction
      const inD = { x: q.x - tg.x, y: q.y - tg.y }
      const outD = { x: aim.x - q.x, y: aim.y - q.y }
      if (r.axis === 'x') {
        expect(inD.x * outD.x).toBeLessThan(0)
        expect(inD.y * outD.y).toBeGreaterThan(0)
      } else {
        expect(inD.y * outD.y).toBeLessThan(0)
        expect(inD.x * outD.x).toBeGreaterThan(0)
      }
    }
  })
  it('8-ball on the 8 carries a call; snooker colour on carries a nomination', () => {
    const g = openEight()
    eight(g).phase = 'groups'
    eight(g).groups = ['solids', 'stripes']
    for (const b of g.world.balls) if (b.id >= 1 && b.id <= 7 || b.id >= 9) b.potted = true
    g.world.balls.find((b) => b.id === 8)!.p = { x: 0.3, y: 0.1 }
    const pots = candidates(g, cueOf(g)).filter((c) => c.kind === 'pot')
    expect(pots.length).toBeGreaterThan(0)
    for (const c of pots) expect(c.call).toBe(c.pocket)
    const s = newGame('snooker', 1, 0)
    snk(s).ballInHand = 'none'
    snk(s).on = 'colour'
    s.shotNo = 5
    const sc = candidates(s, { x: -0.9, y: 0.05 })
    for (const c of sc.filter((x) => x.kind === 'pot')) expect(c.nominate).toBe(c.target)
  })
  it('snooker break on shotNo 0: a slow hit on a back-row red', () => {
    const g = newGame('snooker', 1, 0)
    const cs = candidates(g, cueOf(g))
    const b = cs.filter((c) => c.kind === 'break')
    expect(b).toHaveLength(1)
    expect(b[0]!.shot.power).toBeLessThan(4)
    // the target is the red the aim line meets first
    const t = g.world.balls.find((x) => x.id === b[0]!.target)!
    expect(t.id).toBeGreaterThanOrEqual(1)
    expect(t.id).toBeLessThanOrEqual(15)
    const c = cueOf(g)
    const d = b[0]!.shot.dir
    const along = (x: { p: { x: number; y: number } }) => (x.p.x - c.x) * d.x + (x.p.y - c.y) * d.y
    const lat = (x: { p: { x: number; y: number } }) => Math.abs((x.p.x - c.x) * d.y - (x.p.y - c.y) * d.x)
    expect(lat(t)).toBeLessThan(2 * g.world.table.R)
    for (const r of g.world.balls.filter((x) => x.id >= 1 && x.id <= 15 && lat(x) < 2 * g.world.table.R && along(x) > 0)) expect(along(r)).toBeGreaterThanOrEqual(along(t) - 1e-12)
  })
})

describe('every candidate is playable', () => {
  const accepts = (g: Game, cue: { x: number; y: number }) => {
    const cs = candidates(g, cue)
    expect(cs.length).toBeGreaterThan(0)
    for (const c of cs) {
      const clone: Game = structuredClone(g)
      const r = play(clone, { shot: c.shot, place: c.place, call: c.call, nominate: c.nominate })
      expect(r, `${c.kind} ${c.target} ${c.pocket}`).toEqual({ ok: true, ...(r.ok ? r : {}) })
    }
    return cs
  }
  it('8-ball with the 8 on: pots, banks and safeties all carry a call', () => {
    const g = openEight()
    eight(g).phase = 'groups'
    eight(g).groups = ['solids', 'stripes']
    for (const b of g.world.balls) if ((b.id >= 1 && b.id <= 7) || b.id >= 9) b.potted = true
    g.world.balls.find((b) => b.id === 8)!.p = { x: 0.3, y: 0.1 }
    const cs = accepts(g, cueOf(g))
    expect(cs.some((c) => c.kind === 'safety')).toBe(true)
    for (const c of cs) expect(c.call).toBeDefined()
  })
  it('8-ball with ball in hand in the kitchen (place set)', () => {
    const g = newGame('8ball', 1, 0)
    g.shotNo = 2
    eight(g).phase = 'open'
    const w = poolWorld([1, 2, 9], { 1: { x: 0.2, y: 0.3 }, 2: { x: 0.3, y: -0.3 }, 9: { x: 0.6, y: 0.1 } })
    g.world = w
    const cs = accepts(g, { x: -0.9, y: 0 })
    for (const c of cs) expect(c.place).toEqual({ x: -0.9, y: 0 })
  })
  it('snooker with a colour on: every candidate nominates a colour or is accepted', () => {
    const g = newGame('snooker', 1, 0)
    snk(g).ballInHand = 'none'
    snk(g).on = 'colour'
    g.shotNo = 5
    const cs = accepts(g, { x: -0.9, y: 0.05 })
    expect(cs.some((c) => c.kind === 'safety')).toBe(true)
    for (const c of cs) expect(c.nominate).toBe(c.target)
  })
  it('snooker opening break is accepted', () => {
    const g = newGame('snooker', 1, 0)
    accepts(g, cueOf(g))
  })
})

describe('placements', () => {
  it('kitchen: every point is in the kitchen and free', () => {
    const g = newGame('8ball', 1, 0)
    g.world.balls.find((b) => b.id === 0)!.potted = true
    const ps = placements(g)
    expect(ps.length).toBeGreaterThan(0)
    for (const p of ps) {
      expect(inKitchen(g.world.table, p)).toBe(true)
      expect(placementFree(g.world, 0, p)).toBe(true)
    }
  })
  it('the D: every point is in the D and free', () => {
    const g = newGame('snooker', 1, 0)
    g.world.balls.find((b) => b.id === 0)!.potted = true
    snk(g).ballInHand = 'd'
    const ps = placements(g)
    expect(ps.length).toBeGreaterThan(0)
    for (const p of ps) {
      expect(inD(g.world.table, p)).toBe(true)
      expect(placementFree(g.world, 0, p)).toBe(true)
    }
  })
  it('anywhere with only one object ball left is non-empty', () => {
    const g = openEight()
    eight(g).ballInHand = 'anywhere'
    for (const b of g.world.balls) if (b.id !== 0 && b.id !== 8) b.potted = true
    g.world.balls.find((b) => b.id === 0)!.potted = true
    const ps = placements(g)
    expect(ps.length).toBeGreaterThan(0)
    for (const p of ps) expect(placementFree(g.world, 0, p)).toBe(true)
    // the best spot lies on a pocket line, 0.25 m behind the ghost ball (within 1 cm)
    const t8 = g.world.balls.find((b) => b.id === 8)!
    const R = g.world.table.R
    const spots = g.world.table.pockets.map((pk) => {
      const aim = pocketAim(g.world.table, pk)
      const gh = ghostBall(t8.p, aim, R)
      const l = Math.hypot(gh.x - t8.p.x, gh.y - t8.p.y)
      return { x: gh.x + ((gh.x - t8.p.x) / l) * 0.25, y: gh.y + ((gh.y - t8.p.y) / l) * 0.25 }
    })
    expect(Math.min(...spots.map((q) => Math.hypot(q.x - ps[0]!.x, q.y - ps[0]!.y)))).toBeLessThan(0.01)
    expect(ps.length).toBeGreaterThan(1)
  })
  it('snooker free ball in colours sequence: never nominates the ball on itself', () => {
    const g = newGame('snooker', 1, 0)
    g.shotNo = 10
    for (const b of g.world.balls) if (b.id >= 1 && b.id <= 15) b.potted = true
    g.rules = { ...(g.rules as SnookerState), on: 16, freeBall: true, ballInHand: 'none' }
    const cs = candidates(g, cueOf(g))
    expect(cs.length).toBeGreaterThan(0)
    expect(cs.some((c) => c.nominate === 16)).toBe(false)
    for (const c of cs) if (c.target === 16) expect(c.nominate).toBeUndefined()
  })
  it('no ball in hand: empty', () => {
    expect(placements(openEight())).toEqual([])
  })
})

describe('levels', () => {
  it('tuned values (step 6 / Task 5, softened across all levels)', () => {
    expect(LEVELS[0]).toEqual({ angleSigma: 0.032, powerSigma: 0.22, spinSigma: 0.2, budget: { '8ball': 24, snooker: 10 }, samples: 1, position: 0, safety: false, lookahead: false })
    expect(LEVELS[3]).toEqual({ angleSigma: 0.002, powerSigma: 0.03, spinSigma: 0.03, budget: { '8ball': 140, snooker: 48 }, samples: 4, position: 0.75, safety: true, lookahead: true })
  })
  it('every field is monotone across the levels (noise falls, search grows)', () => {
    const L = [LEVELS[0], LEVELS[1], LEVELS[2], LEVELS[3]]
    for (let k = 0; k < 3; k++) {
      const a = L[k]!
      const b = L[k + 1]!
      expect(b.angleSigma).toBeLessThan(a.angleSigma)
      expect(b.powerSigma).toBeLessThanOrEqual(a.powerSigma)
      expect(b.spinSigma).toBeLessThanOrEqual(a.spinSigma)
      expect(b.budget['8ball']).toBeGreaterThan(a.budget['8ball'])
      expect(b.budget.snooker).toBeGreaterThan(a.budget.snooker)
      expect(b.samples).toBeGreaterThanOrEqual(a.samples)
      expect(b.position).toBeGreaterThanOrEqual(a.position)
      expect(Number(b.safety)).toBeGreaterThanOrEqual(Number(a.safety))
      expect(Number(b.lookahead)).toBeGreaterThanOrEqual(Number(a.lookahead))
    }
  })
})
