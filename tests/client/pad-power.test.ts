import { describe, expect, it } from 'vitest'
import { padIntents, pollGamepads, type PadLike } from '../../client/src/input/gamepad.ts'
import { Aim, CANCEL_PULL, COMPUTER, PAD_PULL_DEFAULT, PAD_POWER_TIME, PAD_STEP, padPercent, padPullNext, PlayerAims, PULL_MAX } from '../../client/src/input/aim.ts'
import { PadRouter, POWER_REPEAT_AFTER, POWER_REPEAT_EVERY, type PadContext, type PadEnv } from '../../client/src/app/pad-ui.ts'

type Pad = PadLike & { id: string; index: number; connected: boolean }
const pad = (): Pad => ({ id: 'pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) })
const press = (p: Pad, ...is: number[]): Pad => ({ ...p, buttons: p.buttons.map((b, j) => (is.includes(j) ? { pressed: true, value: 1 } : b)) })
const stick = (p: Pad, x: number, y: number): Pad => ({ ...p, axes: [x, y, 0, 0] })

function env(ctx: PadContext = 'table') {
  const log: string[] = []
  let pads: Pad[] = [pad()]
  let context = ctx
  let focus = false
  const e: PadEnv & { log: string[]; set(p: Pad[]): void; ctx(c: PadContext): void; focus(on: boolean): void } = {
    log,
    set: (p) => (pads = p),
    ctx: (c) => (context = c),
    focus: (on) => (focus = on),
    poll: () => pollGamepads(pads),
    context: () => context,
    pause: () => log.push('pause'),
    cycleCam: () => log.push('cam'),
    replay: () => log.push('replay'),
    skipReplay: () => log.push('skip'),
    repick: () => log.push('repick'),
    placeBy: () => log.push('placeBy'),
    placeHere: () => log.push('placeHere'),
    move: (scope, dir) => log.push(`move ${scope} ${dir}`),
    activate: (scope) => log.push(`activate ${scope}`),
    back: (scope) => log.push(`back ${scope}`),
    tableTargets: () => false,
    focused: () => focus,
    cancelPull: () => log.push('cancelPull'),
  }
  return e
}

describe('pad power: the left stick up/down', () => {
  it('up raises, down lowers; only when the vertical part is larger than the sideways one', () => {
    expect(padIntents(stick(pad(), 0, -1)).power).toBe(1)
    expect(padIntents(stick(pad(), 0, 1)).power).toBe(-1)
    // aiming sideways with a little up in it: the power does not wander
    expect(padIntents(stick(pad(), 0.8, -0.5)).power).toBe(0)
    expect(padIntents(stick(pad(), -0.8, 0.5)).power).toBe(0)
    expect(padIntents(stick(pad(), 0.5, -0.8)).power).toBeGreaterThan(0)
    expect(padIntents(stick(pad(), 0, -0.1)).power).toBe(0) // inside the dead zone
    // the sideways part still aims
    expect(padIntents(stick(pad(), 0.5, -0.8)).turn).toBeLessThan(0)
  })
  it('full deflection takes about 0.6 s from 0 to 100 %, both ways, clamped at the gesture minimum and PULL_MAX', () => {
    expect(PAD_POWER_TIME).toBe(0.6)
    const up = padPullNext(0, 1, 0, false, 0.3)
    expect(up).toBeCloseTo(PULL_MAX / 2, 9)
    expect(padPullNext(up, -1, 0, false, 0.15)).toBeCloseTo(PULL_MAX / 4, 9)
    expect(padPullNext(PULL_MAX * 0.9, 1, 0, false, 1)).toBe(PULL_MAX)
    expect(padPullNext(PULL_MAX * 0.1, -1, 0, false, 1)).toBe(CANCEL_PULL)
    // LB: a quarter of the rate
    expect(padPullNext(0.1, 1, 0, true, 0.2) - 0.1).toBeCloseTo((PULL_MAX / 0.6) * 0.2 * 0.25, 9)
  })
  it('a D-pad step is 1 % of the pull range; the percent shown is rounded', () => {
    expect(PAD_STEP).toBe(0.01)
    expect(padPullNext(PULL_MAX * 0.5, 0, 1, false, 0)).toBeCloseTo(PULL_MAX * 0.51, 9)
    expect(padPullNext(PULL_MAX * 0.5, 0, -3, false, 0)).toBeCloseTo(PULL_MAX * 0.47, 9)
    expect(padPercent(PULL_MAX * 0.604)).toBe(60)
    expect(padPercent(PAD_PULL_DEFAULT)).toBe(35)
  })
})

describe('PadRouter: the power control at the table', () => {
  it('the stick passes its power rate at the table only (not while placing)', () => {
    const e = env('table')
    const r = new PadRouter(e)
    e.set([stick(pad(), 0, -1)])
    r.frame(0)
    expect(r.intents().power).toBe(1)
    e.ctx('place')
    r.frame(10)
    expect(r.intents().power).toBe(0)
  })
  it('D-pad ↑/↓: one step at the press, held: again after 400 ms and then every 60 ms; no zoom', () => {
    expect([POWER_REPEAT_AFTER, POWER_REPEAT_EVERY]).toEqual([400, 60])
    const e = env('table')
    const r = new PadRouter(e)
    r.frame(0)
    const steps: number[] = []
    const at = (t: number, p: Pad) => {
      e.set([p])
      r.frame(t)
      steps.push(r.intents().powerStep)
      expect(r.intents().zoom).toBe(0)
    }
    at(10, press(pad(), 12))
    at(200, press(pad(), 12))
    at(409, press(pad(), 12))
    at(410, press(pad(), 12))
    at(469, press(pad(), 12))
    at(470, press(pad(), 12))
    at(530, press(pad(), 12))
    at(540, pad())
    at(550, press(pad(), 13))
    expect(steps).toEqual([1, 0, 0, 1, 0, 1, 1, 0, -1])
  })
  it('a long frame steps as often as the 60 ms repeat would have (no step lost)', () => {
    const e = env('table')
    const r = new PadRouter(e)
    r.frame(0)
    e.set([press(pad(), 12)])
    r.frame(10)
    r.frame(410)
    expect(r.intents().powerStep).toBe(1)
    r.frame(590) // 470, 530 and 590 passed
    expect(r.intents().powerStep).toBe(3)
  })
  it('LB + D-pad ↑/↓ zooms and steps nothing', () => {
    const e = env('table')
    const r = new PadRouter(e)
    r.frame(0)
    e.set([press(pad(), 4, 13)])
    r.frame(10)
    expect(r.intents().zoom).toBe(1)
    expect(r.intents().powerStep).toBe(0)
    e.set([press(pad(), 4, 12)])
    r.frame(500)
    expect(r.intents().zoom).toBe(-1)
    expect(r.intents().powerStep).toBe(0)
  })
  it('a D-pad ↑ held from another context steps nothing until it is let go', () => {
    const e = env('modal')
    const r = new PadRouter(e)
    e.set([press(pad(), 12)])
    r.frame(0)
    e.ctx('table')
    r.frame(10)
    r.frame(500)
    r.frame(560)
    expect(r.intents().powerStep).toBe(0)
    e.set([pad()])
    r.frame(570)
    e.set([press(pad(), 12)])
    r.frame(580)
    expect(r.intents().powerStep).toBe(1)
  })
  it('a D-pad ↑ held at the table into a dialog and back repeats neither there nor after it', () => {
    const e = env('table')
    const r = new PadRouter(e)
    r.frame(0)
    e.set([press(pad(), 12)])
    r.frame(10)
    expect(r.intents().powerStep).toBe(1)
    e.ctx('modal')
    let n = 0
    for (let t = 20; t < 1000; t += 16) {
      r.frame(t)
      n += Math.abs(r.intents().powerStep)
    }
    e.ctx('table')
    for (let t = 1000; t < 2000; t += 16) {
      r.frame(t)
      n += Math.abs(r.intents().powerStep)
    }
    expect(n).toBe(0)
  })
  it('with a table button focused the D-pad moves the focus, it does not step', () => {
    const e = env('table')
    const r = new PadRouter(e)
    e.focus(true)
    r.frame(0)
    e.set([press(pad(), 12)])
    r.frame(10)
    expect(r.intents().powerStep).toBe(0)
    expect(e.log).toEqual(['move table up'])
  })
  it('A tapped: exactly one stroke, however long it is held; never a pull', () => {
    const e = env('table')
    const r = new PadRouter(e)
    r.frame(0)
    const strikes: boolean[] = []
    for (let t = 10; t < 2000; t += 16) {
      e.set([press(pad(), 0)])
      r.frame(t)
      strikes.push(r.intents().strike)
      expect(r.intents().pull).toBe(false)
    }
    expect(strikes.filter(Boolean)).toHaveLength(1)
    expect(strikes[0]).toBe(true)
    e.set([pad()])
    r.frame(2100)
    expect(r.intents().strike).toBe(false)
    e.set([press(pad(), 0)])
    r.frame(2116)
    expect(r.intents().strike).toBe(true)
  })
  it('an A the UI uses is no stroke: a dialog, a focused table button, placing', () => {
    for (const ctx of ['modal', 'place', 'call', 'replay'] as const) {
      const e = env(ctx)
      const r = new PadRouter(e)
      r.frame(0)
      e.set([press(pad(), 0)])
      r.frame(10)
      expect(r.intents().strike, ctx).toBe(false)
      e.ctx('table')
      r.frame(20)
      expect(r.intents().strike, ctx).toBe(false)
    }
    const e = env('table')
    e.focus(true)
    const r = new PadRouter(e)
    r.frame(0)
    e.set([press(pad(), 0)])
    r.frame(10)
    expect(r.intents().strike).toBe(false)
    expect(e.log).toEqual(['activate table'])
  })
  it('`hold` (the old control, debug &padhold=1): A held is the pull, the D-pad zooms, the stick sets no power', () => {
    const e = env('table')
    const r = new PadRouter(e, { hold: true })
    r.frame(0)
    e.set([stick(press(pad(), 0, 12), 0, -1)])
    r.frame(10)
    expect(r.intents()).toMatchObject({ pull: true, strike: false, power: 0, powerStep: 0, zoom: -1 })
  })
})

describe('pad power per person', () => {
  it('a new game starts at 35 %; each player keeps their own; the computer never changes it; the reset keeps it', () => {
    const aim = new Aim({ x: 1, y: 0 })
    expect(aim.padPull).toBe(PAD_PULL_DEFAULT)
    expect(PAD_PULL_DEFAULT).toBeCloseTo(0.35 * PULL_MAX, 12)
    const people = new PlayerAims()
    people.use('p0', aim)
    aim.setPadPull(PULL_MAX * 0.8)
    people.use('p1', aim)
    expect(aim.padPull).toBe(PAD_PULL_DEFAULT)
    aim.setPadPull(PULL_MAX * 0.2)
    people.use(COMPUTER, aim)
    aim.setPadPull(PULL_MAX) // whatever the computer's turn does to it is not kept
    people.use('p0', aim)
    expect(aim.padPull).toBeCloseTo(PULL_MAX * 0.8, 12)
    people.use('p1', aim)
    expect(aim.padPull).toBeCloseTo(PULL_MAX * 0.2, 12)
    aim.setSpin(0.3, 0.2)
    aim.reset()
    expect(aim.state.a).toBe(0)
    expect(aim.padPull).toBeCloseTo(PULL_MAX * 0.2, 12)
  })
  it('is clamped to the gesture minimum and PULL_MAX', () => {
    const aim = new Aim({ x: 1, y: 0 })
    aim.setPadPull(0)
    expect(aim.padPull).toBe(CANCEL_PULL)
    aim.setPadPull(9)
    expect(aim.padPull).toBe(PULL_MAX)
  })
})
