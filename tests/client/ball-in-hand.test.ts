import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { poolSpots, type Game } from '../../shared/game/index.ts'
import { ShotController, SyncRunner } from '../../client/src/game/controller.ts'
import { SyncTrainer, TrainingController } from '../../client/src/game/training.ts'
import { restBalls } from '../../client/src/game/placement.ts'
import { bindPointer, REPICK_PRESS_MS, type PointerDeps } from '../../client/src/input/pointer.ts'

const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!

/** A cue ball in hand that was lost high up: it jumped off the table and left it 32 cm above the cloth. */
function lostInTheAir(g: Game): void {
  const cue = ball(g, 0)
  cue.potted = true
  cue.z = 0.32
  cue.p = { x: -0.7, y: 0.66 }
}

describe('ball in hand rests on the cloth', () => {
  it('restBalls puts the placed cue ball at z = 0 and keeps every other ball as the world has it', () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    const w = c.game.world
    lostInTheAir(c.game)
    ball(c.game, 5).z = 0.004 // not the cue ball: its height is kept
    const at = { x: poolSpots(w.table).headX - 0.1, y: 0.05 }
    const balls = restBalls(w, at)
    const cue = balls.find((b) => b.id === 0)!
    expect([cue.x, cue.y, cue.z, cue.potted]).toEqual([at.x, at.y, 0, false])
    expect(balls.find((b) => b.id === 5)!.z).toBe(0.004)
    expect(Object.isFrozen(balls) && Object.isFrozen(cue)).toBe(true)
    // nothing placed: the cue ball stays where the world has it (in hand, not shown)
    const none = restBalls(w, null).find((b) => b.id === 0)!
    expect([none.potted, none.z]).toEqual([true, 0.32])
  })
  it('the controller shows a cue ball lost in the air on the cloth once it is placed (and placed again)', () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    lostInTheAir(c.game)
    const hx = poolSpots(c.game.world.table).headX
    for (const y of [0, 0.1, -0.1]) {
      expect(c.placeCue({ x: hx - 0.1, y })).toBe(true)
      const cue = c.snapshot(0).balls.find((b) => b.id === 0)!
      expect([cue.y, cue.z, cue.potted]).toEqual([y, 0, false])
      expect(c.unplace()).toBe(true)
      expect(c.phase).toBe('place')
    }
  })
  it('training shows a cue ball lost in the air on the cloth once it is placed', () => {
    const t = new TrainingController('8ball', 1, new SyncTrainer())
    lostInTheAir(t.game)
    expect(t.placeCue({ x: 0.2, y: 0.1 })).toBe(true)
    expect(t.snapshot(0).balls.find((b) => b.id === 0)!.z).toBe(0)
  })
})

describe('the placed cue ball can be placed again until the stroke', () => {
  it('place, unplace and place again any number of times; the stroke takes the last spot', async () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    const hx = poolSpots(c.game.world.table).headX
    for (let i = 0; i < 5; i++) {
      expect(c.placeCue({ x: hx - 0.05 - 0.02 * i, y: 0.03 * i })).toBe(true)
      expect(c.phase).toBe('aim')
      expect(c.unplace()).toBe(true)
    }
    expect(c.placeCue({ x: hx - 0.2, y: -0.1 })).toBe(true)
    expect(c.placement).toEqual({ x: hx - 0.2, y: -0.1 })
    expect(c.inputFor({ dir: { x: 1, y: 0 }, power: 2, a: 0, b: 0, elev: 0.087 }).place).toEqual({ x: hx - 0.2, y: -0.1 })
  })
})

// --- the pointer: picking the placed cue ball up again ------------------------------------------------------------
type Ev = Event & { clientX: number; clientY: number; pointerId: number; pointerType: string; button: number; altKey: boolean; shiftKey: boolean }
const ev = (type: string, x: number, y: number, o: Partial<Ev> = {}): Ev =>
  Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, altKey: false, shiftKey: false, ...o }) as Ev

