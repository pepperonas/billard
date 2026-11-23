import { t, tf, type Key } from '../i18n.ts'
import { ballIcon, ballName } from './hud.ts'

/**
 * The rules' questions on the table, as real controls:
 * - the prompt line (what the table waits for: placing the cue ball, a call, a nomination);
 * - call hotspots: one round button per pocket over the pocket on screen (≥ 44 px, numbered 1–6 like the keys),
 *   the called one filled;
 * - the nomination bar: the colours the rules accept, the chosen one marked.
 * Everything is fed each frame from the session; DOM changes only when something changed, and showing / hiding
 * goes through `visibility` (class `off`), never `display` / `[hidden]`: a layout change while the table renders
 * cost a 70–110 ms frame (fix report of task 5).
 */
export type CallSpot = { n: number; pocket: number; x: number; y: number }
export interface TableUiState {
  prompt: string | null
  /** Pocket hotspots on screen (CSS px) while a call is due, else null. */
  call: { spots: CallSpot[]; chosen: number | null } | null
  /** The nomination bar while one is due, else null. */
  nominate: { ids: number[]; chosen: number | null; free: boolean } | null
  /** The prompt sits at the bottom (while calling: the far pockets' hotspots are where it would be). */
  bottom?: boolean
}

export function createTableUi(root: { prompt: HTMLElement; spots: HTMLElement }, actions: { call(pocket: number): void; nominate(id: number): void }) {
  let lastPrompt = ''
  let lastCall = ''
  let lastNom = ''
  const spotEls = new Map<number, HTMLButtonElement>()
  const promptText = document.createElement('p')
  promptText.className = 'prompt-text'
  const bar = document.createElement('div')
  bar.className = 'nominate'
  bar.setAttribute('role', 'group')
  root.prompt.append(promptText, bar)
  root.prompt.hidden = false
  root.spots.hidden = false
  const show = (el: HTMLElement, on: boolean) => {
    if (el.classList.contains('off') === on) el.classList.toggle('off', !on)
  }
  show(root.prompt, false)
  show(root.spots, false)

  function renderCall(c: TableUiState['call']): void {
    const key = c ? `${c.chosen}|${c.spots.map((s) => s.pocket).join(',')}` : ''
    if (key !== lastCall) {
      lastCall = key
      root.spots.replaceChildren()
      spotEls.clear()
      show(root.spots, !!c)
      for (const s of c?.spots ?? []) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = `pocket-spot${c!.chosen === s.pocket ? ' chosen' : ''}`
        b.textContent = String(s.n)
        b.setAttribute('aria-label', tf('call.pocket', { n: s.n }))
        b.setAttribute('aria-pressed', String(c!.chosen === s.pocket))
        b.addEventListener('click', () => actions.call(s.pocket))
        root.spots.append(b)
        spotEls.set(s.pocket, b)
      }
    }
    // positions every frame (the camera moves); transforms only, no layout
    for (const s of c?.spots ?? []) {
      const b = spotEls.get(s.pocket)
      if (b) b.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -50%)`
    }
  }

  function renderNominate(n: TableUiState['nominate']): void {
    const key = n ? `${n.free}|${n.chosen}|${n.ids.join(',')}` : ''
    if (key === lastNom) return
    lastNom = key
    bar.replaceChildren()
    bar.classList.toggle('gone', !n)
    if (!n) return
    bar.setAttribute('aria-label', t(n.free ? 'nominate.free' : 'nominate.prompt'))
    for (const id of n.ids) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `nom${n.chosen === id ? ' chosen' : ''}`
      b.dataset.ball = String(id)
      b.append(ballIcon('snooker', id))
      const name = document.createElement('span')
      name.textContent = ballName(id)
      b.append(name)
      b.setAttribute('aria-pressed', String(n.chosen === id))
      b.setAttribute('aria-label', tf('nominate.ball', { ball: ballName(id) }))
      // a pointer click leaves no focus on the colour (the pad's A would otherwise nominate instead of pulling)
      b.addEventListener('click', (e) => {
        actions.nominate(id)
        if (e.detail > 0) b.blur()
      })
      bar.append(b)
    }
  }

  return {
    render(s: TableUiState | null): void {
      const p = s?.prompt ?? ''
      if (p !== lastPrompt) {
        lastPrompt = p
        promptText.textContent = p
        promptText.classList.toggle('gone', !p)
      }
      renderCall(s?.call ?? null)
      renderNominate(s?.nominate ?? null)
      show(root.prompt, !!p || !!s?.nominate)
      const bottom = !!s?.bottom
      if (root.prompt.classList.contains('at-bottom') !== bottom) root.prompt.classList.toggle('at-bottom', bottom)
    },
    /** After a language change: everything is written anew. */
    refresh(): void {
      lastPrompt = lastCall = lastNom = '\u0000'
    },
  }
}

/**
 * The prompt line for the current phase (null: nothing to say). That a placed cue ball can still be moved is not said
 * here: a big box on every ball in hand was in the way on a phone; it is a compact pill instead (`#repick-hint`, hud.ts).
 */
export function promptFor(o: { phase: string; zone: 'kitchen' | 'd' | 'anywhere' | null; call: number | null; nomination: number | null; nominate: boolean; free: boolean; coarse: boolean; callOrder: number[] }): string | null {
  if (o.phase === 'place') {
    const k: Key = o.zone === 'kitchen' ? 'place.kitchen' : o.zone === 'd' ? 'place.d' : 'place.anywhere'
    return o.coarse ? t(k) : `${t(k)} ${t('place.keys')}`
  }
  if (o.phase === 'call') return t('call.prompt')
  if (o.call !== null) return tf('call.chosen', { n: o.callOrder.indexOf(o.call) + 1 })
  if (o.nominate) {
    if (o.nomination !== null) return tf('nominate.chosen', { ball: ballName(o.nomination) })
    return `${t(o.free ? 'nominate.free' : 'nominate.prompt')}. ${t('nominate.help')}`
  }
  return null
}
