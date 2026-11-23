/**
 * The scoreboard turns see-through where it covers a pocket: one soft round window per pocket under it (a CSS mask).
 * Pure helpers; the projection and the writing live in `app/pocket-mask.ts`.
 */
export interface Rect {
  left: number
  top: number
  width: number
  height: number
}
export interface Circle {
  x: number
  y: number
  r: number
}

/** The window is this much wider than the pocket on screen. */
export const HOLE_SCALE = 1.6
/** The fully see-through core of a window, as a share of its radius; out to the radius it fades back to opaque. */
export const HOLE_CORE = 0.7

/**
 * A pocket on screen: its centre and the largest distance from it to four rim points (±x, ±y on the cloth). One
 * direction alone is not enough: where the view looks along an axis that axis collapses to nothing.
 */
export function screenCircle(project: (x: number, y: number) => { x: number; y: number }, c: { x: number; y: number }, r: number): Circle {
  const m = project(c.x, c.y)
  let best = 0
  for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]] as const) {
    const e = project(c.x + dx, c.y + dy)
    best = Math.max(best, Math.hypot(e.x - m.x, e.y - m.y))
  }
  return { x: m.x, y: m.y, r: best }
}

/**
 * The pockets (circles in CSS px) whose circle intersects `box`, as windows in box-local px with radius
 * `HOLE_SCALE` × the pocket's.
 */
export function pocketHoles(box: Rect, pockets: readonly Circle[]): Circle[] {
  const out: Circle[] = []
  for (const p of pockets) {
    const dx = p.x - Math.min(Math.max(p.x, box.left), box.left + box.width)
    const dy = p.y - Math.min(Math.max(p.y, box.top), box.top + box.height)
    if (dx * dx + dy * dy >= p.r * p.r) continue
    out.push({ x: p.x - box.left, y: p.y - box.top, r: p.r * HOLE_SCALE })
  }
  return out
}

/** The mask for `holes`: one radial gradient per window, intersected; null (no mask at all) without windows. */
export function maskCss(holes: readonly Circle[]): { image: string; composite: string } | null {
  if (holes.length === 0) return null
  const px = (n: number) => `${Math.round(n * 10) / 10}px`
  const image = holes.map((h) => `radial-gradient(circle at ${px(h.x)} ${px(h.y)}, transparent ${px(h.r * HOLE_CORE)}, black ${px(h.r)})`).join(', ')
  return { image, composite: 'intersect' }
}
