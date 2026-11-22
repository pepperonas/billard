import type { GuideLevel } from '../params.ts'
import { t, type Key } from '../i18n.ts'
import type { CamMode } from '../render/camera.ts'

const CAM_KEY: Record<CamMode, Key> = { aim: 'cam.aim', top: 'cam.top', tv: 'cam.tv' }

const GUIDE_KEY: Record<GuideLevel, Key> = { off: 'guides.off', line: 'guides.line', ghost: 'guides.ghost' }

export interface HudOptions {
  kind: 'pool' | 'snooker'
  /** Hidden for the fixed screenshot views and with `&hud=0`. */
  hidden: boolean
  /** The aiming hint (the game only, not the demo). */
  hint: boolean
  chosenCam: () => CamMode
  cycleCam: () => void
  guideLevel: () => GuideLevel
}

/** The buttons (camera mode, the other game) and the hint; `update` after the camera choice changed. */
export function createHud(o: HudOptions): { update(): void } {
  const box = document.getElementById('hud')!
  const camBtn = document.getElementById('cam-btn') as HTMLButtonElement
  const tableBtn = document.getElementById('table-btn') as HTMLButtonElement
  const hint = document.getElementById('hint')!
  box.hidden = o.hidden
  hint.hidden = !o.hint || box.hidden
  // touch screens have no Shift key: their own text
  const coarse = matchMedia('(pointer: coarse)').matches
  const aimHint = t(coarse ? 'hint.aimTouch' : 'hint.aim')
  tableBtn.textContent = t(o.kind === 'pool' ? 'hud.toSnooker' : 'hud.toPool')
  tableBtn.title = t('hud.tableKey')
  tableBtn.addEventListener('click', () => {
    const q = new URLSearchParams(location.search)
    q.set('table', o.kind === 'pool' ? 'snooker' : 'pool')
    location.search = q.toString()
  })
  camBtn.addEventListener('click', o.cycleCam)
  const update = () => {
    camBtn.textContent = `${t('hud.camera')}: ${t(CAM_KEY[o.chosenCam()])}`
    camBtn.title = t('hud.cameraKey')
    hint.textContent = `${aimHint} ${t('hint.guides')}: ${t(GUIDE_KEY[o.guideLevel()])}${coarse ? '' : ' (G)'}`
  }
  update()
  return { update }
}

/** Typing into a field (later: names, chat) must not switch the camera. */
export function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

/** Key C cycles the camera: one press, one step (a held key repeats), not with a modifier, not while typing. */
export function bindCameraKey(cycle: () => void): void {
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'c' || e.key === 'C') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target)) cycle()
  })
}

/** Key G cycles the aim guides (off, line, ghost): one press, one step, not with a modifier, not while typing. */
export function bindGuideKey(cycle: () => void): void {
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'g' || e.key === 'G') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target)) cycle()
  })
}
