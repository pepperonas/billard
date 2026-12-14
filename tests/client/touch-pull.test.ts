import { describe, expect, it } from 'vitest'
import { mayTurn, touchRelease } from '../../client/src/app/touch-pull.ts'
import { CANCEL_PULL, PULL_MAX } from '../../client/src/input/aim.ts'

describe('touch pull (Android cue bar) decisions', () => {
  it('release uses the ratio given, not the deepest pull', () => {
    expect(touchRelease(true, 0.4)).toEqual({ kind: 'at', pull: 0.4 * PULL_MAX })
  })
  it('release without a ratio keeps the old path (the deepest pull, browser rail)', () => {
    expect(touchRelease(true)).toEqual({ kind: 'deepest' })
  })
  it('release ratio under the minimum cancels', () => {
    expect(touchRelease(true, 0.01)).toEqual({ kind: 'cancel' })
    expect(touchRelease(true, 0)).toEqual({ kind: 'cancel' })
  })
  it('the bar’s smallest ratio (CANCEL_PULL / PULL_MAX, sent as a rounded float) still strikes', () => {
    const r = Number((CANCEL_PULL / PULL_MAX).toFixed(9)) - 1e-9
    const d = touchRelease(true, r)
    expect(d.kind).toBe('at')
    expect(d.kind === 'at' && d.pull >= CANCEL_PULL).toBe(true)
  })
  it('release while the player cannot aim cancels, with or without a ratio', () => {
    expect(touchRelease(false, 0.8)).toEqual({ kind: 'cancel' })
    expect(touchRelease(false)).toEqual({ kind: 'cancel' })
  })
  it('ratios above 1 clamp to the full pull', () => {
    expect(touchRelease(true, 3)).toEqual({ kind: 'at', pull: PULL_MAX })
  })
  it('aimTurn is ignored when the player cannot aim', () => {
    expect(mayTurn({ interactive: true, canAim: true, touchLocked: false })).toBe(true)
    expect(mayTurn({ interactive: true, canAim: false, touchLocked: false })).toBe(false)
    expect(mayTurn({ interactive: false, canAim: true, touchLocked: false })).toBe(false)
    expect(mayTurn({ interactive: true, canAim: true, touchLocked: true })).toBe(false)
  })
})
