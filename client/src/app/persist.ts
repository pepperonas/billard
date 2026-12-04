import type { AiLevel } from '../../../shared/ai/index.ts'
import type { Game, GameKind, Player, PotEntry } from '../../../shared/game/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import type { PotStroke } from '../game/tray.ts'
import type { CamMode } from '../render/camera.ts'

export const LIVE_STATE_KEY = 'billard-live-state'
export const MENU_SCROLL_KEY = 'billard-menu-scroll'

export type LiveState = {
  v: 1
  menuUp: boolean
  mode: 'match' | 'training'
  kind: GameKind
  pairing: { ai: AiLevel | null; first: Player }
  cam: CamMode
  game?: Game
  pots?: readonly PotEntry[]
  trainPots?: readonly PotStroke[]
  aim?: { dir: Vec2; a: number; b: number; elev: number }
}

export function saveLiveState(state: LiveState): void {
  try {
    sessionStorage.setItem(LIVE_STATE_KEY, JSON.stringify(state))
  } catch {
    // ignore quota / private mode errors
  }
}

export function loadLiveState(): LiveState | null {
  try {
    const raw = sessionStorage.getItem(LIVE_STATE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LiveState> | null
    if (!parsed || parsed.v !== 1) return null
    if (parsed.kind !== '8ball' && parsed.kind !== 'snooker') return null
    if (parsed.mode !== 'match' && parsed.mode !== 'training') return null
    if (!parsed.pairing || (parsed.pairing.first !== 0 && parsed.pairing.first !== 1)) return null
    return parsed as LiveState
  } catch {
    return null
  }
}

export function clearLiveState(): void {
  try {
    sessionStorage.removeItem(LIVE_STATE_KEY)
  } catch {
    // ignore
  }
}

export function saveMenuScroll(top: number): void {
  try {
    sessionStorage.setItem(MENU_SCROLL_KEY, String(Math.max(0, Math.round(top))))
  } catch {
    // ignore
  }
}

export function loadMenuScroll(): number {
  try {
    const n = Number(sessionStorage.getItem(MENU_SCROLL_KEY) ?? '0')
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}
