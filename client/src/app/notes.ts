import { t } from '../i18n.ts'

export type NoteKind = 'workerFallback' | 'aiFallback' | 'cueBlocked' | 'placeInvalid' | 'moveInvalid' | 'stealthOn' | 'stealthNoRumble'

/**
 * A short note to the player (`#note`), hidden again after `ms`. Shown and hidden with `visibility` (class `off`),
 * never `display`: no layout change while the table renders (task-5 fix report).
 */
export function noteBar(el: HTMLElement): (k: NoteKind, ms?: number) => void {
  let timer = 0
  el.hidden = false
  el.classList.add('off')
  return (k, ms = 8000) => {
    el.textContent = t(k === 'placeInvalid' ? 'place.invalid' : k === 'moveInvalid' ? 'move.invalid' : `note.${k}`)
    el.classList.remove('off')
    clearTimeout(timer)
    timer = window.setTimeout(() => el.classList.add('off'), ms)
  }
}
