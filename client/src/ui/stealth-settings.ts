import { t, type Key } from '../i18n.ts'
import {
  loadStealthConfig,
  saveStealthConfig,
  type StealthConfig,
  type StealthMode,
  type StealthStrength,
} from '../input/stealth-cheat.ts'
import { openModal, type Modal } from './dialogs.ts'
import { txt } from './retext.ts'
import { addGlide, segBox } from './seg.ts'

/** Duration (ms) the settings button must be held to open the hidden stealth settings dialog. */
export const STEALTH_HOLD_MS = 3000

function seg<T extends string>(legend: Key, name: string, values: readonly [T, Key][], value: T, change: (v: T) => void): HTMLElement {
  const fs = document.createElement('fieldset')
  fs.className = 'seg-row'
  fs.append(txt(document.createElement('legend'), () => t(legend)))
  const s = segBox(values.length)
  for (const [v, k] of values) {
    const lab = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = name
    input.value = v
    input.id = `${name}-${v}`
    input.checked = v === value
    input.addEventListener('change', () => input.checked && change(v))
    lab.append(input, txt(document.createElement('span'), () => t(k)))
    s.append(lab)
  }
  addGlide(s)
  fs.append(s)
  return fs
}

type StealthClipId = 'traj' | 'lens' | 'pad'

/**
 * Hidden settings dialog (opened by holding the Settings button for 3 s via pointer or controller A/✕).
 * Includes compact looping demo clips + activation reference for all hidden modes.
 * Fully navigable with controller D-pad / stick, A and B.
 */
export function stealthSettingsDialog(onChange?: (cfg: StealthConfig) => void): Modal {
  let cfg = loadStealthConfig()
  const update = (next: StealthConfig) => {
    cfg = next
    saveStealthConfig(cfg)
    onChange?.(cfg)
  }
  const body = document.createElement('div')
  body.className = 'settings'

  let activeClip: StealthClipId = 'traj'
  const stage = document.createElement('div')
  stage.className = 'stealth-stage'
  const video = document.createElement('video')
  video.className = 'stealth-video'
  video.muted = true
  video.loop = true
  video.playsInline = true
  video.autoplay = true
  video.preload = 'metadata'
  stage.append(video)

  const caption = document.createElement('p')
  caption.className = 'stealth-caption'

  const showClip = (id: StealthClipId) => {
    activeClip = id
    stage.classList.toggle('portrait', id === 'lens')
    const base = `./help/fb-${id}`
    video.poster = `${base}.jpg`
    if (!video.src.endsWith(`/help/fb-${id}.mp4`)) {
      video.src = `${base}.mp4`
      video.load()
    }
    void video.play().catch(() => {})
    caption.textContent = t(`stealth.clip.${id}` as Key)
  }

  body.append(
    seg<StealthMode>(
      'stealth.mode',
      'stealth-mode',
      [
        ['both', 'stealth.both'],
        ['lens', 'stealth.lens'],
        ['rumble', 'stealth.rumble'],
      ],
      cfg.mode,
      (mode) => update({ ...cfg, mode }),
    ),
    seg<StealthStrength>(
      'stealth.strength',
      'stealth-strength',
      [
        ['subtle', 'stealth.subtle'],
        ['medium', 'stealth.medium'],
        ['strong', 'stealth.strong'],
      ],
      cfg.strength,
      (strength) => update({ ...cfg, strength }),
    ),
    seg<StealthClipId>(
      'stealth.demos',
      'stealth-demo',
      [
        ['traj', 'stealth.tab.traj'],
        ['lens', 'stealth.tab.lens'],
        ['pad', 'stealth.tab.pad'],
      ],
      activeClip,
      showClip,
    ),
    stage,
    caption,
  )
  showClip(activeClip)

  let m: Modal | null = null
  m = openModal({
    title: () => t('stealth.title'),
    className: 'settings-dialog stealth-dialog',
    body,
    dismissible: true,
    onClose: () => {
      video.pause()
      video.removeAttribute('src')
      video.load()
    },
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'stealth-done', onClick: () => m?.close() }],
  })
  return m
}

/**
 * Binds a 3-second hold on a Settings button (mouse/touch pointer hold + controller `stealth-hold` event)
 * to open the hidden stealth settings without triggering the normal Settings dialog.
 */
export function bindSettingsHold(btn: HTMLElement | null, onOpen: () => void, holdMs = STEALTH_HOLD_MS): void {
  if (!btn) return
  btn.dataset.stealthHold = '1'
  let timer: number | null = null
  let fired = false
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    fired = false
    clear()
    timer = window.setTimeout(() => {
      timer = null
      fired = true
      onOpen()
    }, holdMs)
  })
  btn.addEventListener('pointerup', clear)
  btn.addEventListener('pointercancel', clear)
  btn.addEventListener('pointerleave', clear)
  btn.addEventListener(
    'click',
    (e) => {
      if (fired) {
        fired = false
        e.stopImmediatePropagation()
        e.preventDefault()
      }
    },
    true,
  )
  btn.addEventListener('stealth-hold', () => {
    clear()
    fired = false
    onOpen()
  })
}
