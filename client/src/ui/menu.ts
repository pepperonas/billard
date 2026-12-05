import type { EightRules, GameKind } from '../../../shared/game/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import { openModal, type Modal } from './dialogs.ts'
import { bindSettingsHold, stealthSettingsDialog } from './stealth-settings.ts'
import { loadMenuScroll, saveMenuScroll } from '../app/persist.ts'
import { bindLegalLinks, LEGAL_PAGES } from './legal.ts'
import { addGlide, segBox } from './seg.ts'
import { attr, prop, txt } from './retext.ts'
import { AI_LEVELS, cleanName, EIGHT_RULES, LOCATIONS, NAME_MAX, type Location, type MenuMode } from './settings.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'
import { CODE_ALPHABET, CODE_LENGTH } from '../../../shared/net/index.ts'
import { CONTROLS_HELP, PAD_HELP, padHelpTitle, padLabels } from './hint.ts'
import type { PadVendor } from '../input/pad-nav.ts'
import { VERSION } from './about.ts'
import { createDropdown, type Dropdown } from './dropdown.ts'
import type { Account } from '../achievements/account.ts'
import type { ProfileStore } from '../achievements/profiles.ts'

/**
 * What the start menu sets up: the game, the mode (two players, against the computer, training), the players' names as
 * typed ("" = the default name) and the computer's strength (used in mode `ai`; the person is player 0 then).
 */
export type Mode = MenuMode
/** Online: create a room for the chosen game, or join one by its code. */
export type RoomAction = 'create' | 'join'
export type MenuChoice = { kind: GameKind; mode: Mode; names: [string, string]; level: AiLevel; online?: { action: RoomAction; code: string }; eightRules?: EightRules }

/**
 * The 8-ball rules segment („Regeln: Offiziell (WPA) / Kneipe“): only for 8-ball, not in training (no rules there) and
 * not when joining a room (the creator picks; the joiner gets the room's rules).
 */
export const rulesShown = (kind: GameKind, mode: Mode, action: RoomAction = 'create'): boolean =>
  kind === '8ball' && mode !== 'training' && !(mode === 'online' && action === 'join')

/**
 * Which parts of the menu a mode shows: the names, the second name field, the strength segment, the training help, the
 * room choice (online) and the code field (online, „Beitreten“ only).
 */
export function menuShows(mode: Mode, action: RoomAction = 'create'): { names: boolean; name1: boolean; level: boolean; help: boolean; room: boolean; code: boolean } {
  return { names: mode !== 'training', name1: mode === 'match', level: mode === 'ai', help: mode === 'training', room: mode === 'online', code: mode === 'online' && action === 'join' }
}

/** Offline the „Online“ mode cannot be chosen: a menu that had it falls back to two players. */
export function modeWhenOffline(mode: Mode, offline: boolean): Mode {
  return offline && mode === 'online' ? 'match' : mode
}

/** A room code as typed: upper case, only the code's alphabet (no 0/O, 1/I/L), at most 6 characters. */
export function cleanCode(s: string): string {
  return Array.from(s.toUpperCase()).filter((c) => CODE_ALPHABET.includes(c)).slice(0, CODE_LENGTH).join('')
}

/**
 * The choice "Play" hands on: the typed names cleaned; against the computer and online the second name stays as it was
 * (hidden: online the opponent brings their own); online the code as typed, cleaned.
 */
export function finishChoice(c: MenuChoice, typed: [string, string], code = c.online?.code ?? ''): MenuChoice {
  const out: MenuChoice = { ...c, names: [cleanName(typed[0]), c.mode === 'ai' || c.mode === 'online' ? c.names[1] : cleanName(typed[1])] }
  if (c.online) out.online = { action: c.online.action, code: cleanCode(code) }
  return out
}

/** The name shown for player i: the typed one, or "Spieler 1" / "Player 1" in the current language. */
export const displayName = (typed: string, i: 0 | 1): string => cleanName(typed) || tf('menu.player', { n: i + 1 })

