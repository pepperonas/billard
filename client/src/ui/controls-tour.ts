import { currentLang, onLang, t, tf, type Key } from '../i18n.ts'
import type { PadVendor } from '../input/pad-nav.ts'
import { openModal, type Modal } from './dialogs.ts'
import { padLabels } from './hint.ts'
import { addGlide, segBox } from './seg.ts'
import { txt } from './retext.ts'

/**
 * „So spielst du“: the controls as short real gameplay clips (recorded by tools/help-clips.mjs), one per step and
 * device, with one plain sentence under each — made for someone who has never held a cue. Opens from the ⓘ button in
 * the top bar (key H), from the pause menu („Bedienung“), from the guide, and once by itself on the first game.
 * Cheats are never shown or named here.
 */
export const TOUR_DEVICES = ['mouse', 'touch', 'keys', 'pad'] as const
export type TourDevice = (typeof TOUR_DEVICES)[number]
export const TOUR_STEPS = ['aim', 'strike', 'spin', 'camera', 'place'] as const
export type TourStep = (typeof TOUR_STEPS)[number]

/** The clip and its poster frame (client/public/help/, fetched only when the dialog shows them). */
export const clipOf = (d: TourDevice, s: TourStep): string => `./help/${d}-${s}.mp4`
export const posterOf = (d: TourDevice, s: TourStep): string => `./help/${d}-${s}.jpg`
export const stepTitleKey = (d: TourDevice, s: TourStep): Key => `tour.${d}.${s}.title` as Key
export const stepTextKey = (d: TourDevice, s: TourStep): Key => `tour.${d}.${s}.text` as Key

/** The tab that opens first: a connected controller, else a touch screen, else the mouse. */
export function pickDevice(o: { coarse: boolean; pad: boolean }): TourDevice {
  if (o.pad) return 'pad'
  return o.coarse ? 'touch' : 'mouse'
}

/** Set once the help has been seen (it then never opens by itself again). */
export const TOUR_SEEN_KEY = 'billard-tour-seen'
type Store = Pick<Storage, 'getItem' | 'setItem'>
const store = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
export function tourSeen(s: Store | null = store()): boolean {
  try {
    return s?.getItem(TOUR_SEEN_KEY) === '1'
  } catch {
    return true
  }
}
export function markTourSeen(s: Store | null = store()): void {
  try {
    s?.setItem(TOUR_SEEN_KEY, '1')
  } catch {
    /* private mode: it may show again next visit */
  }
}

