import type { SimEvent } from '../../../shared/sim/index.ts'
import { makeTable } from '../../../shared/sim/table.ts'

/**
 * A profile's counters: everything the achievements are thresholds over. Counters only grow (merging two copies of a
 * profile takes the larger value per field, see `mergeStats`); `best*` fields hold a maximum. All whole numbers.
 */
export const STAT_KEYS = [
  'strokes', 'pots', 'fouls', 'multi2', 'multi3',
  'frames', 'wins', 'poolFrames', 'poolWins', 'snookerFrames', 'snookerWins', 'pubWins', 'eightWins',
  'winStreak', 'bestWinStreak', 'cleanStreak', 'bestCleanStreak', 'noFoulWins',
  'breakPots', 'bestBreakPots', 'breakAndRun', 'clearances', 'bestPoolVisit',
  'bestSnookerBreak', 'centuries', 'maximums', 'reds', 'colours', 'blacks', 'bigWins',
  'banks', 'combos', 'kicks', 'jumps', 'masses', 'draws', 'follows', 'longPots', 'softPots', 'powerPots',
  'aiWin0', 'aiWin1', 'aiWin2', 'aiWin3', 'aiWins', 'aiCleanWin3', 'aiSnookerWin3',
  'onlineFrames', 'onlineWins', 'rematches',
  'trainingStrokes', 'trainingPots',
  'replays', 'cameras', 'days', 'nightOwl',
  // counted since the statistics view exists (older profiles: `statsGap` says what is missing). Frames and wins come in
  // pairs that began together, so a rate never sets old wins against new frames.
  'aiPlayed0', 'aiPlayed1', 'aiPlayed2', 'aiPlayed3', 'aiBeat0', 'aiBeat1', 'aiBeat2', 'aiBeat3',
  'duelFrames', 'duelWins',
  'poolStrokes', 'poolPots', 'snookerStrokes', 'snookerPots',
  'wholeFrames', 'wholeFouls', 'breaks50', 'playSeconds',
] as const
export type StatKey = (typeof STAT_KEYS)[number]
export type Stats = Record<StatKey, number>
/** Bits of the camera modes used (`cameras` counts them) and the days played (as yyyymmdd strings, `days` counts them). */
export type Seen = { cams: string[]; days: string[] }

export const emptyStats = (): Stats => Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Stats

/** A stats object from untrusted JSON: each field a whole number ≥ 0, a bad or missing one 0. */
export function cleanStats(x: unknown): Stats {
  const s = emptyStats()
  if (x && typeof x === 'object')
    for (const k of STAT_KEYS) {
      const v = (x as Record<string, unknown>)[k]
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) s[k] = Math.min(1e9, Math.floor(v))
    }
  return s
}

/** Two copies of one profile's counters (two devices): per field the larger (counters only grow, best-of fields too). */
export function mergeStats(a: Stats, b: Stats): Stats {
  const s = emptyStats()
  for (const k of STAT_KEYS) s[k] = Math.max(a[k], b[k])
  return s
}

const jaws = new Map<string, boolean[]>()
const isJaw = (kind: 'pool' | 'snooker', seg: number | undefined) => {
  if (seg === undefined) return false
  let j = jaws.get(kind)
  if (!j) jaws.set(kind, (j = makeTable(kind).cushions.map((c) => c.kind === 'jaw')))
  return j[seg] === true
}

/** What one stroke did, read from its events and its input (pure). */
export type StrokeShape = {
  /** Object balls potted (ids, in order; the cue ball not counted). */
  potted: number[]
  /** A potted ball touched a cushion (not a jaw) after it was first hit and before it dropped: a bank. */
  bank: boolean
  /** A potted ball was never touched by the cue ball, only by another object ball: a combination. */
  combo: boolean
  /** The cue ball touched a cushion before its first ball: a kick. */
  kick: boolean
  /** The cue ball was in the air (landed) before its first ball contact: a jump. */
  jump: boolean
  /** Distance (m) from the cue ball's start to the first object ball it hit; 0 if none. */
  firstDist: number
}

export function strokeShape(events: readonly SimEvent[], kind: 'pool' | 'snooker', cueStart: { x: number; y: number }, firstPos: (id: number) => { x: number; y: number } | null): StrokeShape {
  const potted: number[] = []
  let firstBall: number | null = null
  let kick = false
  let jump = false
  const hitByCue = new Set<number>()
  const touched = new Set<number>() // object balls hit by anything
  const bankAfterHit = new Set<number>()
  let bank = false
  for (const e of events) {
    if (e.type === 'ball') {
      const other = e.a === 0 ? e.b : e.b === 0 ? e.a : null
      if (other !== null && other !== undefined) {
        if (firstBall === null) firstBall = other
        hitByCue.add(other)
        touched.add(other)
      } else {
        if (e.a !== 0) touched.add(e.a)
        if (e.b !== undefined && e.b !== 0) touched.add(e.b)
      }
    } else if (e.type === 'cushion') {
      if (e.a === 0 && firstBall === null && !isJaw(kind, e.seg)) kick = true
      if (e.a !== 0 && touched.has(e.a) && !isJaw(kind, e.seg)) bankAfterHit.add(e.a)
    } else if (e.type === 'land') {
      if (e.a === 0 && firstBall === null) jump = true
    } else if (e.type === 'pocket') {
      if (e.a !== 0) {
        potted.push(e.a)
        if (bankAfterHit.has(e.a)) bank = true
      }
    }
  }
  const combo = potted.some((id) => !hitByCue.has(id) && touched.has(id))
  const fp = firstBall !== null ? firstPos(firstBall) : null
  const firstDist = fp ? Math.hypot(fp.x - cueStart.x, fp.y - cueStart.y) : 0
  return { potted, bank, combo, kick, jump, firstDist }
}
