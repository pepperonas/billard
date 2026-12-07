import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindPointer, type PointerDeps } from '../../client/src/input/pointer.ts'
import { FINE, PULL_MAX } from '../../client/src/input/aim.ts'
import { powerScrubScale } from '../../client/src/ui/touch-power.ts'
import { bindCameraKey, bindCheatKey, bindCheatSwipe, CHEAT_SWIPE_WINDOW_MS } from '../../client/src/app/hud.ts'
import { AIM_TIME, AiTurn, PULL_TIME, REMOTE_AIM_TIME, REMOTE_PULL_TIME } from '../../client/src/game/ai-turn.ts'
import type { ShotPhase } from '../../client/src/game/controller.ts'
import { newGame, type PlayInput } from '../../shared/game/index.ts'
import type { AiMove } from '../../shared/ai/index.ts'

type Ev = Event & { clientX: number; clientY: number; pointerId: number; pointerType: string; button: number; altKey: boolean; shiftKey: boolean }
const ptrEv = (type: string, x: number, y: number, o: Partial<Ev> = {}): Ev =>
  Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, altKey: false, shiftKey: false, ...o }) as Ev

type KeyEv = Event & { key: string; code: string; repeat: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }
const keyEv = (type: string, key: string, code: string, o: Partial<KeyEv> = {}): KeyEv =>
  Object.assign(new Event(type, { cancelable: true }), { key, code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o }) as KeyEv

