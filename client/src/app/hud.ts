import type { GuideLevel } from '../params.ts'
import { onLang, t, type Key } from '../i18n.ts'
import { HintMemory, hintShown, renderControlBar, RepickMemory } from '../ui/hint.ts'
import type { PadVendor } from '../input/pad-nav.ts'
import type { CamMode } from '../render/camera.ts'

const CAM_KEY: Record<CamMode, Key> = { aim: 'cam.aim', top: 'cam.top', tv: 'cam.tv', side: 'cam.side', far: 'cam.far', corner: 'cam.corner', end: 'cam.end' }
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
  /** Opens the controls help („So spielst du“). */
  help?: () => void
  /** A stroke starts or runs: `update` then waits for the first quiet frame (no DOM change mid-stroke). */
  busy?: () => boolean
  /** A pull is held: the first pad press must not rewrite the hint under it (a layout change mid-pull). */
  pulling?: () => boolean
  /** Debug (`&hintstay=1`): own strokes are not counted, the hint stays on a phone (the e2e counter variant). */
  hintStay?: boolean
  /** Debug (`&repickpill=1`): the move-the-ball pill shows on every ball in hand, the break too (the e2e counter variant). */
  repickAlways?: boolean
  /** The pads: when connected (or used), the bottom bar shows the controller's authentic icons. */
  pad?: () => { vendor: PadVendor; used: boolean; connected?: boolean } | null
}

function localStore(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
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
  const helpBtn = document.getElementById('help-btn') as HTMLButtonElement | null
  const hint = document.getElementById('hint')!
  const repickEl = document.getElementById('repick-hint')!
  box.hidden = o.hidden
  const coarse = matchMedia('(pointer: coarse)').matches
  // a phone shows the hint only until the person has struck twice (per device): it covered the table
  const memory = new HintMemory(localStore())
  // the move-the-cue-ball pill: the person's first two ball-in-hand situations only, never the break placement
  const repickMemory = new RepickMemory(localStore())
  let repickOn = false
  menuBtn.addEventListener('click', o.menu)
  camBtn.addEventListener('click', o.cycleCam)
  undoBtn.addEventListener('click', o.undo)
  rerackBtn.addEventListener('click', o.rerack)
  replaceBtn.addEventListener('click', o.replace)
  recallBtn.addEventListener('click', o.recall)
  replayBtn.addEventListener('click', o.replay)
  if (helpBtn) {
    if (o.help) helpBtn.addEventListener('click', o.help)
    else helpBtn.hidden = true
  }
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
  // the pad the hint names ('' = none connected): rewritten at rest only, when it changes
  let padKey: PadVendor | '' = ''
  let lastBarKey = ''
  const padNow = (): PadVendor | '' => {
    const p = o.pad?.()
    if (!p) return ''
    if (p.connected !== undefined) return p.connected ? p.vendor : ''
    return p.used ? p.vendor : ''
  }
  const update = () => {
    if (o.busy?.()) {
      dirty = true
      return
    }
    dirty = false
    const camName = t(CAM_KEY[o.chosenCam()])
    const label = `${t('hud.camera')}: ${camName}`
    const prefix = camBtn.querySelector('.cam-prefix')
    if (prefix) {
      text(prefix, `${t('hud.camera')}: `)
      text(camBtn.querySelector('.label')!, camName)
    } else {
      text(camBtn.querySelector('.label')!, label)
    }
    attr(camBtn, 'aria-label', label)
    attr(camBtn, 'title', t('hud.cameraKey'))
    text(menuBtn.querySelector('.label')!, t('hud.menu'))
    attr(menuBtn, 'aria-label', t('hud.menu'))
    attr(menuBtn, 'title', t('hud.menuKey'))
    text(replayBtn.querySelector('.label')!, t('hud.replay'))
    attr(replayBtn, 'aria-label', t('hud.replay'))
    attr(replayBtn, 'title', t('hud.replayKey'))
    if (helpBtn) {
      text(helpBtn.querySelector('.label')!, t('hud.help'))
      attr(helpBtn, 'aria-label', t('hud.help'))
      attr(helpBtn, 'title', t('hud.helpKey'))
    }
    text(undoBtn, t('hud.undo'))
    attr(undoBtn, 'title', t('hud.undoHelp'))
    text(rerackBtn, t('hud.rerack'))
    attr(rerackBtn, 'title', t('hud.rerackHelp'))
    text(replaceBtn, t('hud.replace'))
    attr(replaceBtn, 'title', t('hud.replaceHelp'))
    text(recallBtn, t('call.change'))
    text(repickEl, t(coarse ? 'place.again' : 'place.againKeys'))
    // one short line: a phone only the two gestures; a mouse also the guide level and where the help is
    padKey = padNow()
    const gLabel = t(GUIDE_KEY[o.guideLevel()])
    const barKey = `${padKey}|${coarse ? '1' : '0'}|${gLabel}|${t('bar.strike')}`
    if (barKey !== lastBarKey) {
      lastBarKey = barKey
      renderControlBar(hint, { vendor: padKey, coarse, guideLabel: gLabel })
    }
  }
  update()
  onLang(update)
  return {
    update,
    /** An own stroke was accepted: counted for the hint (it then hides at the next quiet frame). */
    stroke(): void {
      if (!o.hintStay) memory.stroke()
    },
    /** Debug: the hint's count and whether it shows now. */
    hintState: () => ({ strokes: memory.strokes, coarse, on: hintOn, repick: { seen: repickMemory.seen, on: repickOn } }),
    /**
     * Per frame: the hint while aiming (and nothing else is asked), training buttons, "move the cue ball", "call
     * again". Nothing changes while a stroke starts and runs (`busy`): any layout change in those frames cost a
     * 70–110 ms frame; showing and hiding goes through `visibility` (class `off`), never `display`.
     */
    frame(s: { hint: boolean; repick?: { movable: boolean; situation: string; breakPlacement: boolean }; training: boolean; undo: boolean; replace: boolean; recall: boolean; replay: boolean; menu: boolean; busy: boolean }): void {
      if (o.hidden || s.busy) return
      if (dirty || (padNow() !== padKey && !o.pulling?.())) update()
      if (box.classList.contains('off') !== s.menu) box.classList.toggle('off', s.menu)
      // the replay button keeps its place in the bar (visibility only, never display)
      if (replayBtn.classList.contains('off') === s.replay) replayBtn.classList.toggle('off', !s.replay)
      if (replayBtn.disabled === s.replay) replayBtn.disabled = !s.replay
      const want = hintShown({ wanted: s.hint, coarse, strokes: memory.strokes })
      if (want !== hintOn) {
        hintOn = want
        hint.hidden = false
        hint.classList.toggle('off', !want)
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
      // the compact pill that the placed cue ball can still be moved (visibility only, like the hint)
      const pill = !s.menu && !!s.repick && repickMemory.want({ ...s.repick, always: o.repickAlways })
      if (pill !== repickOn) {
        repickOn = pill
        repickEl.hidden = false
        repickEl.classList.toggle('off', !pill)
      }
      if (repickEl.classList.contains('lifted') !== show) repickEl.classList.toggle('lifted', show)
      // the hint steps aside (a phone: under the pill; a mouse: the pill sits above it)
      const below = pill && want
      if (hint.classList.contains('below') !== below) hint.classList.toggle('below', below)
      if (repickEl.classList.contains('over') !== below) repickEl.classList.toggle('over', below)
    },
  }
}

/** Typing into a field (names, settings) must not switch the camera. */
export function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

let cheatChordHeld = false

/** Key C cycles the camera: one press, one step (a held key repeats), not with a modifier, not while typing or in a dialog. */
export function bindCameraKey(cycle: () => void, blocked: () => boolean = () => false): void {
  window.addEventListener('keydown', (e) => {
    if (!cheatChordHeld && (e.key === 'c' || e.key === 'C') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target) && !blocked()) cycle()
  })
}

