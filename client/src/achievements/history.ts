import type { GameKind } from '../../../shared/game/index.ts'

/**
 * A profile's finished games, newest first, at most HISTORY_MAX. Stored as short rows (about 50 bytes each) because every
 * profile travels to the account with its whole history:
 * `[id, finished at (s since 1970), game, opponent, won, pots, strokes, fouls, best run, seconds played]`.
 * `game` 0 = 8-ball, 1 = snooker; `opponent` 0–3 = the computer's strength, 4 = two players, 5 = online; `best run` = balls
 * in one visit (8-ball) or points in one break (snooker). A game the page did not see from its start (a reload that lost
 * the counts) has 0 strokes: its result counts, its figures are unknown.
 */
export type GameRow = readonly [id: string, at: number, game: 0 | 1, opponent: 0 | 1 | 2 | 3 | 4 | 5, won: 0 | 1, pots: number, strokes: number, fouls: number, best: number, secs: number]
export type PlayedGame = { id: string; at: Date; kind: GameKind; opponent: { type: 'ai'; level: 0 | 1 | 2 | 3 } | { type: 'duel' } | { type: 'online' }; won: boolean; pots: number; strokes: number; fouls: number; best: number; secs: number; /** The figures cover the whole game. */ whole: boolean }

export const HISTORY_MAX = 100
export const DUEL = 4
export const ONLINE = 5
/** Upper bounds per figure: a row from untrusted JSON is cut to them. */
const LIMIT = 9999
const LIMIT_SECS = 24 * 3600
/** Times outside 2020–2100 are no finished games of this app. */
const T_MIN = 1_577_836_800
const T_MAX = 4_102_444_800

const whole = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.floor(v)) : null)

/** One row from untrusted JSON, or null. */
export function cleanRow(x: unknown): GameRow | null {
  if (!Array.isArray(x) || x.length < 10) return null
  const [id, at, game, opp, won] = x as unknown[]
  if (typeof id !== 'string' || !/^[a-z0-9-]{4,24}$/.test(id)) return null
  if (typeof at !== 'number' || !Number.isInteger(at) || at < T_MIN || at > T_MAX) return null
  if ((game !== 0 && game !== 1) || (won !== 0 && won !== 1) || typeof opp !== 'number' || ![0, 1, 2, 3, 4, 5].includes(opp)) return null
  const n = x.slice(5, 9).map((v) => whole(v, LIMIT))
  const secs = whole(x[9], LIMIT_SECS)
  if (n.includes(null) || secs === null) return null
  return [id, at, game, opp as GameRow[3], won, n[0]!, n[1]!, n[2]!, n[3]!, secs]
}

/** Newest first; the same second is ordered by id, so every device keeps the same games when the list is full. */
const order = (a: GameRow, b: GameRow) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)

/**
 * Several histories of one profile put together: every game once (by its id), newest first, the newest HISTORY_MAX. The
 * result does not depend on the order or on repetition. Two different rows of one id (never written by the app) resolve to
 * the same one everywhere.
 */
export function mergeHistory(...lists: (readonly GameRow[])[]): GameRow[] {
  const by = new Map<string, GameRow>()
  for (const r of lists.flat()) {
    const o = by.get(r[0])
    if (!o || JSON.stringify(r) > JSON.stringify(o)) by.set(r[0], r)
  }
  return [...by.values()].sort(order).slice(0, HISTORY_MAX)
}

/** A history from untrusted JSON: bad rows dropped one by one, then as `mergeHistory`. */
export function cleanHistory(x: unknown): GameRow[] {
  return Array.isArray(x) ? mergeHistory(x.slice(0, 1000).map(cleanRow).filter((r): r is GameRow => r !== null)) : []
}

export function readRow(r: GameRow): PlayedGame {
  const [id, at, game, opp, won, pots, strokes, fouls, best, secs] = r
  const opponent: PlayedGame['opponent'] = opp === DUEL ? { type: 'duel' } : opp === ONLINE ? { type: 'online' } : { type: 'ai', level: opp as 0 | 1 | 2 | 3 }
  return { id, at: new Date(at * 1000), kind: game === 0 ? '8ball' : 'snooker', opponent, won: won === 1, pots, strokes, fouls, best, secs, whole: strokes > 0 }
}
