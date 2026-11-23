import type { Game } from '../../../shared/game/index.ts'
import type { Key } from '../i18n.ts'

/**
 * The aiming hint on a phone covered the table (round 2, task 7). On a coarse pointer it shows only until the person
 * has struck twice — counted per device in localStorage, so a later visit starts without it; a mouse keeps a short
 * one-line hint. What it used to say lives in the pause menu's controls help (`CONTROLS_HELP`).
 */
export const HINT_KEY = 'billard-hint-seen'
/** Own strokes after which a coarse pointer no longer shows the hint. */
export const HINT_STROKES = 2

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** The stored count of own strokes, 0…HINT_STROKES; anything unreadable (garbage, blocked storage) is 0. */
export function readHintStrokes(s: Pick<Store, 'getItem'> | null): number {
  try {
    const n = Number.parseInt(s?.getItem(HINT_KEY) ?? '', 10)
    return Number.isFinite(n) ? Math.min(HINT_STROKES, Math.max(0, n)) : 0
  } catch {
    return 0
  }
}

/** Whether the hint shows: the frame asks for it, and on a coarse pointer the person has not struck twice yet. */
export function hintShown(o: { wanted: boolean; coarse: boolean; strokes: number }): boolean {
  return o.wanted && (!o.coarse || o.strokes < HINT_STROKES)
}

/** The count for this page: read once, raised by each own stroke and written back (a blocked storage counts in memory). */
export class HintMemory {
  strokes: number
  constructor(private readonly store: Store | null) {
    this.strokes = readHintStrokes(store)
  }
  stroke(): void {
    if (this.strokes >= HINT_STROKES) return
    this.strokes++
    try {
      this.store?.setItem(HINT_KEY, String(this.strokes))
    } catch {
      // private mode / blocked storage: counted for this visit only
    }
  }
}

/**
 * The compact „long-press to move the cue ball“ pill (round 2, task 6 fix). A person learns it from the first two ball
 * in hand situations of their own; after that it stays away (counted per device in localStorage). The break is ball
 * in hand in the kitchen / the D on every frame: the first placement of a frame (`shotNo` 0) never shows it.
 */
export const REPICK_KEY = 'billard-repick-seen'
/** Own ball-in-hand situations in which the pill is shown. */
export const REPICK_SHOWN = 2

/**
 * The ball in hand is the break placement: an 8-ball frame in its `break` phase (the first break, and the re-break after
 * a re-rack decision, which keeps `shotNo`), a snooker frame before its first stroke.
 */
export function isBreakPlacement(g: Pick<Game, 'rules' | 'shotNo'>): boolean {
  return g.rules.kind === '8ball' ? g.rules.phase === 'break' : g.shotNo === 0
}

export class RepickMemory {
  seen: number
  /** The situation the pill is shown for now (a game's `shotNo` key), or null. */
  private showing: string | null = null
  /** The last situation already judged (shown or not), so a re-pick in it is not counted again. */
  private judged: string | null = null
  constructor(private readonly store: Store | null) {
    let n = 0
    try {
      n = Number.parseInt(store?.getItem(REPICK_KEY) ?? '', 10)
    } catch {
      n = 0
    }
    this.seen = Number.isFinite(n) ? Math.min(REPICK_SHOWN, Math.max(0, n)) : 0
  }
  /**
   * Whether the pill shows now. `movable`: the person's placed cue ball can still be picked up; `situation`: a key of
   * the ball-in-hand situation (game and stroke number); `breakPlacement`: the frame's break placement
   * (`isBreakPlacement`: also a re-break after a re-rack). A new situation is counted once, when it is first seen
   * movable; `always` (debug counter) ignores the break and the count.
   */
  want(o: { movable: boolean; situation: string; breakPlacement: boolean; always?: boolean }): boolean {
    if (!o.movable) return false
    if (o.always) return true
    if (o.breakPlacement) return false
    if (o.situation !== this.judged) {
      this.judged = o.situation
      this.showing = null
      if (this.seen < REPICK_SHOWN) {
        this.seen++
        this.showing = o.situation
        try {
          this.store?.setItem(REPICK_KEY, String(this.seen))
        } catch {
          // private mode / blocked storage: counted for this visit only
        }
      }
    }
    return this.showing === o.situation
  }
}

/** The controls help card (pause menu → „Bedienung“): sections of short lines. */
export const CONTROLS_HELP: { title: Key; lines: Key[] }[] = [
  { title: 'help.touch', lines: ['help.aim', 'help.fine', 'help.pull', 'help.zoom'] },
  { title: 'help.keys', lines: ['help.keyAim', 'help.keyElev', 'help.keySpin', 'help.keyPull', 'help.keyCam', 'help.keyZoom'] },
  { title: 'help.bih', lines: ['help.bihPlace', 'help.bihAgain', 'help.bihHold', 'help.bihKeys', 'help.bihButton'] },
]
