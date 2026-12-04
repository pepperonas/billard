import { describe, expect, it, vi } from 'vitest'
import type { PadLike } from '../../client/src/input/gamepad.ts'
import {
  RUMBLE_ACTIVATE,
  RUMBLE_HIT_ENTER,
  RUMBLE_HIT_HOLD,
  STEALTH_COMBO_WINDOW_MS,
  STEALTH_HOLD_INTERVAL_MS,
  StealthCheat,
  StealthComboDetector,
  rumblePads,
  scaleRumble,
  stealthLensEnabled,
  stealthRumbleEnabled,
} from '../../client/src/input/stealth-cheat.ts'

function pad(lt: number, rt: number): PadLike {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }))
  buttons[6] = { pressed: lt >= 0.5, value: lt }
  buttons[7] = { pressed: rt >= 0.5, value: rt }
  return { mapping: 'standard', axes: [0, 0, 0, 0], buttons }
}

describe('StealthComboDetector (3× LT + RT together)', () => {
  it('triggers only on the 3rd simultaneous LT + RT press', () => {
    const det = new StealthComboDetector()
    // 1st press + release
    expect(det.update([pad(1, 1)], 100, true)).toBe(false)
    expect(det.update([pad(1, 1)], 150, true)).toBe(false) // holding does not recount
    expect(det.update([pad(0, 0)], 200, true)).toBe(false)
    // 2nd press + release
    expect(det.update([pad(0.8, 0.8)], 400, true)).toBe(false)
    expect(det.update([pad(0, 0)], 500, true)).toBe(false)
    // 3rd press → activates!
    expect(det.update([pad(1, 1)], 700, true)).toBe(true)
    expect(det.update([pad(0, 0)], 800, true)).toBe(false)
    // 4th press starts a fresh count
    expect(det.update([pad(1, 1)], 900, true)).toBe(false)
  })

  it('resets count when the gap exceeds STEALTH_COMBO_WINDOW_MS or when disallowed', () => {
    const det = new StealthComboDetector()
    expect(det.update([pad(1, 1)], 0, true)).toBe(false)
    expect(det.update([pad(0, 0)], 50, true)).toBe(false)
    expect(det.update([pad(1, 1)], 200, true)).toBe(false)
    expect(det.update([pad(0, 0)], 250, true)).toBe(false)
    // wait longer than window -> resets to 1
    expect(det.update([pad(1, 1)], 200 + STEALTH_COMBO_WINDOW_MS + 10, true)).toBe(false)
    expect(det.update([pad(0, 0)], 200 + STEALTH_COMBO_WINDOW_MS + 50, true)).toBe(false)
    // disallowed (e.g. modal open) resets progress
    expect(det.update([pad(1, 1)], 200 + STEALTH_COMBO_WINDOW_MS + 100, false)).toBe(false)
    expect(det.update([pad(1, 1)], 200 + STEALTH_COMBO_WINDOW_MS + 150, true)).toBe(false)
  })

  it('ignores single trigger presses', () => {
    const det = new StealthComboDetector()
    for (let i = 0; i < 6; i++) {
      expect(det.update([pad(1, 0)], i * 200, true)).toBe(false)
      expect(det.update([pad(0, 1)], i * 200 + 100, true)).toBe(false)
    }
  })
})

