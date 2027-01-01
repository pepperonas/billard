import type { PadLike } from './gamepad.ts'
import type { ShotVerdict } from '../aim/trajectory.ts'

/** Maximum time (ms) allowed between consecutive LT+RT presses to count toward the 3-press activation. */
export const STEALTH_COMBO_WINDOW_MS = 1800
/** Number of simultaneous LT+RT presses required to activate stealth haptic cheat mode. */
export const STEALTH_COMBO_PRESSES = 3
/** Trigger analog threshold (0..1) above which LT / RT counts as pressed. */
export const TRIGGER_THRESHOLD = 0.35
/** Interval (ms) between gentle hold pulses while staying on a valid ('good') target. */
export const STEALTH_HOLD_INTERVAL_MS = 180

export type RumbleEffect = {
  duration: number
  strongMagnitude: number
  weakMagnitude: number
}

export type StealthMode = 'both' | 'lens' | 'rumble'
export type StealthStrength = 'subtle' | 'medium' | 'strong'
export type StealthConfig = { mode: StealthMode; strength: StealthStrength }
export const DEFAULT_STEALTH_CONFIG: StealthConfig = { mode: 'both', strength: 'subtle' }
export const STEALTH_CONFIG_KEY = 'billard-stealth-cfg'

export function loadStealthConfig(): StealthConfig {
  try {
    const raw = localStorage.getItem(STEALTH_CONFIG_KEY)
    if (!raw) return { ...DEFAULT_STEALTH_CONFIG }
    const p = JSON.parse(raw) as Partial<StealthConfig>
    const mode: StealthMode = p.mode === 'lens' || p.mode === 'rumble' || p.mode === 'both' ? p.mode : 'both'
    const strength: StealthStrength = p.strength === 'medium' || p.strength === 'strong' || p.strength === 'subtle' ? p.strength : 'subtle'
    return { mode, strength }
  } catch {
    return { ...DEFAULT_STEALTH_CONFIG }
  }
}

let current: StealthConfig | null = null
/** The settings as last loaded or saved here: for every frame, without reading the storage again. */
export const stealthConfig = (): StealthConfig => (current ??= loadStealthConfig())

export function saveStealthConfig(cfg: StealthConfig): void {
  current = { ...cfg }
  try {
    localStorage.setItem(STEALTH_CONFIG_KEY, JSON.stringify(cfg))
  } catch {
    // ignore storage errors
  }
}

export const stealthLensEnabled = (cfg: StealthConfig): boolean => cfg.mode === 'both' || cfg.mode === 'lens'
export const stealthRumbleEnabled = (cfg: StealthConfig): boolean => cfg.mode === 'both' || cfg.mode === 'rumble'

export function scaleRumble(fx: RumbleEffect, strength: StealthStrength): RumbleEffect {
  if (strength === 'subtle') return fx
  const mul = strength === 'strong' ? 4 : 2.2
  const durMul = strength === 'strong' ? 1.35 : 1.15
  return {
    duration: Math.round(fx.duration * durMul),
    strongMagnitude: Math.min(1, fx.strongMagnitude * mul),
    weakMagnitude: Math.min(1, fx.weakMagnitude * mul),
  }
}

export const RUMBLE_ACTIVATE: RumbleEffect = { duration: 90, strongMagnitude: 0.08, weakMagnitude: 0.18 }
/** The tavern's pint: a tap on the glass, the glass going over, and — everything the motors have — its end on the floor. */
export const PINT_RUMBLE: Partial<Record<'touch' | 'knock' | 'spill' | 'smash' | 'chink', RumbleEffect>> = {
  touch: { duration: 60, strongMagnitude: 0.1, weakMagnitude: 0.35 },
  knock: { duration: 110, strongMagnitude: 0.45, weakMagnitude: 0.4 },
  smash: { duration: 900, strongMagnitude: 1, weakMagnitude: 1 },
}
export const RUMBLE_HIT_ENTER: RumbleEffect = { duration: 55, strongMagnitude: 0.05, weakMagnitude: 0.15 }
export const RUMBLE_HIT_HOLD: RumbleEffect = { duration: 110, strongMagnitude: 0.02, weakMagnitude: 0.09 }

