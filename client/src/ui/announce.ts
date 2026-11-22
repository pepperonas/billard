/**
 * What the screen reader hears and what the banner shows. `say` puts a text into the polite live region (the same
 * text twice in a row is announced twice: the region is cleared first and filled a frame later). The banner shows a
 * foul or rule note for 2.5 s (BANNER_MS) in the middle of the picture and says it too.
 */
export const BANNER_MS = 2500

export function createAnnouncer(live: HTMLElement): { say(text: string): void; last(): string } {
  let lastText = ''
  let pending: string[] = []
  let timer = 0
  return {
    // texts said within the same moment (a foul and the next player) are announced together, in order
    say(text) {
      if (!pending.includes(text)) pending.push(text)
      live.textContent = ''
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        lastText = pending.join(' ')
        live.textContent = lastText
        pending = []
      }, 60)
    },
    last: () => lastText,
  }
}

export function createBanner(el: HTMLElement, say: (text: string) => void): { show(text: string, kind?: 'foul' | 'note'): void; hide(): void } {
  let timer = 0
  // shown with `visibility` (class `show`), never `display`: no layout change while the table renders
  el.hidden = false
  const hide = () => {
    clearTimeout(timer)
    el.classList.remove('show')
  }
  return {
    show(text, kind = 'note') {
      el.textContent = text
      el.dataset.kind = kind
      // restart the entrance animation
      el.classList.remove('show')
      void el.offsetWidth
      el.classList.add('show')
      say(text)
      clearTimeout(timer)
      timer = window.setTimeout(hide, BANNER_MS)
    },
    hide,
  }
}
