import { describe, expect, it } from 'vitest'
import { padIntents } from '../../client/src/input/gamepad.ts'
import { mergeIntents, NO_INTENTS } from '../../client/src/input/intents.ts'
import { keyIntents } from '../../client/src/input/keys.ts'
import { angleAround, grabsBall, isPinch, MIN_TARGET_PX, touchAimGain } from '../../client/src/input/pointer.ts'
import { cueAxis } from '../../client/src/render/cue.ts'
import { REST_GAP } from '../../client/src/input/aim.ts'

describe('pointer helpers', () => {
  it('grabs the cue ball within twice its radius, at least a 44 px target', () => {
    expect(MIN_TARGET_PX * 2).toBe(44)
    expect(grabsBall(20, 4)).toBe(true)
    expect(grabsBall(25, 4)).toBe(false)
    expect(grabsBall(70, 40)).toBe(true)
    expect(grabsBall(90, 40)).toBe(false)
  })
  it('two fingers moving apart are a pinch, moving together in parallel are not', () => {
    expect(isPinch(200, 205)).toBe(false)
    expect(isPinch(200, 260)).toBe(true)
    expect(isPinch(100, 115)).toBe(true)
  })
  it('measures the turn round the cue ball across ±π', () => {
    expect(angleAround({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(Math.PI / 2, 12)
    expect(angleAround({ x: 0, y: 0 }, { x: -1, y: 0.01 }, { x: -1, y: -0.01 })).toBeCloseTo(0.02, 3)
  })
  it('touchAimGain: slow finger movement gives fine precision, brisk swipe ramps up smoothly', () => {
    expect(touchAimGain(0.05)).toBeCloseTo(0.65, 6)
    expect(touchAimGain(0.1)).toBeCloseTo(0.65, 6)
    expect(touchAimGain(0.4)).toBeCloseTo(1.0, 6)
    expect(touchAimGain(1.3)).toBeCloseTo(1.45, 6)
    expect(touchAimGain(5.0)).toBeCloseTo(1.45, 6)
    expect(touchAimGain(0.25)).toBeGreaterThan(0.65)
    expect(touchAimGain(0.25)).toBeLessThan(1.0)
  })
})

describe('keys and gamepad', () => {
  it('keys: ←/→ aim, ↑/↓ elevation, WASD spin, Space pulls, Shift is fine', () => {
    const it1 = keyIntents({ shift: true, held: new Set(['ArrowLeft', 'ArrowUp', 'KeyD', 'KeyS', 'Space']) })
    expect(it1).toEqual({ turn: 1, elev: 1, spinX: 1, spinY: -1, pull: true, fine: true, zoom: 0, reset: false, power: 0, powerStep: 0, strike: false })
    expect(keyIntents({ shift: false, held: new Set(['Digit0']) }).reset).toBe(true)
    expect(keyIntents({ shift: false, held: new Set(['Numpad0']) }).reset).toBe(true)
    expect(keyIntents({ shift: false, held: new Set() })).toEqual(NO_INTENTS)
  })
  it('keys + / − zoom (US and German layout, number pad); both at once cancel', () => {
    for (const c of ['Equal', 'BracketRight', 'NumpadAdd']) expect(keyIntents({ shift: false, held: new Set([c]) }).zoom).toBe(-1)
    for (const c of ['Minus', 'Slash', 'NumpadSubtract']) expect(keyIntents({ shift: false, held: new Set([c]) }).zoom).toBe(1)
    expect(keyIntents({ shift: false, held: new Set(['Equal', 'Minus']) }).zoom).toBe(0)
  })
  it('gamepad (standard): left stick aims, right stick power, RB + right stick spin, LT/RT elevation, A pulls; dead zone; other mappings ignored', () => {
    const btn = (pressed: boolean, value = pressed ? 1 : 0) => ({ pressed, value })
    const buttons = Array.from({ length: 17 }, () => btn(false))
    buttons[0] = btn(true)
    buttons[7] = btn(true, 0.5)
    const pad = { mapping: 'standard', axes: [-1, 0.05, 0.1, -1], buttons }
    const p = padIntents(pad)
    expect(p.turn).toBeCloseTo(1, 12)
    expect(p.power).toBeCloseTo(-1, 12)
    expect(p.spinX).toBe(0)
    expect(p.spinY).toBe(0) // without RB, right stick controls power, not spin
    expect(p.elev).toBeCloseTo(0.5, 12)
    expect(p.pull).toBe(true)
    // holding RB switches right stick to spin and zeroes power
    const rbBtns = buttons.map((b) => ({ ...b }))
    rbBtns[5] = btn(true)
    const sp = padIntents({ ...pad, buttons: rbBtns })
    expect(sp.spinX).toBe(0) // in the dead zone
    expect(sp.spinY).toBeCloseTo(1, 12)
    expect(sp.power).toBe(0)
    expect(padIntents({ ...pad, mapping: '' })).toEqual(NO_INTENTS)
    // D-pad up zooms in, down out
    const dpad = buttons.map((b) => ({ ...b }))
    dpad[12] = btn(true)
    expect(padIntents({ ...pad, buttons: dpad }).zoom).toBe(-1)
    dpad[12] = btn(false)
    dpad[13] = btn(true)
    expect(padIntents({ ...pad, buttons: dpad }).zoom).toBe(1)
    expect(mergeIntents(p, { ...NO_INTENTS, turn: 1, fine: true })).toMatchObject({ turn: 1, fine: true, pull: true })
    // the right stick pressed (button 11) resets spin and elevation
    expect(p.reset).toBe(false)
    const r = buttons.map((b) => ({ ...b }))
    r[11] = btn(true)
    expect(padIntents({ ...pad, buttons: r }).reset).toBe(true)
    expect(mergeIntents(NO_INTENTS, { ...NO_INTENTS, reset: true }).reset).toBe(true)
  })
})

describe('cue model axis', () => {
  it('centre hit: the tip rests REST_GAP behind the ball, the cue runs back and up along the stroke axis', () => {
    const R = 0.028575
    const { tip, toButt } = cueAxis({ ball: { x: 0.2, y: 0.1 }, z: 0, dir: { x: 1, y: 0 }, elev: 0.087, a: 0, b: 0, back: REST_GAP }, R)
    const centre = { x: 0.2, y: R, z: -0.1 } // three space
    expect(Math.hypot(tip.x - centre.x, tip.y - centre.y, tip.z - centre.z)).toBeCloseTo(R + REST_GAP, 12)
    expect(toButt.x).toBeLessThan(0)
    expect(toButt.y).toBeCloseTo(0.087, 12)
    expect(toButt.length()).toBeCloseTo(1, 12)
    // right english moves the tip to the right of the aim (three: sim −y ↦ +z, so right of +x is +z)
    const right = cueAxis({ ball: { x: 0.2, y: 0.1 }, z: 0, dir: { x: 1, y: 0 }, elev: 0.087, a: 0.5, b: 0, back: REST_GAP }, R)
    expect(right.tip.z).toBeGreaterThan(tip.z)
  })
})

import { pinchFactor, wheelFactor } from '../../client/src/input/zoom.ts'
describe('zoom input', () => {
  it('wheel: down = out, up = in, lines and pages scaled, a single event capped', () => {
    expect(wheelFactor(100, 0)).toBeGreaterThan(1)
    expect(wheelFactor(-100, 0)).toBeLessThan(1)
    expect(wheelFactor(3, 1)).toBeCloseTo(wheelFactor(48, 0), 12)
    expect(wheelFactor(1, 2)).toBe(1.25)
    expect(wheelFactor(-1e6, 0)).toBe(0.8)
    expect(wheelFactor(Number.NaN, 0)).toBe(1)
    // a trackpad pinch (Ctrl + wheel) is stronger per pixel
    expect(wheelFactor(-10, 0, true)).toBeLessThan(wheelFactor(-10, 0))
  })
  it('pinch: fingers apart = closer', () => {
    expect(pinchFactor(100, 200)).toBe(0.5)
    expect(pinchFactor(200, 100)).toBe(2)
    expect(pinchFactor(0, 100)).toBe(1)
  })
})

import { KeyInput } from '../../client/src/input/keys.ts'
describe('key 0 resets spin and elevation', () => {
  /** A keyboard event as KeyInput reads it (node has no KeyboardEvent). */
  const key = (type: string, code: string, repeat = false) =>
    Object.assign(new Event(type), { code, repeat, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false })
  it('a tap shorter than a frame still reads as one press, then released; a held key repeats no press', () => {
    const t = new EventTarget()
    const k = new KeyInput(t as unknown as Window)
    t.dispatchEvent(key('keydown', 'Digit0'))
    t.dispatchEvent(key('keyup', 'Digit0'))
    expect(k.intents().reset).toBe(true)
    expect(k.intents().reset).toBe(false)
    t.dispatchEvent(key('keydown', 'Numpad0'))
    expect(k.intents().reset).toBe(true)
    t.dispatchEvent(key('keydown', 'Numpad0', true))
    expect(k.intents().reset).toBe(true) // still held (the session's edge sees no second press)
    t.dispatchEvent(key('keyup', 'Numpad0'))
    expect(k.intents().reset).toBe(false)
  })
})
