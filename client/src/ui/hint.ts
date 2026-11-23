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

/** The controls help card (pause menu → „Bedienung“): sections of short lines. */
export const CONTROLS_HELP: { title: Key; lines: Key[] }[] = [
  { title: 'help.touch', lines: ['help.aim', 'help.fine', 'help.pull', 'help.zoom'] },
  { title: 'help.keys', lines: ['help.keyAim', 'help.keyElev', 'help.keySpin', 'help.keyPull', 'help.keyCam', 'help.keyZoom'] },
  { title: 'help.bih', lines: ['help.bihPlace', 'help.bihAgain', 'help.bihHold', 'help.bihKeys', 'help.bihButton'] },
]
