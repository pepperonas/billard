import { describe, expect, it } from 'vitest'
import {
  computeHazardZones,
  computeSnapTargets,
  FOUL_BARRIER,
  legalTargetIds,
  MagneticSnap,
  SKULL_BARRIER,
  SNAP_ATTRACT,
  SNAP_ENTER,
  SNAP_EXIT,
  VERDICT_EXIT,
  type HazardZone,
  type SnapTarget,
} from '../../client/src/aim/snap.ts'
import { newGame } from '../../shared/game/index.ts'

const dirOf = (angle: number) => ({ x: Math.cos(angle), y: Math.sin(angle) })
const angleOf = (d: { x: number; y: number }) => Math.atan2(d.y, d.x)

describe('MagneticSnap', () => {
  const target0: SnapTarget = { angle: 0, dir: { x: 1, y: 0 }, ballId: 1 }

  it('pulls strongly toward a target within SNAP_ATTRACT, locks inside SNAP_ENTER, holds until SNAP_EXIT, and releases cleanly', () => {
    const m = new MagneticSnap()
    // Start inside attraction zone (0.09 rad) turning toward 0
    const start = dirOf(0.09)
    const pulled = m.turn(start, -0.02, false, [target0])
    expect(angleOf(pulled)).toBeLessThan(0.07) // pulled further than raw -0.02 step

    // Enter lock zone
    const locked = m.turn(dirOf(0.06), -0.02, false, [target0])
    expect(m.snapped).toBe(true)
    expect(locked).toEqual(target0.dir)

    // Small jitter stays locked rock-solid
    const held = m.turn(locked, 0.03, false, [target0])
    expect(m.snapped).toBe(true)
    expect(held).toEqual(target0.dir)

    // Push past SNAP_EXIT -> clean break-free without immediately re-grabbing
    const released = m.turn(held, SNAP_EXIT, false, [target0])
    expect(m.snapped).toBe(false)
    expect(angleOf(released)).toBeGreaterThan(SNAP_ENTER)

    // Next step away does not snap back into the same released target
    const away = m.turn(released, 0.015, false, [target0])
    expect(m.snapped).toBe(false)
    expect(angleOf(away)).toBeGreaterThan(angleOf(released))
  })

  it('snaps onto any physics-verified hit (verdict === good) and breaks free cleanly past VERDICT_EXIT', () => {
    const m = new MagneticSnap()
    // Sweep into a bank/combo hit where there is no direct SnapTarget
    const d0 = dirOf(0.5)
    m.turn(d0, 0.01, false, [], [], 'neutral')
    expect(m.snapped).toBe(false)

    // Verdict flips to 'good' -> immediately locks onto the hit angle
    const d1 = m.turn(d0, 0.01, false, [], [], 'good')
    expect(m.snapped).toBe(true)
    expect(angleOf(d1)).toBeCloseTo(0.5, 6)

    // Small movement stays locked
    const d2 = m.turn(d1, 0.02, false, [], [], 'good')
    expect(m.snapped).toBe(true)
    expect(angleOf(d2)).toBeCloseTo(0.5, 6)

    // Deliberate push past VERDICT_EXIT releases smoothly
    const d3 = m.turn(d2, VERDICT_EXIT, false, [], [], 'good')
    expect(m.snapped).toBe(false)
    expect(angleOf(d3)).toBeGreaterThan(0.5)
  })

  it('creates a tactile barrier and directional resistance for foul and skull hazards, while letting the player move out freely', () => {
    const m = new MagneticSnap()
    const foul: HazardZone = { angle: 0.3, halfWidth: 0.08, severity: 'foul' }
    const skull: HazardZone = { angle: -0.4, halfWidth: 0.08, severity: 'skull' }

    // Approach foul boundary from outside -> stopped by barrier
    const outside = dirOf(0.2)
    const blocked = m.turn(outside, 0.03, false, [], [foul])
    expect(angleOf(blocked)).toBeCloseTo(0.2, 6)

    // Pushing past FOUL_BARRIER enters with heavy damping
    const entered = m.turn(blocked, FOUL_BARRIER, false, [], [foul])
    expect(angleOf(entered)).toBeGreaterThan(0.2)
    expect(angleOf(entered) - 0.2).toBeLessThan(FOUL_BARRIER * 0.5)

    // Inside hazard: moving deeper toward center is damped, moving away is full speed
    const inside = dirOf(0.25)
    const deeper = m.turn(inside, 0.02, false, [], [foul])
    expect(angleOf(deeper) - 0.25).toBeLessThan(0.01)
    const escape = m.turn(inside, -0.02, false, [], [foul])
    expect(0.25 - angleOf(escape)).toBeCloseTo(0.02, 5)

    // Skull hazard has a stronger barrier than foul
    m.reset()
    expect(SKULL_BARRIER).toBeGreaterThan(FOUL_BARRIER)
    const nearSkull = dirOf(-0.3)
    const blockedSkull = m.turn(nearSkull, -FOUL_BARRIER, false, [], [skull])
    expect(angleOf(blockedSkull)).toBeCloseTo(-0.3, 6)
  })

  it('catches targets swept across in a single fast pointer event and scales hold strength with exitScale', () => {
    const m = new MagneticSnap()
    // Fast mouse drag sweeps from -0.20 rad straight across 0 to +0.20 rad in one event -> locks onto target0
    const locked = m.turn(dirOf(-0.2), 0.4, false, [target0], [], 'neutral', 2.2)
    expect(m.snapped).toBe(true)
    expect(locked).toEqual(target0.dir)

    // With exitScale = 2.2, a normal SNAP_EXIT push stays firmly locked
    const stillLocked = m.turn(locked, SNAP_EXIT, false, [target0], [], 'neutral', 2.2)
    expect(m.snapped).toBe(true)
    expect(stillLocked).toEqual(target0.dir)

    // Pushing past SNAP_EXIT * 2.2 releases cleanly
    const freed = m.turn(stillLocked, SNAP_EXIT * 1.5, false, [target0], [], 'neutral', 2.2)
    expect(m.snapped).toBe(false)
    expect(angleOf(freed)).toBeGreaterThan(SNAP_ENTER)
  })

  it('locks onto the nearest crossed target when a fast sweep crosses multiple targets', () => {
    const m = new MagneticSnap()
    const tNear: SnapTarget = { angle: 0.0, dir: dirOf(0.0), ballId: 1 }
    const tFar: SnapTarget = { angle: 0.25, dir: dirOf(0.25), ballId: 2 }
    // Sweep from -0.15 across both 0.0 and 0.25 in one event -> catches tNear first
    const locked = m.turn(dirOf(-0.15), 0.5, false, [tFar, tNear], [], 'neutral', 2.2)
    expect(m.snapped).toBe(true)
    expect(locked).toEqual(tNear.dir)
  })

  it('scales verdictLock break-free threshold with exitScale', () => {
    const m = new MagneticSnap()
    const d0 = dirOf(0.5)
    m.turn(d0, 0.01, false, [], [], 'neutral', 2.2)
    const d1 = m.turn(d0, 0.01, false, [], [], 'good', 2.2)
    expect(m.snapped).toBe(true)
    // Normal VERDICT_EXIT is still held when exitScale = 2.2
    const d2 = m.turn(d1, VERDICT_EXIT, false, [], [], 'good', 2.2)
    expect(m.snapped).toBe(true)
    // Pushing past VERDICT_EXIT * 2.2 releases cleanly
    const d3 = m.turn(d2, VERDICT_EXIT * 1.5, false, [], [], 'good', 2.2)
    expect(m.snapped).toBe(false)
    expect(angleOf(d3)).toBeGreaterThan(0.5)
  })

  it('steps aside during fine aim', () => {
    const m = new MagneticSnap()
    m.turn(dirOf(0.01), -0.01, false, [target0])
    expect(m.snapped).toBe(true)
    const fine = m.turn(target0.dir, 0.1, true, [target0])
    expect(m.snapped).toBe(false)
    expect(angleOf(fine)).toBeCloseTo(0.01, 5)
  })
})

