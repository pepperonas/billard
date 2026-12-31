import type { EightRules, GameKind } from '../../../shared/game/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import { openModal, type Modal } from './dialogs.ts'
import { bindSettingsHold, stealthSettingsDialog } from './stealth-settings.ts'
import { loadMenuScroll, saveMenuScroll } from '../app/persist.ts'
import { bindLegalLinks, LEGAL_PAGES } from './legal.ts'
import { addGlide, segBox } from './seg.ts'
import { attr, prop, txt } from './retext.ts'
import { AI_LEVELS, cleanName, EIGHT_RULES, LOCATIONS, NAME_MAX, type LastGame, type Location, type MenuMode } from './settings.ts'
import { GAME_ART, MODE_ICON, RAIL_ICON } from './menu-art.ts'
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

/** What a choice comes down to: the parts that name a game („8-Ball gegen KI, Profi – Route 66“). */
export function lastOf(c: MenuChoice, location: Location): LastGame {
  return { kind: c.kind, mode: c.mode, level: c.level, eightRules: c.eightRules ?? 'wpa', location }
}
/** Both would start the same game: a strength counts only against the computer, the rules only where they are asked. */
export function sameGame(a: LastGame, b: LastGame): boolean {
  return a.kind === b.kind && a.mode === b.mode && a.location === b.location && (a.mode !== 'ai' || a.level === b.level) && (!rulesShown(a.kind, a.mode) || a.eightRules === b.eightRules)
}
const LOCATION_NAME: Record<Location, Key> = { club: 'location.club', miami: 'location.miami', dive: 'location.dive' }
/** A game in one line: „8-Ball gegen KI, Profi“, with the pub rules „8-Ball zu zweit, Kneipenregeln“. */
export function gameLine(g: LastGame): string {
  const game = t(g.kind === '8ball' ? 'menu.eight' : 'menu.snooker')
  const line = tf(g.mode === 'ai' ? 'menu.lineAi' : g.mode === 'match' ? 'menu.lineMatch' : g.mode === 'online' ? 'menu.lineOnline' : 'menu.lineTraining', { game, level: t(`ai.level${g.level}` as Key) })
  return rulesShown(g.kind, g.mode) && g.eightRules === 'pub' ? `${line}, ${t('rules.short.pub')}` : line
}

/** The name shown for player i: the typed one, or "Spieler 1" / "Player 1" in the current language. */
export const displayName = (typed: string, i: 0 | 1): string => cleanName(typed) || tf('menu.player', { n: i + 1 })

/** The visible name left of a row (the legend, for screen readers, cannot sit in the row's grid). */
function rowLabel(text: () => string): HTMLElement {
  const s = txt(document.createElement('span'), text)
  s.className = 'row-label'
  s.setAttribute('aria-hidden', 'true')
  return s
}

/**
 * A choice as real radio buttons. `look`: 'seg' = a plain segment, 'game' | 'room' | 'mode' = cards with a drawing, a
 * picture or an icon (`art`: trusted markup, decoration). `quiet`: the legend only for screen readers (the cards say it).
 */
function choices<T extends string>(o: { legend: Key; name: string; values: readonly { v: T; key: Key; art?: string; sub?: Key }[]; value: T; change(v: T): void; look?: 'seg' | 'game' | 'room' | 'mode' }): HTMLFieldSetElement {
  const look = o.look ?? 'seg'
  const fs = document.createElement('fieldset')
  fs.className = look === 'seg' ? 'seg-row' : `cards cards-${look}`
  const lg = txt(document.createElement('legend'), () => t(o.legend))
  lg.className = 'sr-only'
  const seg = look === 'seg' ? segBox(o.values.length) : document.createElement('div')
  if (look !== 'seg') seg.className = 'cards-row'
  for (const { v, key, art, sub } of o.values) {
    const lab = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = o.name
    input.value = v
    input.id = `${o.name}-${v}`
    input.checked = v === o.value
    input.addEventListener('change', () => input.checked && o.change(v))
    if (look === 'seg') lab.append(input, txt(document.createElement('span'), () => t(key)))
    else {
      const card = document.createElement('span')
      card.className = 'card'
      card.dataset.v = v
      if (art) card.innerHTML = art
      const name = txt(document.createElement('span'), () => t(key))
      name.className = 'card-name'
      card.append(name)
      if (sub) {
        const s = txt(document.createElement('span'), () => t(sub))
        s.className = 'card-sub'
        card.append(s)
      }
      lab.append(input, card)
    }
    seg.append(lab)
  }
  if (look === 'seg') addGlide(seg)
  fs.append(lg, ...(look === 'seg' ? [rowLabel(() => t(o.legend))] : []), seg)
  return fs
}