type HapticPad = PadLike & {
  vibrationActuator?: {
    type?: string
    playEffect?(type: string, params: { startDelay?: number; duration: number; weakMagnitude?: number; strongMagnitude?: number }): Promise<unknown> | void
    pulse?(value: number, duration: number): Promise<unknown> | void
  }
  hapticActuators?: readonly { pulse?(value: number, duration: number): Promise<unknown> | void }[]
}

/**
 * Triggers a short rumble on all connected gamepads that support Web Gamepad haptics (Chrome/Edge/Firefox).
 * Returns true if at least one gamepad actuator accepted the rumble request.
 */
export function rumblePads(pads: readonly PadLike[], effect: RumbleEffect): boolean {
  let ok = false
  // Prefer fresh browser Gamepad instances when available so vibrationActuator is live
  let live: readonly PadLike[] = pads
  if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
    try {
      const fresh = [...navigator.getGamepads()].filter((g): g is Gamepad => !!g && g.connected && g.mapping === 'standard')
      if (fresh.length > 0) live = fresh as unknown as PadLike[]
    } catch {
      // fall back to passed pads
    }
  }
  for (const raw of live) {
    const pad = raw as HapticPad
    try {
      const act = pad.vibrationActuator
      if (act?.playEffect) {
        const kind = act.type && act.type !== 'dual-rumble' ? act.type : 'dual-rumble'
        const res = act.playEffect(kind, {
          startDelay: 0,
          duration: effect.duration,
          weakMagnitude: effect.weakMagnitude,
          strongMagnitude: effect.strongMagnitude,
        })
        if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => {})
        ok = true
        continue
      }
      const mag = Math.max(effect.strongMagnitude, effect.weakMagnitude)
      if (act?.pulse) {
        const res = act.pulse(mag, effect.duration)
        if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => {})
        ok = true
        continue
      }
      const legacy = pad.hapticActuators?.[0]
      if (legacy?.pulse) {
        const res = legacy.pulse(mag, effect.duration)
        if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => {})
        ok = true
      }
    } catch {
      // ignore unsupported or blocked haptics
    }
  }
  return ok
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

export type StealthSource = 'pad' | 'lens'

/**
 * Per-player stealth haptic/lens cheat state for the current game:
 * - Activated for whichever player is currently at the table (never leaks to the other player).
 * - Source `'pad'` (3× LT+RT): respects stealth settings (lens / rumble / both).
 * - Source `'lens'` (3 s hold on Camera button): lens indicator only (no controller rumble).
 * - Cleared when the game ends or restarts (must be re-activated for the next round).
 * - Emits a crisp rumble when entering a valid shot ('good') and a subtle hold hum while staying on it.
 */
export class StealthCheat {
  private readonly activePlayers = new Map<string, StealthSource>()
  private wasGood = false
  private lastHoldAt = -Infinity

  /** Activates stealth cheat for `playerKey` until the game ends (`source`: 'pad' or 'lens'). */
  activate(playerKey: string, source: StealthSource = 'pad'): void {
    this.activePlayers.set(playerKey, source)
  }

  /** Deactivates stealth cheat for `playerKey`. */
  deactivate(playerKey: string): void {
    this.activePlayers.delete(playerKey)
    this.wasGood = false
  }

  /** Toggles stealth cheat for `playerKey`. Returns true if now active, false if deactivated. */
  toggle(playerKey: string, source: StealthSource = 'pad'): boolean {
    if (this.activePlayers.has(playerKey)) {
      this.deactivate(playerKey)
      return false
    }
    this.activate(playerKey, source)
    return true
  }

  sourceOf(playerKey: string | null): StealthSource | null {
    return playerKey !== null ? (this.activePlayers.get(playerKey) ?? null) : null
  }

  isActive(playerKey: string | null): boolean {
    return playerKey !== null && this.activePlayers.has(playerKey)
  }

  /** True when activated via the 3 s Camera-button hold (lens-only indicator, no rumble). */
  isLensOnly(playerKey: string | null): boolean {
    return this.sourceOf(playerKey) === 'lens'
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
