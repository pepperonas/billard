import { describe, expect, it } from 'vitest'
import { isAtRest, makeTable, simulate, strikeCue, type Ball, type Shot, type World } from '../../shared/sim/index.ts'
import { computeTrajectory } from '../../client/src/aim/trajectory.ts'

function ball(id: number, x: number, y: number): Ball {
  return { id, p: { x, y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false }
}

describe('worn Rocker-Kneipe table defects (physics & exact preview determinism)', () => {
  it('tournament table has no defects; worn dive table has 3 divots and 2 dead cushion spots', () => {
    expect(makeTable('pool').defects).toBeUndefined()
    const worn = makeTable('pool', true)
    expect(worn.defects?.divots).toHaveLength(3)
    expect(worn.defects?.deadSpots).toHaveLength(2)
  })

  it('a cloth divot subtly curves a slow/medium ball toward the hollow and settles cleanly at rest', () => {
    const clean = makeTable('pool', false)
    const worn = makeTable('pool', true)
    const dv = worn.defects!.divots[0]!

    // Aim past the lower rim of divot 0 so the bowl slope pulls the ball slightly upward (+y)
    const start = { x: dv.x - 0.32, y: dv.y - dv.r * 0.52 }
    const shot: Shot = { dir: { x: 1, y: 0 }, power: 0.72, a: 0, b: 0, elev: 0 }

    const wClean: World = { table: clean, balls: [ball(0, start.x, start.y)] }
    const wWorn: World = { table: worn, balls: [ball(0, start.x, start.y)] }
    strikeCue(wClean, shot)
    strikeCue(wWorn, shot)
    simulate(wClean)
    simulate(wWorn)

    // Clean table rolls straight along y = start.y
    expect(Math.abs(wClean.balls[0]!.p.y - start.y)).toBeLessThan(1e-5)
    // Worn table curves noticeably (> 8 mm) toward dv.y while staying subtle (< 18 cm)
    const drift = wWorn.balls[0]!.p.y - start.y
    expect(drift).toBeGreaterThan(0.008)
    expect(drift).toBeLessThan(0.18)
    // Ball comes completely to rest (zero perpetual oscillation)
    expect(isAtRest(wWorn.balls[0]!, worn.R)).toBe(true)
  })

  it('a dead cushion spot gives a noticeably softer rebound and subtle angle deflection', () => {
    const clean = makeTable('pool', false)
    const worn = makeTable('pool', true)
    const ds = worn.defects!.deadSpots[0]! // seg 1: far long rail (+y)

    const start = { x: ds.pos, y: 0.2 }
    const shot: Shot = { dir: { x: 0, y: 1 }, power: 0.85, a: 0, b: 0, elev: 0 }

    const wClean: World = { table: clean, balls: [ball(0, start.x, start.y)] }
    const wWorn: World = { table: worn, balls: [ball(0, start.x, start.y)] }
    strikeCue(wClean, shot)
    strikeCue(wWorn, shot)
    simulate(wClean)
    simulate(wWorn)

    // Softer rebound: worn ball travels significantly less far back (-y) than clean ball
    expect(wWorn.balls[0]!.p.y).toBeGreaterThan(wClean.balls[0]!.p.y + 0.08)
    // Subtle permanent dent skew deflects x away from 0
    expect(Math.abs(wWorn.balls[0]!.p.x - start.x)).toBeGreaterThan(0.015)
    expect(Math.abs(wClean.balls[0]!.p.x - start.x)).toBeLessThan(1e-5)
  })

  it('trajectory preview matches actual worn-table simulation 100% identically over divots & dead cushions', () => {
    const worn = makeTable('pool', true)
    const ds = worn.defects!.deadSpots[0]!
    const start = { x: ds.pos - 0.12, y: 0.15 }
    const shot: Shot = { dir: { x: 0.24, y: 0.9708 }, power: 1.45, a: 0.1, b: -0.05, elev: 0 }

    const world: World = { table: worn, balls: [ball(0, start.x, start.y)] }
    const preview = computeTrajectory(world, worn, start, shot, 45)
    const cueTrack = preview.tracks.find((t) => t.cue)!
    const prevEnd = cueTrack.points[cueTrack.points.length - 1]!

    // Run actual simulation
    const actual: World = { table: worn, balls: [ball(0, start.x, start.y)] }
    strikeCue(actual, shot)
    simulate(actual)
    const realEnd = actual.balls[0]!.p

    // Exact match within sampling step (< 2 mm)
    expect(Math.hypot(prevEnd.x - realEnd.x, prevEnd.y - realEnd.y)).toBeLessThan(0.002)
  })
})
