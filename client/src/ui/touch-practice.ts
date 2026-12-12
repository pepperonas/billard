import '../style.css'
import './touch-practice.css'
import { CANCEL_PULL, PULL_MAX } from '../input/aim.ts'
import { setLang, t } from '../i18n.ts'
import { createTouchPowerUi } from './touch-power.ts'

setLang(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'de')
document.title = t('touch.practiceTitle')

const lane = document.querySelector<HTMLElement>('.practice-lane')!
const ball = document.querySelector<HTMLElement>('.practice-ball')!
const status = document.querySelector<HTMLElement>('.practice-status')!
let ratio = 0
let pulling = false
let fine = false
let shot = false
let rolling: Animation | null = null

const render = () => {
  lane.style.setProperty('--cue-back', `${ratio * 38}px`)
  controls.update(true)
}
const controls = createTouchPowerUi(document.querySelector<HTMLElement>('#practice-power')!, {
  canAim: () => !rolling,
  read: () => ({ ratio, pulling, cancel: ratio < CANCEL_PULL / PULL_MAX }),
  begin: () => {
    pulling = true
    render()
    return true
  },
  move: (r) => {
    ratio = r
    render()
  },
  release: () => {
    const travel = 24 + ratio * 62
    ratio = 0
    pulling = false
    shot = true
    rolling = ball.animate(
      [{ transform: 'translateY(0)' }, { transform: `translateY(-${travel}px)`, offset: 0.72 }, { transform: 'translateY(0)' }],
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 820,
    )
    rolling.onfinish = () => {
      rolling = null
      status.textContent = t('touch.tryCancel')
      render()
    }
    render()
  },
  cancel: () => {
    if (shot && ratio >= CANCEL_PULL / PULL_MAX) status.textContent = t('touch.tryAgain')
    ratio = 0
    pulling = false
    render()
  },
  fineAim: () => fine,
  toggleFineAim: () => {
    fine = !fine
    render()
  },
})
status.textContent = t('tour.touch.strike.text')
render()
