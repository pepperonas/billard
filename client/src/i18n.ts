const de = { 'page.table': 'Billardtisch', 'loading': 'Tisch wird aufgebaut …' }
const en: Record<keyof typeof de, string> = { 'page.table': 'Billiard table', 'loading': 'Setting up the table …' }
export type Lang = 'de' | 'en'
export type Key = keyof typeof de
const dict: Record<Lang, Record<Key, string>> = { de, en }

export const langFrom = (nav: string | undefined): Lang => (nav?.toLowerCase().startsWith('de') ? 'de' : 'en')
let lang: Lang = 'de'
export const setLang = (l: Lang): void => { lang = l }
export const t = (k: Key): string => dict[lang][k]