function segment<T extends string>(legend: Key, name: string, values: readonly [T, Key][], value: T, change: (v: T) => void): HTMLElement {
  const fs = document.createElement('fieldset')
  fs.className = 'seg-row'
  const lg = txt(document.createElement('legend'), () => t(legend))
  const seg = segBox(values.length)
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
  addGlide(seg)
  fs.append(lg, seg)
  return fs
}

/**
 * The start menu: game (8-ball / snooker — the table behind it switches at once, `kind`), mode (two players / against
 * the computer with its strength / training), the players' names (against the computer only the person's), "Play" and the settings. Not dismissible: the game starts with "Play". Texts follow a
 * language change in place, so the choices and the typed names stay.
 */
export function startMenu(o: {
  choice: MenuChoice
  kind(k: GameKind): void
  location?: Location
  onLocation?: (l: Location) => void
  play(c: MenuChoice): void
  settings(): void
  /** „Anleitung“ and „Über die App“ under the settings (both or neither; debug `&noguide=1` leaves them out). */
  guide?: () => void
  achievements?: () => void
  about?: () => void
  /** Optional Google account and player profiles: sign-in bar, player management shortcut and name autocomplete. */
  account?: Account | null
  profiles?: ProfileStore | null
  /** The connection state (app/pwa.ts): offline the „Online“ mode is disabled with a hint. */
  net?: { offline(): boolean; onChange(f: () => void): () => void }
}): Modal {
  const c: MenuChoice = { ...o.choice, names: [...o.choice.names], online: { action: o.choice.online?.action ?? 'create', code: o.choice.online?.code ?? '' } }
  const room = c.online!
  const body = document.createElement('div')
  body.className = 'menu-body'
  const tag = txt(document.createElement('p'), () => t('menu.tagline'))
  tag.className = 'menu-tagline'
  const names = document.createElement('fieldset')
  names.className = 'names'
  const namesLegend = txt(document.createElement('legend'), () => t(c.mode === 'match' ? 'menu.players' : 'menu.yourName'))
  names.append(namesLegend)
  const fields: HTMLLabelElement[] = []
  const pickers: Dropdown[] = []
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
    if (o.profiles) {
      const dd = createDropdown({
        id: `name-pick-${i}`,
        className: 'dd-name-pick',
        align: 'right',
        label: () => '',
        ariaLabel: () => t('ach.players'),
        items: () =>
          (o.profiles?.list ?? []).map((p) => ({
            label: p.name,
            meta: `${Object.keys(p.unlocked).length}`,
            active: p.name.toLocaleLowerCase() === input.value.trim().toLocaleLowerCase(),
            onSelect: () => {
              input.value = p.name
              input.focus()
            },
          })),
      })
      pickers.push(dd)
      lab.append(dd.el)
    }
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
  const rulesSeg = segment('menu.rules', 'menu-rules', EIGHT_RULES.map((r) => [r, r === 'pub' ? 'rules.pub' : 'rules.wpa'] as [EightRules, Key]), c.eightRules ?? 'wpa', (r) => {
    c.eightRules = r
  })
  rulesSeg.classList.add('rules')
  // online: create a room or join one by its code (typed in upper case, only the code's letters and digits)
  const roomSeg = segment('online.room', 'menu-room', [['create', 'online.tabCreate'], ['join', 'online.tabJoin']], room.action, (a) => {
    room.action = a
    showMode()
    if (a === 'join') codeInput.focus()
  })
  roomSeg.classList.add('room')
  const codeField = document.createElement('label')
  codeField.className = 'name-field code-field'
  const codeInput = document.createElement('input')
  codeInput.type = 'text'
  codeInput.id = 'room-code'
  codeInput.maxLength = CODE_LENGTH
  codeInput.autocomplete = 'off'
  codeInput.spellcheck = false
  codeInput.inputMode = 'text'
  codeInput.autocapitalize = 'characters'
  prop(codeInput, 'placeholder', () => t('online.code'))
  attr(codeInput, 'aria-label', () => t('online.code'))
  codeInput.value = cleanCode(room.code)
  codeInput.addEventListener('input', () => {
    const v = cleanCode(codeInput.value)
    if (v !== codeInput.value) codeInput.value = v
    codeInput.removeAttribute('aria-invalid')
  })
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') play()
  })
  codeField.append(codeInput)
  const playLabel = () => (c.mode === 'online' ? t(room.action === 'join' ? 'online.join' : 'online.create') : t('menu.play'))
  let shown = false
  /** Shows or hides a row; one that comes in after the menu opened slides in (`.row-in`, only in the open menu, at rest). */
  const show = (el: HTMLElement, on: boolean) => {
    const was = !el.classList.contains('gone')
    el.classList.toggle('gone', !on)
    if (on && !was && shown) {
      el.classList.remove('row-in')
      void el.offsetWidth // restart the animation
      el.classList.add('row-in')
    }
  }
  const gameSeg = segment('menu.game', 'menu-game', [['8ball', 'menu.eight'], ['snooker', 'menu.snooker']], c.kind, (k) => {
    c.kind = k
    o.kind(k)
    showMode()
  })
  const showMode = () => {
    const v = menuShows(c.mode, room.action)
    const joining = c.mode === 'online' && room.action === 'join'
    show(gameSeg, !joining)
    if (locSeg) show(locSeg, !joining)
    show(names, v.names)
    show(fields[1]!, v.name1)
    namesLegend.textContent = t(v.name1 ? 'menu.players' : 'menu.yourName')
    show(levels, v.level)
    show(help, v.help)
    show(roomSeg, v.room)
    show(codeField, v.code)
    show(rulesSeg, rulesShown(c.kind, c.mode, room.action))
    const btn = document.getElementById('menu-play')
    if (btn) btn.textContent = playLabel()
  }
  const modeSeg = segment('menu.mode', 'menu-mode', [['match', 'menu.match'], ['ai', 'menu.ai'], ['training', 'menu.training'], ['online', 'menu.online']], c.mode, (m) => {
    c.mode = m
    showMode()
  })
  const offlineHint = txt(document.createElement('p'), () => t('menu.onlineOffline'))
  offlineHint.className = 'menu-help offline-hint gone'
  offlineHint.id = 'menu-offline'
  /** Online needs a connection: the radio is disabled with the hint while offline (a chosen „Online“ falls back). */
  const showNet = () => {
    const off = o.net?.offline() ?? false
    const radio = modeSeg.querySelector<HTMLInputElement>('#menu-mode-online')!
    radio.disabled = off
    radio.closest('label')!.classList.toggle('disabled', off)
    offlineHint.classList.toggle('gone', !off)
    const next = modeWhenOffline(c.mode, off)
    if (next !== c.mode) {
      c.mode = next
      modeSeg.querySelector<HTMLInputElement>(`#menu-mode-${next}`)!.checked = true
      showMode()
    }
  }
  const syncPickers = () => {
    const has = (o.profiles?.list.length ?? 0) > 0
    for (let i = 0; i < pickers.length; i++) {
      pickers[i]!.el.classList.toggle('gone', !has)
      fields[i]!.classList.toggle('has-pick', has)
    }
  }
  syncPickers()
  const inAndroidApp = typeof navigator !== 'undefined' && /BillardAndroidApp\//.test(navigator.userAgent)
  const acctBar = document.createElement('div')
  acctBar.className = 'menu-account'
  const drawAccount = () => {
    acctBar.replaceChildren()
    const st = o.account?.state
    if (st?.enabled && !inAndroidApp) {
      if (!st.signedIn) {
        const a = txt(document.createElement('a'), () => t('acct.signIn'))
        a.className = 'chip ach-signin'
        a.id = 'menu-signin'
        a.href = './api/google/start'
        acctBar.append(a)
      } else {
        const status = txt(document.createElement('span'), () => (o.account?.state.syncing ? t('acct.syncing') : t('acct.signedInShort')))
        status.className = 'menu-account-status'
        status.id = 'menu-account-status'
        acctBar.append(status)
      }
    }
    if (o.achievements) {
      const btn = txt(document.createElement('button'), () => t(st?.signedIn ? 'ach.manageAccount' : 'ach.manage'))
      btn.type = 'button'
      btn.className = 'chip'
      btn.id = 'menu-players'
      btn.addEventListener('click', o.achievements)
      acctBar.append(btn)
    }
    acctBar.classList.toggle('gone', acctBar.childElementCount === 0)
  }
  drawAccount()
  const locSeg = o.onLocation
    ? segment(
        'settings.location',
        'menu-location',
        LOCATIONS.map((l) => [l, l === 'miami' ? 'location.miami' : l === 'dive' ? 'location.dive' : 'location.club'] as [Location, Key]),
        o.location ?? 'club',
        (l) => o.onLocation?.(l),
      )
    : null
  body.append(
    tag,
    gameSeg,
    ...(locSeg ? [locSeg] : []),
    modeSeg,
    offlineHint,
    roomSeg,
    codeField,
    rulesSeg,
    levels,
    names,
    help,
    acctBar,
  )
  let m: Modal | null = null
  // the connection, account and profiles can change while the menu is open: follow them, and stop on close
  const unsubscribe = o.net?.onChange(showNet)
  const unsubAcct = o.account?.onChange(() => {
    drawAccount()
    syncPickers()
  })
  const unsubProfiles = o.profiles?.onChange(syncPickers)
  function play(): void {
    if (c.mode === 'online' && o.net?.offline()) return
    const done = finishChoice(c, [inputs[0]!.value, inputs[1]!.value], codeInput.value)
    // a code has all its characters, or „Beitreten“ stays here with the field marked
    if (done.mode === 'online' && done.online!.action === 'join' && done.online!.code.length !== CODE_LENGTH) {
      codeInput.setAttribute('aria-invalid', 'true')
      codeInput.focus()
      return
    }
    m?.close()
    o.play(done)
  }
  m = openModal({
    title: () => t('menu.title'),
    className: 'menu start',
    body,
    dismissible: false,
    onClose: () => {
      for (const p of pickers) p.destroy()
      unsubscribe?.()
      unsubAcct?.()
      unsubProfiles?.()
    },
    buttons: [
      { label: playLabel, primary: true, id: 'menu-play', onClick: play },
      { label: () => t('menu.settings'), id: 'menu-settings', onClick: o.settings },
      ...menuExtras(o).map(([id, key, f]) => ({ label: () => t(key), id, extra: true, onClick: f })),
    ],
    focus: () => (c.mode === 'online' && room.action === 'join' && codeInput.value.length !== CODE_LENGTH ? codeInput : document.getElementById('menu-play')),
  })
  m.el.append(legalFooter())
  bindSettingsHold(m.el.querySelector('#menu-settings'), () => void stealthSettingsDialog())
  // Persist and restore scroll position inside the start menu across page reloads
  const savedScroll = loadMenuScroll()
  if (savedScroll > 0) requestAnimationFrame(() => (m!.el.scrollTop = savedScroll))
  m.el.addEventListener('scroll', () => saveMenuScroll(m!.el.scrollTop), { passive: true })
  showMode()
  showNet()
  shown = true
  return m
}

