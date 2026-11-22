import type { GuideLevel } from '../params.ts'
import { onLang, t, type Key } from '../i18n.ts'
import type { CamMode } from '../render/camera.ts'

const CAM_KEY: Record<CamMode, Key> = { aim: 'cam.aim', top: 'cam.top', tv: 'cam.tv' }
const GUIDE_KEY: Record<GuideLevel, Key> = { off: 'guides.off', line: 'guides.line', ghost: 'guides.ghost' }

export interface HudOptions {
  /** Hidden for the fixed screenshot views and with `&hud=0`. */
  hidden: boolean
  chosenCam: () => CamMode
  cycleCam: () => void
  guideLevel: () => GuideLevel
  menu: () => void
  undo: () => void
  rerack: () => void
  replace: () => void
}

/**
 * The fixed controls round the picture: the menu button (top left), the camera button (top right), the training
 * buttons (undo, re-rack) and "move the cue ball" (ball in hand placed) bottom left, the aiming hint. `update` after
 * the camera choice changed; `frame` shows / hides what depends on the game's state.
 */
export function createHud(o: HudOptions) {
  const box = document.getElementById('hud')!
  const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement
  const camBtn = document.getElementById('cam-btn') as HTMLButtonElement
  const actions = document.getElementById('actions')!
  const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement
  const rerackBtn = document.getElementById('rerack-btn') as HTMLButtonElement
  const replaceBtn = document.getElementById('replace-btn') as HTMLButtonElement
  const hint = document.getElementById('hint')!
  box.hidden = o.hidden
  const coarse = matchMedia('(pointer: coarse)').matches
  menuBtn.addEventListener('click', o.menu)
  camBtn.addEventListener('click', o.cycleCam)
  undoBtn.addEventListener('click', o.undo)
  rerackBtn.addEventListener('click', o.rerack)
  replaceBtn.addEventListener('click', o.replace)
  let hintOn = false
  const update = () => {
    const label = `${t('hud.camera')}: ${t(CAM_KEY[o.chosenCam()])}`
    camBtn.querySelector('.label')!.textContent = label
    camBtn.setAttribute('aria-label', label)
    camBtn.title = t('hud.cameraKey')
    menuBtn.querySelector('.label')!.textContent = t('hud.menu')
    menuBtn.setAttribute('aria-label', t('hud.menu'))
    menuBtn.title = t('hud.menuKey')
    undoBtn.textContent = t('hud.undo')
    undoBtn.title = t('hud.undoHelp')
    rerackBtn.textContent = t('hud.rerack')
    rerackBtn.title = t('hud.rerackHelp')
    replaceBtn.textContent = t('hud.replace')
    const aimHint = t(coarse ? 'hint.aimTouch' : 'hint.aim')
    hint.textContent = `${aimHint} ${t('hint.guides')}: ${t(GUIDE_KEY[o.guideLevel()])}${coarse ? '' : ' (G)'}`
  }
  update()
  onLang(update)
  return {
    update,
    /** Per frame: the hint while aiming (and nothing else is asked), training buttons, "move the cue ball". */
    frame(s: { hint: boolean; training: boolean; undo: boolean; replace: boolean; menu: boolean; busy: boolean }): void {
      if (o.hidden) return
      if (box.hidden !== s.menu) box.hidden = s.menu
      if (s.hint !== hintOn) {
        hintOn = s.hint
        hint.hidden = false
        hint.classList.toggle('off', !s.hint)
      }
      // the buttons bottom left keep their state while a stroke starts and runs: hiding them in the frame of the release
      // made that frame render ~80–100 ms (measured with long-animation-frame, M1 Pro); they change after the playback
      if (s.busy) return
      const show = s.training || s.replace
      actions.hidden = false
      if (actions.classList.contains('off') === show) actions.classList.toggle('off', !show)
      if (undoBtn.hidden === s.training) undoBtn.hidden = rerackBtn.hidden = !s.training
      if (undoBtn.disabled === s.undo) undoBtn.disabled = !s.undo
      if (replaceBtn.hidden === s.replace) replaceBtn.hidden = !s.replace
      if (hint.classList.contains('lifted') !== show) hint.classList.toggle('lifted', show)
    },
  }
}

/** Typing into a field (names, settings) must not switch the camera. */
export function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

/** Key C cycles the camera: one press, one step (a held key repeats), not with a modifier, not while typing or in a dialog. */
export function bindCameraKey(cycle: () => void, blocked: () => boolean = () => false): void {
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'c' || e.key === 'C') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target) && !blocked()) cycle()
  })
}

/** Key G cycles the aim guides (off, line, ghost): one press, one step, not with a modifier, not while typing or in a dialog. */
export function bindGuideKey(cycle: () => void, blocked: () => boolean = () => false): void {
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'g' || e.key === 'G') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target) && !blocked()) cycle()
  })
}
