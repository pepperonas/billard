import type { GameKind } from '../../../shared/game/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import { openModal, type Modal } from './dialogs.ts'
import { attr, prop, txt } from './retext.ts'
import { AI_LEVELS, cleanName, NAME_MAX, type MenuMode } from './settings.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'

/**
 * What the start menu sets up: the game, the mode (two players, against the computer, training), the players' names as
 * typed ("" = the default name) and the computer's strength (used in mode `ai`; the person is player 0 then).
 */
export type Mode = MenuMode
export type MenuChoice = { kind: GameKind; mode: Mode; names: [string, string]; level: AiLevel }

/** Which parts of the menu a mode shows: the names, the second name field, the strength segment, the training help. */
export function menuShows(mode: Mode): { names: boolean; name1: boolean; level: boolean; help: boolean } {
  return { names: mode !== 'training', name1: mode === 'match', level: mode === 'ai', help: mode === 'training' }
}

/** The choice "Play" hands on: the typed names cleaned; against the computer the second name stays as it was (hidden). */
export function finishChoice(c: MenuChoice, typed: [string, string]): MenuChoice {
  return { ...c, names: [cleanName(typed[0]), c.mode === 'ai' ? c.names[1] : cleanName(typed[1])] }
}

/** The name shown for player i: the typed one, or "Spieler 1" / "Player 1" in the current language. */
export const displayName = (typed: string, i: 0 | 1): string => cleanName(typed) || tf('menu.player', { n: i + 1 })

function segment<T extends string>(legend: Key, name: string, values: readonly [T, Key][], value: T, change: (v: T) => void): HTMLElement {
  const fs = document.createElement('fieldset')
  fs.className = 'seg-row'
  const lg = txt(document.createElement('legend'), () => t(legend))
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
    lab.append(input, txt(document.createElement('span'), () => t(k)))
    seg.append(lab)
  }
  fs.append(lg, seg)
  return fs
}

/**
 * The start menu: game (8-ball / snooker — the table behind it switches at once, `kind`), mode (two players / against
 * the computer with its strength / training), the players' names (against the computer only the person's), "Play" and the settings. Not dismissible: the game starts with "Play". Texts follow a
 * language change in place, so the choices and the typed names stay.
 */
export function startMenu(o: { choice: MenuChoice; kind(k: GameKind): void; play(c: MenuChoice): void; settings(): void }): Modal {
  const c: MenuChoice = { ...o.choice, names: [...o.choice.names] }
  const body = document.createElement('div')
  body.className = 'menu-body'
  const tag = txt(document.createElement('p'), () => t('menu.tagline'))
  tag.className = 'menu-tagline'
  const names = document.createElement('fieldset')
  names.className = 'names'
  names.append(txt(document.createElement('legend'), () => t('menu.players')))
  const fields: HTMLLabelElement[] = []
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
    prop(input, 'placeholder', () => tf('menu.player', { n: i + 1 }))
    attr(input, 'aria-label', () => tf('menu.nameLabel', { n: i + 1 }))
    input.value = c.names[i]
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') play()
    })
    lab.append(dot, input)
    names.append(lab)
    fields.push(lab)
    return input
  })
  const help = txt(document.createElement('p'), () => t('menu.trainingHelp'))
  help.className = 'menu-help'
  const levels = segment('menu.level', 'menu-level', AI_LEVELS.map((l) => [String(l), `ai.level${l}`] as [string, Key]), String(c.level), (l) => {
    c.level = Number(l) as AiLevel
  })
  levels.classList.add('levels')
  const showMode = () => {
    const v = menuShows(c.mode)
    names.classList.toggle('gone', !v.names)
    fields[1]!.classList.toggle('gone', !v.name1)
    levels.classList.toggle('gone', !v.level)
    help.classList.toggle('gone', !v.help)
  }
  body.append(
    tag,
    segment('menu.game', 'menu-game', [['8ball', 'menu.eight'], ['snooker', 'menu.snooker']], c.kind, (k) => {
      c.kind = k
      o.kind(k)
    }),
    segment('menu.mode', 'menu-mode', [['match', 'menu.match'], ['ai', 'menu.ai'], ['training', 'menu.training']], c.mode, (m) => {
      c.mode = m
      showMode()
    }),
    levels,
    names,
    help,
  )
  showMode()
  let m: Modal | null = null
  function play(): void {
    const done = finishChoice(c, [inputs[0]!.value, inputs[1]!.value])
    m?.close()
    o.play(done)
  }
  m = openModal({
    title: () => t('menu.title'),
    className: 'menu start',
    body,
    dismissible: false,
    buttons: [
      { label: () => t('menu.play'), primary: true, id: 'menu-play', onClick: play },
      { label: () => t('menu.settings'), id: 'menu-settings', onClick: o.settings },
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
    title: () => t('menu.paused'),
    className: 'menu pause',
    dismissible: true,
    onDismiss: o.resume,
    buttons: [
      { label: () => t('menu.resume'), primary: true, id: 'pause-resume', onClick: close(o.resume) },
      { label: () => t('menu.settings'), id: 'pause-settings', onClick: o.settings },
      { label: () => t('menu.newGame'), id: 'pause-new', onClick: close(o.newGame) },
      { label: () => t('menu.main'), id: 'pause-main', onClick: close(o.main) },
    ],
  })
  return m
}
