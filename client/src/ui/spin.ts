import { num, onLang, t, tf } from '../i18n.ts'
import { ELEV_MAX_DEG, elevStep, elevView } from '../input/aim.ts'

/**
 * The spin disc and the elevation slider (bottom right). The disc is the cue ball seen from behind: a tap or a drag
 * sets the tip position (a right, b up), clamped onto the dashed ring of radius 0.6; with focus the arrow keys move
 * it and Enter centres it. The slider sets the cue elevation in degrees (0–71°, ELEV_MAX_DEG); it cannot go below the current
 * minimum (the cue has to clear a rail or a ball), and when that minimum lifts the cue the slider shows it. The thumb
 * and the label always show the elevation the stroke uses; the wish is kept by the session and comes back when the
 * minimum falls again. The ↺ button (top left of the panel) resets the spin and the elevation. Once a controller was
 * used, a line above the panel (`#pad-power`) shows its set power in percent (visibility only, written at rest when it
 * changes).
 */
export interface SpinDeps {
  /** Current spin (a, b) and elevation (sine), the minimum (sine); the controller's power in percent (null: no pad used). */
  read(): { a: number; b: number; elev: number; wish: number; min: number; power?: number | null }
  setSpin(a: number, b: number): void
  /** The wished elevation as a sine. */
  setElev(sine: number): void
  /** Spin to the centre, the elevation back to the default. */
  reset(): void
  spinMax: number
  /** Debug only (`&stickythumb=1`): the old thumb that stays lifted while the slider has focus (the e2e counter variant). */
  stickyThumb?: boolean
}

/** The ↺ glyph: an arc open at the top, its head at the right end pointing back into the gap (drawn in currentColor). */
const RESET_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
  + '<path d="M9.61 5.92A7 7 0 1 0 15.5 6.44" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
  + '<path d="M13.25 5.14L17.94 4.62L15.14 9.46Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>'

const deg = Math.PI / 180
const fmt = (x: number) => num(Math.abs(x), 2)

/** Accessible text of a spin position: "Effet: rechts 0,20, oben 0,10" (or "Mitte"). */
export function spinText(a: number, b: number): string {
  const parts: string[] = []
  if (Math.abs(a) >= 0.005) parts.push(`${t(a > 0 ? 'spin.right' : 'spin.left')} ${fmt(a)}`)
  if (Math.abs(b) >= 0.005) parts.push(`${t(b > 0 ? 'spin.high' : 'spin.low')} ${fmt(b)}`)
  return `${t('spin.label')}: ${parts.length ? parts.join(', ') : t('spin.centre')}`
}

