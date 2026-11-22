import type { GameKind } from '../../../shared/game/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import { openModal, type Modal } from './dialogs.ts'

/** What the start menu sets up: the game, the mode and the players' names. */
export type Mode = 'match' | 'training'
export type MenuChoice = { kind: GameKind; mode: Mode; names: [string, string] }

export const NAME_MAX = 16
/** A name as typed, cleaned: trimmed, at most NAME_MAX characters, the default ("Spieler 1") when empty. */
export function cleanName(raw: string, i: 0 | 1): string {
  const s = raw.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
  return s || tf('menu.player', { n: i + 1 })
}

function segment<T extends string>(legend: Key, name: string, values: readonly [T, Key][], value: T, change: (v: T) => void): HTMLElement {
  const fs = document.createElement('fieldset')
  fs.className = 'seg-row'
  const lg = document.createElement('legend')
  lg.textContent = t(legend)
  const seg = document.createElement('div')
  seg.className = 'seg big'
  for (const [v, k] of values) {
    const lab = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = name
    input.value = v
    input.id = `${name}-${v}`
    input.checked = v === value
    input.addEventListener('change', () => input.checked && change(v))
    const span = document.createElement('span')
    span.textContent = t(k)
    lab.append(input, span)
    seg.append(lab)
  }
  fs.append(lg, seg)
  return fs
}

/**
 * The start menu: game (8-ball / snooker — the table behind it switches at once, `kind`), mode (two players /
 * training), the players' names, "Play" and the settings. Not dismissible: the game starts with "Play".
 */
export function startMenu(o: { choice: MenuChoice; kind(k: GameKind): void; play(c: MenuChoice): void; settings(): void }): Modal {
  const c: MenuChoice = { ...o.choice, names: [...o.choice.names] }
  const body = document.createElement('div')
  body.className = 'menu-body'
  const tag = document.createElement('p')
  tag.className = 'menu-tagline'
  tag.textContent = t('menu.tagline')
  const names = document.createElement('fieldset')
  names.className = 'names'
  const lg = document.createElement('legend')
  lg.textContent = t('menu.players')
  names.append(lg)
  const inputs = ([0, 1] as const).map((i) => {
    const lab = document.createElement('label')
    lab.className = 'name-field'
    const dot = document.createElement('span')
    dot.className = `name-dot p${i}`
    dot.setAttribute('aria-hidden', 'true')
    const input = document.createElement('input')
    input.type = 'text'
    input.id = `name-${i}`
    input.maxLength = NAME_MAX
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = tf('menu.player', { n: i + 1 })
    input.setAttribute('aria-label', tf('menu.nameLabel', { n: i + 1 }))
    const typed = c.names[i]
    input.value = typed === tf('menu.player', { n: i + 1 }) ? '' : typed
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') play()
    })
    lab.append(dot, input)
    names.append(lab)
    return input
  })
  const help = document.createElement('p')
  help.className = 'menu-help'
  help.textContent = t('menu.trainingHelp')
  const showMode = () => {
    names.hidden = c.mode !== 'match'
    help.hidden = c.mode !== 'training'
  }
  body.append(
    tag,
    segment('menu.game', 'menu-game', [['8ball', 'menu.eight'], ['snooker', 'menu.snooker']], c.kind, (k) => {
      c.kind = k
      o.kind(k)
    }),
    segment('menu.mode', 'menu-mode', [['match', 'menu.match'], ['training', 'menu.training']], c.mode, (m) => {
      c.mode = m
      showMode()
    }),
    names,
    help,
  )
  showMode()
  let m: Modal | null = null
  function play(): void {
    c.names = [cleanName(inputs[0]!.value, 0), cleanName(inputs[1]!.value, 1)]
    m?.close()
    o.play(c)
  }
  m = openModal({
    title: t('menu.title'),
    className: 'menu start',
    body,
    dismissible: false,
    buttons: [
      { label: t('menu.play'), primary: true, id: 'menu-play', onClick: play },
      { label: t('menu.settings'), id: 'menu-settings', onClick: o.settings },
    ],
    focus: () => document.getElementById('menu-play'),
  })
  return m
}

/** The pause menu (Escape or the menu button): resume (also Escape), settings, a new game, the main menu. */
export function pauseMenu(o: { resume(): void; settings(): void; newGame(): void; main(): void }): Modal {
  let m: Modal | null = null
  const close = (f: () => void) => () => {
    m?.close()
    f()
  }
  m = openModal({
    title: t('menu.paused'),
    className: 'menu pause',
    dismissible: true,
    onDismiss: o.resume,
    buttons: [
      { label: t('menu.resume'), primary: true, id: 'pause-resume', onClick: close(o.resume) },
      { label: t('menu.settings'), id: 'pause-settings', onClick: o.settings },
      { label: t('menu.newGame'), id: 'pause-new', onClick: close(o.newGame) },
      { label: t('menu.main'), id: 'pause-main', onClick: close(o.main) },
    ],
  })
  return m
}
