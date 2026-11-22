import type { Vec2 } from '../../../shared/sim/index.ts'
import { segmentDistance } from '../render/picking.ts'
import { pullOf } from './aim.ts'

/**
 * Mouse and touch on the table. A press on the cue ball (within twice its radius on screen, at least a 44 px target)
 * or on the cue starts a pull-back: the movement along the cue's backward axis (on screen) pulls the cue, the
 * release strikes (input/aim.ts `PullGesture`). A press anywhere else turns the aim: in the aim camera by the
 * sideways drag, in the overview cameras round the cue ball on the cloth. Shift (or a two-finger drag) turns finely
 * (1/10). Two fingers that move apart or together are a pinch: reserved for zoom, not consumed here.
 */

/** Half the smallest touch target (CSS px). */
export const MIN_TARGET_PX = 22
/** Aim-camera turn per pixel of sideways drag (rad). */
export const TURN_PER_PX = 0.0025
/** Two fingers whose distance changes by more than this fraction (or 24 px) are a pinch. */
export const PINCH_FRACTION = 0.12

export function grabsBall(pxDist: number, ballRadiusPx: number): boolean {
  return pxDist <= Math.max(MIN_TARGET_PX, 2 * ballRadiusPx)
}

export function isPinch(d0: number, d1: number): boolean {
  const ch = Math.abs(d1 - d0)
  return ch > 24 || ch > PINCH_FRACTION * d0
}

/** The angle (rad, counter-clockwise) from (p0 − c) to (p1 − c) on the cloth. */
export function angleAround(c: Vec2, p0: Vec2, p1: Vec2): number {
  const a0 = Math.atan2(p0.y - c.y, p0.x - c.x)
  const a1 = Math.atan2(p1.y - c.y, p1.x - c.x)
  let d = a1 - a0
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return d
}

type Px = { x: number; y: number }

export interface PointerDeps {
  canvas: HTMLCanvasElement
  /** Aiming is possible now (aim phase, no stroke on its way, graphics there). */
  canAim(): boolean
  /** The aim camera is on (sideways drag turns). */
  aimCam(): boolean
  cueBall(): { x: number; y: number; r: number }
  /** The resting cue on screen (tip, butt, radius px) or null. */
  cueOnScreen(): { a: Px; b: Px; r: number } | null
  /** The backward cue axis on screen (unit) and pixels per metre of pull along it. */
  pullAxis(): { back: Px; pxPerM: number }
  cloth(e: { clientX: number; clientY: number }): Vec2 | null
  cueSim(): Vec2
  /** The keyboard / gamepad is drawing the cue: presses are ignored. */
  keysBusy(): boolean
  turn(angle: number, fine: boolean): void
  /** A pull starts; `pxPerM` sets its tap guard (10 px on screen). */
  beginPull(pxPerM: number): void
  pull(metres: number): void
  release(): void
  cancel(): void
}

type Drag =
  | { kind: 'pull'; id: number; start: Px; back: Px; pxPerM: number }
  | { kind: 'turn'; id: number; last: Px; lastCloth: Vec2 | null }
  | { kind: 'two'; ids: [number, number]; d0: number; mid: Px; lastCloth: Vec2 | null; pinch: boolean }

export function bindPointer(d: PointerDeps): { active(): boolean } {
  const { canvas } = d
  const pts = new Map<number, Px>()
  let drag: Drag | null = null

  const midOf = (a: Px, b: Px): Px => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  /** One turn step from screen point `from` to `to` (aim camera: sideways pixels; else round the cue ball on the cloth). */
  function turnStep(from: Px, to: Px, lastCloth: Vec2 | null, fine: boolean): Vec2 | null {
    if (d.aimCam()) {
      d.turn(-(to.x - from.x) * TURN_PER_PX, fine)
      return null
    }
    const c = d.cloth({ clientX: to.x, clientY: to.y })
    if (c && lastCloth) d.turn(angleAround(d.cueSim(), lastCloth, c), fine)
    return c ?? lastCloth
  }

  canvas.addEventListener('pointerdown', (e) => {
    const p = { x: e.clientX, y: e.clientY }
    // only accepted pointers are tracked: not while aiming is off, the keys draw the cue, or a non-primary button
    if (!d.canAim() || d.keysBusy()) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (drag && !(drag.kind === 'turn' && pts.size === 1)) return // a third finger, or a finger during a pull
    pts.set(e.pointerId, p)
    canvas.setPointerCapture?.(e.pointerId)
    e.preventDefault()
    if (drag?.kind === 'turn') {
      // a second finger: a two-finger gesture (fine turn, or a pinch left to the zoom)
      const ids = [...pts.keys()] as [number, number]
      const [a, b] = [pts.get(ids[0])!, pts.get(ids[1])!]
      const mid = midOf(a, b)
      drag = { kind: 'two', ids, d0: Math.hypot(a.x - b.x, a.y - b.y), mid, lastCloth: d.cloth({ clientX: mid.x, clientY: mid.y }), pinch: false }
      return
    }
    const c = d.cueBall()
    const cue = d.cueOnScreen()
    const onCue = cue && segmentDistance(p, cue.a, cue.b) <= Math.max(MIN_TARGET_PX, cue.r)
    if (grabsBall(Math.hypot(p.x - c.x, p.y - c.y), c.r) || onCue) {
      const ax = d.pullAxis()
      drag = { kind: 'pull', id: e.pointerId, start: p, back: ax.back, pxPerM: ax.pxPerM }
      d.beginPull(ax.pxPerM)
    } else drag = { kind: 'turn', id: e.pointerId, last: p, lastCloth: d.cloth(e) }
  })

  // on the window: a capture lost on the way must not leave a drag hanging
  window.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return
    const p = { x: e.clientX, y: e.clientY }
    pts.set(e.pointerId, p)
    if (!drag) return
    if (!d.canAim()) {
      if (drag.kind === 'pull') d.cancel()
      drag = null
      return
    }
    if (drag.kind === 'pull' && e.pointerId === drag.id) {
      d.pull(pullOf({ x: p.x - drag.start.x, y: p.y - drag.start.y }, drag.back, drag.pxPerM))
    } else if (drag.kind === 'turn' && e.pointerId === drag.id) {
      drag.lastCloth = turnStep(drag.last, p, drag.lastCloth, e.shiftKey)
      drag.last = p
    } else if (drag.kind === 'two' && drag.ids.includes(e.pointerId)) {
      const a = pts.get(drag.ids[0])
      const b = pts.get(drag.ids[1])
      if (!a || !b) return
      if (!drag.pinch && isPinch(drag.d0, Math.hypot(a.x - b.x, a.y - b.y))) drag.pinch = true
      if (drag.pinch) return // a pinch: the zoom's (not consumed)
      const mid = midOf(a, b)
      drag.lastCloth = turnStep(drag.mid, mid, drag.lastCloth, true)
      drag.mid = mid
    }
  })

  const end = (e: PointerEvent, cancelled: boolean) => {
    pts.delete(e.pointerId)
    if (!drag) return
    if (drag.kind === 'pull' && e.pointerId === drag.id) {
      drag = null
      if (cancelled || !d.canAim()) d.cancel()
      else d.release()
    } else if (drag.kind === 'turn' && e.pointerId === drag.id) drag = null
    else if (drag.kind === 'two' && drag.ids.includes(e.pointerId)) drag = null
  }
  window.addEventListener('pointerup', (e) => end(e, false))
  window.addEventListener('pointercancel', (e) => end(e, true))
  return { active: () => drag !== null }
}