export function createSpinUi(root: HTMLElement, d: SpinDeps): { update(visible: boolean): void } {
  root.innerHTML = ''
  root.hidden = false
  root.classList.add('off')
  const disc = document.createElement('button')
  disc.type = 'button'
  disc.id = 'spin-disc'
  disc.title = t('spin.help')
  const ring = document.createElement('span')
  ring.className = 'spin-ring'
  ring.style.setProperty('--r', `${d.spinMax * 100}%`)
  const dot = document.createElement('span')
  dot.className = 'spin-dot'
  disc.append(ring, dot)
  const elevBox = document.createElement('label')
  elevBox.className = 'elev'
  const range = document.createElement('input')
  range.type = 'range'
  range.id = 'elev'
  range.min = '0'
  range.max = String(ELEV_MAX_DEG)
  range.step = '1'
  range.setAttribute('aria-label', t('elev.label'))
  range.setAttribute('aria-orientation', 'vertical')
  const out = document.createElement('output')
  out.htmlFor = 'elev'
  elevBox.append(range, out)
  const reset = document.createElement('button')
  reset.type = 'button'
  reset.id = 'spin-reset'
  reset.innerHTML = `<span class="spin-reset-face">${RESET_SVG}</span>`
  const label = () => {
    reset.setAttribute('aria-label', t('spin.reset'))
    reset.title = `${t('spin.reset')} (0)`
  }
  label()
  reset.addEventListener('click', () => {
    d.reset()
    show()
  })
  const power = document.createElement('div')
  power.id = 'pad-power'
  power.className = 'off'
  power.setAttribute('aria-live', 'off')
  root.append(disc, elevBox, reset, power)

  // the disc: pointer sets the tip position (ball radius = the disc radius)
  const setFrom = (e: PointerEvent) => {
    const r = disc.getBoundingClientRect()
    const rad = r.width / 2
    d.setSpin((e.clientX - (r.left + rad)) / rad, -(e.clientY - (r.top + rad)) / rad)
  }
  let dragging: number | null = null
  disc.addEventListener('pointerdown', (e) => {
    dragging = e.pointerId
    disc.setPointerCapture?.(e.pointerId)
    setFrom(e)
    e.preventDefault()
  })
  disc.addEventListener('pointermove', (e) => {
    if (dragging === e.pointerId) setFrom(e)
  })
  const stop = (e: PointerEvent) => {
    if (dragging === e.pointerId) dragging = null
  }
  disc.addEventListener('pointerup', stop)
  disc.addEventListener('pointercancel', stop)
  disc.addEventListener('keydown', (e) => {
    const s = d.read()
    const step = e.shiftKey ? 0.01 : 0.05
    const m: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    const v = m[e.key]
    if (v) {
      d.setSpin(s.a + v[0], s.b + v[1])
      e.preventDefault()
      e.stopPropagation() // not the aim keys
    } else if (e.key === 'Enter') {
      d.setSpin(0, 0)
      e.preventDefault()
    }
  })
  // keys step from the wish (elevStep), not from the thumb: with the cue lifted the thumb shows the minimum
  range.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const next = elevStep(e.key, d.read().wish)
    if (next === null) return
    e.preventDefault()
    d.setElev(next)
    last = ''
    show()
  })
  range.addEventListener('input', () => {
    d.setElev(Math.sin(Number(range.value) * deg))
    // the slider snaps back up to the minimum at once: the thumb moved, so the cached picture no longer holds
    last = ''
    show()
  })

  let last = ''
  /** The power percent the line shows (null: no pad used). */
  let shownPower: number | null = null
  onLang(() => {
    disc.title = t('spin.help')
    range.setAttribute('aria-label', t('elev.label'))
    label()
    last = ''
  })
  function show(): void {
    const s = d.read()
    const { deg: e, minDeg: min, raised } = elevView(s.elev, s.wish, s.min)
    const pw = s.power ?? null
    const key = `${s.a.toFixed(3)}|${s.b.toFixed(3)}|${e}|${min}|${raised}|${pw}`
    if (key === last) return
    last = key
    dot.style.left = `${50 + s.a * 50}%`
    dot.style.top = `${50 - s.b * 50}%`
    const text = spinText(s.a, s.b)
    disc.setAttribute('aria-label', `${text}. ${t('spin.help')}`)
    // the thumb is the elevation the stroke uses, like the label (the old one stayed lifted while focused: debug only)
    if (!d.stickyThumb || document.activeElement !== range || Number(range.value) < min) range.value = String(e)
    range.style.setProperty('--min', `${(min / ELEV_MAX_DEG) * 100}%`)
    range.setAttribute('aria-valuemin', String(min)) // the live minimum: below it the slider snaps back
    range.setAttribute('aria-valuetext', `${e}°${raised ? `, ${t('elev.raised')}` : ''}`)
    out.textContent = `${e}°`
    elevBox.classList.toggle('raised', raised)
    elevBox.title = raised ? t('elev.raised') : t('elev.label')
    shownPower = pw
    if (pw !== null) {
      power.textContent = tf('pad.power', { p: String(pw) })
      power.setAttribute('aria-label', tf('pad.powerLabel', { p: String(pw) }))
      power.classList.toggle('idle', pw === 0)
    }
  }

  return {
    update(visible: boolean): void {
      root.classList.toggle('off', !visible)
      // the ↺ follows the same rule as key 0: only while aiming (visibility only, the DOM rule during a stroke)
      reset.classList.toggle('off', !visible)
      if (visible) show()
      // a class toggle to the state it has is no DOM change: once per frame is free
      power.classList.toggle('off', !visible || shownPower === null)
    },
  }
}
