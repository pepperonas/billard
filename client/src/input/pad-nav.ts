import type { PadLike } from './gamepad.ts'

/**
 * Pad buttons as events (menus, dialogs, the call, the nomination, the buttons beside the cue) — the held state for
 * aiming stays in gamepad.ts. Standard mapping: A/✕ 0, B/○ 1, X/□ 2, Y/△ 3, LB/L1 4, RB/R1 5, Start/Options 9, D-pad
 * 12–15; the left stick past 0.5 counts as a direction too. Every connected pad is read: a press on any of them counts.
 */
export type PadButton = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'select' | 'start' | 'up' | 'down' | 'left' | 'right'
export type Dir = 'up' | 'down' | 'left' | 'right'
export type PadVendor = 'playstation' | 'xbox'

/** Holding a direction repeats after this long, then every `REPEAT_EVERY` ms. */
export const REPEAT_AFTER = 400
export const REPEAT_EVERY = 120
/** The left stick counts as a direction past this deflection. */
export const STICK_DIR = 0.5

const BUTTONS: readonly [PadButton, number][] = [['a', 0], ['b', 1], ['x', 2], ['y', 3], ['lb', 4], ['rb', 5], ['select', 8], ['start', 9]]
const DPAD: readonly [Dir, number][] = [['up', 12], ['down', 13], ['left', 14], ['right', 15]]
/** Internal keys: the buttons, the D-pad directions, and the stick's directions apart (`~` suffix). */
type Key = PadButton | `${Dir}~`
const KEYS: readonly Key[] = [...BUTTONS.map(([b]) => b), ...DPAD.map(([d]) => d), ...DPAD.map(([d]) => `${d}~` as const)]
const isDir = (k: Key): boolean => !BUTTONS.some(([b]) => b === k)
const dirOf = (k: Key): PadButton => (k.endsWith('~') ? (k.slice(0, -1) as Dir) : (k as PadButton))

const btn = (p: PadLike, i: number) => p.buttons[i]?.pressed ?? false

/** What one pad holds now, written into `s` (cleared first; reused, no allocation per frame). */
function heldOn(p: PadLike, s: Set<Key>): Set<Key> {
  s.clear()
  for (const [b, i] of BUTTONS) if (btn(p, i)) s.add(b)
  for (const [d, i] of DPAD) if (btn(p, i)) s.add(d)
  const x = p.axes[0] ?? 0
  const y = p.axes[1] ?? 0
  if (x > STICK_DIR) s.add('right~')
  if (x < -STICK_DIR) s.add('left~')
  if (y > STICK_DIR) s.add('down~')
  if (y < -STICK_DIR) s.add('up~')
  return s
}

type PadKey = PadLike & { id?: string; index?: number }

/**
 * Presses and auto-repeats since the last `update`, OR-ed over every pad. A button that was already held when
 * `swallow()` was called fires nothing — no press, no repeat — until it is let go: a press counts only for the
 * context it started in. A direction comes from the D-pad or the left stick; `viaStick` names the directions of the
 * last update that came from the stick alone (at the table the stick aims, only the D-pad navigates).
 */
export class PadEdges {
  private held = new Set<Key>()
  /** The set `held` is rebuilt into each update (swapped with `held`): no new Set per frame while a pad is connected. */
  private all = new Set<Key>()
  private readonly seen = new Set<string | number>()
  private readonly fired = new Set<Key>()
  private readonly next = new Map<Key, number>()
  private readonly swallowed = new Set<Key>()
  private readonly perPad = new Map<string | number, Set<Key>>()
  /** Per-pad sets no longer in use (a pad that left), and the scratch set the next pad is read into. */
  private readonly spare: Set<Key>[] = []
  /** The id of the pad on which a button went down last ('' before any). */
  lastId = ''
  /** Directions of the last update that came from the left stick only (reused: read it within the same frame). */
  readonly viaStick = new Set<Dir>()