/** The start menu's buttons under „Spielen“ and „Einstellungen“: the guide and the about dialog (id, label, action). */
export function menuExtras(o: { guide?: () => void; about?: () => void; achievements?: () => void }): [string, Key, () => void][] {
  const out: [string, Key, () => void][] = []
  if (o.guide) out.push(['menu-guide', 'menu.guide', o.guide])
  if (o.about) out.push(['menu-about', 'menu.about', o.about])
  if (o.achievements) out.push(['menu-achievements', 'menu.achievements', o.achievements])
  return out
}

/** The legal links under the start menu: the privacy notice and the imprint, both pages of this site (opened as dialogs). */
export const LEGAL_LINKS: readonly { id: string; key: Key; href: string }[] = [
  { id: 'menu-privacy', key: 'menu.privacy', href: LEGAL_PAGES.privacy },
  { id: 'menu-imprint', key: 'menu.imprint', href: LEGAL_PAGES.imprint },
]

function legalFooter(): HTMLElement {
  const foot = document.createElement('nav')
  foot.className = 'menu-legal'
  attr(foot, 'aria-label', () => `${t('menu.privacy')} · ${t('menu.imprint')}`)
  for (const l of LEGAL_LINKS) {
    const a = txt(document.createElement('a'), () => t(l.key))
    a.id = l.id
    a.href = l.href
    foot.append(a)
  }
  const ver = document.createElement('span')
  ver.className = 'menu-version'
  ver.id = 'menu-version'
  ver.textContent = `v${VERSION}`
  foot.append(ver)
  // a plain click opens the text as a dialog; the address stays for no-JS visitors, crawlers and a new tab
  bindLegalLinks(foot)
  return foot
}

