import { Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three'
import { onLang, t } from '../i18n.ts'
import { placeCamera } from '../render/camera.ts'
import { PintFilm } from '../render/pint-film.ts'
import type { PintView } from '../render/pint.ts'
import type { CueRod, PintEvent } from '../render/pint-world.ts'

/**
 * The tavern's pint in the game: it takes the cue's pushes, and when the glass goes over the picture is the film's
 * (render/pint-film.ts) until what is left of it lies there. Meanwhile the game stands still, its controls are out of
 * sight and every key, tap or button only ends the film.
 */
export interface PintSceneDeps {
  camera: PerspectiveCamera
  renderer: WebGLRenderer
  /** The glass on the table shown now, if there is one. */
  pint: () => PintView | undefined
  /** No film now (reduced motion, a dialog open, no time left on the clock, a fixed view). */
  skipFilm: () => boolean
  /** Something happened to the glass; `slow` = how slowly time runs (1: as ever). */
  heard: (e: PintEvent, slow: number) => void
  /** The film begins (whatever is being dragged is let go) or is over. */
  began: () => void
  ended: () => void
  focus: (distance: number) => void
}

export function createPintScene(d: PintSceneDeps) {
  const bars = document.getElementById('film')!
  const hint = bars.querySelector<HTMLElement>('.film-skip')!
  const say = () => { hint.textContent = t('film.skip') }
  say()
  onLang(say)
  let film: PintFilm | null = null
  /** The glass whose fall was shown already (`served` counts the fresh ones). */
  let shownFor: PintView['world'] | null = null
  let shownServed = -1
  let swallow = 0
  let normal = 1

  function end(): void {
    if (!film) return
    film = null
    d.renderer.toneMappingExposure = normal
    document.body.classList.remove('filming')
    d.ended()
  }
  const skip = (e: Event) => {
    const on = film !== null
    if (!on && !(e.type === 'click' && performance.now() < swallow)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    // a tap that ended the film must not also press what lies under it
    if (e.type === 'pointerdown') swallow = performance.now() + 800
    else if (e.type === 'click') swallow = 0
    if (on) end()
  }
  const key = (e: KeyboardEvent) => {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
    // (a key still held from before is no wish to skip)
    if (film && e.repeat) {
      e.preventDefault()
      e.stopImmediatePropagation()
    } else skip(e)
  }
  window.addEventListener('keydown', key, true)
  window.addEventListener('pointerdown', skip, true)
  window.addEventListener('click', skip, true)

  return {
    get on(): boolean {
      return film !== null
    },
    get shot(): string | null {
      return film?.shot ?? null
    },
    skip: end,
    /** One frame: the glass moves on, pushed by `cue`; with a film running the camera is the film's. */
    frame(dt: number, cue: CueRod | null, rail: { y: number; out: number }): void {
      const pint = d.pint()
      if (!pint) return end()
      const w = pint.world
      if (film && (shownFor !== w || shownServed !== w.served)) end()
      const own = film ? film.pace(dt) : dt
      w.update(own, cue, film !== null)
      const slow = film && dt > 0 ? own / dt : 1
      pint.update(own, slow)
      for (const e of w.takeEvents()) d.heard(e, slow)
      if (!film && w.falling && (shownFor !== w || shownServed !== w.served)) {
        shownFor = w
        shownServed = w.served
        if (!d.skipFilm()) {
          film = new PintFilm(w, rail)
          film.start()
          normal = d.renderer.toneMappingExposure
          document.body.classList.add('filming')
          d.began()
        }
      }
      if (!film) return
      const v = film.frame(dt, own, d.camera.aspect)
      if (!v) return end()
      d.renderer.toneMappingExposure = normal * v.light
      placeCamera(d.camera, { pos: v.pos, look: v.look, up: UP, fov: v.fov }, d.camera.aspect)
      d.focus(v.pos.distanceTo(v.look))
    },
  }
}
const UP = new Vector3(0, 1, 0)
