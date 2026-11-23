import type { PerspectiveCamera } from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import { placeCamera, type Pose } from '../render/camera.ts'
import { toThree } from '../render/coords.ts'
import { maskCss, pocketHoles, screenCircle, type Circle } from '../ui/pocket-mask.ts'

export interface PocketMaskDeps {
  el: HTMLElement
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  table: () => Table
  /** Debug `&nosbmask=1`: never mask (the e2e check's broken variant). */
  disabled: boolean
}

/**
 * Keeps the scoreboard's mask in line with the pockets under it. Per frame at rest it only compares the camera's
 * matrices (no layout read, no write). Layout is read and the style written when the camera has effectively stopped
 * (the pockets moved less than 1 px since the last frame), when the window was resized or the scoreboard was rebuilt;
 * `preview` writes it once for the pose a stroke is about to glide to.
 */
export function createPocketMask(d: PocketMaskDeps) {
  const sig = new Float64Array(18)
  let sized = ''
  let rect: DOMRect | null = null
  let circles: Circle[] = []
  let dirty = true
  let last = ''
  let holes: Circle[] = []
  const spareCam = d.camera.clone()
  new MutationObserver(() => (dirty = true)).observe(d.el, { childList: true, subtree: true, characterData: true })

  /** Every pocket on screen for `cam` (CSS px). */
  function project(cam: PerspectiveCamera): Circle[] {
    const t = d.table()
    if (!rect || sized !== `${innerWidth}x${innerHeight}`) {
      rect = d.canvas.getBoundingClientRect()
      sized = `${innerWidth}x${innerHeight}`
    }
    const r = rect
    const at = (x: number, y: number) => {
      const q = toThree({ x, y }, -t.R, t.R).project(cam)
      return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }
    }
    return t.pockets.map((p) => screenCircle(at, p.c, p.r))
  }

  function write(cs: Circle[]): void {
    let next: Circle[] = []
    if (!d.disabled && !d.el.hidden) {
      const b = d.el.getBoundingClientRect()
      if (b.width > 0 && b.height > 0) next = pocketHoles(b, cs)
    }
    dirty = false
    const css = maskCss(next)
    const key = css ? css.image : ''
    if (key === last) return
    last = key
    holes = next
    const s = d.el.style
    s.setProperty('mask-image', css?.image ?? '')
    s.setProperty('-webkit-mask-image', css?.image ?? '')
    s.setProperty('mask-composite', css?.composite ?? '')
    s.setProperty('-webkit-mask-composite', css ? 'source-in' : '')
  }

  return {
    /** Call at rest, once per frame (never while a stroke runs). */
    update(): void {
      const m = d.camera.matrixWorld.elements
      const p = d.camera.projectionMatrix.elements
      let moved = sized !== `${innerWidth}x${innerHeight}` || sig[16] !== p[0] || sig[17] !== p[5]
      for (let i = 0; i < 16 && !moved; i++) moved = sig[i] !== m[i]
      if (moved) {
        for (let i = 0; i < 16; i++) sig[i] = m[i]!
        sig[16] = p[0]!
        sig[17] = p[5]!
        const next = project(d.camera)
        const still = next.length === circles.length && next.every((c, i) => Math.hypot(c.x - circles[i]!.x, c.y - circles[i]!.y) < 1)
        circles = next
        dirty = true
        if (!still) return
      }
      if (dirty) write(circles)
    },
    /** The aim camera is about to glide to `goal` for a stroke: write the mask for it now, before the playback starts. */
    preview(goal: Pose): void {
      placeCamera(spareCam, goal, d.camera.aspect)
      write(project(spareCam))
      // the glide re-evaluates once the camera has stopped
      dirty = true
      sig[0] = Number.NaN
    },
    get holes(): readonly Circle[] {
      return holes
    },
  }
}