  update(pads: readonly PadKey[], now: number): PadButton[] {
    // no pad and nothing held: nothing can fire (no allocation per frame without a controller)
    if (pads.length === 0 && this.held.size === 0 && this.perPad.size === 0) {
      this.viaStick.clear()
      return NONE
    }
    const all = this.all
    all.clear()
    const seen = this.seen
    seen.clear()
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i]!
      const k = p.index ?? i
      seen.add(k)
      const h = heldOn(p, this.spare.pop() ?? new Set<Key>())
      const before = this.perPad.get(k)
      for (const b of h) {
        all.add(b)
        if (!before?.has(b)) this.lastId = p.id ?? ''
      }
      if (before) this.spare.push(before)
      this.perPad.set(k, h)
    }
    for (const [k, set] of this.perPad)
      if (!seen.has(k)) {
        this.perPad.delete(k)
        this.spare.push(set)
      }
    const fired = this.fired
    fired.clear()
    for (const b of KEYS) {
      if (!all.has(b)) {
        this.swallowed.delete(b)
        this.next.delete(b)
        continue
      }
      if (this.swallowed.has(b)) continue
      if (!this.held.has(b)) {
        fired.add(b)
        if (isDir(b)) this.next.set(b, now + REPEAT_AFTER)
      } else if (isDir(b)) {
        const t = this.next.get(b)
        if (t !== undefined && now >= t) {
          fired.add(b)
          const n = t + REPEAT_EVERY
          this.next.set(b, n > now ? n : now + REPEAT_EVERY)
        }
      }
    }
    this.all = this.held
    this.held = all
    this.viaStick.clear()
    if (fired.size === 0) return NONE
    const out: PadButton[] = []
    for (const b of fired) {
      const o = dirOf(b)
      if (out.includes(o)) continue
      out.push(o)
      if (b.endsWith('~') && !fired.has(o)) this.viaStick.add(o as Dir)
    }
    return out
  }

  /** Everything held now fires nothing until it is let go (a new context starts). */
  swallow(): void {
    for (const b of this.held) this.swallowed.add(b)
  }
}

/** Nothing fired (shared, frozen: a caller cannot fill it). */
const NONE: PadButton[] = Object.freeze([]) as unknown as PadButton[]

export type Rect = { left: number; top: number; width: number; height: number }

/**
 * The candidate to focus from `from` in `dir`: the nearest centre in that direction — inside the 45° cone first,
 * else anywhere in that half-plane — scored by distance plus twice the offset across the direction. Null when
 * nothing lies that way (the focus stays put). Without a start: down/right the first candidate, up/left the last.
 */
export function pickFocus<T>(from: Rect | null, dir: Dir, candidates: readonly { el: T; r: Rect }[]): T | null {
  if (!candidates.length) return null
  if (!from) return (dir === 'down' || dir === 'right' ? candidates[0] : candidates[candidates.length - 1])!.el
  const fx = from.left + from.width / 2
  const fy = from.top + from.height / 2
  let cone: { el: T; s: number } | null = null
  let half: { el: T; s: number } | null = null
  for (const c of candidates) {
    const dx = c.r.left + c.r.width / 2 - fx
    const dy = c.r.top + c.r.height / 2 - fy
    const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy
    // targets that face each other (their sides overlap) are in the way however far their centres are apart: a wide
    // field under a narrow button comes before a narrow one much further down
    const side = dir === 'left' || dir === 'right'
    const facing = side ? c.r.top < from.top + from.height && from.top < c.r.top + c.r.height : c.r.left < from.left + from.width && from.left < c.r.left + c.r.width
    const across = Math.abs(side ? dy : dx) * (facing ? 0.25 : 1)
    if (along <= 0) continue
    const s = Math.hypot(along, across) + across * 2
    if (across <= along) {
      if (!cone || s < cone.s) cone = { el: c.el, s }
    } else if (!half || s < half.s) half = { el: c.el, s }
  }
  return (cone ?? half)?.el ?? null
}

/**
 * Where ←/→ leads past the last option of a radio group: the best target that lies wholly beside the group (the start
 * menu's other column). Null when nothing is there — a group over the whole width —, then the choice wraps round.
 */
export function besideGroup<T>(from: Rect, group: readonly Rect[], dir: 'left' | 'right', candidates: readonly { el: T; r: Rect }[]): T | null {
  const left = Math.min(...group.map((r) => r.left))
  const right = Math.max(...group.map((r) => r.left + r.width))
  return pickFocus(from, dir, candidates.filter(({ r }) => (dir === 'left' ? r.left + r.width <= left : r.left >= right)))
}

/**
 * PlayStation glyphs for a Sony pad (vendor id 054c or its names), Xbox glyphs for everything else. A Microsoft pad
 * (vendor 045e or „Xbox“ in the name) is checked first: „Xbox Wireless Controller“ also contains „Wireless Controller“,
 * the name Chrome gives a DualShock 4.
 */
export function padVendor(id: string): PadVendor {
  if (/045e|xbox/i.test(id)) return 'xbox'
  return /054c/i.test(id) || /dualshock|dualsense|wireless controller|playstation/i.test(id) ? 'playstation' : 'xbox'
}

/** The left stick summed over the pads (clamped, dead zone applied by the caller's `dz`). */
export function leftStick(pads: readonly PadLike[], dz: (v: number | undefined) => number): { x: number; y: number } {
  let x = 0
  let y = 0
  for (const p of pads) {
    x += dz(p.axes[0])
    y += dz(p.axes[1])
  }
  return { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) }
}
