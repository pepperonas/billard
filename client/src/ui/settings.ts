import { langFrom, LANGS, t, type Key, type Lang } from '../i18n.ts'
import { attr, txt } from './retext.ts'
import { addGlide, segBox } from './seg.ts'
import { GUIDE_LEVELS, type GuideLevel } from '../params.ts'
import { LEVELS, type Quality } from '../render/quality.ts'
import { LOCATIONS, type Location } from '../render/room.ts'
export { LOCATIONS, type Location }
import type { AiLevel } from '../../../shared/ai/index.ts'
import type { EightRules, GameKind } from '../../../shared/game/index.ts'

/**
 * The player's settings, kept in `localStorage['billard-settings']`: graphics quality (automatic or a fixed level —
 * ultra only by hand), the aim guide, the volume and sound on/off (used by the sound, task 7), the language, the
 * start menu's last mode and computer strength. Every
 * field is checked on load: a value that is not valid falls back to that field's default, so one bad field never
 * throws or takes the others with it.
 */
export type QualitySetting = 'auto' | Quality
/** The start menu's mode: two players, against the computer (the person is player 0), training, or online (a room on the server). */
export const MENU_MODES = ['match', 'ai', 'training', 'online'] as const
export type MenuMode = (typeof MENU_MODES)[number]
/** The computer's strengths: beginner, amateur, advanced, pro. */
export const AI_LEVELS: readonly AiLevel[] = [0, 1, 2, 3]
/** The 8-ball rules: the official WPA rules or the pub variant (only the break differs). */
export const EIGHT_RULES: readonly EightRules[] = ['wpa', 'pub']
/**
 * `names`: the players' names as typed ("" = the default "Spieler n"), trimmed, at most NAME_MAX characters;
 * `mode`, `aiLevel` and `eightRules` (the 8-ball rules): the start menu's last choice (it opens with them again).
 */
export type LastGame = { kind: GameKind; mode: MenuMode; level: AiLevel; eightRules: EightRules; location: Location }
export type Settings = { quality: QualitySetting; guides: GuideLevel; location: Location; volume: number; sound: boolean; ambience: boolean; lang: Lang; names: [string, string]; mode: MenuMode; aiLevel: AiLevel; eightRules: EightRules; /** The game started last from the start menu („Wie zuletzt“), null before the first. */ last: LastGame | null }
export const NAME_MAX = 16
export const SETTINGS_KEY = 'billard-settings'
export const QUALITY_SETTINGS: readonly QualitySetting[] = ['auto', ...LEVELS]
export const DEFAULT_SETTINGS: Settings = { quality: 'auto', guides: 'ghost', location: 'club', volume: 0.7, sound: true, ambience: true, lang: 'de', names: ['', ''], mode: 'match', aiLevel: 1, eightRules: 'wpa', last: null }

/** A typed name, cleaned: whitespace collapsed, trimmed, at most NAME_MAX characters ("" stays ""). */
export const cleanName = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '')

/** The last game from anything: complete and valid, or null. */
function cleanLast(x: unknown): LastGame | null {
  if (typeof x !== 'object' || x === null) return null
  const o = x as Record<string, unknown>
  const has = <T>(v: unknown, ok: readonly T[]): v is T => ok.includes(v as T)
  const { kind, mode, level, eightRules, location } = o
  return has(kind, ['8ball', 'snooker'] as const) && has(mode, MENU_MODES) && has(level, AI_LEVELS) && has(eightRules, EIGHT_RULES) && has(location, LOCATIONS) ? { kind, mode, level, eightRules, location } : null
}

/** The defaults, the language from the browser. */
export const defaults = (nav: string | undefined): Settings => ({ ...DEFAULT_SETTINGS, names: ['', ''], lang: langFrom(nav) })

/** A complete, valid settings object from anything (unknown keys dropped, bad values replaced by the defaults). */
export function validSettings(raw: unknown, nav: string | undefined): Settings {
  const d = defaults(nav)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return d
  const o = raw as Record<string, unknown>
  const pick = <T>(v: unknown, ok: readonly T[], def: T): T => (ok.includes(v as T) ? (v as T) : def)
  return {
    quality: pick(o.quality, QUALITY_SETTINGS, d.quality),
    guides: pick(o.guides, GUIDE_LEVELS, d.guides),
    location: pick(o.location, LOCATIONS, d.location),
    volume: typeof o.volume === 'number' && Number.isFinite(o.volume) && o.volume >= 0 && o.volume <= 1 ? o.volume : d.volume,
    sound: typeof o.sound === 'boolean' ? o.sound : d.sound,
    ambience: typeof o.ambience === 'boolean' ? o.ambience : d.ambience,
    lang: pick(o.lang, LANGS, d.lang),
    names: Array.isArray(o.names) && o.names.length === 2 ? [cleanName(o.names[0]), cleanName(o.names[1])] : d.names,
    mode: pick(o.mode, MENU_MODES, d.mode),
    aiLevel: pick(o.aiLevel, AI_LEVELS, d.aiLevel),
    eightRules: pick(o.eightRules, EIGHT_RULES, d.eightRules),
    last: cleanLast(o.last),
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const local = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null // storage switched off (some private modes throw on access)
  }
}

export function loadSettings(store: Store | null = local(), nav: string | undefined = typeof navigator === 'undefined' ? undefined : navigator.language): Settings {
  try {
    const s = store?.getItem(SETTINGS_KEY)
    return validSettings(s ? JSON.parse(s) : null, nav)
  } catch {
    return defaults(nav)
  }
}

