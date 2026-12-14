import { bothMoved, isPinch } from './pointer.ts'

/**
 * Zoom by the mouse wheel (a trackpad pinch arrives as a wheel with Ctrl) and by a two-finger pinch on the table. It
 * runs beside the table's pointer input (input/pointer.ts leaves a pinch alone: it never turns or strikes) and in every
 * phase, also while a stroke plays. `zoom(f)` gets a factor on the camera's distance (< 1: closer).
 */

/** Wheel: the distance changes by e^(k·Δ) per event, Δ in pixels (lines × 16, pages × 400), at most ×/÷ 1.25. */
const WHEEL_K = 0.0015
export function wheelFactor(deltaY: number, deltaMode: number, ctrl = false): number {
  const px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1) * (ctrl ? 4 : 1)
  if (!Number.isFinite(px)) return 1
  return Math.min(1.25, Math.max(0.8, Math.exp(px * WHEEL_K)))
}

/** Two fingers from distance `d0` to `d1` apart: fingers spreading bring the camera closer (factor d0 / d1). */
export function pinchFactor(d0: number, d1: number): number {
  return d0 > 0 && d1 > 0 ? d0 / d1 : 1
}

/** Max duration (ms) and pointer drift (px) for a two-finger quick tap that resets zoom to 1. */
export const TWO_TAP_MS = 280
export const TWO_TAP_SLOP = 14

export function bindZoom(canvas: HTMLCanvasElement, d: { zoom(f: number): void; reset?(): void; blocked(): boolean }, signal?: AbortSignal): void {
  const opt = { signal }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      if (!d.blocked()) d.zoom(wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey))
    },
    { signal, passive: false },
  )
  const pts = new Map<number, { x: number; y: number }>()
  const downAt = new Map<number, { x: number; y: number }>()
  let last: number | null = null
  let start: number | null = null
  let pinching = false
  /** The second finger landed while blocked (a pull held): no pinch from these two fingers until one lifts. */
  let spoiled = false
  let twoTapStart: number | null = null
  let twoTapMoved = false
  const dist = () => {
    const [a, b] = [...pts.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'mouse') return
      const pt = { x: e.clientX, y: e.clientY }
      pts.set(e.pointerId, pt)
      downAt.set(e.pointerId, pt)
      if (pts.size === 2) {
        // both fingers count their movement from here: a finger that turned before and rests now is resting
        for (const [id, q] of pts) downAt.set(id, q)
        start = last = dist()
        pinching = false
        spoiled = d.blocked()
        twoTapStart = performance.now()
        twoTapMoved = false
      } else if (pts.size > 2) {
        twoTapStart = null
      }
    },
    opt,
  )
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!pts.has(e.pointerId)) return
      const pt = { x: e.clientX, y: e.clientY }
      pts.set(e.pointerId, pt)
      const origin = downAt.get(e.pointerId)
      if (origin && Math.hypot(pt.x - origin.x, pt.y - origin.y) > TWO_TAP_SLOP) twoTapMoved = true
      if (pts.size !== 2 || last === null || start === null) return
      const now = dist()
      // only a real pinch (the same rule the table input uses): both fingers moved and their distance changed. A finger
      // resting while the other pulls or turns (fine) is no pinch, however far the other one goes.
      if (!pinching && !spoiled && isPinch(start, now)) {
        const moved = [...pts.entries()].map(([id, q]) => {
          const o = downAt.get(id)
          return o ? Math.hypot(q.x - o.x, q.y - o.y) : 0
        })
        if (bothMoved(moved[0] ?? 0, moved[1] ?? 0)) pinching = true
      }
      if (pinching && !d.blocked()) {
        const f = Math.min(1.35, Math.max(0.74, pinchFactor(last, now)))
        d.zoom(f)
      }
      last = now
    },
    opt,
  )
  const end = (e: PointerEvent, cancelled: boolean) => {
    pts.delete(e.pointerId)
    downAt.delete(e.pointerId)
    if (cancelled) twoTapStart = null
    if (pts.size < 2) last = start = null
    if (pts.size === 0 && twoTapStart !== null) {
      const elapsed = performance.now() - twoTapStart
      if (!cancelled && !pinching && !twoTapMoved && elapsed <= TWO_TAP_MS && !d.blocked()) d.reset?.()
      twoTapStart = null
      twoTapMoved = false
    }
  }
  window.addEventListener('pointerup', (e) => end(e, false), opt)
  window.addEventListener('pointercancel', (e) => end(e, true), opt)
}