/** Key H opens the controls help: not with a modifier, not while typing or in a dialog. */
export function bindHelpKey(open: () => void, blocked: () => boolean = () => false): void {
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'h' || e.key === 'H') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target) && !blocked()) open()
  })
}

/** Key G cycles the aim guides (off, line, ghost): one press, one step, not with a modifier, not while typing or in a dialog. */
export function bindGuideKey(cycle: () => void, blocked: () => boolean = () => false): void {
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'g' || e.key === 'G') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target) && !blocked()) cycle()
  })
}

/** Hold X + press C toggles the full-trajectory preview without cycling the camera (Shift stays purely 10× fine precision). */
export function bindCheatKey(toggle: () => void, blocked: () => boolean = () => false): void {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyX' && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target)) {
      cheatChordHeld = true
      return
    }
    if (cheatChordHeld && e.code === 'KeyC' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target) && !blocked()) {
      e.stopImmediatePropagation()
      toggle()
    }
  })
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyX') cheatChordHeld = false
  })
  window.addEventListener('blur', () => {
    cheatChordHeld = false
  })
}

/** Maximum time (ms) between the 3-finger swipe up and the follow-up 3-finger swipe down. */
export const CHEAT_SWIPE_WINDOW_MS = 1800

/**
 * Three-finger swipe up followed by three-finger swipe down on touch screens toggles the full-trajectory preview
 * (local client only). Works both as two separate swipes within CHEAT_SWIPE_WINDOW_MS and as one continuous
 * up-then-down motion; a lone swipe down never triggers.
 */
export function bindCheatSwipe(
  canvas: HTMLCanvasElement,
  toggle: () => void,
  blocked: () => boolean = () => false,
  now: () => number = () => performance.now(),
): void {
  const pts = new Map<number, { x: number; y: number }>()
  let startX: number | null = null
  let startY: number | null = null
  let armedUntil = -Infinity
  let armedInStroke = false
  let fired = false
  const avg = () => {
    let x = 0
    let y = 0
    for (const p of pts.values()) {
      x += p.x
      y += p.y
    }
    return { x: x / pts.size, y: y / pts.size }
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.size === 3) {
      const c = avg()
      startX = c.x
      startY = c.y
      armedInStroke = false
      fired = false
    } else if (pts.size > 3) {
      startX = startY = null
      armedInStroke = false
    }
  })
  window.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.size !== 3 || startX === null || startY === null || fired) return
    const c = avg()
    const dy = c.y - startY
    const dx = Math.abs(c.x - startX)
    const t = now()
    if (armedInStroke && c.y < startY) {
      startX = c.x
      startY = c.y
      armedUntil = t + CHEAT_SWIPE_WINDOW_MS
      return
    }
    if (dy <= -55 && -dy > dx * 1.3) {
      armedUntil = t + CHEAT_SWIPE_WINDOW_MS
      armedInStroke = true
      startX = c.x
      startY = c.y
      return
    }
    if (t <= armedUntil && dy >= 55 && dy > dx * 1.3) {
      armedUntil = -Infinity
      armedInStroke = false
      fired = true
      if (!blocked()) toggle()
    }
  })
  const end = (e: PointerEvent) => {
    pts.delete(e.pointerId)
    if (pts.size < 3) {
      startX = startY = null
      armedInStroke = false
      fired = false
    }
  }
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}
