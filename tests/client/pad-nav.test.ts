import { describe, expect, it } from 'vitest'
import { pollGamepads, type PadLike } from '../../client/src/input/gamepad.ts'
import { besideGroup, PadEdges, padVendor, pickFocus, type PadButton } from '../../client/src/input/pad-nav.ts'
import { PadRouter, PLACE_FINE, PLACE_STEP, type PadContext, type PadEnv } from '../../client/src/app/pad-ui.ts'
import { NO_INTENTS } from '../../client/src/input/intents.ts'

type Pad = PadLike & { id: string; index: number; connected: boolean }
function pad(index = 0, id = 'pad'): Pad {
  return { id, index, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }
}
function press(p: Pad, i: number, on = true): Pad {
  const buttons = p.buttons.map((b, j) => (j === i ? { pressed: on, value: on ? 1 : 0 } : b))
  return { ...p, buttons }
}
function stick(p: Pad, x: number, y: number): Pad {
  return { ...p, axes: [x, y, p.axes[2] ?? 0, p.axes[3] ?? 0] }
}

describe('PadEdges', () => {
  it('a press fires once, a release fires nothing, a held direction repeats at 400 and then 520 ms', () => {
    const e = new PadEdges()
    expect(e.update([press(pad(), 0)], 0)).toEqual(['a'])
    expect(e.update([press(pad(), 0)], 500)).toEqual([]) // A does not repeat
    expect(e.update([pad()], 600)).toEqual([])
    expect(e.update([press(pad(), 15)], 1000)).toEqual(['right'])
    expect(e.update([press(pad(), 15)], 1399)).toEqual([])
    expect(e.update([press(pad(), 15)], 1400)).toEqual(['right'])
    expect(e.update([press(pad(), 15)], 1519)).toEqual([])
    expect(e.update([press(pad(), 15)], 1520)).toEqual(['right'])
    expect(e.update([press(pad(), 15)], 1640)).toEqual(['right'])
  })
  it('maps the buttons and the left stick past 0.5', () => {
    const map: [number, PadButton][] = [[0, 'a'], [1, 'b'], [2, 'x'], [3, 'y'], [4, 'lb'], [5, 'rb'], [9, 'start'], [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right']]
    for (const [i, b] of map) expect(new PadEdges().update([press(pad(), i)], 0)).toEqual([b])
    expect(new PadEdges().update([stick(pad(), 0.4, 0)], 0)).toEqual([])
    expect(new PadEdges().update([stick(pad(), 0.6, 0)], 0)).toEqual(['right'])
    expect(new PadEdges().update([stick(pad(), -0.6, 0)], 0)).toEqual(['left'])
    expect(new PadEdges().update([stick(pad(), 0, -0.6)], 0)).toEqual(['up'])
    expect(new PadEdges().update([stick(pad(), 0, 0.6)], 0)).toEqual(['down'])
  })
  it('two pads are OR-ed: a press on either counts, a button held on both fires once', () => {
    const e = new PadEdges()
    expect(e.update([pad(0), press(pad(1), 1)], 0)).toEqual(['b'])
    expect(e.update([press(pad(0), 1), press(pad(1), 1)], 10)).toEqual([])
    expect(e.update([press(pad(0), 1), pad(1)], 20)).toEqual([])
    expect(e.update([pad(0), pad(1)], 30)).toEqual([])
    expect(e.update([press(pad(0), 1), pad(1)], 40)).toEqual(['b'])
    expect(e.lastId).toBe('pad')
  })
  it('a pad that disappears fires nothing', () => {
    const e = new PadEdges()
    expect(e.update([press(pad(0), 0), pad(1)], 0)).toEqual(['a'])
    expect(e.update([pad(1)], 10)).toEqual([])
    expect(e.update([], 20)).toEqual([])
  })
  it('swallow(): a button held when a context starts fires nothing (no press, no repeat) until it is let go', () => {
    const e = new PadEdges()
    e.update([press(press(pad(), 0), 15)], 0)
    e.swallow()
    expect(e.update([press(press(pad(), 0), 15)], 1000)).toEqual([])
    expect(e.update([pad()], 1010)).toEqual([])
    expect(e.update([press(pad(), 0)], 1020)).toEqual(['a'])
  })
  it('the D-pad and the stick pressed together fire one direction; viaStick names the stick-only ones', () => {
    const e = new PadEdges()
    expect(e.update([press(stick(pad(), 0.9, 0), 15)], 0)).toEqual(['right'])
    expect([...e.viaStick]).toEqual([])
    const f = new PadEdges()
    expect(f.update([stick(pad(), 0.9, 0)], 0)).toEqual(['right'])
    expect([...f.viaStick]).toEqual(['right'])
  })
  it('remembers the id of the pad pressed last', () => {
    const e = new PadEdges()
    e.update([pad(0, 'Xbox'), press(pad(1, 'DualSense'), 2)], 0)
    expect(e.lastId).toBe('DualSense')
    e.update([press(pad(0, 'Xbox'), 0), press(pad(1, 'DualSense'), 2)], 10)
    expect(e.lastId).toBe('Xbox')
  })
})

describe('pickFocus', () => {
  const r = (x: number, y: number) => ({ left: x - 10, top: y - 10, width: 20, height: 20 })
  it('right picks the nearest on the right, not the nearest overall', () => {
    const c = [{ el: 'left', r: r(90, 100) }, { el: 'far', r: r(300, 100) }, { el: 'near', r: r(200, 110) }]
    expect(pickFocus(r(100, 100), 'right', c)).toBe('near')
    expect(pickFocus(r(100, 100), 'left', c)).toBe('left')
  })
  it('returns null when nothing lies in that direction', () => {
    expect(pickFocus(r(100, 100), 'up', [{ el: 'below', r: r(100, 200) }, { el: 'right', r: r(200, 100) }])).toBe(null)
  })
  it('prefers the 45° cone to the half-plane, even when the half-plane one scores better', () => {
    // 'wide' lies 30 right, 5 down: in the lower half-plane but outside the cone (score 30.4 + 60); 'cone' straight down, 200 away
    expect(pickFocus(r(100, 100), 'down', [{ el: 'wide', r: r(130, 105) }, { el: 'cone', r: r(100, 300) }])).toBe('cone')
    expect(pickFocus(r(100, 100), 'down', [{ el: 'wide', r: r(130, 105) }])).toBe('wide')
  })
  it('scores the perpendicular offset twice: a slightly farther aligned one beats a nearer offset one', () => {
    expect(pickFocus(r(0, 0), 'right', [{ el: 'offset', r: r(100, 40) }, { el: 'aligned', r: r(140, 0) }])).toBe('aligned')
  })
  it('without a start: down/right the first candidate, up/left the last', () => {
    const c = [{ el: 'a', r: r(0, 0) }, { el: 'b', r: r(0, 50) }]
    expect(pickFocus(null, 'down', c)).toBe('a')
    expect(pickFocus(null, 'up', c)).toBe('b')
    expect(pickFocus(null, 'down', [])).toBe(null)
  })
})

describe('padVendor', () => {
  it('Sony by vendor id or name, everything else Xbox glyphs', () => {
    expect(padVendor('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation')
    expect(padVendor('DualSense Wireless Controller')).toBe('playstation')
    expect(padVendor('054c-0ce6-DualSense')).toBe('playstation')
    expect(padVendor('054c-05c4-Unknown Gamepad')).toBe('playstation')
    expect(padVendor('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox')
    expect(padVendor('')).toBe('xbox')
  })
})

describe('pollGamepads', () => {
  it('merges every standard pad: rates add up (clamped), pull if either', () => {
    const a = stick(pad(0), -0.5, 0)
    const b = press(stick(pad(1), -0.7, 0), 0)
    const r = pollGamepads([a, b])
    expect(r.intents.turn).toBe(1)
    expect(r.intents.pull).toBe(true)
    expect(r.pads).toHaveLength(2)
    expect(pollGamepads([stick(pad(0), -0.5, 0)]).intents.turn).toBeLessThan(1)
  })
  it('ignores non-standard, disconnected and empty slots; without the API it is quiet and never throws', () => {
    const odd = { ...press(pad(0), 0), mapping: '' }
    const gone = { ...press(pad(1), 0), connected: false }
    const r = pollGamepads([odd, null, gone])
    expect(r.intents).toEqual(NO_INTENTS)
    expect(r.pads).toEqual([])
    expect(pollGamepads(() => { throw new Error('SecurityError') }).pads).toEqual([])
  })
})

/** A scripted environment for the router: records the actions it is asked for. */
function env(ctx: PadContext = 'table') {
  const log: string[] = []
  let pads: Pad[] = [pad()]
  let context = ctx
  let nomFocused = false
  const e: PadEnv & { log: string[]; set(p: Pad[]): void; ctx(c: PadContext): void; nom(on: boolean): void } = {
    log,
    set: (p) => (pads = p),
    ctx: (c) => (context = c),
    nom: (on) => (nomFocused = on),
    poll: () => pollGamepads(pads),
    context: () => context,
    pause: () => log.push('pause'),
    cycleCam: () => log.push('cam'),
    replay: () => log.push('replay'),
    skipReplay: () => log.push('skip'),
    repick: () => log.push('repick'),
    placeBy: (dx, dy) => log.push(`placeBy ${dx > 0 ? '+' : dx < 0 ? '-' : '0'}${dy > 0 ? '+' : dy < 0 ? '-' : '0'}`),
    placeHere: () => log.push('placeHere'),
    move: (scope, dir) => log.push(`move ${scope} ${dir}`),
    activate: (scope) => log.push(`activate ${scope}`),
    back: (scope) => log.push(`back ${scope}`),
    tableTargets: () => context === 'table',
    focused: () => nomFocused,
    cancelPull: () => log.push('cancelPull'),
  }
  return e
}

describe('PadRouter', () => {
  it('at the table: Start pauses, Select camera, Y replay, RB re-pick; LB+Select toggles without cycling camera; A is the pull (old control `hold`)', () => {
    let toggled = 0
    const e = { ...env('table'), toggleCheat: () => { toggled++ } }
    const r = new PadRouter(e, { hold: true })
    for (const [i, t] of [[9, 0], [8, 20], [3, 40], [5, 60]] as const) {
      e.set([press(pad(), i)])
      r.frame(t)
      e.set([pad()])
      r.frame(t + 10)
    }
    expect(e.log).toEqual(['pause', 'cam', 'replay', 'repick'])
    // LB (4) held + Select (8) pressed -> toggles without cycling the camera
    e.set([press(pad(), 4)])
    r.frame(80)
    e.set([press(press(pad(), 4), 8)])
    r.frame(85)
    e.set([pad()])
    r.frame(90)
    expect(toggled).toBe(1)
    expect(e.log).toEqual(['pause', 'cam', 'replay', 'repick'])
    e.set([press(pad(), 0)])
    r.frame(100)
    expect(r.intents().pull).toBe(true)
    expect(e.log).toHaveLength(4)
  })
  it('in a dialog: the D-pad and the stick move the focus, A activates, B and Start go back; the A press never becomes a pull (old control `hold`)', () => {
    const e = env('modal')
    const r = new PadRouter(e, { hold: true })
    e.set([press(pad(), 13)])
    r.frame(0)
    e.set([stick(pad(), 0.8, 0)])
    r.frame(10)
    e.set([press(pad(), 0)])
    r.frame(20)
    expect(r.intents().pull).toBe(false)
    // the dialog closed by that A: the table is back, A still held — still no pull
    e.ctx('table')
    r.frame(30)
    expect(r.intents().pull).toBe(false)
    e.set([pad()])
    r.frame(40)
    e.ctx('modal')
    e.set([press(pad(), 1)])
    r.frame(50)
    e.set([press(pad(), 9)])
    r.frame(60)
    expect(e.log).toEqual(['move modal down', 'move modal right', 'activate modal', 'back modal', 'back modal'])
    // a fresh A at the table is the pull again
    e.ctx('table')
    e.set([pad()])
    r.frame(70)
    e.set([press(pad(), 0)])
    r.frame(80)
    expect(r.intents().pull).toBe(true)
  })
  it('a press counts only for the context it started in: A held from the table into a dialog activates nothing', () => {
    const e = env('table')
    const r = new PadRouter(e)
    e.set([press(pad(), 0)])
    r.frame(0)
    e.ctx('modal')
    r.frame(10)
    r.frame(1000)
    e.set([pad()])
    r.frame(1010)
    expect(e.log).toEqual([])
  })
  it('a direction held when the context changes does not repeat into the new one', () => {
    const e = env('modal')
    const r = new PadRouter(e)
    e.set([press(pad(), 13)])
    r.frame(0)
    e.ctx('call')
    r.frame(10)
    r.frame(450)
    r.frame(600)
    expect(e.log).toEqual(['move modal down'])
  })
  it('placing: the D-pad steps, the stick moves at a rate, A places and does not start a pull', () => {
    const e = env('place')
    const r = new PadRouter(e)
    r.frame(0)
    e.set([press(pad(), 15)])
    r.frame(10)
    expect(e.log).toEqual(['placeBy +0'])
    e.set([stick(pad(), 0, -1)])
    r.frame(30)
    expect(e.log.at(-1)).toBe('placeBy 0+')
    const n = e.log.length
    e.set([press(pad(), 0)])
    r.frame(40)
    expect(e.log.slice(n)).toEqual(['placeHere'])
    e.ctx('table')
    r.frame(50)
    expect(r.intents().pull).toBe(false)
  })
  it('placing: the D-pad ↑/↓ steps the ball and does not zoom; LB held in the same frame makes the step fine', () => {
    const e = env('place')
    const steps: number[] = []
    e.placeBy = (dx, dy) => void steps.push(Math.abs(dx) + Math.abs(dy))
    const r = new PadRouter(e)
    r.frame(0)
    e.set([press(pad(), 12)])
    r.frame(10)
    expect(r.intents().zoom).toBe(0)
    expect(steps).toEqual([PLACE_STEP])
    e.set([pad()])
    r.frame(20)
    // LB and → go down in the same frame: the fine step at once (not the last frame's fine)
    e.set([press(press(pad(), 4), 15)])
    r.frame(30)
    expect(steps.at(-1)).toBe(PLACE_FINE)
  })
  it('the call: directions move between the hotspots, LB/RB cycle pockets without repick, A chooses, the D-pad does not zoom', () => {
    const e = {
      ...env('call'),
      cycleCall: (step: -1 | 1) => e.log.push(`cycleCall ${step > 0 ? '+' : '-'}`),
      ensureCallFocus: () => e.log.push('ensureCall'),
    }
    const r = new PadRouter(e)
    e.set([press(pad(), 12)])
    r.frame(0)
    expect(r.intents().zoom).toBe(0)
    e.set([press(pad(), 5)]) // RB cycles forward, does NOT trigger repick
    r.frame(10)
    e.set([press(pad(), 4)]) // LB cycles backward
    r.frame(20)
    e.set([press(pad(), 0)])
    r.frame(30)
    expect(e.log.filter((x) => x !== 'ensureCall')).toEqual(['move call up', 'cycleCall +', 'cycleCall -', 'activate call'])
    expect(e.log).toContain('ensureCall')
  })
  it('at the table: X/□ triggers recall to re-select the called pocket; B/○ resets spin & elevation when nothing is focused', () => {
    const e = { ...env('table'), recall: () => e.log.push('recall') }
    const r = new PadRouter(e)
    e.set([press(pad(), 2)])
    r.frame(0)
    expect(e.log).toEqual(['recall'])
    expect(r.intents().strike).toBe(false)
    // B/○ resets spin & elevation when no table button is focused (and never strikes)
    e.set([press(pad(), 1)])
    r.frame(10)
    expect(r.intents().reset).toBe(true)
    expect(r.intents().strike).toBe(false)
    // Only A/✕ strikes
    e.set([press(pad(), 0)])
    r.frame(20)
    expect(r.intents().strike).toBe(true)
  })
  it('the nomination: only the D-pad left/right reaches the bar (the stick aims); A on a focused colour nominates, not a pull', () => {
    const e = env('table')
    const r = new PadRouter(e)
    e.set([stick(pad(), 0.9, 0)])
    r.frame(0)
    expect(e.log).toEqual([])
    e.set([press(pad(), 15)])
    r.frame(10)
    expect(e.log).toEqual(['move table right'])
    e.nom(true)
    e.set([press(pad(), 0)])
    r.frame(20)
    expect(e.log.at(-1)).toBe('activate table')
    expect(r.intents().pull).toBe(false)
  })
  it('a table button with the focus: every D-pad direction moves it and the D-pad does not zoom; A activates it', () => {
    const e = env('table')
    const r = new PadRouter(e)
    e.nom(true)
    e.set([press(pad(), 13)])
    r.frame(0)
    expect(e.log).toEqual(['move table down'])
    expect(r.intents().zoom).toBe(0)
    e.nom(false)
    e.set([pad()])
    r.frame(10)
    e.set([press(pad(), 13)])
    r.frame(20)
    // nothing focused: D-pad ↓ zooms directly (no focus move)
    expect(e.log).toEqual(['move table down'])
    expect(r.intents().zoom).not.toBe(0)
    expect(r.intents().powerStep).toBe(0)
  })
  it('a replay: any press skips it and does nothing else; the stick alone does not skip, the D-pad does not zoom', () => {
    const e = env('replay')
    const r = new PadRouter(e)
    e.set([stick(pad(), 0.9, 0)])
    r.frame(0)
    expect(e.log).toEqual([])
    e.set([press(pad(), 13)])
    r.frame(10)
    expect(e.log).toEqual(['skip'])
    expect(r.intents().zoom).toBe(0)
    e.set([press(pad(), 2)])
    r.frame(20)
    expect(e.log).toEqual(['skip', 'skip'])
  })
  it('a pad that leaves while its A is held cancels the pull (no stroke from a lost controller; old control `hold`)', () => {
    const e = env('table')
    const r = new PadRouter(e, { hold: true })
    e.set([press(pad(0), 0), pad(1)])
    r.frame(0)
    e.set([pad(1)])
    r.frame(10)
    expect(e.log).toEqual(['cancelPull'])
    expect(r.intents().pull).toBe(false)
  })
  it('reports the vendor of the pad pressed last, the last button and the context', () => {
    const e = env('table')
    const r = new PadRouter(e)
    e.set([press(pad(0, 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 3)])
    r.frame(0)
    expect(r.state()).toEqual({ vendor: 'playstation', lastButton: 'y', context: 'table', used: true, connected: true })
    // nothing changed: the same object (the HUD asks every resting frame)
    r.frame(10)
    expect(r.state()).toBe(r.state())
    const before = r.state()
    e.set([press(pad(0, 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 2)])
    r.frame(20)
    expect(r.state()).not.toBe(before)
    expect(r.state().lastButton).toBe('x')
  })
})

describe('besideGroup', () => {
  const r = (left: number, top: number, width = 40, height = 20) => ({ left, top, width, height })
  const group = [r(200, 0), r(250, 0), r(300, 0)]
  it('leads past the group to what lies wholly beside it, else nowhere', () => {
    const cards = [{ el: 'near', r: r(100, 5) }, { el: 'far', r: r(0, 5) }, { el: 'below', r: r(180, 40, 200) }]
    expect(besideGroup(group[0]!, group, 'left', cards)).toBe('near')
    expect(besideGroup(group[2]!, group, 'right', cards)).toBeNull()
    expect(besideGroup(group[0]!, group, 'left', [cards[2]!])).toBeNull()
  })
})
describe('pickFocus: facing targets', () => {
  it('a wide field right below comes before a narrow button far below', () => {
    const from = { left: 727, top: 297, width: 175, height: 44 }
    expect(pickFocus(from, 'down', [{ el: 'name', r: { left: 727, top: 350, width: 354, height: 44 } }, { el: 'settings', r: { left: 750, top: 590, width: 170, height: 48 } }])).toBe('name')
  })
})
