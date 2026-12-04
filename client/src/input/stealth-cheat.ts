import type { PadLike } from './gamepad.ts'
import type { ShotVerdict } from '../aim/trajectory.ts'

/** Maximum time (ms) allowed between consecutive LT+RT presses to count toward the 3-press activation. */
export const STEALTH_COMBO_WINDOW_MS = 1800
/** Number of simultaneous LT+RT presses required to activate stealth haptic cheat mode. */
export const STEALTH_COMBO_PRESSES = 3
/** Trigger analog threshold (0..1) above which LT / RT counts as pressed. */
export const TRIGGER_THRESHOLD = 0.5
/** Interval (ms) between gentle hold pulses while staying on a valid ('good') target. */
export const STEALTH_HOLD_INTERVAL_MS = 180

export type RumbleEffect = {
  duration: number
  strongMagnitude: number
  weakMagnitude: number
}

export const RUMBLE_ACTIVATE: RumbleEffect = { duration: 140, strongMagnitude: 0.45, weakMagnitude: 0.65 }
export const RUMBLE_HIT_ENTER: RumbleEffect = { duration: 75, strongMagnitude: 0.35, weakMagnitude: 0.55 }
export const RUMBLE_HIT_HOLD: RumbleEffect = { duration: 140, strongMagnitude: 0.08, weakMagnitude: 0.22 }

type HapticPad = PadLike & {
  vibrationActuator?: {
    playEffect?(type: string, params: { startDelay?: number; duration: number; weakMagnitude?: number; strongMagnitude?: number }): Promise<unknown> | void
    pulse?(value: number, duration: number): Promise<unknown> | void
  }
  hapticActuators?: readonly { pulse?(value: number, duration: number): Promise<unknown> | void }[]
}

/** Triggers a short rumble on all connected gamepads that support Web Gamepad haptics (Chrome/Edge/Firefox). */
export function rumblePads(pads: readonly PadLike[], effect: RumbleEffect): void {
  for (const raw of pads) {
    const pad = raw as HapticPad
    try {
      const act = pad.vibrationActuator
      if (act?.playEffect) {
        const res = act.playEffect('dual-rumble', {
          startDelay: 0,
          duration: effect.duration,
          weakMagnitude: effect.weakMagnitude,
          strongMagnitude: effect.strongMagnitude,
        })
        if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => {})
        continue
      }
      const mag = Math.max(effect.strongMagnitude, effect.weakMagnitude)
      if (act?.pulse) {
        const res = act.pulse(mag, effect.duration)
        if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => {})
        continue
      }
      const legacy = pad.hapticActuators?.[0]
      if (legacy?.pulse) {
        const res = legacy.pulse(mag, effect.duration)
        if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => {})
      }
    } catch {
      // ignore unsupported or blocked haptics
    }
  }
}

export function triggerPressed(pad: PadLike, idx: 6 | 7): boolean {
  const b = pad.buttons[idx]
  return !!b && (b.value >= TRIGGER_THRESHOLD || b.pressed)
}

/**
 * Detects 3 consecutive simultaneous LT + RT presses within STEALTH_COMBO_WINDOW_MS (pure state machine).
 * Returns true on the frame the 3rd press completes.
 */
export class StealthComboDetector {
  private prevBoth = false
  private count = 0
  private lastPressAt = -Infinity

  reset(): void {
    this.prevBoth = false
    this.count = 0
    this.lastPressAt = -Infinity
  }

  update(pads: readonly PadLike[], now: number, allowed: boolean): boolean {
    if (!allowed) {
      this.prevBoth = false
      this.count = 0
      return false
    }
    const both = pads.some((p) => triggerPressed(p, 6) && triggerPressed(p, 7))
    const rising = both && !this.prevBoth
    this.prevBoth = both
    if (!rising) return false
    if (now - this.lastPressAt > STEALTH_COMBO_WINDOW_MS) this.count = 1
    else this.count++
    this.lastPressAt = now
    if (this.count >= STEALTH_COMBO_PRESSES) {
      this.count = 0
      this.lastPressAt = -Infinity
      return true
    }
    return false
  }
}

/**
 * Per-player stealth haptic cheat state for the current game:
 * - Activated for whichever player is currently at the table (never leaks to the other player).
 * - Cleared when the game ends or restarts (must be re-activated for the next round).
 * - Emits a crisp rumble when entering a valid shot ('good') and a subtle hold hum while staying on it.
 */
export class StealthCheat {
  private readonly activePlayers = new Set<string>()
  private wasGood = false
  private lastHoldAt = -Infinity

  /** Activates stealth haptic cheat for `playerKey` until the game ends. */
  activate(playerKey: string): void {
    this.activePlayers.add(playerKey)
  }

  isActive(playerKey: string | null): boolean {
    return playerKey !== null && this.activePlayers.has(playerKey)
  }

  /** Resets all players (called at game over and when a new game starts). */
  reset(): void {
    this.activePlayers.clear()
    this.wasGood = false
    this.lastHoldAt = -Infinity
  }

  /**
   * Evaluates haptic feedback for the current frame.
   * Returns the rumble effect to play now, or null if none.
   */
  tick(verdict: ShotVerdict | null, now: number): RumbleEffect | null {
    const good = verdict === 'good'
    if (!good) {
      this.wasGood = false
      return null
    }
    if (!this.wasGood) {
      this.wasGood = true
      this.lastHoldAt = now
      return RUMBLE_HIT_ENTER
    }
    if (now - this.lastHoldAt >= STEALTH_HOLD_INTERVAL_MS) {
      this.lastHoldAt = now
      return RUMBLE_HIT_HOLD
    }
    return null
  }
}
