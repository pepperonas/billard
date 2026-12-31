import type { EightState, SnookerState } from '../../../shared/game/index.ts'
import type { Stats, StrokeShape } from './stats.ts'

type Rules = EightState | SnookerState
export type Mode = 'match' | 'ai' | 'training' | 'online'

/** One stroke as the tracker sees it (built by the session wiring when the stroke's playback is over). */
export type StrokeInfo = {
  mode: Mode
  /** The rules before and after the stroke (training: the same object, never over). */
  before: Rules
  after: Rules
  shooter: 0 | 1
  foul: boolean
  shape: StrokeShape
  shot: { power: number; a: number; b: number; elev: number }
  /** Against the computer: its seat and strength. */
  ai?: { player: 0 | 1; level: number } | null
  /** The local hour of the stroke (0–23). */
  hour: number
  /** The page did not see the frame from its start (a reload lost its seat states): the frame's fouls are not whole. */
  partial?: boolean
}

/**
 * A seat's state within the current frame. `strokes`, `pots`, `bestRun` (8-ball: balls in one visit, snooker: points in
 * one break) and `fouls` go into the frame's history row. Kept in sessionStorage over a reload (index.ts).
 */
export type SeatFrame = { visitPots: number; fouls: number; ranFromBreak: boolean; broke: boolean; strokes: number; pots: number; bestRun: number }
export const newSeatFrame = (): SeatFrame => ({ visitPots: 0, fouls: 0, ranFromBreak: false, broke: false, strokes: 0, pots: 0, bestRun: 0 })

const POWER_SOFT = 1.2
const POWER_FULL = 7.4
const MASSE_ELEV = 0.6
const LONG = 1.5

const bump = (s: Stats, k: keyof Stats, n = 1) => (s[k] += n)
const best = (s: Stats, k: keyof Stats, v: number) => (s[k] = Math.max(s[k], v))

/**
 * Applies one stroke to the counters of the profile on `seat` (pure apart from mutating `s` and `f`). Both seats'
 * profiles are fed (the frame end counts for both); the stroke itself counts for the shooter only.
 */
export function applyStroke(s: Stats, f: SeatFrame, seat: 0 | 1, x: StrokeInfo): void {
  const mine = x.shooter === seat
  const n = x.foul ? 0 : x.shape.potted.length
  if (x.hour >= 0 && x.hour < 5) s.nightOwl = 1
  if (x.mode === 'training') {
    if (!mine) return
    bump(s, 'trainingStrokes')
    bump(s, 'trainingPots', x.shape.potted.length)
    return
  }
  const pool = x.after.kind === '8ball'
  if (mine) {
    bump(s, 'strokes')
    bump(s, pool ? 'poolStrokes' : 'snookerStrokes')
    f.strokes++
    if (x.foul) {
      bump(s, 'fouls')
      f.fouls++
      s.cleanStreak = 0
    } else best(s, 'bestCleanStreak', ++s.cleanStreak)
    if (n > 0) {
      bump(s, 'pots', n)
      bump(s, pool ? 'poolPots' : 'snookerPots', n)
      f.pots += n
      if (n >= 2) bump(s, 'multi2')
      if (n >= 3) bump(s, 'multi3')
      if (x.shape.bank) bump(s, 'banks')
      if (x.shape.combo) bump(s, 'combos')
      if (x.shape.kick) bump(s, 'kicks')
      if (x.shape.jump) bump(s, 'jumps')
      if (x.shot.elev >= MASSE_ELEV && Math.abs(x.shot.a) >= 0.3) bump(s, 'masses')
      if (x.shot.b <= -0.4) bump(s, 'draws')
      if (x.shot.b >= 0.4) bump(s, 'follows')
      if (x.shape.firstDist > LONG) bump(s, 'longPots')
      if (x.shot.power <= POWER_SOFT) bump(s, 'softPots')
      if (x.shot.power >= POWER_FULL) bump(s, 'powerPots')
    }
    const keeps = !x.foul && x.after.turn === seat
    if (pool) {
      const b = x.before as EightState
      if (b.phase === 'break') {
        f.broke = true
        f.ranFromBreak = true
        if (n > 0) bump(s, 'breakPots', n)
        best(s, 'bestBreakPots', n)
      }
      f.visitPots += n
      best(s, 'bestPoolVisit', f.visitPots)
      f.bestRun = Math.max(f.bestRun, f.visitPots)
    } else {
      const ids = x.foul ? [] : x.shape.potted
      for (const id of ids) {
        if (id >= 1 && id <= 15) bump(s, 'reds')
        else if (id >= 16 && id <= 21) bump(s, 'colours')
        if (id === 21) bump(s, 'blacks')
      }
      const a = x.after as SnookerState
      const prev = (x.before as SnookerState).turn === seat ? (x.before as SnookerState).breakPoints : 0
      const brk = !x.foul ? (a.turn === seat || a.phase === 'over' ? a.breakPoints : prev + pointsOf(ids)) : 0
      best(s, 'bestSnookerBreak', brk)
      f.bestRun = Math.max(f.bestRun, brk)
      if (prev < 50 && brk >= 50) bump(s, 'breaks50')
      if (prev < 100 && brk >= 100) bump(s, 'centuries')
      if (prev < 147 && brk >= 147) bump(s, 'maximums')
    }
    if (!keeps && x.after.phase !== 'over') {
      f.visitPots = 0
      f.ranFromBreak = false
    }
  } else if (x.after.turn === seat) f.visitPots = 0
  if (x.after.phase === 'over' && x.before.phase !== 'over') frameEnd(s, f, seat, x)
}

