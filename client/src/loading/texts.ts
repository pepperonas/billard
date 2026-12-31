/** The loading screen's own few words: the game's texts (i18n.ts) are not here yet when it starts. */
export type Lang = 'de' | 'en'
const TEXTS = {
  label: ['Billard wird geladen', 'Billiards is loading'],
  name: ['Billard', 'Billiards'],
  chalk: ['Queue kreiden …', 'Chalking the cue …'],
  room: ['Raum herrichten …', 'Setting up the room …'],
  furniture: ['Möbel rücken …', 'Moving the furniture …'],
  light: ['Licht einschalten …', 'Turning on the lights …'],
  rack: ['Kugeln aufbauen …', 'Racking the balls …'],
  break: ['Anstoß mit # km/h', 'Break at # km/h'],
  none: ['Nichts gefallen', 'Nothing dropped'],
  one: ['Eine Kugel gefallen', 'One ball dropped'],
  some: ['# Kugeln gefallen', '# balls dropped'],
  failed: ['Das Spiel konnte nicht geladen werden. Bitte die Seite neu laden.', 'The game could not be loaded. Please reload the page.'],
} as const
export type Text = keyof typeof TEXTS
export const say = (lang: Lang, key: Text, n?: number): string => TEXTS[key][lang === 'de' ? 0 : 1].replace('#', String(n ?? ''))
