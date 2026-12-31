import type { Scene, WebGLRenderer } from 'three'
import { loadEnvironment } from '../render/lighting.ts'
import { forgetProps } from '../render/props.ts'
import { forgetAllTextures } from '../render/textures.ts'
import type { Post } from '../render/post.ts'
import type { AutoQuality, Quality } from '../render/quality.ts'
import type { Sharpness } from '../render/sharpness.ts'
import { watchContext } from './context.ts'
import type { Stage } from './stage.ts'
import type { TableScene } from './table-scene.ts'

/** Frames not counted by automatic quality after a level change (the new level's shaders compile on its first frames). */
const SETTLE = 30

/**
 * The life of the stages on the GPU: the environment map (freed on pagehide, reloaded from the back/forward cache),
 * quality level swaps (the new stage built beside the old, carried over, swapped in) and a lost WebGL context (stage
 * rebuilt CPU-side, reloaded on restore). `tick(raw)` once per drawn frame: swaps when ready, feeds automatic quality.
 */
export function createStageLife(o: {
  canvas: HTMLCanvasElement
  renderer: WebGLRenderer
  scene: Scene
  post: Post
  auto: AutoQuality
  /** Phones: the drawing resolution above the level's own (null elsewhere). */
  sharpness: Sharpness | null
  /** Nothing moves and nothing is held: a change of resolution may cost a frame. */
  calm: () => boolean
  ts: () => TableScene
  /** The balls' current picture (a rebuilt stage shows it at once). */
  refresh: (s: Stage) => void
  configure: (q: Quality) => void
  resize: () => void
  swapped: () => void
  hideAgain: () => void
  restored: () => void
  giveUp: () => void
}) {
  let settle = SETTLE
  let disposeEnvironment = loadEnvironment(o.renderer, o.scene)
  window.addEventListener('pagehide', () => disposeEnvironment())
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && !context.lost) disposeEnvironment = loadEnvironment(o.renderer, o.scene)
  })
  const swapIn = (next: Stage, old: Stage) => {
    next.balls.carry(old.balls)
    old.root.removeFromParent()
    o.scene.add(next.root)
  }
  const context = watchContext(o.canvas, {
    lost() {
      // the GL calls are no-ops now: free what lived on the GPU, build the stage anew on the CPU side
      disposeEnvironment()
      forgetAllTextures()
      forgetProps()
      o.post.dispose()
      const old = o.ts().levels.current
      swapIn(o.ts().levels.reset(), old)
      o.refresh(o.ts().levels.current)
      o.hideAgain()
    },
    restored() {
      o.restored()
      disposeEnvironment = loadEnvironment(o.renderer, o.scene)
      o.configure(o.ts().levels.level)
      o.resize()
      settle = SETTLE
    },
    giveUp: o.giveUp,
  })
  return {
    get lost(): boolean {
      return context.lost
    },
    tick(raw: number): void {
      const ts = o.ts()
      const prev = ts.levels.current
      // `tick` makes the new stage current before calling back; the old one is still in the scene
      ts.levels.tick((next, q) => {
        swapIn(next, prev)
        o.configure(q)
        o.resize()
        o.swapped()
        settle = SETTLE
      })
      if (settle > 0) settle--
      else if (!ts.levels.pending) {
        const sharp = o.sharpness
        if (sharp && o.auto.automatic && o.auto.level === o.auto.max) {
          if (sharp.frame(raw, o.calm())) o.resize()
          // finer than the level asks for: that goes first, before the level itself is lowered
          if (sharp.raised) return
        } else if (sharp?.raised) {
          sharp.reset()
          o.resize()
        }
        if (o.auto.frame(raw)) ts.levels.request(o.auto.level)
      }
    },
  }
}