/**
 * The pause menu (Escape or the menu button): resume (also Escape), settings, a new game (not online), the main menu.
 * `rules`: the 8-ball rules played, as a line („Regeln: Offiziell (WPA)“); none for snooker and training.
 */
export function pauseMenu(o: { resume(): void; settings(): void; controls?: () => void; achievements?: () => void; newGame(): void; main(): void; online?: boolean; rules?: () => string }): Modal {
  let m: Modal | null = null
  const close = (f: () => void) => () => {
    m?.close()
    f()
  }
  m = openModal({
    title: () => t('menu.paused'),
    className: 'menu pause',
    ...(o.rules ? { body: o.rules } : {}),
    dismissible: true,
    onDismiss: o.resume,
    buttons: [
      { label: () => t('menu.resume'), primary: true, id: 'pause-resume', onClick: close(o.resume) },
      { label: () => t('menu.settings'), id: 'pause-settings', onClick: o.settings },
      ...(o.controls ? [{ label: () => t('menu.controls'), id: 'pause-controls', onClick: o.controls }] : []),
      ...(o.achievements ? [{ label: () => t('menu.achievements'), id: 'pause-achievements', onClick: o.achievements }] : []),
      ...(o.online ? [] : [{ label: () => t('menu.newGame'), id: 'pause-new', onClick: close(o.newGame) }]),
      { label: () => t(o.online ? 'online.leave' : 'menu.main'), id: 'pause-main', onClick: close(o.main) },
    ],
  })
  const ver = document.createElement('p')
  ver.className = 'menu-version pause-version'
  ver.id = 'pause-version'
  ver.textContent = `v${VERSION}`
  m.el.append(ver)
  bindSettingsHold(m.el.querySelector('#pause-settings'), () => void stealthSettingsDialog())
  return m
}

