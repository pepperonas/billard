import { isPinch } from './pointer.ts'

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

export function bindZoom(canvas: HTMLCanvasElement, d: { zoom(f: number): void; blocked(): boolean }, signal?: AbortSignal): void {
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
  let last: number | null = null
  let start: number | null = null
  let pinching = false
  const dist = () => {
    const [a, b] = [...pts.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'mouse') return
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pts.size === 2) {
        start = last = dist()
        pinching = false
      }
    },
    opt,
  )
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!pts.has(e.pointerId)) return
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pts.size !== 2 || last === null || start === null) return
      const now = dist()
      // only a real pinch (the same threshold the table input uses), not the jitter of a two-finger turn
      if (!pinching && isPinch(start, now)) pinching = true
      if (pinching && !d.blocked()) d.zoom(pinchFactor(last, now))
      last = now
    },
    opt,
  )
  const end = (e: PointerEvent) => {
    pts.delete(e.pointerId)
    if (pts.size < 2) last = start = null
  }
  window.addEventListener('pointerup', end, opt)
  window.addEventListener('pointercancel', end, opt)
}