describe('StealthCheat (per-player, game-end reset, haptic ticks)', () => {
  it('activates only for the current player and resets at game end', () => {
    const sc = new StealthCheat()
    expect(sc.isActive('p0')).toBe(false)
    expect(sc.isActive('p1')).toBe(false)
    sc.activate('p0')
    expect(sc.isActive('p0')).toBe(true)
    expect(sc.isActive('p1')).toBe(false)
    expect(sc.isActive(null)).toBe(false)
    sc.activate('p1')
    expect(sc.isActive('p1')).toBe(true)
    // end of game / new round resets all players
    sc.reset()
    expect(sc.isActive('p0')).toBe(false)
    expect(sc.isActive('p1')).toBe(false)
  })

  it('rumbles on entering good verdict, softly holds while on target, and stops off-target', () => {
    const sc = new StealthCheat()
    expect(sc.tick('neutral', 0)).toBeNull()
    expect(sc.tick('foul', 50)).toBeNull()
    expect(sc.tick('skull', 100)).toBeNull()
    // enters valid shot ('good')
    expect(sc.tick('good', 200)).toEqual(RUMBLE_HIT_ENTER)
    // too soon for hold pulse
    expect(sc.tick('good', 250)).toBeNull()
    // hold pulse after interval
    expect(sc.tick('good', 200 + STEALTH_HOLD_INTERVAL_MS)).toEqual(RUMBLE_HIT_HOLD)
    // leaves valid shot -> stops and re-arms entry tick
    expect(sc.tick('neutral', 500)).toBeNull()
    expect(sc.tick('good', 520)).toEqual(RUMBLE_HIT_ENTER)
  })

  it('rumblePads invokes dual-rumble on supported gamepads without throwing', () => {
    const playEffect = vi.fn(() => Promise.resolve())
    const p = Object.assign(pad(0, 0), { vibrationActuator: { playEffect } })
    rumblePads([p], RUMBLE_ACTIVATE)
    expect(playEffect).toHaveBeenCalledWith('dual-rumble', {
      startDelay: 0,
      duration: RUMBLE_ACTIVATE.duration,
      weakMagnitude: RUMBLE_ACTIVATE.weakMagnitude,
      strongMagnitude: RUMBLE_ACTIVATE.strongMagnitude,
    })
  })

  it('stealth mode config toggles lens / rumble and scales rumble strength', () => {
    expect(stealthLensEnabled({ mode: 'both', strength: 'subtle' })).toBe(true)
    expect(stealthRumbleEnabled({ mode: 'both', strength: 'subtle' })).toBe(true)
    expect(stealthLensEnabled({ mode: 'lens', strength: 'subtle' })).toBe(true)
    expect(stealthRumbleEnabled({ mode: 'lens', strength: 'subtle' })).toBe(false)
    expect(stealthLensEnabled({ mode: 'rumble', strength: 'subtle' })).toBe(false)
    expect(stealthRumbleEnabled({ mode: 'rumble', strength: 'subtle' })).toBe(true)
    const med = scaleRumble(RUMBLE_HIT_ENTER, 'medium')
    const str = scaleRumble(RUMBLE_HIT_ENTER, 'strong')
    expect(med.weakMagnitude).toBeGreaterThan(RUMBLE_HIT_ENTER.weakMagnitude)
    expect(str.weakMagnitude).toBeGreaterThan(med.weakMagnitude)
    expect(str.weakMagnitude).toBeLessThanOrEqual(1)
  })

  it('camera-button 3 s activation enables lens-only mode per player and clears on reset', () => {
    const sc = new StealthCheat()
    sc.activate('p0', 'lens')
    expect(sc.isActive('p0')).toBe(true)
    expect(sc.isLensOnly('p0')).toBe(true)
    expect(sc.sourceOf('p0')).toBe('lens')
    expect(sc.isActive('p1')).toBe(false)
    expect(sc.isLensOnly('p1')).toBe(false)
    // controller activation on p1 uses pad source (not lens-only)
    sc.activate('p1', 'pad')
    expect(sc.isActive('p1')).toBe(true)
    expect(sc.isLensOnly('p1')).toBe(false)
    expect(sc.sourceOf('p1')).toBe('pad')
    // game over clears both
    sc.reset()
    expect(sc.isActive('p0')).toBe(false)
    expect(sc.isLensOnly('p0')).toBe(false)
    expect(sc.sourceOf('p1')).toBeNull()
  })

  it('toggle activates and deactivates cleanly per player', () => {
    const sc = new StealthCheat()
    expect(sc.toggle('p0', 'lens')).toBe(true)
    expect(sc.isActive('p0')).toBe(true)
    expect(sc.isLensOnly('p0')).toBe(true)
    // second toggle deactivates p0
    expect(sc.toggle('p0', 'lens')).toBe(false)
    expect(sc.isActive('p0')).toBe(false)
    // controller toggle activates and deactivates p1 independently
    expect(sc.toggle('p1', 'pad')).toBe(true)
    expect(sc.isActive('p1')).toBe(true)
    expect(sc.toggle('p1', 'pad')).toBe(false)
    expect(sc.isActive('p1')).toBe(false)
  })
})
