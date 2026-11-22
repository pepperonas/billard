import { num, onLang, t } from '../i18n.ts'
import { ELEV_MAX_DEG } from '../input/aim.ts'

/**
 * The spin disc and the elevation slider (bottom right). The disc is the cue ball seen from behind: a tap or a drag
 * sets the tip position (a right, b up), clamped onto the dashed ring of radius 0.6; with focus the arrow keys move
 * it and Enter centres it. The slider sets the cue elevation in degrees (0–71°, ELEV_MAX_DEG); it cannot go below the current
 * minimum (the cue has to clear a rail or a ball), and when that minimum lifts the cue the slider shows it.
 */
export interface SpinDeps {
  /** Current spin (a, b) and elevation (sine), the minimum (sine). */
  read(): { a: number; b: number; elev: number; min: number }
  setSpin(a: number, b: number): void
  /** The wished elevation as a sine. */
  setElev(sine: number): void
  spinMax: number
}

const deg = Math.PI / 180
const toDeg = (sine: number) => Math.round(Math.asin(Math.min(1, Math.max(0, sine))) / deg)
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
  root.append(disc, elevBox)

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
  range.addEventListener('input', () => {
    d.setElev(Math.sin(Number(range.value) * deg))
    show() // the slider snaps back up to the minimum at once
  })

  let last = ''
  onLang(() => {
    disc.title = t('spin.help')
    range.setAttribute('aria-label', t('elev.label'))
    last = ''
  })
  function show(): void {
    const s = d.read()
    const e = toDeg(s.elev)
    const min = toDeg(s.min)
    const raised = s.min > 0 && s.elev <= s.min + 1e-9 && min > 5
    const key = `${s.a.toFixed(3)}|${s.b.toFixed(3)}|${e}|${min}|${raised}`
    if (key === last) return
    last = key
    dot.style.left = `${50 + s.a * 50}%`
    dot.style.top = `${50 - s.b * 50}%`
    const text = spinText(s.a, s.b)
    disc.setAttribute('aria-label', `${text}. ${t('spin.help')}`)
    if (document.activeElement !== range || Number(range.value) < min) range.value = String(e)
    range.style.setProperty('--min', `${(min / ELEV_MAX_DEG) * 100}%`)
    range.setAttribute('aria-valuemin', String(min)) // the live minimum: below it the slider snaps back
    range.setAttribute('aria-valuetext', `${e}°${raised ? `, ${t('elev.raised')}` : ''}`)
    out.textContent = `${e}°`
    elevBox.classList.toggle('raised', raised)
    elevBox.title = raised ? t('elev.raised') : t('elev.label')
  }

  return {
    update(visible: boolean): void {
      root.classList.toggle('off', !visible)
      if (visible) show()
    },
  }
}
