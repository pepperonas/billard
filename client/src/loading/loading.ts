import { say, type Lang, type Text } from './texts.ts'
import type { ChalkAsk } from './chalk-worker.ts'
import type { PainterOptions } from './chalk-painter.ts'

/**
 * The loading screen: a break drawn with chalk (chalk-painter.ts) and, below it, a plain bar with the
 * step and the percentage. It starts with the page's first small script (boot.ts), long before the game itself has arrived, and
 * goes when the game's first complete picture is on the canvas. The picture is drawn in a worker and the bar is moved
 * by the browser's compositor, so both keep moving while the page builds the room.
 */

/** Shares of the way: the code is here / the files are here / the shaders are built. The rest is the last touch. */
export const STEP = { code: 0.22, files: 0.72, built: 0.94 }

/** Where the bar creeps while nothing is known (s since the start): towards the code's step, never there. */
export const creep = (s: number): number => STEP.code * (1 - Math.exp(-s / 1.1))

/** The bar's place from what the game reports; never backwards. */
export class Progress {
  shown = 0
  constructor(private readonly show: (share: number) => void) {}
  to(share: number): void {
    // steps too small to see are not worth a style change
    if (share < 1 && share - this.shown < 0.006) return
    if (share <= this.shown) return
    this.shown = Math.min(1, share)
    this.show(this.shown)
  }
}

export interface Report {
  /** Share of the files that have arrived. */
  files: number
  /** The stage stands and its shaders are built. */
  built: boolean
}
export const shareOf = (r: Report): number => (r.built ? STEP.built : STEP.code + (STEP.files - STEP.code) * r.files)

