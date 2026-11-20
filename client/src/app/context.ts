/** Milliseconds without a restored context before the page asks for a reload. */
export const LOST_MESSAGE_AFTER = 4000

export interface ContextHandlers {
  /** The context is gone (GPU reset, driver update, too many contexts): free what is on the GPU, rebuild the CPU side. */
  lost(): void
  /** It is back: reload what lives only on the GPU (environment, composer). */
  restored(): void
  /** Not back after `LOST_MESSAGE_AFTER`: the page asks for a reload. */
  giveUp(): void
}

/**
 * Watches the canvas for a lost WebGL context. `lost` is true from the loss until the restore handler has run (no
 * drawing, no input meanwhile).
 */
export function watchContext(canvas: HTMLCanvasElement, h: ContextHandlers): { readonly lost: boolean } {
  const state = { lost: false }
  let timer: ReturnType<typeof setTimeout> | undefined
  canvas.addEventListener('webglcontextlost', (e) => {
    // without preventDefault the browser never restores the context
    e.preventDefault()
    state.lost = true
    // most losses come back within a second or two; one that does not needs a reload, and the page says so
    timer = setTimeout(() => h.giveUp(), LOST_MESSAGE_AFTER)
    // free while the context is gone (the GL calls are silent no-ops then)
    h.lost()
  })
  canvas.addEventListener('webglcontextrestored', () => {
    clearTimeout(timer)
    // three.js has reset its own GL state by now (its listener came first)
    h.restored()
    state.lost = false
  })
  return state
}
