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
  'hint.drag': 'Vom Spielball wegziehen und loslassen',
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
  'hint.drag': 'Drag away from the cue ball and let go',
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
