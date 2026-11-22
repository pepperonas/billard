const de = {
  'page.table': 'Billardtisch',
  'loading': 'Tisch wird aufgebaut …',
  'hud.camera': 'Kamera',
  'hud.cameraKey': 'Kamera wechseln (Taste C)',
  'cam.aim': 'Zielen',
  'cam.top': 'Oben',
  'cam.tv': 'TV',
  'hud.toSnooker': 'Snooker',
  'hud.toPool': '8-Ball',
  'hud.tableKey': 'Spiel wechseln (8-Ball / Snooker)',
  'hint.aim': 'Über das Tuch ziehen: zielen (Umschalttaste: fein). Spielball zurückziehen und loslassen: Stoß.',
  'hint.guides': 'Zielhilfe',
  'guides.off': 'aus',
  'guides.line': 'Linie',
  'guides.ghost': 'Geisterkugel',
  'hint.aimTouch': 'Übers Tuch wischen: zielen (zwei Finger: fein). Spielball zurückziehen, loslassen: Stoß.',
  'spin.label': 'Effet',
  'spin.help': 'Pfeiltasten verschieben den Treffpunkt, Eingabe setzt ihn in die Mitte',
  'spin.centre': 'Mitte',
  'spin.left': 'links',
  'spin.right': 'rechts',
  'spin.high': 'oben',
  'spin.low': 'unten',
  'elev.label': 'Erhöhung der Queue',
  'elev.raised': 'angehoben: die Queue muss über Bande oder Kugel',
  'note.cueBlocked': 'In diese Richtung passt die Queue nicht über Bande oder Kugel – bitte anders zielen.',
  'note.workerFallback': 'Die Berechnung läuft jetzt im Hauptprozess; der Stoß kann kurz ruckeln.',
  'error.webgl': 'Dieser Browser kann den Tisch nicht zeichnen: WebGL ist nicht verfügbar oder abgeschaltet.',
  'error.contextLost': 'Die Grafik ist ausgefallen. Bitte die Seite neu laden.',
}
const en: Record<keyof typeof de, string> = {
  'page.table': 'Billiard table',
  'loading': 'Setting up the table …',
  'hud.camera': 'Camera',
  'hud.cameraKey': 'Switch camera (key C)',
  'cam.aim': 'Aim',
  'cam.top': 'Top',
  'cam.tv': 'TV',
  'hud.toSnooker': 'Snooker',
  'hud.toPool': '8-ball',
  'hud.tableKey': 'Switch game (8-ball / snooker)',
  'hint.aim': 'Drag across the cloth to aim (Shift: fine). Pull back from the cue ball and let go to strike.',
  'hint.guides': 'Aim guide',
  'guides.off': 'off',
  'guides.line': 'line',
  'guides.ghost': 'ghost ball',
  'hint.aimTouch': 'Swipe the cloth to aim (two fingers: fine). Pull back from the cue ball, let go to strike.',
  'spin.label': 'Spin',
  'spin.help': 'Arrow keys move the tip position, Enter centres it',
  'spin.centre': 'centre',
  'spin.left': 'left',
  'spin.right': 'right',
  'spin.high': 'top',
  'spin.low': 'bottom',
  'elev.label': 'Cue elevation',
  'elev.raised': 'raised: the cue has to clear a rail or a ball',
  'note.cueBlocked': 'The cue cannot clear the rail or ball in this direction – please aim differently.',
  'note.workerFallback': 'The simulation now runs on the main thread; the stroke may stutter briefly.',
  'error.webgl': 'This browser cannot draw the table: WebGL is not available or switched off.',
  'error.contextLost': 'The graphics stopped working. Please reload the page.',
}
export type Lang = 'de' | 'en'
export type Key = keyof typeof de
const dict: Record<Lang, Record<Key, string>> = { de, en }

export const langFrom = (nav: string | undefined): Lang => (nav?.toLowerCase().startsWith('de') ? 'de' : 'en')
let lang: Lang = 'de'
export const setLang = (l: Lang): void => { lang = l }
export const t = (k: Key): string => dict[lang][k]
export const currentLang = (): Lang => lang
/** A number with the current language's decimal separator. */
export const num = (x: number, digits: number): string => (lang === 'de' ? x.toFixed(digits).replace('.', ',') : x.toFixed(digits))