describe('pointer: a placed cue ball in hand is picked up again', () => {
  let win: EventTarget & { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }
  beforeEach(() => {
    vi.useFakeTimers()
    win = Object.assign(new EventTarget(), { setTimeout: ((f: () => void, ms: number) => setTimeout(f, ms)) as typeof setTimeout, clearTimeout: ((id: number) => clearTimeout(id)) as typeof clearTimeout })
    vi.stubGlobal('window', win)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  /** The pointer bound to a table whose cue ball is drawn at (100, 100), r 10; `aim` = a cue is up. */
  function setup(o: { aim?: boolean; repick?: boolean } = {}) {
    const canvas = new EventTarget() as unknown as HTMLCanvasElement
    const log: string[] = []
    let placing = false
    const d: PointerDeps = {
      canvas,
      canAim: () => (o.aim ?? true) && !placing,
      aimCam: () => true,
      cueBall: () => ({ x: 100, y: 100, r: 10 }),
      cueOnScreen: () => null,
      pullAxis: () => ({ back: { x: 0, y: 1 }, pxPerM: 1000 }),
      cloth: (e) => ({ x: e.clientX / 1000, y: e.clientY / 1000 }),
      cueSim: () => ({ x: 0.1, y: 0.1 }),
      keysBusy: () => false,
      turn: () => log.push('turn'),
      beginPull: () => log.push('pull'),
      pull: () => log.push('pull-move'),
      release: () => log.push('release'),
      cancel: () => log.push('cancel'),
      placing: () => placing,
      place: (p, stage) => {
        log.push(`place-${stage}@${p ? Math.round(p.x * 1000) : 'null'}`)
        if (stage === 'up') placing = false // placed: aiming again
      },
      canRepick: () => (o.repick ?? true) && !placing,
      repick: () => {
        log.push('repick')
        placing = true
        return true
      },
    }
    bindPointer(d)
    const down = (x: number, y: number, e: Partial<Ev> = {}) => canvas.dispatchEvent(ev('pointerdown', x, y, e))
    const move = (x: number, y: number) => win.dispatchEvent(ev('pointermove', x, y))
    const up = (x: number, y: number) => win.dispatchEvent(ev('pointerup', x, y))
    const blur = () => win.dispatchEvent(new Event('blur'))
    return { log, down, move, up, blur }
  }

  it('a window blur during a re-pick drag cancels it as pointercancel does; a later up does nothing', () => {
    const p = setup()
    p.down(100, 100)
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    p.move(160, 120)
    p.blur()
    expect(p.log).toEqual(['pull', 'cancel', 'repick', 'place-down@100', 'place-move@160', 'place-cancel@null'])
    p.up(170, 130)
    p.move(180, 130)
    expect(p.log.at(-1)).toBe('place-cancel@null')
  })
  it('a blur during a pending press drops the press: no pick-up fires later', () => {
    const p = setup()
    p.down(100, 100)
    p.blur()
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    expect(p.log).not.toContain('repick')
    expect(p.log.at(-1)).toBe('cancel')
    // the dropped press's timer does not pick up early during the next press (its own long press still counts)
    p.log.length = 0
    p.down(100, 100)
    vi.advanceTimersByTime(300)
    p.blur()
    p.down(100, 100)
    vi.advanceTimersByTime(REPICK_PRESS_MS - 300 + 10)
    expect(p.log).not.toContain('repick')
    vi.advanceTimersByTime(300)
    expect(p.log).toContain('repick')
  })

  it('a long press on the cue ball drops the pull, picks the ball up, the drag moves it and the release places it', () => {
    const p = setup()
    p.down(100, 100)
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    p.move(160, 120)
    p.up(170, 130)
    expect(p.log).toEqual(['pull', 'cancel', 'repick', 'place-down@100', 'place-move@160', 'place-up@170'])
  })
  it('it can be picked up again after it was placed, as often as one likes', () => {
    const p = setup()
    for (const x of [140, 180, 120]) {
      p.log.length = 0
      p.down(100, 100)
      vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
      p.up(x, 100)
      expect(p.log).toEqual(['pull', 'cancel', 'repick', 'place-down@100', `place-up@${x}`])
    }
  })
  it('Alt + drag on the cue ball moves it at once, without a pull', () => {
    const p = setup()
    p.down(100, 100, { altKey: true })
    p.move(130, 100)
    p.up(130, 100)
    expect(p.log).toEqual(['repick', 'place-down@100', 'place-move@130', 'place-up@130'])
  })
  it('with no cue up (the 8-ball call) a drag on the cue ball moves it at once', () => {
    const p = setup({ aim: false })
    p.down(100, 100)
    p.up(150, 100)
    expect(p.log).toEqual(['repick', 'place-down@100', 'place-up@150'])
  })
  it('a press that moves before the long press is a pull and strikes; no pick-up', () => {
    const p = setup()
    p.down(100, 100)
    p.move(100, 140)
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    p.up(100, 150)
    expect(p.log).not.toContain('repick')
    expect(p.log).toContain('release')
  })
  it('a slow soft pull (5 px along the pull axis, held past the long press) stays a pull and strikes; no pick-up', () => {
    const p = setup()
    p.down(100, 100)
    vi.advanceTimersByTime(100)
    p.move(100, 101)
    vi.advanceTimersByTime(150)
    p.move(100, 103)
    vi.advanceTimersByTime(150)
    p.move(100, 105) // 5 px along the pull axis (back = +y): under the 8 px slop of a long press
    vi.advanceTimersByTime(REPICK_PRESS_MS)
    p.up(100, 105)
    expect(p.log).not.toContain('repick')
    expect(p.log).not.toContain('cancel')
    expect(p.log[0]).toBe('pull')
    expect(p.log.at(-1)).toBe('release')
  })
  it('a resting finger that jitters 1 px still picks the ball up after the long press', () => {
    const p = setup()
    p.down(100, 100)
    p.move(101, 101)
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    expect(p.log).toContain('repick')
  })
  it('the pick-up waits the full REPICK_PRESS_MS (600 ms), not the training long press', () => {
    const p = setup()
    p.down(100, 100)
    vi.advanceTimersByTime(500)
    expect(p.log).not.toContain('repick')
    vi.advanceTimersByTime(110)
    expect(p.log).toContain('repick')
  })
  it('when picking up is not allowed (nothing placed, the computer on turn) the long press stays a pull', () => {
    const p = setup({ repick: false })
    p.down(100, 100, { altKey: true })
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    p.move(100, 140)
    p.up(100, 140)
    expect(p.log).not.toContain('repick')
    expect(p.log[0]).toBe('pull')
    expect(p.log).toContain('release')
  })
  it('a long press away from the cue ball turns the aim and picks nothing up', () => {
    const p = setup()
    p.down(300, 300)
    vi.advanceTimersByTime(REPICK_PRESS_MS + 10)
    p.up(300, 300)
    expect(p.log).toEqual([])
  })
})