describe('pointer 10x Shift precision on pull & turn', () => {
  let win: EventTarget & { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }
  beforeEach(() => {
    win = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
    vi.stubGlobal('window', win)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function setup() {
    const canvas = new EventTarget() as unknown as HTMLCanvasElement
    const pulls: number[] = []
    const turns: { angle: number; fine: boolean }[] = []
    const d: PointerDeps = {
      canvas,
      canAim: () => true,
      aimCam: () => true,
      cueBall: () => ({ x: 100, y: 100, r: 10 }),
      cueOnScreen: () => null,
      pullAxis: () => ({ back: { x: 0, y: 1 }, pxPerM: 1000 }),
      cloth: (e) => ({ x: e.clientX / 1000, y: e.clientY / 1000 }),
      cueSim: () => ({ x: 0.1, y: 0.1 }),
      keysBusy: () => false,
      turn: (angle, fine) => turns.push({ angle, fine }),
      beginPull: () => {},
      pull: (m) => pulls.push(m),
      release: () => {},
      cancel: () => {},
    }
    bindPointer(d)
    const down = (x: number, y: number, o: Partial<Ev> = {}) => canvas.dispatchEvent(ptrEv('pointerdown', x, y, o))
    const move = (x: number, y: number, o: Partial<Ev> = {}) => win.dispatchEvent(ptrEv('pointermove', x, y, o))
    const up = (x: number, y: number, o: Partial<Ev> = {}) => win.dispatchEvent(ptrEv('pointerup', x, y, o))
    return { pulls, turns, down, move, up }
  }

  it('scales pull increments by FINE (0.1x) while Shift is held and transitions smoothly mid-pull without jumping', () => {
    const p = setup()
    p.down(100, 100)
    // 100 px without Shift -> 0.10 m
    p.move(100, 200, { shiftKey: false })
    expect(p.pulls.at(-1)).toBeCloseTo(0.1, 6)
    // Hold Shift mid-pull: +100 px -> +0.01 m (total 0.11 m, no sudden drop to 0.02 m)
    p.move(100, 300, { shiftKey: true })
    expect(p.pulls.at(-1)).toBeCloseTo(0.1 + 0.1 * FINE, 6)
    // Release Shift: +50 px -> +0.05 m (total 0.16 m)
    p.move(100, 350, { shiftKey: false })
    expect(p.pulls.at(-1)).toBeCloseTo(0.16, 6)
    p.up(100, 350)
  })

  it('clamps incremental pull cleanly at [0, PULL_MAX] with no dead zone when reversing direction', () => {
    const p = setup()
    p.down(100, 100)
    // Drag far past PULL_MAX
    p.move(100, 100 + PULL_MAX * 1000 + 300, { shiftKey: false })
    expect(p.pulls.at(-1)).toBeCloseTo(PULL_MAX, 6)
    // Reversing 20 px with Shift immediately lowers pull by 0.002 m
    p.move(100, 100 + PULL_MAX * 1000 + 280, { shiftKey: true })
    expect(p.pulls.at(-1)).toBeCloseTo(PULL_MAX - 0.02 * FINE, 6)
    // Pushing far forward clamps at 0
    p.move(100, -500, { shiftKey: false })
    expect(p.pulls.at(-1)).toBe(0)
    // Pulling back 50 px with Shift immediately rises to 0.005 m
    p.move(100, -450, { shiftKey: true })
    expect(p.pulls.at(-1)).toBeCloseTo(0.05 * FINE, 6)
    p.up(100, -450)
  })

  it('passes fine=true on aim drag only when Shift is held', () => {
    const p = setup()
    // Press away from cue ball -> turn drag
    p.down(300, 300)
    p.move(320, 300, { shiftKey: false })
    p.move(340, 300, { shiftKey: true })
    expect(p.turns.map((t) => t.fine)).toEqual([false, true])
    p.up(340, 300)
  })
})

describe('keyboard X+C chord vs C camera and Shift isolation', () => {
  let win: EventTarget
  beforeEach(() => {
    win = new EventTarget()
    vi.stubGlobal('window', win)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('C cycles camera, Shift+C still cycles camera without toggling cheat, X+C toggles cheat without cycling camera', () => {
    let cams = 0
    let cheats = 0
    bindCheatKey(() => cheats++, () => false)
    bindCameraKey(() => cams++, () => false)

    // Plain C -> camera only
    win.dispatchEvent(keyEv('keydown', 'c', 'KeyC'))
    expect([cams, cheats]).toEqual([1, 0])

    // Shift + C -> camera only (Shift is strictly precision mode)
    win.dispatchEvent(keyEv('keydown', 'C', 'KeyC', { shiftKey: true }))
    expect([cams, cheats]).toEqual([2, 0])

    // Hold X + press C -> cheat only, camera suppressed
    win.dispatchEvent(keyEv('keydown', 'x', 'KeyX'))
    win.dispatchEvent(keyEv('keydown', 'c', 'KeyC'))
    expect([cams, cheats]).toEqual([2, 1])

    // Release X -> C cycles camera again
    win.dispatchEvent(keyEv('keyup', 'x', 'KeyX'))
    win.dispatchEvent(keyEv('keydown', 'c', 'KeyC'))
    expect([cams, cheats]).toEqual([3, 1])

    // Blur while X held clears chord state
    win.dispatchEvent(keyEv('keydown', 'x', 'KeyX'))
    win.dispatchEvent(new Event('blur'))
    win.dispatchEvent(keyEv('keydown', 'c', 'KeyC'))
    expect([cams, cheats]).toEqual([4, 1])
  })

  it('3-finger touch cheat requires swipe up then swipe down within the window (lone swipe down does not trigger)', () => {
    const canvas = new EventTarget() as unknown as HTMLCanvasElement
    let cheats = 0
    let t = 1000
    bindCheatSwipe(canvas, () => cheats++, () => false, () => t)

    const down3 = (y: number) => {
      for (const id of [1, 2, 3]) canvas.dispatchEvent(ptrEv('pointerdown', 100 + id * 30, y, { pointerId: id, pointerType: 'touch' }))
    }
    const move3 = (y: number) => {
      for (const id of [1, 2, 3]) win.dispatchEvent(ptrEv('pointermove', 100 + id * 30, y, { pointerId: id, pointerType: 'touch' }))
    }
    const up3 = (y: number) => {
      for (const id of [1, 2, 3]) win.dispatchEvent(ptrEv('pointerup', 100 + id * 30, y, { pointerId: id, pointerType: 'touch' }))
    }

    // Lone 3-finger swipe down -> must NOT trigger
    down3(200)
    move3(270)
    up3(270)
    expect(cheats).toBe(0)

    // 3-finger swipe up, then 3-finger swipe down within window -> triggers once
    down3(260)
    move3(190)
    up3(190)
    expect(cheats).toBe(0)
    t += 400
    down3(190)
    move3(260)
    up3(260)
    expect(cheats).toBe(1)

    // Subsequent lone swipe down -> must NOT trigger again
    t += 200
    down3(190)
    move3(260)
    up3(260)
    expect(cheats).toBe(1)

    // Swipe up, wait past window, then swipe down -> expired, must NOT trigger
    down3(260)
    move3(190)
    up3(190)
    t += CHEAT_SWIPE_WINDOW_MS + 100
    down3(190)
    move3(260)
    up3(260)
    expect(cheats).toBe(1)

    // Continuous 3-finger up-then-down without lifting -> triggers once
    down3(300)
    move3(230)
    move3(190)
    move3(260)
    move3(320)
    up3(320)
    expect(cheats).toBe(2)
  })

  it('touch fine-aim toggle applies fine precision to single-finger turns and powerScrubScale steps down as thumb slides right', () => {
    const canvas = new EventTarget() as unknown as HTMLCanvasElement
    const turns: { angle: number; fine: boolean }[] = []
    let fineOn = false
    const deps: PointerDeps = {
      canvas,
      canAim: () => true,
      aimCam: () => true,
      cueBall: () => ({ x: 200, y: 200, r: 10 }),
      cueOnScreen: () => null,
      pullAxis: () => ({ back: { x: 0, y: 1 }, pxPerM: 200 }),
      cloth: () => null,
      cueSim: () => ({ x: 0, y: 0 }),
      keysBusy: () => false,
      fineAim: () => fineOn,
      turn: (angle, fine) => turns.push({ angle, fine }),
      beginPull: () => {},
      pull: () => {},
      release: () => {},
      cancel: () => {},
    }
    bindPointer(deps)

    // Normal single-finger touch drag -> fine = false
    canvas.dispatchEvent(ptrEv('pointerdown', 400, 300, { pointerId: 1, pointerType: 'touch' }))
    win.dispatchEvent(ptrEv('pointermove', 420, 300, { pointerId: 1, pointerType: 'touch' }))
    win.dispatchEvent(ptrEv('pointerup', 420, 300, { pointerId: 1, pointerType: 'touch' }))
    expect(turns.at(-1)?.fine).toBe(false)

    // With fine-aim toggle active -> single-finger touch drag uses fine = true
    fineOn = true
    canvas.dispatchEvent(ptrEv('pointerdown', 400, 300, { pointerId: 2, pointerType: 'touch' }))
    win.dispatchEvent(ptrEv('pointermove', 420, 300, { pointerId: 2, pointerType: 'touch' }))
    win.dispatchEvent(ptrEv('pointerup', 420, 300, { pointerId: 2, pointerType: 'touch' }))
    expect(turns.at(-1)?.fine).toBe(true)

    // Power scrubbing scale
    expect(powerScrubScale(0, false)).toBe(1)
    expect(powerScrubScale(35, false)).toBe(1)
    expect(powerScrubScale(36, false)).toBe(0.25)
    expect(powerScrubScale(95, false)).toBe(0.25)
    expect(powerScrubScale(96, false)).toBe(0.1)
    expect(powerScrubScale(0, true)).toBe(0.25)
    expect(powerScrubScale(100, true)).toBe(0.1)
  })
})

describe('AiTurn remote low-latency handoff vs local computer timing', () => {
  const flush = () => new Promise<void>((r) => setTimeout(r, 0))
  const DT = 1 / 60
  const input: PlayInput = { shot: { dir: { x: 1, y: 0 }, power: 3.5, a: 0, b: 0, elev: 0.087 } }
  const move: AiMove = { kind: 'shot', input, sims: 0 }

  async function runUntilStrike(ai: AiTurn, aim: { dir: { x: number; y: number }; a: number; b: number; elev: number }, maxSec: number): Promise<number | null> {
    const g = newGame('8ball', 1, 1)
    let t = 0
    for (let i = 0; i < Math.ceil(maxSec / DT); i++) {
      const act = ai.update(DT, { game: g, phase: 'aim' as ShotPhase, blocked: false, aim })
      if (i === 0) await flush()
      if (act?.kind === 'strike') return t
      t += DT
    }
    return null
  }

  it('remote handoff strikes in <= 0.15 s when aligned and <= 0.25 s when unaligned', async () => {
    const runner = { think: () => Promise.resolve(move), cancel: vi.fn() }
    const aligned = new AiTurn({ player: 1, level: 0, runner, minThink: 0, remote: true })
    const tAligned = await runUntilStrike(aligned, { dir: { x: 1, y: 0 }, a: 0, b: 0, elev: 0.087 }, 0.5)
    expect(tAligned).not.toBeNull()
    expect(tAligned!).toBeLessThanOrEqual(0.15)

    const unaligned = new AiTurn({ player: 1, level: 0, runner, minThink: 0, remote: true })
    const tUnaligned = await runUntilStrike(unaligned, { dir: { x: 0, y: 1 }, a: 0, b: 0, elev: 0.087 }, 0.5)
    expect(tUnaligned).not.toBeNull()
    expect(tUnaligned!).toBeGreaterThanOrEqual(REMOTE_AIM_TIME + REMOTE_PULL_TIME - DT)
    expect(tUnaligned!).toBeLessThanOrEqual(0.25)
  })

  it('local computer AI still keeps the full AIM_TIME + PULL_TIME cadence', async () => {
    const runner = { think: () => Promise.resolve(move), cancel: vi.fn() }
    const local = new AiTurn({ player: 1, level: 0, runner, minThink: 0, remote: false })
    const tLocal = await runUntilStrike(local, { dir: { x: 1, y: 0 }, a: 0, b: 0, elev: 0.087 }, 2.0)
    expect(tLocal).not.toBeNull()
    expect(tLocal!).toBeGreaterThanOrEqual(AIM_TIME + PULL_TIME - DT)
  })
})
