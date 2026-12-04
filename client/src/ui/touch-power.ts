import { haptic } from '../input/pointer.ts'

export interface TouchPowerDeps {
  canAim(): boolean
  read(): { ratio: number; pulling: boolean; cancel: boolean }
  begin(): boolean
  move(ratio: number): void
  release(): void
  cancel(): void
}

/**
 * Dedicated vertical touch power rail (left edge, coarse pointers only):
 * - Dragging down on the rail draws the cue back 0..100 % with zero finger occlusion of the cue ball and zero risk
 *   of running out of screen space at the bottom edge.
 * - Dragging back up to the top (cancel zone) or tapping a second finger cancels the shot cleanly.
 * - Also mirrors live pull power when the player pulls directly on the cue / cue ball.
 * Uses visibility + GPU-only transform updates (zero layout cost per frame).
 */
export function createTouchPowerUi(root: HTMLElement, d: TouchPowerDeps): { update(visible: boolean): void } {
  root.innerHTML = ''
  root.classList.add('off')

  const pct = document.createElement('span')
  pct.className = 'tp-pct'
  pct.textContent = '0%'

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
  root.append(pct, wrap)

  let draggingId: number | null = null
  let dragStartY = 0
  let trackH = 176
  let lastRatio = -1
  let lastPulling = false
  let lastCancel = false

  const ratioFor = (clientY: number): number => {
    const dy = clientY - dragStartY
    return Math.min(1, Math.max(0, dy / Math.max(80, trackH)))
  }

  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !d.canAim()) return
    // second finger on the rail cancels an active pull cleanly
    if (draggingId !== null && e.pointerId !== draggingId) {
      draggingId = null
      d.cancel()
      haptic(12)
      return
    }
    if (!d.begin()) return
    draggingId = e.pointerId
    const rect = track.getBoundingClientRect()
    trackH = rect.height || 176
    // dragging from wherever the thumb touches (so grabbing mid-rail still starts smoothly at 0%)
    dragStartY = e.clientY
    root.setPointerCapture?.(e.pointerId)
    e.preventDefault()
    e.stopPropagation()
    haptic(6)
    d.move(0)
  })

  root.addEventListener('pointermove', (e) => {
    if (draggingId !== e.pointerId) return
    e.preventDefault()
    d.move(ratioFor(e.clientY))
  })

  const end = (e: PointerEvent, cancelled: boolean) => {
    if (draggingId !== e.pointerId) return
    const r = ratioFor(e.clientY)
    draggingId = null
    if (cancelled || !d.canAim()) d.cancel()
    else {
      d.release()
      if (r > 0.04) haptic(10)
    }
  }
  root.addEventListener('pointerup', (e) => end(e, false))
  root.addEventListener('pointercancel', (e) => end(e, true))
  window.addEventListener('blur', () => {
    if (draggingId === null) return
    draggingId = null
    d.cancel()
  })

  return {
    update(visible: boolean): void {
      const off = !visible
      if (root.classList.contains('off') !== off) root.classList.toggle('off', off)
      if (off) return
      const s = d.read()
      const r = s.pulling ? s.ratio : 0
      const p = Math.round(r * 100)
      if (s.pulling !== lastPulling) {
        lastPulling = s.pulling
        root.classList.toggle('pulling', s.pulling)
      }
      const inCancel = s.pulling && s.cancel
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