function pointsOf(ids: readonly number[]): number {
  let p = 0
  for (const id of ids) p += id >= 1 && id <= 15 ? 1 : id >= 16 && id <= 21 ? id - 14 : 0
  return p
}

function frameEnd(s: Stats, f: SeatFrame, seat: 0 | 1, x: StrokeInfo): void {
  const pool = x.after.kind === '8ball'
  bump(s, 'frames')
  bump(s, pool ? 'poolFrames' : 'snookerFrames')
  if (x.mode === 'online') bump(s, 'onlineFrames')
  const won = x.after.winner === seat
  const level = x.ai && x.ai.player !== seat ? (Math.max(0, Math.min(3, x.ai.level)) as 0 | 1 | 2 | 3) : null
  if (x.mode === 'ai' && level !== null) {
    bump(s, `aiPlayed${level}`)
    if (won) bump(s, `aiBeat${level}`)
  } else if (x.mode === 'match') {
    bump(s, 'duelFrames')
    if (won) bump(s, 'duelWins')
  }
  if (!x.partial) {
    bump(s, 'wholeFrames')
    bump(s, 'wholeFouls', f.fouls)
  }
  if (!won) {
    s.winStreak = 0
    return
  }
  bump(s, 'wins')
  best(s, 'bestWinStreak', ++s.winStreak)
  if (f.fouls === 0) bump(s, 'noFoulWins')
  if (pool) {
    bump(s, 'poolWins')
    const mine = x.shooter === seat
    if (mine && !x.foul && x.shape.potted.includes(8)) {
      bump(s, 'eightWins')
      if (f.visitPots >= 8) bump(s, 'clearances')
      if (f.broke && f.ranFromBreak) bump(s, 'breakAndRun')
    }
    if ((x.after as EightState).variant === 'pub') bump(s, 'pubWins')
  } else {
    bump(s, 'snookerWins')
    const sc = (x.after as SnookerState).scores
    if (sc[seat] - sc[seat === 0 ? 1 : 0] >= 50) bump(s, 'bigWins')
  }
  if (x.mode === 'online') bump(s, 'onlineWins')
  if (x.ai && x.ai.player !== seat) {
    const lv = Math.max(0, Math.min(3, x.ai.level))
    bump(s, (['aiWin0', 'aiWin1', 'aiWin2', 'aiWin3'] as const)[lv]!)
    bump(s, 'aiWins')
    if (lv === 3 && f.fouls === 0) bump(s, 'aiCleanWin3')
    if (lv === 3 && !pool) bump(s, 'aiSnookerWin3')
  }
}

/** Today as yyyymmdd (local time): a new day counts `days` once. */
export const dayOf = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