/** The texts of a step for the device: the controller's lines name the buttons of the pad used last. */
export function stepText(d: TourDevice, s: TourStep, vendor: PadVendor): { title: string; text: string } {
  const title = t(stepTitleKey(d, s))
  const text = d === 'pad' ? tf(stepTextKey(d, s), padLabels(vendor)) : t(stepTextKey(d, s))
  return { title, text }
}

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function controlsTourDialog(o: { device: TourDevice; vendor: () => PadVendor; onClose?: () => void }): Modal {
  markTourSeen()
  let device = o.device
  let step = 0
  const body = document.createElement('div')
  body.className = 'tour'

  // the device tabs: four options in one segmented control (two by two on a phone)
  const tabs = segBox(TOUR_DEVICES.length)
  tabs.classList.add('tour-tabs')
  const radios = new Map<TourDevice, HTMLInputElement>()
  for (const d of TOUR_DEVICES) {
    const lab = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'tour-device'
    input.id = `tour-device-${d}`
    input.value = d
    input.checked = d === device
    input.addEventListener('change', () => {
      if (!input.checked) return
      device = d
      step = 0
      render()
    })
    radios.set(d, input)
    lab.append(input, txt(document.createElement('span'), () => t(`tour.tab.${d}` as Key)))
    tabs.append(lab)
  }
  addGlide(tabs)

  const stage = document.createElement('div')
  stage.className = 'tour-stage'
  const video = document.createElement('video')
  video.className = 'tour-clip'
  video.muted = true
  video.defaultMuted = true
  video.loop = true
  video.playsInline = true
  video.setAttribute('playsinline', '')
  video.setAttribute('muted', '')
  video.preload = 'auto'
  video.setAttribute('aria-hidden', 'true')
  stage.append(video)
  let practice: HTMLIFrameElement | null = null
  const stopPractice = () => {
    practice?.remove()
    practice = null
    video.hidden = false
  }
  const tryIt = document.createElement('button')
  tryIt.type = 'button'
  tryIt.className = 'btn'
  tryIt.addEventListener('click', () => {
    if (practice) {
      stopPractice()
      if (!reducedMotion()) void video.play().catch(() => {})
    } else {
      video.pause()
      video.hidden = true
      practice = document.createElement('iframe')
      practice.className = 'tour-practice'
      practice.title = t('touch.practiceTitle')
      practice.src = `./touch-practice.html?lang=${currentLang()}`
      stage.append(practice)
    }
    tryIt.textContent = t(practice ? 'touch.watch' : 'touch.practice')
  })

  const counter = document.createElement('p')
  counter.className = 'tour-count'
  const title = document.createElement('h3')
  title.className = 'tour-title'
  const text = document.createElement('p')
  text.className = 'tour-text'
  text.setAttribute('aria-live', 'polite')
  const tip = document.createElement('p')
  tip.className = 'tour-tip'
  const dots = document.createElement('div')
  dots.className = 'tour-dots'
  dots.setAttribute('role', 'tablist')
  const dotEls = TOUR_STEPS.map((_, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'tour-dot'
    b.setAttribute('aria-label', String(i + 1))
    b.addEventListener('click', () => {
      step = i
      render()
    })
    dots.append(b)
    return b
  })
  body.append(tabs, stage, tryIt, counter, title, text, tip, dots)

  const render = () => {
    stopPractice()
    const s = TOUR_STEPS[step]!
    tryIt.hidden = device !== 'touch' || s !== 'strike'
    tryIt.textContent = t('touch.practice')
    const words = stepText(device, s, o.vendor())
    stage.classList.toggle('portrait', device === 'touch')
    const localized = device === 'touch' && s === 'strike' && currentLang() === 'de'
    const src = localized ? './help/touch-strike-de.mp4' : clipOf(device, s)
    if (!video.src.endsWith(src.slice(1))) {
      video.poster = localized ? './help/touch-strike-de.jpg' : posterOf(device, s)
      video.src = src
      if (reducedMotion()) video.removeAttribute('autoplay')
      else void video.play().catch(() => {})
    }
    counter.textContent = tf('tour.step', { n: step + 1, of: TOUR_STEPS.length })
    title.textContent = words.title
    text.textContent = words.text
    // mouse and keyboard go together: one hint on the mouse's aim and strike
    const combo = device === 'mouse' && (s === 'aim' || s === 'strike')
    tip.textContent = combo ? t('tour.tip.combo') : ''
    tip.classList.toggle('gone', !combo)
    dotEls.forEach((d, i) => {
      d.classList.toggle('on', i === step)
      d.setAttribute('aria-current', i === step ? 'step' : 'false')
    })
    const back = document.getElementById('tour-back') as HTMLButtonElement | null
    const next = document.getElementById('tour-next')
    if (back) back.disabled = step === 0
    if (next) next.textContent = step === TOUR_STEPS.length - 1 ? t('tour.done') : t('tour.next')
    for (const [d, r] of radios) r.checked = d === device
  }

  const stopLanguageUpdates = onLang(render)
  let m: Modal | null = null
  m = openModal({
    title: () => t('tour.title'),
    className: 'menu tour-dialog',
    body,
    dismissible: true,
    onClose: () => {
      stopLanguageUpdates()
      stopPractice()
      video.pause()
      video.removeAttribute('src')
      video.load()
      o.onClose?.()
    },
    buttons: [
      {
        label: () => t('tour.next'),
        primary: true,
        id: 'tour-next',
        onClick: () => {
          if (step === TOUR_STEPS.length - 1) return void m?.close()
          step++
          render()
        },
      },
      {
        label: () => t('tour.back'),
        id: 'tour-back',
        onClick: () => {
          if (step === 0) return
          step--
          render()
        },
      },
    ],
    focus: () => document.getElementById('tour-next'),
  })
  render()
  return m
}
