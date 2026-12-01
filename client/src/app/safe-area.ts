import type { Safe } from '../render/camera.ts'

/** A HUD element's box on screen (CSS px). */
export type Rect = { left: number; top: number; right: number; bottom: number }

/** At most this share of the image per side goes to the HUD (the table keeps the rest). */
export const SAFE_MAX = { top: 0.32, bottom: 0.25, left: 0.25, right: 0.25 }

/**
 * The HUD's share of the picture per side (pure). An element in the upper half covers the top band down to its
 * bottom edge. One in the lower half covers whichever costs the table less: the band below its top edge, or the band
 * beside it from the screen edge it is nearer to (the desktop spin panel in the bottom right corner takes a strip at the
 * right, not a band across the whole width). The result is rounded to 0.5 % so a pixel of jitter changes nothing.
 */
export function safeFrom(rects: readonly Rect[], w: number, h: number): Safe {
  const s = { top: 0, bottom: 0, left: 0, right: 0 }
  if (!(w > 0 && h > 0)) return s
  for (const r of rects) {
    if (!(r.right > r.left && r.bottom > r.top)) continue
    if ((r.top + r.bottom) / 2 < h / 2) {
      s.top = Math.max(s.top, r.bottom / h)
      continue
    }
    const below = (h - r.top) / h
    const nearLeft = (r.left + r.right) / 2 < w / 2
    const side = nearLeft ? r.right / w : (w - r.left) / w
    // an element spanning the middle (a centred pill) can only be a bottom band
    const spansMiddle = r.left < w / 2 && r.right > w / 2
    if (!spansMiddle && side < below) {
      if (nearLeft) s.left = Math.max(s.left, side)
      else s.right = Math.max(s.right, side)
    } else s.bottom = Math.max(s.bottom, below)
  }
  const q = (x: number) => Math.round(x * 200) / 200
  return { top: q(Math.min(SAFE_MAX.top, s.top)), bottom: q(Math.min(SAFE_MAX.bottom, s.bottom)), left: q(Math.min(SAFE_MAX.left, s.left)), right: q(Math.min(SAFE_MAX.right, s.right)) }
}