export function saveSettings(s: Settings, store: Store | null = local()): void {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(s))
  } catch {
    /* full or switched off: the settings still apply for this visit */
  }
}

const QUALITY_KEY: Record<QualitySetting, Key> = { auto: 'quality.auto', low: 'quality.low', medium: 'quality.medium', high: 'quality.high', ultra: 'quality.ultra' }
const GUIDE_KEY: Record<GuideLevel, Key> = { off: 'settings.guidesOff', line: 'settings.guidesLine', ghost: 'settings.guidesGhost' }
const LOCATION_KEY: Record<Location, Key> = { club: 'location.club', miami: 'location.miami', dive: 'location.dive' }

/**
 * The settings panel (inside a dialog): one row per setting, segmented choices as radio buttons (keyboard: arrows
 * within a group, Tab between groups), the volume as a slider. `change(s, persist)` gets the complete new settings on
 * every change (they apply live); the volume slider reports while dragging with `persist` false and once more on
 * release with `persist` true. Texts follow the language in place (`retext.ts`); `sync` sets the controls from the
 * current settings (a change from outside, key G).
 */
export function settingsPanel(get: () => Settings, change: (s: Settings, persist: boolean) => void): { el: HTMLElement; sync(): void } {
  const el = document.createElement('div')
  el.className = 'settings'
  let uid = 0
  const radios: { input: HTMLInputElement; read: () => string; v: string }[] = []
  function segment<T extends string>(label: Key, values: readonly T[], text: (v: T) => string, read: () => T, write: (v: T) => void): HTMLElement {
    const row = document.createElement('fieldset')
    row.className = 'seg-row'
    const lg = txt(document.createElement('legend'), () => t(label))
    const seg = segBox(values.length)
    const name = `set-${label}-${uid++}`
    for (const v of values) {
      const lab = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'radio'
      input.name = name
      input.value = v
      input.checked = read() === v
      input.addEventListener('change', () => input.checked && write(v))
      radios.push({ input, read, v })
      lab.append(input, txt(document.createElement('span'), () => text(v)))
      seg.append(lab)
    }
    addGlide(seg)
    lg.className = 'sr-only'
    row.append(lg, rowName(() => t(label)), seg)
    return row
  }
  /** The visible name beside a row (a legend cannot sit in its fieldset's grid). */
  function rowName(text: () => string): HTMLElement {
    const s = txt(document.createElement('span'), text)
    s.className = 'row-label'
    s.setAttribute('aria-hidden', 'true')
    return s
  }
  // the volume: a row like the segments — its name beside it, the slider in the same track
  const vol = document.createElement('fieldset')
  vol.className = 'seg-row vol-row'
  const track = document.createElement('label')
  track.className = 'vol-track'
  const range = document.createElement('input')
  range.type = 'range'
  range.min = '0'
  range.max = '100'
  range.step = '5'
  attr(range, 'aria-label', () => t('settings.volume'))
  const out = document.createElement('output')
  range.addEventListener('input', () => {
    out.textContent = `${range.value} %`
    change({ ...get(), volume: Number(range.value) / 100 }, false)
  })
  range.addEventListener('change', () => change({ ...get(), volume: Number(range.value) / 100 }, true))
  track.append(range, out)
  const volLegend = txt(document.createElement('legend'), () => t('settings.volume'))
  volLegend.className = 'sr-only'
  vol.append(volLegend, rowName(() => t('settings.volume')), track)
  const ambRow = segment('settings.ambience', ['on', 'off'] as const, (v) => t(v === 'on' ? 'settings.on' : 'settings.off'), () => (get().ambience ? 'on' : 'off'), (v) => change({ ...get(), ambience: v === 'on' }, true))
  ambRow.id = 'settings-ambience'
  const group = (title: Key, ...rows: HTMLElement[]) => {
    const s = document.createElement('section')
    s.className = 'set-group'
    s.append(txt(document.createElement('h3'), () => t(title)), ...rows)
    return s
  }
  const sections = {
    quality: segment('settings.quality', QUALITY_SETTINGS, (v) => t(QUALITY_KEY[v]), () => get().quality, (quality) => change({ ...get(), quality }, true)),
    location: segment('settings.location', LOCATIONS, (v) => t(LOCATION_KEY[v]), () => get().location, (location) => change({ ...get(), location }, true)),
    guides: segment('settings.guides', GUIDE_LEVELS, (v) => t(GUIDE_KEY[v]), () => get().guides, (guides) => change({ ...get(), guides }, true)),
    sound: segment('settings.sound', ['on', 'off'] as const, (v) => t(v === 'on' ? 'settings.on' : 'settings.off'), () => (get().sound ? 'on' : 'off'), (v) => {
      change({ ...get(), sound: v === 'on' }, true)
      sync()
    }),
    lang: segment('settings.lang', LANGS, (v) => t(v === 'de' ? 'lang.de' : 'lang.en'), () => get().lang, (lang) => change({ ...get(), lang }, true)),
  }
  el.append(
    group('settings.groupPicture', sections.location, sections.quality),
    group('settings.groupSound', sections.sound, ambRow, vol),
    group('settings.groupPlay', sections.guides, sections.lang),
  )
  function sync(): void {
    const s = get()
    for (const r of radios) r.input.checked = r.read() === r.v
    if (document.activeElement !== range) range.value = String(Math.round(s.volume * 100))
    out.textContent = `${range.value} %`
    range.disabled = !s.sound
    for (const r of ambRow.querySelectorAll('input')) r.disabled = !s.sound // like the volume: nothing to set while the sound is off
  }
  sync()
  return { el, sync }
}
