import { onLang, t } from '../i18n.ts'
import { haptic } from '../input/pointer.ts'

export interface TouchPowerDeps {
  canAim(): boolean
  read(): { ratio: number; pulling: boolean; cancel: boolean }
  begin(): boolean
  move(ratio: number): void
  release(): void
  cancel(): void
  fineAim?(): boolean
  toggleFineAim?(): void
}

/**
 * Horizontal scrubbing precision scale for touch power adjustment (pure):
 * - Directly on the rail (`dx < 36 px`): normal 1× (or 0.25× if the fine-aim toggle is active).
 * - Thumb slid toward the table center `36..96 px`: fine 0.25× (4× finer).
 * - Thumb slid toward the table center `≥ 96 px`: ultra-fine 0.1× (10× finer).
 */
export function powerScrubScale(dxPx: number, fineToggle = false): number {
  if (dxPx >= 96) return 0.1
  if (dxPx >= 36 || fineToggle) return 0.25
  return 1
}

const CROSSHAIR_SVG =
  '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">' +
  '<circle cx="10" cy="10" r="5.5"/><path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3"/><circle cx="10" cy="10" r="1.1" fill="currentColor" stroke="none"/></svg>'

export function createTouchPowerUi(root: HTMLElement, d: TouchPowerDeps): { update(visible: boolean): void } {
  root.innerHTML = ''
  root.classList.add('off', 'touch-power')

  const fineBtn = document.createElement('button')
  fineBtn.type = 'button'
  fineBtn.className = 'tp-fine'
  fineBtn.setAttribute('aria-label', 'Fine aim (0.1×)')
  fineBtn.setAttribute('aria-pressed', 'false')
  fineBtn.innerHTML = CROSSHAIR_SVG
  fineBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
  })
  fineBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    if (!d.canAim()) return
    d.toggleFineAim?.()
    haptic(6)
  })

  const pct = document.createElement('span')
  pct.className = 'tp-pct'
  pct.textContent = '0%'

  const scaleBadge = document.createElement('span')
  scaleBadge.className = 'tp-scale'
  scaleBadge.textContent = ''

  const wrap = document.createElement('div')
  wrap.className = 'tp-track-wrap'
  const track = document.createElement('div')
  track.className = 'tp-track'
  const fill = document.createElement('div')
  fill.className = 'tp-fill'
  track.append(fill)
  const knob = document.createElement('div')
  knob.className = 'tp-knob'
  wrap.append(track, knob)
  const hold = document.createElement('button')
  hold.type = 'button'
  hold.className = 'tp-hold'
  hold.id = 'touch-hold'
  const fire = document.createElement('button')
  fire.type = 'button'
  fire.className = 'tp-fire'
  const options = document.createElement('button')
  options.type = 'button'
  options.textContent = '⋯'
  options.className = 'tp-options'
  const panel = document.createElement('div')
  panel.className = 'tp-options-panel'
  panel.hidden = true
  const side = document.createElement('button')
  side.type = 'button'
  const latch = document.createElement('button')
  latch.type = 'button'
  panel.append(side, latch)
  const rail = document.createElement('div')
  rail.className = 'tp-rail'
  rail.id = 'touch-rail'
  rail.append(fineBtn, pct, scaleBadge, wrap, options)
  root.append(rail, hold, fire, panel)

  const readPreference = (key: string) => {
    try { return localStorage.getItem(key) === '1' } catch { return false }
  }
  const savePreference = (key: string, value: boolean) => {
    try { localStorage.setItem(key, value ? '1' : '0') } catch { /* storage unavailable */ }
  }
  const sideKey = 'billard-touch-right'
  const oneHandKey = 'billard-touch-one-hand'
  let mirrored = readPreference(sideKey)
  let oneHand = readPreference(oneHandKey)
  let holding = false
  let holdId: number | null = null
  let draggingId: number | null = null
  let fireId: number | null = null
  let dragStartX = 0
  let lastY = 0
  let trackH = 176
  let localRatio = 0
  let scrubScale = 1
  let lastRatio = -1
  let lastFineOn = false

  const ready = () => {
    const s = d.read()
    return holding && draggingId === null && d.canAim() && s.pulling && !s.cancel
  }
  const sync = () => {
    root.classList.toggle('armed', holding)
    root.classList.toggle('right', mirrored)
    root.classList.toggle('fine', draggingId !== null && scrubScale < 1)
    scaleBadge.textContent = draggingId === null || scrubScale === 1 ? '' : `${scrubScale}×`
    hold.setAttribute('aria-pressed', String(holding))
    fire.disabled = !ready()
    hold.textContent = t(oneHand ? (holding ? 'touch.cancel' : 'touch.lock') : 'touch.hold')
    fire.textContent = t('touch.fire')
    options.setAttribute('aria-label', t('touch.options'))
    options.setAttribute('aria-expanded', String(!panel.hidden))
    side.textContent = t(mirrored ? 'touch.railLeft' : 'touch.railRight')
    latch.textContent = t(oneHand ? 'touch.twoHands' : 'touch.oneHand')
  }
  const reset = (shoot = false) => {
    const wasHolding = holding
    holding = false
    holdId = draggingId = fireId = null
    localRatio = 0
    scrubScale = 1
    if (wasHolding) {
      if (shoot) d.release()
      else d.cancel()
    }
    sync()
  }
  const lock = () => {
    if (!d.canAim() || !d.begin()) return false
    holding = true
    panel.hidden = true
    sync()
    haptic(6)
    return true
  }

  hold.addEventListener('pointerdown', (e) => {
    if (oneHand || e.pointerType === 'mouse' || holding || !lock()) return
    holdId = e.pointerId
    hold.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  hold.addEventListener('click', () => {
    if (!oneHand) return
    if (holding) reset()
    else lock()
  })
  options.addEventListener('click', () => {
    if (holding) reset()
    panel.hidden = !panel.hidden
    sync()
  })
  side.addEventListener('click', () => {
    mirrored = !mirrored
    savePreference(sideKey, mirrored)
    panel.hidden = true
    sync()
  })
  latch.addEventListener('click', () => {
    oneHand = !oneHand
    savePreference(oneHandKey, oneHand)
    panel.hidden = true
    sync()
  })
  wrap.addEventListener('pointerdown', (e) => {
    if (!holding || !d.canAim() || e.pointerId === holdId || draggingId !== null || fireId !== null) return
    draggingId = e.pointerId
    trackH = track.clientHeight || 176
    dragStartX = e.clientX
    lastY = e.clientY
    wrap.setPointerCapture(e.pointerId)
    e.preventDefault()
    sync()
  })
  wrap.addEventListener('pointermove', (e) => {
    if (draggingId !== e.pointerId) return
    if (!d.canAim()) return reset()
    const dy = e.clientY - lastY
    lastY = e.clientY
    const scale = powerScrubScale((e.clientX - dragStartX) * (mirrored ? -1 : 1), d.fineAim?.() ?? false)
    const delta = dy / Math.max(80, trackH) * scale
    // A longer initial travel makes short, low-power shots easier to set.
    const position = localRatio + Math.min(localRatio, 0.1)
    const next = Math.max(0, Math.min(1.1, position + delta * 1.1))
    localRatio = next < 0.2 ? next / 2 : next - 0.1
    if (scale !== scrubScale) haptic(5)
    scrubScale = scale
    d.move(localRatio)
    sync()
  })
  fire.addEventListener('pointerdown', (e) => {
    if (!ready() || fireId !== null || e.pointerId === holdId || e.button !== 0) return
    fireId = e.pointerId
    fire.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  fire.addEventListener('click', (e) => {
    // Assistive technology and keyboard activation use the one-hand lock.
    if (e.detail === 0 && oneHand && ready()) reset(true)
  })
  root.addEventListener('pointerup', (e) => {
    if (e.pointerId === holdId) reset()
    else if (e.pointerId === draggingId) {
      draggingId = null
      sync()
    } else if (e.pointerId === fireId) {
      fireId = null
      const r = fire.getBoundingClientRect()
      if (ready() && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        reset(true)
        haptic(10)
      }
    }
  })
  const cancelPointer = (e: PointerEvent) => {
    if (e.pointerId === holdId || e.pointerId === draggingId || e.pointerId === fireId) reset()
  }
  root.addEventListener('lostpointercapture', cancelPointer)
  root.addEventListener('pointercancel', cancelPointer)
  window.addEventListener('blur', () => reset())
  window.addEventListener('storage', (e) => {
    if (e.key !== sideKey && e.key !== oneHandKey) return
    mirrored = readPreference(sideKey)
    oneHand = readPreference(oneHandKey)
    reset()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reset()
  })
  sync()
  onLang(sync)

  return {
    update(visible: boolean): void {
      const off = !visible
      if (root.classList.contains('off') !== off) root.classList.toggle('off', off)
      if (off || (holding && (!d.canAim() || !d.read().pulling))) {
        if (!panel.hidden) {
          panel.hidden = true
          options.setAttribute('aria-expanded', 'false')
        }
        if (holding) reset()
      }
      if (off) return
      const fineOn = d.fineAim?.() ?? false
      if (fineOn !== lastFineOn) {
        lastFineOn = fineOn
        fineBtn.classList.toggle('on', fineOn)
        fineBtn.setAttribute('aria-pressed', String(fineOn))
      }
      const s = d.read()
      const r = s.pulling ? s.ratio : 0
      root.classList.toggle('pulling', holding)
      if (Math.abs(r - lastRatio) > 0.002 || r === 0 && lastRatio !== 0) {
        lastRatio = r
        fill.style.transform = `scaleY(${r.toFixed(4)})`
        const h = track.clientHeight || trackH
        knob.style.transform = `translateY(${(r * Math.max(0, h - 10)).toFixed(1)}px)`
        pct.textContent = `${Math.round(r * 100)}%`
      }
    },
  }
}
