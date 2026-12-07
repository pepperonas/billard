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
 * - Thumb slid right `36..96 px`: fine 0.25× (4× finer).
 * - Thumb slid right `≥ 96 px`: ultra-fine 0.1× (10× finer).
 */
export function powerScrubScale(dxPx: number, fineToggle = false): number {
  if (dxPx >= 96) return 0.1
  if (dxPx >= 36 || fineToggle) return 0.25
  return 1
}

const CROSSHAIR_SVG =
  '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">' +
  '<circle cx="10" cy="10" r="5.5"/><path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3"/><circle cx="10" cy="10" r="1.1" fill="currentColor" stroke="none"/></svg>'

/**
 * Dedicated vertical touch power rail + fine-aim toggle (left edge, coarse pointers only):
 * - Top crosshair button toggles 0.1× fine aiming for single-finger turns (resets automatically after a stroke).
 * - Dragging down on the rail draws the cue back 0..100 %; sliding the thumb to the right while dragging switches
 *   smoothly into 0.25× / 0.1× fine power scrubbing without any jump.
 * - Dragging back up above the top of the rail (cancel zone) or tapping a second finger cancels the shot cleanly.
 * Uses visibility + GPU-only transform updates (zero layout cost per frame).
 */
export function createTouchPowerUi(root: HTMLElement, d: TouchPowerDeps): { update(visible: boolean): void } {
  root.innerHTML = ''
  root.classList.add('off')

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
  root.append(fineBtn, pct, scaleBadge, wrap)

  let draggingId: number | null = null
  let dragStartX = 0
  let lastY = 0
  let trackTop = 0
  let trackH = 176
  let localRatio = 0
  let scrubScale = 1
  let inCancelDrag = false
  let lastRatio = -1
  let lastPulling = false
  let lastCancel = false
  let lastFineOn = false

  const syncScaleUi = (scale: number, pulling: boolean) => {
    const fine = pulling && scale < 1
    root.classList.toggle('fine', fine)
    scaleBadge.textContent = fine ? (scale <= 0.12 ? '0.1×' : '0.25×') : ''
  }

  wrap.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !d.canAim()) return
    // second finger on the rail cancels an active pull cleanly
    if (draggingId !== null && e.pointerId !== draggingId) {
      draggingId = null
      scrubScale = 1
      inCancelDrag = false
      syncScaleUi(1, false)
      d.cancel()
      haptic(12)
      return
    }
    if (!d.begin()) return
    draggingId = e.pointerId
    const rect = track.getBoundingClientRect()
    trackTop = rect.top
    trackH = rect.height || 176
    dragStartX = e.clientX
    lastY = e.clientY
    localRatio = 0
    inCancelDrag = false
    scrubScale = powerScrubScale(0, d.fineAim?.() ?? false)
    syncScaleUi(scrubScale, true)
    wrap.setPointerCapture?.(e.pointerId)
    e.preventDefault()
    e.stopPropagation()
    haptic(6)
    d.move(0)
  })

  wrap.addEventListener('pointermove', (e) => {
    if (draggingId !== e.pointerId) return
    e.preventDefault()
    const dy = e.clientY - lastY
    lastY = e.clientY
    const nextScale = powerScrubScale(e.clientX - dragStartX, d.fineAim?.() ?? false)
    if (nextScale !== scrubScale) {
      scrubScale = nextScale
      syncScaleUi(scrubScale, true)
      haptic(5)
    }
    inCancelDrag = e.clientY < trackTop - 18
    if (inCancelDrag) {
      localRatio = 0
      d.move(0)
      return
    }
    localRatio = Math.min(1, Math.max(0, localRatio + (dy / Math.max(80, trackH)) * scrubScale))
    d.move(localRatio)
  })

  const end = (e: PointerEvent, cancelled: boolean) => {
    if (draggingId !== e.pointerId) return
    const r = localRatio
    const cancel = cancelled || inCancelDrag || !d.canAim()
    draggingId = null
    scrubScale = 1
    inCancelDrag = false
    syncScaleUi(1, false)
    if (cancel) d.cancel()
    else {
      d.release()
      if (r > 0.04) haptic(10)
    }
  }
  wrap.addEventListener('pointerup', (e) => end(e, false))
  wrap.addEventListener('pointercancel', (e) => end(e, true))
  window.addEventListener('blur', () => {
    if (draggingId === null) return
    draggingId = null
    scrubScale = 1
    inCancelDrag = false
    syncScaleUi(1, false)
    d.cancel()
  })

  return {
    update(visible: boolean): void {
      const off = !visible
      if (root.classList.contains('off') !== off) root.classList.toggle('off', off)
      if (off) return
      const fineOn = d.fineAim?.() ?? false
      if (fineOn !== lastFineOn) {
        lastFineOn = fineOn
        fineBtn.classList.toggle('on', fineOn)
        fineBtn.setAttribute('aria-pressed', fineOn ? 'true' : 'false')
      }
      const s = d.read()
      const r = s.pulling ? s.ratio : 0
      const p = Math.round(r * 100)
      if (s.pulling !== lastPulling) {
        lastPulling = s.pulling
        root.classList.toggle('pulling', s.pulling)
        if (!s.pulling) syncScaleUi(1, false)
      }
      const inCancel = s.pulling && (s.cancel || inCancelDrag)
      if (inCancel !== lastCancel) {
        lastCancel = inCancel
        root.classList.toggle('cancel', inCancel)
      }
      if (Math.abs(r - lastRatio) > 0.002) {
        lastRatio = r
        fill.style.transform = `scaleY(${r.toFixed(4)})`
        const h = track.clientHeight || trackH
        knob.style.transform = `translateY(${(r * Math.max(0, h - 10)).toFixed(1)}px)`
        pct.textContent = inCancel ? '×' : `${p}%`
      } else if (inCancel && pct.textContent !== '×') {
        pct.textContent = '×'
      } else if (!inCancel && pct.textContent === '×') {
        pct.textContent = `${p}%`
      }
    },
  }
}