/**
 * The controls help (pause menu → „Bedienung“): what the aiming hint used to say and the ball-in-hand gestures, in
 * short lines per section. Stacked over the pause menu; Escape or „Fertig“ closes it and gives the focus back.
 */
export function controlsHelp(vendor: () => PadVendor = () => 'xbox'): Modal {
  const body = document.createElement('div')
  body.className = 'controls-help'
  for (const s of CONTROLS_HELP) {
    const h = txt(document.createElement('h3'), () => t(s.title))
    const ul = document.createElement('ul')
    for (const k of s.lines) ul.append(txt(document.createElement('li'), () => t(k)))
    body.append(h, ul)
  }
  // the controller: the glyphs of the pad pressed last (Xbox's before any)
  const h = txt(document.createElement('h3'), () => padHelpTitle(vendor()))
  const ul = document.createElement('ul')
  ul.className = 'pad-help'
  ul.dataset.vendor = vendor()
  for (const k of PAD_HELP) ul.append(txt(document.createElement('li'), () => tf(k, padLabels(vendor()))))
  body.append(h, ul)
  let m: Modal | null = null
  m = openModal({
    title: () => t('menu.controls'),
    className: 'menu controls',
    body,
    dismissible: true,
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'controls-done', onClick: () => m?.close() }],
  })
  return m
}
