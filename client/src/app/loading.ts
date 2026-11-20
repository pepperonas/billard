import { t, type Key } from '../i18n.ts'

/** The loading element: its text while the table is built, an error the page cannot recover from by itself, gone once it runs. */
export function loadingScreen(el: HTMLElement) {
  el.textContent = t('loading')
  let shown = false
  return {
    /** A message the page cannot recover from by itself (no WebGL, the graphics context gone): in place of the loading text. */
    fail(key: Key): void {
      el.textContent = t(key)
      el.classList.remove('done')
      el.classList.add('error')
      el.hidden = false
    },
    /** The context came back after the reload message: the message goes again. */
    clearError(): void {
      if (!el.classList.contains('error')) return
      el.classList.remove('error')
      el.textContent = t('loading')
      el.hidden = true
    },
    /** After the first rendered frame: fade out, then leave the page (and the accessibility tree) for good. */
    firstFrame(): void {
      if (shown) return
      shown = true
      el.classList.add('done')
      setTimeout(() => {
        if (!el.classList.contains('error')) el.hidden = true
      }, 400)
    },
  }
}