describe('snap target & hazard geometry', () => {
  it('identifies legal targets, direct pocket shots, and illegal-ball / scratch hazards', () => {
    const g = newGame('8ball', 1, 0)
    const table = g.world.table
    // Clear table except cue ball, solid 1 near top-right corner pocket, and 8-ball on the left
    for (const b of g.world.balls) {
      if (b.id === 0) {
        b.p = { x: 0, y: 0 }
        b.potted = false
      } else if (b.id === 1) {
        b.p = { x: table.length / 2 - 0.25, y: table.width / 2 - 0.25 }
        b.potted = false
      } else if (b.id === 8) {
        b.p = { x: -0.45, y: 0 }
        b.potted = false
      } else {
        b.potted = true
      }
    }
    if (g.rules.kind === '8ball') {
      g.rules.phase = 'groups'
      g.rules.groups = ['solids', 'stripes']
      g.rules.turn = 0
    }

    const legal = legalTargetIds(g, false)
    expect(legal.has(1)).toBe(true)
    expect(legal.has(8)).toBe(false)

    const targets = computeSnapTargets(g, table, { x: 0, y: 0 }, false)
    expect(targets.some((t) => t.ballId === 1)).toBe(true)
    expect(targets.some((t) => t.ballId === 8)).toBe(false)

    const hazards = computeHazardZones(g, table, { x: 0, y: 0 }, false)
    expect(hazards.some((h) => h.severity === 'skull')).toBe(true)
    expect(hazards.some((h) => h.severity === 'foul')).toBe(true)
  })
})
