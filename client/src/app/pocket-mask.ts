import type { PerspectiveCamera } from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import { toThree } from '../render/coords.ts'
import { maskCss, pocketHoles, type Circle } from '../ui/pocket-mask.ts'

export interface PocketMaskDeps {
  el: HTMLElement
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  table: () => Table
  /** Debug `&nosbmask=1`: never mask (the e2e check's broken variant). */
  disabled: boolean
}

/** Every pocket as a circle on screen (CSS px): its centre on the cloth and the rim point `r` along the table's x axis. */
function pocketsOnScreen(d: PocketMaskDeps): Circle[] {
  const t = d.table()
  const r = d.canvas.getBoundingClientRect()
  const at = (x: number, y: number) => {
    const q = toThree({ x, y }, 0, t.R).project(d.camera)
    return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }
  }
  return t.pockets.map((p) => {
    const c = at(p.c.x, p.c.y)
    const e = at(p.c.x + p.r, p.c.y)
    return { x: c.x, y: c.y, r: Math.hypot(e.x - c.x, e.y - c.y) }
  })
}

/**
 * Keeps the scoreboard's mask in line with the pockets under it. `update()` reads layout and the camera but writes the
 * page only when the windows changed — call it at rest (never while a stroke runs: DOM rule) with the camera settled.
 */
export function createPocketMask(d: PocketMaskDeps) {
  let last = ''
  let holes: Circle[] = []
  return {
    update(): void {
      let next: Circle[] = []
      if (!d.disabled && !d.el.hidden) {
        const b = d.el.getBoundingClientRect()
        if (b.width > 0 && b.height > 0) next = pocketHoles(b, pocketsOnScreen(d))
      }
      const css = maskCss(next)
      const key = css ? css.image : ''
      if (key === last) return
      last = key
      holes = next
      const s = d.el.style
      const v = css ? { image: css.image, composite: css.composite } : { image: '', composite: '' }
      s.setProperty('mask-image', v.image)
      s.setProperty('-webkit-mask-image', v.image)
      s.setProperty('mask-composite', v.composite)
      s.setProperty('-webkit-mask-composite', v.composite === 'intersect' ? 'source-in' : '')
    },
    /** Rebuilding the scoreboard keeps the element, so the mask survives; resize / view changes just call `update`. */
    get holes(): readonly Circle[] {
      return holes
    },
  }
}