/**
 * The start menu. On the left what the evening looks like: the game (8-ball / snooker — the table behind switches at once,
 * `kind`) and the room as a picture (`onLocation`, live as well). On the right who plays: the opponent, then only the
 * rows that choice needs (strength, 8-ball rules, names, the online room). „Spielen“ names the game it starts; „Wie
 * zuletzt“ (`last`) shows only while something else is chosen. Statistics, achievements, guide, settings and about are
 * the doors below. Not dismissible. Texts follow a language change in place, so the choices and the typed names stay.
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
  /** The statistics and the achievements, of the player typed in the first name field. */
  stats?: (name: string) => void
  achievements?: (name: string) => void
  about?: () => void
  /** The game played last on this device. */
  last?: LastGame | null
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
  const names = document.createElement('fieldset')
  names.className = 'names'
  const namesLegend = txt(document.createElement('legend'), () => t(c.mode === 'match' ? 'menu.players' : 'menu.yourName'))
  namesLegend.className = 'sr-only'
  const namesLabel = rowLabel(() => t(c.mode === 'match' ? 'menu.players' : 'menu.nameRow'))
  names.append(namesLegend, namesLabel)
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
  const levels = choices({
    legend: 'menu.level',
    name: 'menu-level',
    values: AI_LEVELS.map((l) => ({ v: String(l), key: `ai.level${l}` as Key })),
    value: String(c.level),
    change: (l) => {
      c.level = Number(l) as AiLevel
      showGo()
    },
  })
  levels.classList.add('levels')
  const rulesSeg = choices<EightRules>({
    legend: 'menu.rules',
    name: 'menu-rules',
    values: EIGHT_RULES.map((v) => ({ v, key: v === 'pub' ? 'rules.pub' : 'rules.wpa' })),
    value: c.eightRules ?? 'wpa',
    change: (v) => {
      c.eightRules = v
      showGo()
    },
  })
  rulesSeg.classList.add('rules')
  // online: create a room or join one by its code (typed in upper case, only the code's letters and digits)
  const roomSeg = choices<RoomAction>({
    legend: 'online.room',
    name: 'menu-room',
    values: [{ v: 'create', key: 'online.tabCreate' }, { v: 'join', key: 'online.tabJoin' }],
    value: room.action,
    change: (a) => {
      room.action = a
      showMode()
      if (a === 'join') codeInput.focus()
    },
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
  let location: Location = o.location ?? 'club'
  // the primary action: „Spielen“ with the game it starts under it, and beside it the last game when another is chosen
  const go = document.createElement('div')
  go.className = 'menu-go'
  const goButton = (id: string, cls: string, click: () => void) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.id = id
    b.className = cls
    const label = document.createElement('span')
    label.className = 'go-label'
    const what = document.createElement('span')
    what.className = 'go-what'
    b.append(label, what)
    b.addEventListener('click', click)
    go.append(b)
    return { b, label, what }
  }
  const playBtn = goButton('menu-play', 'btn primary', () => play())
  const againBtn = goButton('menu-again', 'btn', () => playLast())
  txt(playBtn.label, () => playLabel())
  txt(playBtn.what, () => (c.mode === 'online' && room.action === 'join' ? '' : gameLine(lastOf(c, location))))
  txt(againBtn.label, () => t('menu.again'))
  txt(againBtn.what, () => (o.last ? gameLine(o.last) : ''))
  const showGo = () => {
    playBtn.label.textContent = playLabel()
    playBtn.what.textContent = c.mode === 'online' && room.action === 'join' ? '' : gameLine(lastOf(c, location))
    const other = !!o.last && !(c.mode === 'online' && room.action === 'join') && !sameGame(o.last, lastOf(c, location)) && !(o.last.mode === 'online' && (o.net?.offline() ?? false))
    againBtn.b.classList.toggle('gone', !other)
    if (o.last) againBtn.b.title = `${gameLine(o.last)} – ${t(LOCATION_NAME[o.last.location])}`
  }
  const gameSeg = choices({
    legend: 'menu.game',
    name: 'menu-game',
    look: 'game',
    values: [{ v: '8ball', key: 'menu.eight', art: GAME_ART['8ball'], sub: 'menu.eightSub' }, { v: 'snooker', key: 'menu.snooker', art: GAME_ART.snooker, sub: 'menu.snookerSub' }],
    value: c.kind,
    change: (k: GameKind) => {
      c.kind = k
      o.kind(k)
      showMode()
    },
  })
  const showMode = () => {
    const v = menuShows(c.mode, room.action)
    const joining = c.mode === 'online' && room.action === 'join'
    // who joins plays the game and the room the other one chose: both stay in sight, but are not theirs to pick
    scene.classList.toggle('given', joining)
    for (const f of [gameSeg, locSeg]) if (f) f.disabled = joining
    show(givenNote, joining)
    show(names, v.names)
    show(fields[1]!, v.name1)
    namesLegend.textContent = t(v.name1 ? 'menu.players' : 'menu.yourName')
    namesLabel.textContent = t(v.name1 ? 'menu.players' : 'menu.nameRow')
    show(levels, v.level)
    show(help, v.help)
    show(roomSeg, v.room)
    show(codeField, v.code)
    show(rulesSeg, rulesShown(c.kind, c.mode, room.action))
    showGo()
  }
  const modeSeg = choices<Mode>({
    legend: 'menu.mode',
    name: 'menu-mode',
    look: 'mode',
    values: [{ v: 'ai', key: 'menu.ai', art: MODE_ICON.ai }, { v: 'match', key: 'menu.match', art: MODE_ICON.match }, { v: 'online', key: 'menu.online', art: MODE_ICON.online }, { v: 'training', key: 'menu.training', art: MODE_ICON.training }],
    value: c.mode,
    change: (m) => {
      c.mode = m
      showMode()
    },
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
    } else showGo()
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
    acctBar.classList.toggle('gone', acctBar.childElementCount === 0)
  }
  drawAccount()
  const locSeg = o.onLocation
    ? choices<Location>({
        legend: 'settings.location',
        name: 'menu-location',
        look: 'room',
        values: LOCATIONS.map((l) => ({ v: l, key: LOCATION_NAME[l], art: `<img src="./assets/menu/${l}.webp" alt="" width="480" height="320" decoding="async" draggable="false">` })),
        value: location,
        change: (l) => {
          location = l
          o.onLocation?.(l)
          showGo()
        },
      })
    : null
  const column = (cls: string, ...kids: (HTMLElement | null)[]) => {
    const d = document.createElement('div')
    d.className = cls
    d.append(...kids.filter((k): k is HTMLElement => k !== null))
    return d
  }
  const rows = column('menu-rows', offlineHint, roomSeg, codeField, levels, rulesSeg, names, help)
  const givenNote = txt(document.createElement('p'), () => t('online.given'))
  givenNote.className = 'menu-help given-note gone'
  const scene = column('menu-scene', gameSeg, locSeg, givenNote)
  body.append(acctBar, scene, column('menu-setup', modeSeg, rows, go), rail(o, () => inputs[0]!.value))
  let m: Modal | null = null
  // the connection, account and profiles can change while the menu is open: follow them, and stop on close
  const unsubscribe = o.net?.onChange(showNet)
  const unsubAcct = o.account?.onChange(() => {
    drawAccount()
    syncPickers()
  })
  const unsubProfiles = o.profiles?.onChange(syncPickers)
  /** „Wie zuletzt“: the last game's choices, then as „Spielen“ (the typed names stay). */
  function playLast(): void {
    const l = o.last
    if (!l) return
    Object.assign(c, { kind: l.kind, mode: l.mode, level: l.level, eightRules: l.eightRules })
    room.action = 'create'
    if (l.location !== location) o.onLocation?.((location = l.location))
    play()
  }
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

/** The start menu's doors below the choices: statistics, achievements, guide, settings, about (id, label, action). */
export function menuExtras(o: { stats?: () => void; achievements?: () => void; guide?: () => void; settings?: () => void; about?: () => void }): { id: string; key: Key; icon: keyof typeof RAIL_ICON; act: () => void }[] {
  const all = [['stats', 'menu.stats', o.stats], ['achievements', 'menu.achievements', o.achievements], ['guide', 'menu.guide', o.guide], ['settings', 'menu.settings', o.settings], ['about', 'menu.about', o.about]] as const
  return all.flatMap(([icon, key, act]) => (act ? [{ id: `menu-${icon}`, key, icon, act }] : []))
}

function rail(o: { stats?: (n: string) => void; achievements?: (n: string) => void; guide?: () => void; settings(): void; about?: () => void }, name: () => string): HTMLElement {
  const nav = document.createElement('nav')
  nav.className = 'menu-rail'
  attr(nav, 'aria-label', () => t('menu.more'))
  const { stats, achievements } = o
  for (const x of menuExtras({ guide: o.guide, settings: o.settings, about: o.about, ...(stats ? { stats: () => stats(name()) } : {}), ...(achievements ? { achievements: () => achievements(name()) } : {}) })) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'btn rail-btn'
    b.id = x.id
    b.innerHTML = RAIL_ICON[x.icon]
    b.append(txt(document.createElement('span'), () => t(x.key)))
    b.addEventListener('click', x.act)
    nav.append(b)
  }
  return nav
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
 * The pause menu (Escape or the menu button): resume (also Escape) on its own, then settings, controls, statistics,
 * achievements and a new game (not online) two by two, the main menu last. `line`: what is being played („8-Ball gegen
 * KI, Profi“), `rules`: the 8-ball rules played („Regeln: Offiziell (WPA)“; none for snooker and training).
 */
export function pauseMenu(o: { resume(): void; settings(): void; controls?: () => void; stats?: () => void; achievements?: () => void; newGame(): void; main(): void; online?: boolean; line?: () => string; rules?: () => string }): Modal {
  let m: Modal | null = null
  const close = (f: () => void) => () => {
    m?.close()
    f()
  }
  const about = [o.line, o.rules].filter((f): f is () => string => !!f)
  m = openModal({
    title: () => t('menu.paused'),
    className: 'menu pause',
    ...(about.length ? { body: () => about.map((f) => f()).join('\n') } : {}),
    dismissible: true,
    onDismiss: o.resume,
    buttons: [
      { label: () => t('menu.resume'), primary: true, id: 'pause-resume', onClick: close(o.resume) },
      { label: () => t('menu.settings'), id: 'pause-settings', onClick: o.settings },
      ...(o.controls ? [{ label: () => t('menu.controls'), id: 'pause-controls', onClick: o.controls }] : []),
      ...(o.stats ? [{ label: () => t('menu.stats'), id: 'pause-stats', onClick: o.stats }] : []),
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
