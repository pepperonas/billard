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
  /** Take the 8-ball call back (call again). */
  recall: () => void
  /** Replay the last stroke (or skip the replay running). */
  replay: () => void
  /** A stroke starts or runs: `update` then waits for the first quiet frame (no DOM change mid-stroke). */
  busy?: () => boolean
}

/**
 * The fixed controls round the picture: the menu button (top left), the replay and camera buttons (top right), the training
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
  const recallBtn = document.getElementById('recall-btn') as HTMLButtonElement
  const replayBtn = document.getElementById('replay-btn') as HTMLButtonElement
  const hint = document.getElementById('hint')!
  box.hidden = o.hidden
  const coarse = matchMedia('(pointer: coarse)').matches
  menuBtn.addEventListener('click', o.menu)
  camBtn.addEventListener('click', o.cycleCam)
  undoBtn.addEventListener('click', o.undo)
  rerackBtn.addEventListener('click', o.rerack)
  replaceBtn.addEventListener('click', o.replace)
  recallBtn.addEventListener('click', o.recall)
  replayBtn.addEventListener('click', o.replay)
  let hintOn = false
  // only what really changed is written: rewriting the same text still invalidates the layout, and a layout change
  // while the table renders costs a 70–110 ms frame
  const text = (el: Element, v: string) => {
    if (el.textContent !== v) el.textContent = v
  }
  const attr = (el: HTMLElement, k: string, v: string) => {
    if (el.getAttribute(k) !== v) el.setAttribute(k, v)
  }
  // a camera or guide change during a stroke (keys C / G) only marks the texts dirty; `frame` writes them once the stroke
  // is over (a text rewrite mid-stroke was exactly the 70–110 ms stutter of task 6)
  let dirty = false
  const update = () => {
    if (o.busy?.()) {
      dirty = true
      return
    }
    dirty = false
    const label = `${t('hud.camera')}: ${t(CAM_KEY[o.chosenCam()])}`
    text(camBtn.querySelector('.label')!, label)
    attr(camBtn, 'aria-label', label)
    attr(camBtn, 'title', t('hud.cameraKey'))
    text(menuBtn.querySelector('.label')!, t('hud.menu'))
    attr(menuBtn, 'aria-label', t('hud.menu'))
    attr(menuBtn, 'title', t('hud.menuKey'))
    text(replayBtn.querySelector('.label')!, t('hud.replay'))
    attr(replayBtn, 'aria-label', t('hud.replay'))
    attr(replayBtn, 'title', t('hud.replayKey'))
    text(undoBtn, t('hud.undo'))
    attr(undoBtn, 'title', t('hud.undoHelp'))
    text(rerackBtn, t('hud.rerack'))
    attr(rerackBtn, 'title', t('hud.rerackHelp'))
    text(replaceBtn, t('hud.replace'))
    attr(replaceBtn, 'title', t('hud.replaceHelp'))
    text(recallBtn, t('call.change'))
    const aimHint = t(coarse ? 'hint.aimTouch' : 'hint.aim')
    text(hint, `${aimHint} ${t('hint.guides')}: ${t(GUIDE_KEY[o.guideLevel()])}${coarse ? '' : ' (G)'}`)
  }
  update()
  onLang(update)
  return {
    update,
    /**
     * Per frame: the hint while aiming (and nothing else is asked), training buttons, "move the cue ball", "call
     * again". Nothing changes while a stroke starts and runs (`busy`): any layout change in those frames cost a
     * 70–110 ms frame; showing and hiding goes through `visibility` (class `off`), never `display`.
     */
    frame(s: { hint: boolean; training: boolean; undo: boolean; replace: boolean; recall: boolean; replay: boolean; menu: boolean; busy: boolean }): void {
      if (o.hidden || s.busy) return
      if (dirty) update()
      if (box.classList.contains('off') !== s.menu) box.classList.toggle('off', s.menu)
      // the replay button keeps its place in the bar (visibility only, never display)
      if (replayBtn.classList.contains('off') === s.replay) replayBtn.classList.toggle('off', !s.replay)
      if (replayBtn.disabled === s.replay) replayBtn.disabled = !s.replay
      if (s.hint !== hintOn) {
        hintOn = s.hint
        hint.hidden = false
        hint.classList.toggle('off', !s.hint)
      }
      const show = s.training || s.replace || s.recall
      actions.hidden = false
      if (actions.classList.contains('off') === show) actions.classList.toggle('off', !show)
      const vis = (b: HTMLButtonElement, on: boolean) => {
        b.hidden = false
        if (b.classList.contains('gone') === on) b.classList.toggle('gone', !on)
      }
      vis(undoBtn, s.training)
      vis(rerackBtn, s.training)
      vis(replaceBtn, s.replace)
      vis(recallBtn, s.recall)
      if (undoBtn.disabled === s.undo) undoBtn.disabled = !s.undo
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