const SETTINGS = 'billard-settings'
const LIVE = 'billard-live-state'
/** What the page last looked like, read without the game's code: room, language, the game that was on the table. */
export function lastLook(store: Pick<Storage, 'getItem'> | null, nav: string | undefined): { room: 'club' | 'miami' | 'dive'; lang: Lang; kind: 'pool' | 'snooker' } {
  const read = (key: string): Record<string, unknown> => {
    try {
      const v: unknown = JSON.parse(store?.getItem(key) ?? '{}')
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }
  const s = read(SETTINGS)
  const room = s.location === 'miami' || s.location === 'dive' ? s.location : 'club'
  const lang = s.lang === 'de' || s.lang === 'en' ? s.lang : /^de\b/i.test(nav ?? '') ? 'de' : 'en'
  const last = s.last as { kind?: unknown } | undefined
  return { room, lang, kind: last?.kind === 'snooker' || read(LIVE).kind === 'snooker' ? 'snooker' : 'pool' }
}

const STATUS: { from: number; key: Text }[] = [
  { from: 0, key: 'chalk' },
  { from: STEP.code, key: 'room' },
  { from: 0.5, key: 'furniture' },
  { from: STEP.files, key: 'light' },
  { from: STEP.built, key: 'rack' },
]

function createLoading() {
  let el: HTMLElement | null = null
  let begun = 0
  let creeping = 0
  let shown = false
  let stop = () => {}
  let progress: Progress | null = null
  let lang: Lang = 'de'

  const status = (share: number) => {
    const s = el?.querySelector('.ld-status')
    const key = [...STATUS].reverse().find((x) => share >= x.from)!.key
    const text = say(lang, key)
    if (s && s.textContent !== text) s.textContent = text
  }

  return {
    /** Shows it. Called once, by boot.ts. */
    start(page: HTMLElement): void {
      el = page
      begun = performance.now()
      let store: Storage | null = null
      try {
        store = localStorage
      } catch {
        /* switched off */
      }
      const look = lastLook(store, navigator.language)
      const asked = new URLSearchParams(location.search).get('table')
      const kind = asked === 'snooker' ? 'snooker' : asked === 'pool' ? 'pool' : look.kind
      document.documentElement.dataset.location = look.room
      lang = look.lang
      document.documentElement.lang = lang
        const bar = page.querySelector<HTMLElement>('.ld-bar')!
      const number = page.querySelector('.ld-share')!
      page.setAttribute('aria-label', say(lang, 'label'))
      page.querySelector('.ld-name')!.textContent = say(lang, 'name')
      progress = new Progress((share) => {
        bar.style.setProperty('--at', share.toFixed(3))
        const percent = Math.round(share * 100)
        page.setAttribute('aria-valuenow', String(percent))
        number.textContent = `${percent} %`
        status(share)
      })
      status(0)
      creeping = window.setInterval(() => progress!.to(creep((performance.now() - begun) / 1000)), 120)
      stop = drawChalk(page, kind, lang)
    },
    /** What the game has done so far (called every frame while it gets ready). */
    report(r: Report): void {
      clearInterval(creeping)
      progress?.to(shareOf(r))
    },
    /** A message the page cannot recover from by itself (no WebGL, the graphics context gone): in place of the picture. */
    fail(message?: string): void {
      el ??= document.getElementById('loading')!
      clearInterval(creeping)
      stop()
      el.removeAttribute('role')
      el.setAttribute('role', 'alert')
      el.querySelector('.ld-message')!.textContent = message ?? say(lang, 'failed')
      el.classList.remove('done')
      el.classList.add('error')
      el.hidden = false
    },
    /** The context came back after the reload message: the message goes again. */
    clearError(): void {
      if (!el?.classList.contains('error')) return
      el.classList.remove('error')
      el.hidden = true
    },
    /** After the first drawn frame: the bar is full, the board fades, then it leaves the page (and the accessibility tree). */
    firstFrame(): void {
      if (shown || !el) return
      shown = true
      clearInterval(creeping)
      progress?.to(1)
      const page = el
      page.classList.add('done')
      setTimeout(() => {
        stop()
        if (!page.classList.contains('error')) page.hidden = true
      }, 420)
    },
  }
}

/** The chalk picture on the page's board; returns how to end it. */
function drawChalk(page: HTMLElement, kind: 'pool' | 'snooker', lang: Lang): () => void {
  const canvas = page.querySelector('canvas')!
  const caption = page.querySelector('.ld-caption')!
  const o: Omit<PainterOptions, 'told'> = {
    kind,
    seed: (Math.random() * 2 ** 31) >>> 0,
    cloth: getComputedStyle(page).getPropertyValue('--board').trim() || '#12291d',
    still: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }
  const told: PainterOptions['told'] = (m) => {
    const kmh = Math.round(m.speed * 3.6)
    caption.textContent = m.rest ? say(lang, m.potted === 0 ? 'none' : m.potted === 1 ? 'one' : 'some', m.potted) : say(lang, 'break', kmh)
  }
  const size = (): Extract<ChalkAsk, { t: 'size' }> => {
    const w = page.clientWidth
    const h = page.clientHeight
    const foot = page.querySelector<HTMLElement>('.ld-foot')!.offsetHeight
    // above the name and the bar; on its side a phone has little height, there the drawing runs behind them
    const free = Math.max(h * 0.62, h - foot - 24)
    return { t: 'size', w, h, dpr: Math.min(2, window.devicePixelRatio || 1), box: [w * 0.05, h * 0.06, w * 0.9, free - h * 0.08] }
  }
  let end = () => {}
  let ended = false
  const onPage = async () => {
    const { ChalkPainter } = await import('./chalk-painter.ts')
    if (ended) return
    const p = new ChalkPainter(canvas, { ...o, told })
    const fit = () => {
      const s = size()
      p.resize(s.w, s.h, s.dpr, s.box)
    }
    fit()
    addEventListener('resize', fit)
    let raf = 0
    const loop = () => {
      p.render(performance.now() / 1000)
      raf = requestAnimationFrame(loop)
    }
    loop()
    end = () => {
      cancelAnimationFrame(raf)
      removeEventListener('resize', fit)
    }
  }
  if (typeof Worker !== 'undefined' && typeof canvas.transferControlToOffscreen === 'function') {
    const worker = new Worker(new URL('./chalk-worker.ts', import.meta.url), { type: 'module' })
    const board = canvas.transferControlToOffscreen()
    worker.onmessage = (e: MessageEvent<Parameters<PainterOptions['told']>[0]>) => told(e.data)
    const send = (m: ChalkAsk, transfer: Transferable[] = []) => worker.postMessage(m, transfer)
    send({ t: 'start', canvas: board, o }, [board])
    const fit = () => send(size())
    fit()
    addEventListener('resize', fit)
    end = () => {
      worker.terminate()
      removeEventListener('resize', fit)
    }
  } else void onPage().catch(() => undefined)
  return () => {
    ended = true
    end()
  }
}

/** The page's one loading screen: started by boot.ts, driven by main.ts. */
export const loading = createLoading()
