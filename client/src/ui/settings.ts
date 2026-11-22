import { langFrom, LANGS, t, type Key, type Lang } from '../i18n.ts'
import { GUIDE_LEVELS, type GuideLevel } from '../params.ts'
import { LEVELS, type Quality } from '../render/quality.ts'

/**
 * The player's settings, kept in `localStorage['billard-settings']`: graphics quality (automatic or a fixed level —
 * ultra only by hand), the aim guide, the volume and sound on/off (used by the sound, task 7), the language. Every
 * field is checked on load: a value that is not valid falls back to that field's default, so one bad field never
 * throws or takes the others with it.
 */
export type QualitySetting = 'auto' | Quality
export type Settings = { quality: QualitySetting; guides: GuideLevel; volume: number; sound: boolean; lang: Lang }
export const SETTINGS_KEY = 'billard-settings'
export const QUALITY_SETTINGS: readonly QualitySetting[] = ['auto', ...LEVELS]
export const DEFAULT_SETTINGS: Settings = { quality: 'auto', guides: 'ghost', volume: 0.7, sound: true, lang: 'de' }

/** The defaults, the language from the browser. */
export const defaults = (nav: string | undefined): Settings => ({ ...DEFAULT_SETTINGS, lang: langFrom(nav) })

/** A complete, valid settings object from anything (unknown keys dropped, bad values replaced by the defaults). */
export function validSettings(raw: unknown, nav: string | undefined): Settings {
  const d = defaults(nav)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return d
  const o = raw as Record<string, unknown>
  const pick = <T>(v: unknown, ok: readonly T[], def: T): T => (ok.includes(v as T) ? (v as T) : def)
  return {
    quality: pick(o.quality, QUALITY_SETTINGS, d.quality),
    guides: pick(o.guides, GUIDE_LEVELS, d.guides),
    volume: typeof o.volume === 'number' && Number.isFinite(o.volume) && o.volume >= 0 && o.volume <= 1 ? o.volume : d.volume,
    sound: typeof o.sound === 'boolean' ? o.sound : d.sound,
    lang: pick(o.lang, LANGS, d.lang),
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
const GUIDE_KEY: Record<GuideLevel, Key> = { off: 'guides.off', line: 'guides.line', ghost: 'guides.ghost' }

/**
 * The settings panel (inside a dialog): one row per setting, segmented choices as radio buttons (keyboard: arrows
 * within a group, Tab between groups), the volume as a slider. `change` gets the complete new settings at once on
 * every change (they apply live); `render` writes the texts anew (language change).
 */
export function settingsPanel(get: () => Settings, change: (s: Settings) => void): { el: HTMLElement; render(): void } {
  const el = document.createElement('div')
  el.className = 'settings'
  let uid = 0
  let volume: HTMLInputElement | null = null
  function segment<T extends string>(label: Key, values: readonly T[], text: (v: T) => string, read: () => T, write: (v: T) => void): HTMLElement {
    const row = document.createElement('fieldset')
    row.className = 'seg-row'
    const lg = document.createElement('legend')
    lg.textContent = t(label)
    const seg = document.createElement('div')
    seg.className = 'seg'
    const name = `set-${label}-${uid++}`
    for (const v of values) {
      const lab = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'radio'
      input.name = name
      input.value = v
      input.checked = read() === v
      input.addEventListener('change', () => input.checked && write(v))
      const span = document.createElement('span')
      span.textContent = text(v)
      lab.append(input, span)
      seg.append(lab)
    }
    row.append(lg, seg)
    return row
  }
  function render(): void {
    const s = get()
    const vol = volumeRow(s)
    el.replaceChildren(
      segment('settings.quality', QUALITY_SETTINGS, (v) => t(QUALITY_KEY[v]), () => get().quality, (quality) => change({ ...get(), quality })),
      segment('settings.guides', GUIDE_LEVELS, (v) => t(GUIDE_KEY[v]), () => get().guides, (guides) => change({ ...get(), guides })),
      segment('settings.sound', ['on', 'off'] as const, (v) => t(v === 'on' ? 'settings.on' : 'settings.off'), () => (get().sound ? 'on' : 'off'), (v) => {
        change({ ...get(), sound: v === 'on' })
        if (volume) volume.disabled = v !== 'on'
      }),
      vol,
      segment('settings.lang', LANGS, (v) => t(v === 'de' ? 'lang.de' : 'lang.en'), () => get().lang, (lang) => change({ ...get(), lang })),
    )
  }
  function volumeRow(s: Settings): HTMLElement {
    const row = document.createElement('label')
    row.className = 'vol-row'
    const span = document.createElement('span')
    span.textContent = t('settings.volume')
    const range = document.createElement('input')
    range.type = 'range'
    range.min = '0'
    range.max = '100'
    range.step = '5'
    range.value = String(Math.round(s.volume * 100))
    range.disabled = !s.sound
    volume = range
    const out = document.createElement('output')
    out.textContent = `${range.value} %`
    range.addEventListener('input', () => {
      out.textContent = `${range.value} %`
      change({ ...get(), volume: Number(range.value) / 100 })
    })
    row.append(span, range, out)
    return row
  }
  render()
  return { el, render }
}
