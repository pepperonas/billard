import { t, tf } from '../i18n.ts'

/** The shot clock turns into a warning from this much time left. */
export const CLOCK_WARN_MS = 10_000

/** The shot clock as shown: whole seconds (rounded up), the bar's fill (0–1 of `fullMs`), the warning and its text. */
export function clockView(leftMs: number | null, fullMs: number): { secs: number; frac: number; warn: boolean; text: string } | null {
  if (leftMs === null) return null
  const left = Math.max(0, leftMs)
  const secs = Math.ceil(left / 1000)
  const warn = left <= CLOCK_WARN_MS
  return { secs, frac: fullMs > 0 ? Math.min(1, left / fullMs) : 0, warn, text: tf(warn ? 'online.clockWarn' : 'online.clock', { n: secs }) }
}

/** „Bo ist weg – wartet noch 45 s“: the seconds the room still waits for the dropped player, rounded up. */
export const awayText = (name: string, leftMs: number): string => tf('online.away', { name, n: Math.ceil(Math.max(0, leftMs) / 1000) })

/** The address to send to the other player: this page (origin and path) with the room code and optional public preview choice. */
export function roomLink(page: string, code: string, preview?: string): string {
  const u = new URL(page)
  u.search = new URLSearchParams({ room: code, ...(preview ? { preview } : {}) }).toString()
  u.hash = ''
  return u.href
}

/** What the room's line under the clock is about now ('' = no line). */
export type RoomLine = 'lost' | 'left' | 'away' | 'connecting' | ''

/**
 * The room's line: the connection lost first, then the opponent gone (only while the frame runs — after it the end
 * dialog says so, and the line would repeat it), away (not after the frame), still connecting.
 */
export function roomLine(r: { status: string; opponentLeft: boolean; opponentAway: unknown; over: unknown; started: boolean; code: string | null; seat: number | null }): RoomLine {
  if (r.status === 'lost') return 'lost'
  if (r.opponentLeft) return r.over ? '' : 'left'
  if (r.opponentAway && !r.over) return 'away'
  if (!r.started && !(r.code && r.seat === 0)) return 'connecting'
  return ''
}

/**
 * The notice for a server of another build (OnlineGame.versionState): `reload` — „Neue Version – bitte neu laden“, the
 * button reloads the page (the new version); `updating` — the server is being updated (the page retries by itself), the
 * button leads back to the menu. null: the versions agree.
 */
export function versionNotice(state: 'updating' | 'reload' | null): { text: string; button: string; action: 'reload' | 'menu' } | null {
  if (state === 'reload') return { text: t('online.newVersion'), button: t('online.reload'), action: 'reload' }
  if (state === 'updating') return { text: t('online.updating'), button: t('online.toMenu'), action: 'menu' }
  return null
}

/** The opponent's latest visible action, or the turn alone if no pose has arrived. */
export function liveTurnText(phase: 'place' | 'call' | 'aim' | undefined, name: string): string {
  const key = phase === 'place' ? 'online.placing' : phase === 'call' ? 'online.calling' : phase === 'aim' ? 'online.aiming' : 'online.turn'
  return tf(key, { name })
}
