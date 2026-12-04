import { describe, expect, it, vi } from 'vitest'
import { newGame, type Game, type PlayInput } from '../../shared/game/index.ts'
import type { AiMove } from '../../shared/ai/index.ts'
import { AiTurn, AIM_TIME, PULL_TIME, type AiAction } from '../../client/src/game/ai-turn.ts'
import type { ShotPhase } from '../../client/src/game/controller.ts'
import { power, pullFor, PULL_MAX } from '../../client/src/input/aim.ts'

const DT = 1 / 60
const MIN_THINK = 0.8
const input: PlayInput = { shot: { dir: { x: 0, y: 1 }, power: 4, a: 0.1, b: -0.2, elev: 0.087 } }
const shotMove: AiMove = { kind: 'shot', input, sims: 10 }

/** A game where player `turn` is on. */
function game(turn: 0 | 1 = 1): Game {
  const g = newGame('8ball', 1, 0)
  g.rules = { ...g.rules, turn } as Game['rules']
  return g
}

/** A runner answering at once with `move` (still through a promise, like the worker). */
function instant(move: AiMove) {
  return { think: vi.fn((_g: Game, _l: number, _s: number) => Promise.resolve<AiMove | null>(move)), cancel: vi.fn() }
}

/** A runner whose answers are resolved by hand (`answer(i, move)` for the i-th request). */
function onDemand() {
  const resolvers: ((m: AiMove | null) => void)[] = []
  return {
    think: vi.fn((_g: Game, _l: number, _s: number) => new Promise<AiMove | null>((r) => resolvers.push(r))),
    cancel: vi.fn(),
    answer: (i: number, m: AiMove | null) => resolvers[i]!(m),
  }
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

/** `t`: the time at the end of the frame that gave the action. */
type Frame = { t: number; a: AiAction }
/** Runs `seconds` of frames; `ctxAt(t)` gives the context per frame. Collects every action with its time. */
async function run(ai: AiTurn, seconds: number, ctxAt: (t: number) => { game: Game; phase: ShotPhase; blocked: boolean }, t0 = 0): Promise<Frame[]> {
  const out: Frame[] = []
  const n = Math.round(seconds / DT)
  for (let i = 0; i < n; i++) {
    const t = t0 + i * DT
    const a = ai.update(DT, ctxAt(t))
    if (a) out.push({ t: t + DT, a }) // the time once this frame's dt has passed
    await flush()
  }
  return out
}
const kinds = (fs: Frame[]) => fs.map((f) => f.a.kind).filter((k, i, all) => i === 0 || all[i - 1] !== k)

describe('pullFor', () => {
  it('is the inverse of the pull-to-power curve', () => {
    for (const p of [0.3, 1, 2, 4, 6, 8]) expect(power(pullFor(p))).toBeCloseTo(p, 9)
    expect(pullFor(20)).toBe(PULL_MAX)
    expect(pullFor(0)).toBe(0)
  })
})

describe('AiTurn', () => {
  it('shows thinking for at least minThink, then aims, pulls and strikes exactly once with the runner input', async () => {
    const g = game(1)
    const runner = instant(shotMove)
    const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK })
    const frames = await run(ai, 4, () => ({ game: g, phase: 'aim', blocked: false }))
    expect(runner.think).toHaveBeenCalledTimes(1)
    expect(runner.think.mock.calls[0]![1]).toBe(3)
    expect(runner.think.mock.calls[0]![2]).toBe(g.seed)
    expect(frames.length).toBeGreaterThan(0)
    expect(frames[0]!.t).toBeGreaterThanOrEqual(MIN_THINK - 1e-9)
    expect(kinds(frames)).toEqual(['aim', 'strike'])
    const strikes = frames.filter((f) => f.a.kind === 'strike')
    expect(strikes).toHaveLength(1)
    expect((strikes[0]!.a as { input: PlayInput }).input).toEqual(input)
    // the aim eases for AIM_TIME, then the pull rises for PULL_TIME to the pull of the chosen power
    const aims = frames.filter((f) => f.a.kind === 'aim').map((f) => f.a as Extract<AiAction, { kind: 'aim' }>)
    const last = aims[aims.length - 1]!
    expect(last.pull).toBeCloseTo(pullFor(4), 9)
    expect(last.dir.x).toBeCloseTo(0, 9)
    expect(last.dir.y).toBeCloseTo(1, 9)
    expect([last.a, last.b, last.elev]).toEqual([0.1, -0.2, 0.087])
    const span = strikes[0]!.t - frames[0]!.t
    expect(span).toBeGreaterThanOrEqual(AIM_TIME + PULL_TIME - 2 * DT)
    expect(span).toBeLessThanOrEqual(AIM_TIME + PULL_TIME + 3 * DT)
    // the pull does not move before the aim is done
    const pullsBeforeAimDone = frames.filter((f) => f.a.kind === 'aim' && f.t < frames[0]!.t + AIM_TIME - DT)
    expect(pullsBeforeAimDone.every((f) => (f.a as { pull: number }).pull === 0)).toBe(true)
    expect(ai.thinking).toBe(false)
  })

  it('eases the aim from the current aim given in the context', async () => {
    const g = game(1)
    const ai = new AiTurn({ player: 1, level: 1, runner: instant(shotMove), minThink: MIN_THINK })
    const from = { dir: { x: 1, y: 0 }, a: 0, b: 0, elev: 0.2 }
    const frames: Frame[] = []
    for (let i = 0; i < 240; i++) {
      const a = ai.update(DT, { game: g, phase: 'aim', blocked: false, aim: from })
      if (a) frames.push({ t: i * DT, a })
      await flush()
    }
    const first = frames[0]!.a as Extract<AiAction, { kind: 'aim' }>
    // the first aim frame is still near the start direction (+x), not yet at +y
    expect(first.dir.x).toBeGreaterThan(0.9)
    expect(first.elev).toBeGreaterThan(0.18)
  })

  it('a move with place and call: place → call → aim → strike', async () => {
    const g = game(1)
    const move: AiMove = { kind: 'shot', input: { ...input, place: { x: -0.8, y: 0.1 }, call: 3 }, sims: 5 }
    const ai = new AiTurn({ player: 1, level: 2, runner: instant(move), minThink: MIN_THINK })
    const frames = await run(ai, 4, () => ({ game: g, phase: 'place', blocked: false }))
    expect(kinds(frames)).toEqual(['place', 'call', 'aim', 'strike'])
    expect(frames[0]!.a).toEqual({ kind: 'place', at: { x: -0.8, y: 0.1 } })
    expect(frames.find((f) => f.a.kind === 'call')!.a).toEqual({ kind: 'call', pocket: 3 })
    expect(frames[0]!.t).toBeGreaterThanOrEqual(MIN_THINK - 1e-9)
  })

  it('a nomination comes before the aim', async () => {
    const g = game(1)
    const move: AiMove = { kind: 'shot', input: { ...input, nominate: 18 }, sims: 5 }
    const ai = new AiTurn({ player: 1, level: 2, runner: instant(move), minThink: MIN_THINK })
    const frames = await run(ai, 4, () => ({ game: g, phase: 'nominate', blocked: false }))
    expect(kinds(frames)).toEqual(['nominate', 'aim', 'strike'])
  })

  it('blocked holds the sequence (no strike in 5 s of blocked updates), and it goes on after', async () => {
    const g = game(1)
    const ai = new AiTurn({ player: 1, level: 3, runner: instant(shotMove), minThink: MIN_THINK })
    // free for 1.0 s (thinking done, aiming begun), blocked 5 s, then free again
    const blockedFrom = 1.0
    const blockedTo = 6.0
    const frames = await run(ai, 9, (t) => ({ game: g, phase: 'aim', blocked: t >= blockedFrom && t < blockedTo }))
    expect(frames.some((f) => f.t > blockedFrom + 1e-9 && f.t <= blockedTo + 1e-9)).toBe(false)
    const strike = frames.find((f) => f.a.kind === 'strike')!
    expect(strike).toBeDefined()
    // the timers paused: the stroke comes after the remaining sequence time, counted from the unblock
    const remaining = MIN_THINK + AIM_TIME + PULL_TIME - blockedFrom
    expect(strike.t - blockedTo).toBeGreaterThanOrEqual(remaining - 2 * DT)
    expect(strike.t - blockedTo).toBeLessThanOrEqual(remaining + 3 * DT)
    expect(frames.filter((f) => f.a.kind === 'strike')).toHaveLength(1)
  })

  it('blocked before the answer: thinking time does not run while blocked', async () => {
    const g = game(1)
    const ai = new AiTurn({ player: 1, level: 3, runner: instant(shotMove), minThink: MIN_THINK })
    const frames = await run(ai, 4, (t) => ({ game: g, phase: 'aim', blocked: t < 2 }))
    expect(frames[0]!.t).toBeGreaterThanOrEqual(2 + MIN_THINK - 2 * DT)
  })

  it('reset() while thinking: the late answer produces no action', async () => {
    const g = game(1)
    const runner = onDemand()
    const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK })
    await run(ai, 0.2, () => ({ game: g, phase: 'aim', blocked: false }))
    expect(ai.thinking).toBe(true)
    expect(runner.think).toHaveBeenCalledTimes(1)
    ai.reset()
    expect(runner.cancel).toHaveBeenCalled()
    // the next frame asks afresh (still the computer's turn); then the first request's late answer arrives
    expect(ai.update(DT, { game: g, phase: 'aim', blocked: false })).toBeNull()
    expect(runner.think).toHaveBeenCalledTimes(2)
    runner.answer(0, shotMove)
    await flush()
    const frames = await run(ai, 4, () => ({ game: g, phase: 'aim', blocked: false }))
    expect(frames).toEqual([])
    // a fresh request was made for the position (still the AI's turn), its answer not yet there
    expect(runner.think).toHaveBeenCalledTimes(2)
  })

  it('a position that changed while thinking discards the answer', async () => {
    const g = game(1)
    const runner = onDemand()
    const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK })
    await run(ai, 0.2, () => ({ game: g, phase: 'aim', blocked: false }))
    // the phase is no longer the AI's (a stroke runs): the pending answer is dropped
    expect(ai.update(DT, { game: g, phase: 'running', blocked: false })).toBeNull()
    runner.answer(0, shotMove)
    await flush()
    const g2 = structuredClone(g)
    g2.shotNo = 1
    const frames = await run(ai, 2, () => ({ game: g2, phase: 'aim', blocked: false }))
    expect(frames).toEqual([])
    expect(runner.think).toHaveBeenCalledTimes(2)
  })

  it('after its decision the computer, still on turn, thinks again and plays the stroke', async () => {
    const g = game(1)
    g.rules = { ...g.rules, phase: 'decision', options: ['spotEightAndShoot', 'reRack'] } as Game['rules']
    let calls = 0
    const runner = { think: vi.fn(() => Promise.resolve<AiMove | null>(calls++ === 0 ? { kind: 'decide', option: 'spotEightAndShoot', sims: 1 } : shotMove)), cancel: vi.fn() }
    const ai = new AiTurn({ player: 1, level: 2, runner, minThink: MIN_THINK })
    let decided = false
    const frames: Frame[] = []
    for (let i = 0; i < 300; i++) {
      // the decision is taken at once (same stroke number, same player): the phase is aim from then on
      const a = ai.update(DT, { game: g, phase: decided ? 'aim' : 'decide', blocked: false })
      if (a) frames.push({ t: (i + 1) * DT, a })
      if (a?.kind === 'decide') decided = true
      await flush()
    }
    expect(kinds(frames)).toEqual(['decide', 'aim', 'strike'])
    expect(runner.think).toHaveBeenCalledTimes(2)
  })

  describe('failures (ruling R9)', () => {
    const fbInput: PlayInput = { shot: { dir: { x: -1, y: 0 }, power: 4, a: 0, b: 0, elev: 0.087 } }
    const fbMove: AiMove = { kind: 'shot', input: fbInput, sims: 0 }
    const strikesOf = (fs: Frame[]) => fs.filter((f) => f.a.kind === 'strike').map((f) => (f.a as { input: PlayInput }).input)

    it('a null answer: the next request has another seed; a second null plays the fallback move', async () => {
      const g = game(1)
      const runner = { think: vi.fn((_g: Game, _l: number, _s: number) => Promise.resolve<AiMove | null>(null)), cancel: vi.fn() }
      const fallback = vi.fn(() => fbMove)
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK, fallback })
      const frames = await run(ai, 4, () => ({ game: g, phase: 'aim', blocked: false }))
      expect(runner.think.mock.calls.map((c) => c[2])).toEqual([g.seed, g.seed + 1])
      expect(fallback).toHaveBeenCalledTimes(1)
      expect(strikesOf(frames)).toEqual([fbInput])
      // the minimum think time is not shown again for the retry / fallback
      expect(frames[0]!.t).toBeLessThan(MIN_THINK + 3 * DT)
    })

    it('a late null answer: the retry does not show the minimum think time again', async () => {
      const g = game(1)
      const runner = onDemand()
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK })
      const ctx = () => ({ game: g, phase: 'aim' as ShotPhase, blocked: false })
      await run(ai, 0.6, ctx)
      runner.answer(0, null) // no move after 0.6 s
      await flush()
      const before = await run(ai, 2 * DT, ctx)
      expect(runner.think).toHaveBeenCalledTimes(2)
      runner.answer(1, shotMove)
      const frames = await run(ai, 1, ctx, 0.6 + 2 * DT)
      expect(before).toEqual([])
      // the first action comes once the total thinking time reaches the minimum (0.8 s), not 0.8 s after the retry
      expect(frames[0]!.t).toBeLessThan(MIN_THINK + 3 * DT)
    })

    it('a rejected answer counts the same way', async () => {
      const g = game(1)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const runner = { think: vi.fn((_g: Game, _l: number, _s: number) => Promise.reject<AiMove | null>(new Error('boom'))), cancel: vi.fn() }
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK, fallback: () => fbMove })
      const frames = await run(ai, 4, () => ({ game: g, phase: 'aim', blocked: false }))
      warn.mockRestore()
      expect(runner.think).toHaveBeenCalledTimes(2)
      expect(strikesOf(frames)).toEqual([fbInput])
    })

    it('refused actions: another seed, then the fallback, then the position is released (one warning)', async () => {
      const g = game(1)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const runner = instant(shotMove)
      const fallback = vi.fn(() => fbMove)
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK, fallback })
      const ctx = () => ({ game: g, phase: 'aim' as ShotPhase, blocked: false })
      const f1 = await run(ai, 3, ctx)
      expect(strikesOf(f1)).toEqual([input])
      ai.refused()
      const f2 = await run(ai, 3, ctx)
      expect(runner.think.mock.calls.map((c) => c[2])).toEqual([g.seed, g.seed + 1])
      expect(strikesOf(f2)).toEqual([input]) // the fake gives the same move for the other seed
      ai.refused()
      const f3 = await run(ai, 3, ctx)
      expect(fallback).toHaveBeenCalledTimes(1)
      expect(strikesOf(f3)).toEqual([fbInput])
      expect(warn).not.toHaveBeenCalled()
      ai.refused()
      const f4 = await run(ai, 3, ctx)
      expect(f4).toEqual([])
      expect(ai.owns(ctx())).toBe(false) // the person may act in this position
      expect(ai.thinking).toBe(false)
      expect(runner.think).toHaveBeenCalledTimes(2)
      expect(warn).toHaveBeenCalledTimes(1)
      // the next position is the computer's again, with its failures from zero
      const g2 = structuredClone(g)
      g2.shotNo = 1
      expect(ai.owns({ game: g2, phase: 'aim' })).toBe(true)
      const f5 = await run(ai, 3, () => ({ game: g2, phase: 'aim', blocked: false }))
      expect(strikesOf(f5)).toEqual([input])
      expect(runner.think.mock.calls[2]![2]).toBe(g2.seed)
      // and a failure there asks again with another seed (the count started from zero, no release)
      ai.refused()
      const f6 = await run(ai, 3, () => ({ game: g2, phase: 'aim', blocked: false }))
      expect(runner.think.mock.calls[3]![2]).toBe(g2.seed + 1)
      expect(strikesOf(f6)).toEqual([input])
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })

    it('a refused decision follows the same path', async () => {
      const g = game(1)
      g.rules = { ...g.rules, phase: 'decision', options: ['acceptTable', 'bihKitchen'] } as Game['rules']
      const runner = instant({ kind: 'decide', option: 'bihKitchen', sims: 1 })
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK, fallback: () => ({ kind: 'decide', option: 'acceptTable', sims: 0 }) })
      const ctx = () => ({ game: g, phase: 'decide' as ShotPhase, blocked: false })
      const decided = async () => (await run(ai, 2, ctx)).map((f) => f.a)
      expect(await decided()).toEqual([{ kind: 'decide', option: 'bihKitchen' }])
      ai.refused()
      expect(await decided()).toEqual([{ kind: 'decide', option: 'bihKitchen' }])
      ai.refused()
      expect(await decided()).toEqual([{ kind: 'decide', option: 'acceptTable' }])
    })

    it('reset() gives a released position back to the computer', async () => {
      const g = game(1)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const runner = { think: vi.fn(() => Promise.resolve<AiMove | null>(null)), cancel: vi.fn() }
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK, fallback: () => { throw new Error('nothing') } })
      await run(ai, 3, () => ({ game: g, phase: 'aim', blocked: false }))
      warn.mockRestore()
      expect(ai.owns({ game: g, phase: 'aim' })).toBe(false)
      ai.reset()
      expect(ai.owns({ game: g, phase: 'aim' })).toBe(true)
    })

    it('a refusal told while the position is not the computer\'s does not count against its next one', async () => {
      const g = game(1)
      const runner = instant(shotMove)
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK })
      const person = game(0)
      ai.refused()
      expect(ai.update(DT, { game: person, phase: 'aim', blocked: false })).toBeNull()
      const frames = await run(ai, 3, () => ({ game: g, phase: 'aim', blocked: false }))
      expect(strikesOf(frames)).toEqual([input])
      expect(runner.think.mock.calls.map((c) => c[2])).toEqual([g.seed]) // no second request with seed + 1
    })

    it('remote: strikes rapidly (~0.1s) instead of playing the 1.2s computer AI animation', async () => {
      const g = game(1)
      const runner = onDemand()
      const ai = new AiTurn({ player: 1, level: 0, runner, minThink: 0, remote: true })
      const aim = { dir: { ...input.shot.dir }, a: 0, b: 0, elev: 0.087 }
      const ctx = () => ({ game: g, phase: 'aim' as ShotPhase, blocked: false, aim })
      ai.update(DT, ctx())
      runner.answer(0, shotMove)
      await flush()
      const frames = await run(ai, 0.25, ctx)
      expect(strikesOf(frames)).toEqual([input])
    })

    it('remote: refused() drops back to idle and asks the server again instead of hanging in done', async () => {
      const g = game(1)
      const runner = onDemand()
      const ai = new AiTurn({ player: 1, level: 0, runner, minThink: 0, remote: true })
      const ctx = () => ({ game: g, phase: 'aim' as ShotPhase, blocked: false })
      ai.update(DT, ctx())
      expect(runner.think).toHaveBeenCalledTimes(1)
      runner.answer(0, shotMove)
      await flush()
      const f1 = await run(ai, 2, ctx)
      expect(strikesOf(f1)).toEqual([input])
      // table refused or stroke was lost: remote turn must re-ask instead of staying stuck in done
      ai.refused()
      ai.update(DT, ctx())
      expect(runner.think).toHaveBeenCalledTimes(2)
      runner.answer(1, shotMove)
      await flush()
      const f2 = await run(ai, 2, ctx)
      expect(strikesOf(f2)).toEqual([input])
    })

    it('a fallback that cannot be made releases the position at the second failure', async () => {
      const g = game(1)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const runner = { think: vi.fn(() => Promise.resolve<AiMove | null>(null)), cancel: vi.fn() }
      const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK, fallback: () => { throw new Error('nothing') } })
      const frames = await run(ai, 3, () => ({ game: g, phase: 'aim', blocked: false }))
      warn.mockRestore()
      expect(frames).toEqual([])
      expect(ai.owns({ game: g, phase: 'aim' })).toBe(false)
    })
  })

  it('phase decide with the AI as owner: one decide action with the runner option', async () => {
    const g = game(1)
    g.rules = { ...g.rules, phase: 'decision', options: ['acceptTable', 'bihKitchen'] } as Game['rules']
    const ai = new AiTurn({ player: 1, level: 0, runner: instant({ kind: 'decide', option: 'bihKitchen', sims: 3 }), minThink: MIN_THINK })
    const frames = await run(ai, 3, () => ({ game: g, phase: 'decide', blocked: false }))
    expect(frames.map((f) => f.a)).toEqual([{ kind: 'decide', option: 'bihKitchen' }])
    expect(frames[0]!.t).toBeGreaterThanOrEqual(MIN_THINK - 1e-9)
  })

  it('not the AI turn: update returns null and never calls think', async () => {
    const g = game(0)
    const runner = instant(shotMove)
    const ai = new AiTurn({ player: 1, level: 3, runner, minThink: MIN_THINK })
    for (const phase of ['aim', 'place', 'call', 'nominate', 'decide'] as ShotPhase[]) {
      const frames = await run(ai, 1, () => ({ game: g, phase, blocked: false }))
      expect(frames).toEqual([])
    }
    // the AI's turn but the stroke is running or the game is over: nothing either
    const mine = game(1)
    for (const phase of ['running', 'over'] as ShotPhase[]) expect(await run(ai, 1, () => ({ game: mine, phase, blocked: false }))).toEqual([])
    expect(runner.think).not.toHaveBeenCalled()
    expect(ai.thinking).toBe(false)
  })
})
