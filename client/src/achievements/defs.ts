import type { StatKey, Stats } from './stats.ts'

/**
 * The 100 achievements. Each is a threshold over one counter of the profile (`stat` ≥ `goal`): unlocked the first time
 * it is reached, never taken back. Names and descriptions in both languages live here, next to the rule, so a new
 * achievement is one line. Groups order the overview.
 */
export type Group = 'start' | 'balls' | 'frames' | 'series' | 'pool' | 'snooker' | 'technique' | 'touch' | 'computer' | 'online' | 'training' | 'endurance'
export const GROUPS: readonly Group[] = ['start', 'balls', 'frames', 'series', 'pool', 'snooker', 'technique', 'touch', 'computer', 'online', 'training', 'endurance']
export const GROUP_NAME: Record<Group, { de: string; en: string }> = {
  start: { de: 'Erste Schritte', en: 'First steps' },
  balls: { de: 'Kugeln', en: 'Balls' },
  frames: { de: 'Partien', en: 'Frames' },
  series: { de: 'Serien', en: 'Streaks' },
  pool: { de: '8-Ball', en: '8-ball' },
  snooker: { de: 'Snooker', en: 'Snooker' },
  technique: { de: 'Technik', en: 'Technique' },
  touch: { de: 'Gefühl', en: 'Touch' },
  computer: { de: 'Gegen den Computer', en: 'Against the computer' },
  online: { de: 'Online', en: 'Online' },
  training: { de: 'Training', en: 'Practice' },
  endurance: { de: 'Ausdauer', en: 'Endurance' },
}

export type Achievement = { key: string; group: Group; stat: StatKey; goal: number; de: [string, string]; en: [string, string] }

const A = (key: string, group: Group, stat: StatKey, goal: number, de: [string, string], en: [string, string]): Achievement => ({ key, group, stat, goal, de, en })

export const ACHIEVEMENTS: readonly Achievement[] = [
  // erste Schritte (10)
  A('firstStroke', 'start', 'strokes', 1, ['Angestoßen', 'Den ersten Stoß gespielt.'], ['Cue up', 'Played your first stroke.']),
  A('firstPot', 'start', 'pots', 1, ['Eingelocht', 'Die erste Kugel versenkt.'], ['In the hole', 'Potted your first ball.']),
  A('firstFrame', 'start', 'frames', 1, ['Ausgespielt', 'Die erste Partie zu Ende gespielt.'], ['Played out', 'Finished your first frame.']),
  A('firstWin', 'start', 'wins', 1, ['Erster Sieg', 'Die erste Partie gewonnen.'], ['First win', 'Won your first frame.']),
  A('firstPoolWin', 'start', 'poolWins', 1, ['Achterbahn', 'Die erste 8-Ball-Partie gewonnen.'], ['Eight ahead', 'Won your first 8-ball frame.']),
  A('firstSnookerWin', 'start', 'snookerWins', 1, ['Grüner Tisch', 'Die erste Snooker-Partie gewonnen.'], ['Green baize', 'Won your first snooker frame.']),
  A('firstTraining', 'start', 'trainingStrokes', 1, ['Fleißig', 'Im Training gestoßen.'], ['Practice makes', 'Took a stroke in practice.']),
  A('firstReplay', 'start', 'replays', 1, ['Noch mal sehen', 'Eine Wiederholung angesehen.'], ['Instant replay', 'Watched a replay.']),
  A('allCameras', 'start', 'cameras', 7, ['Rundblick', 'Jede Kamera einmal benutzt.'], ['All angles', 'Used every camera once.']),
  A('firstOnline', 'start', 'onlineFrames', 1, ['Verbunden', 'Eine Partie online gespielt.'], ['Connected', 'Played a frame online.']),
  // Kugeln (9)
  A('pots10', 'balls', 'pots', 10, ['Zehn im Sack', '10 Kugeln eingelocht.'], ['Ten down', 'Potted 10 balls.']),
  A('pots50', 'balls', 'pots', 50, ['Fünfzig', '50 Kugeln eingelocht.'], ['Fifty', 'Potted 50 balls.']),
  A('pots100', 'balls', 'pots', 100, ['Hundert', '100 Kugeln eingelocht.'], ['A hundred', 'Potted 100 balls.']),
  A('pots250', 'balls', 'pots', 250, ['Vielloch', '250 Kugeln eingelocht.'], ['Pot hunter', 'Potted 250 balls.']),
  A('pots500', 'balls', 'pots', 500, ['Taschenfüller', '500 Kugeln eingelocht.'], ['Pocket filler', 'Potted 500 balls.']),
  A('pots1000', 'balls', 'pots', 1000, ['Tausender', '1000 Kugeln eingelocht.'], ['Thousand', 'Potted 1000 balls.']),
  A('pots2500', 'balls', 'pots', 2500, ['Lochmeister', '2500 Kugeln eingelocht.'], ['Pot master', 'Potted 2500 balls.']),
  A('multi2', 'balls', 'multi2', 1, ['Doppelpack', 'Zwei Kugeln mit einem Stoß versenkt.'], ['Two for one', 'Potted two balls with one stroke.']),
  A('multi3', 'balls', 'multi3', 1, ['Hattrick', 'Drei Kugeln mit einem Stoß versenkt.'], ['Hat trick', 'Potted three balls with one stroke.']),
  // Partien (9)
  A('frames5', 'frames', 'frames', 5, ['Stammgast', '5 Partien gespielt.'], ['Regular', 'Played 5 frames.']),
  A('frames10', 'frames', 'frames', 10, ['Zehn Partien', '10 Partien gespielt.'], ['Ten frames', 'Played 10 frames.']),
  A('frames25', 'frames', 'frames', 25, ['Vereinsmitglied', '25 Partien gespielt.'], ['Club member', 'Played 25 frames.']),
  A('frames50', 'frames', 'frames', 50, ['Halbes Hundert', '50 Partien gespielt.'], ['Half a hundred', 'Played 50 frames.']),
  A('frames100', 'frames', 'frames', 100, ['Inventar', '100 Partien gespielt.'], ['Part of the furniture', 'Played 100 frames.']),
  A('wins5', 'frames', 'wins', 5, ['Fünf Siege', '5 Partien gewonnen.'], ['Five wins', 'Won 5 frames.']),
  A('wins10', 'frames', 'wins', 10, ['Zehn Siege', '10 Partien gewonnen.'], ['Ten wins', 'Won 10 frames.']),
  A('wins25', 'frames', 'wins', 25, ['Gewinnertyp', '25 Partien gewonnen.'], ['Winner', 'Won 25 frames.']),
  A('wins50', 'frames', 'wins', 50, ['Platzhirsch', '50 Partien gewonnen.'], ['Top dog', 'Won 50 frames.']),
  // Serien (8)
  A('streak2', 'series', 'bestWinStreak', 2, ['Nachgelegt', '2 Partien in Folge gewonnen.'], ['Back to back', 'Won 2 frames in a row.']),
  A('streak3', 'series', 'bestWinStreak', 3, ['Lauf', '3 Partien in Folge gewonnen.'], ['On a run', 'Won 3 frames in a row.']),
  A('streak5', 'series', 'bestWinStreak', 5, ['Nicht zu stoppen', '5 Partien in Folge gewonnen.'], ['Unstoppable', 'Won 5 frames in a row.']),
  A('streak10', 'series', 'bestWinStreak', 10, ['Legende des Abends', '10 Partien in Folge gewonnen.'], ['Legend of the night', 'Won 10 frames in a row.']),
  A('clean10', 'series', 'bestCleanStreak', 10, ['Sauber', '10 Stöße in Folge ohne Foul.'], ['Clean', '10 strokes in a row without a foul.']),
  A('clean25', 'series', 'bestCleanStreak', 25, ['Blitzsauber', '25 Stöße in Folge ohne Foul.'], ['Spotless', '25 strokes in a row without a foul.']),
  A('days3', 'series', 'days', 3, ['Wiederkommer', 'An 3 Tagen gespielt.'], ['Back again', 'Played on 3 days.']),
  A('days7', 'series', 'days', 7, ['Eine Woche Club', 'An 7 Tagen gespielt.'], ['A week at the club', 'Played on 7 days.']),
  // 8-Ball (13)
  A('poolWins5', 'pool', 'poolWins', 5, ['Kneipenkönig', '5 Partien 8-Ball gewonnen.'], ['Bar king', 'Won 5 frames of 8-ball.']),
  A('poolWins25', 'pool', 'poolWins', 25, ['Hai', '25 Partien 8-Ball gewonnen.'], ['Shark', 'Won 25 frames of 8-ball.']),
  A('poolWins100', 'pool', 'poolWins', 100, ['Pool-Profi', '100 Partien 8-Ball gewonnen.'], ['Pool pro', 'Won 100 frames of 8-ball.']),
  A('breakPot', 'pool', 'bestBreakPots', 1, ['Guter Anstoß', 'Beim Anstoß eine Kugel versenkt.'], ['Good break', 'Potted a ball on the break.']),
  A('breakPot2', 'pool', 'bestBreakPots', 2, ['Starker Anstoß', 'Beim Anstoß zwei Kugeln versenkt.'], ['Strong break', 'Potted two balls on the break.']),
  A('breakPot3', 'pool', 'bestBreakPots', 3, ['Donnerschlag', 'Beim Anstoß drei Kugeln versenkt.'], ['Thunder break', 'Potted three balls on the break.']),
  A('breakRun', 'pool', 'breakAndRun', 1, ['Break and Run', 'Vom Anstoß an die Partie ohne Unterbrechung gewonnen.'], ['Break and run', 'Won a frame from the break without leaving the table.']),
  A('clearance', 'pool', 'clearances', 1, ['Abgeräumt', 'Alle eigenen Kugeln und die 8 in einer Aufnahme versenkt.'], ['Run out', 'Potted all your group and the 8 in one visit.']),
  A('clearance5', 'pool', 'clearances', 5, ['Abräumer', '5-mal den Tisch in einer Aufnahme abgeräumt.'], ['Closer', 'Ran out the table 5 times.']),
  A('visit3', 'pool', 'bestPoolVisit', 3, ['Drei am Stück', 'Drei Kugeln in einer Aufnahme versenkt.'], ['Three in a row', 'Potted three balls in one visit.']),
  A('visit5', 'pool', 'bestPoolVisit', 5, ['Fünf am Stück', 'Fünf Kugeln in einer Aufnahme versenkt.'], ['Five in a row', 'Potted five balls in one visit.']),
  A('eightWins10', 'pool', 'eightWins', 10, ['Die schwarze Acht', '10-mal mit der 8 gewonnen.'], ['Black eight', 'Won 10 times by potting the 8.']),
  A('pubWin', 'pool', 'pubWins', 1, ['Kneipenregeln', 'Eine Partie nach Kneipenregeln gewonnen.'], ['House rules', 'Won a frame under pub rules.']),
  // Snooker (14)
  A('snookerWins5', 'snooker', 'snookerWins', 5, ['Snooker-Spieler', '5 Snooker-Partien gewonnen.'], ['Snooker player', 'Won 5 snooker frames.']),
  A('snookerWins25', 'snooker', 'snookerWins', 25, ['Crucible-reif', '25 Snooker-Partien gewonnen.'], ['Crucible bound', 'Won 25 snooker frames.']),
  A('break10', 'snooker', 'bestSnookerBreak', 10, ['Zweistellig', 'Ein Break von 10 Punkten.'], ['Double figures', 'A break of 10.']),
  A('break20', 'snooker', 'bestSnookerBreak', 20, ['Zwanziger', 'Ein Break von 20 Punkten.'], ['Twenty', 'A break of 20.']),
  A('break30', 'snooker', 'bestSnookerBreak', 30, ['Dreißiger', 'Ein Break von 30 Punkten.'], ['Thirty', 'A break of 30.']),
  A('break50', 'snooker', 'bestSnookerBreak', 50, ['Halbes Century', 'Ein Break von 50 Punkten.'], ['Half century', 'A break of 50.']),
  A('break75', 'snooker', 'bestSnookerBreak', 75, ['Dreiviertel', 'Ein Break von 75 Punkten.'], ['Three quarters', 'A break of 75.']),
  A('century', 'snooker', 'centuries', 1, ['Century', 'Ein Break von 100 Punkten oder mehr.'], ['Century', 'A break of 100 or more.']),
  A('centuries3', 'snooker', 'centuries', 3, ['Century-Sammler', '3 Century-Breaks.'], ['Century maker', 'Made 3 century breaks.']),
  A('maximum', 'snooker', 'maximums', 1, ['147', 'Das Maximum: ein Break von 147.'], ['147', 'The maximum: a break of 147.']),
  A('reds100', 'snooker', 'reds', 100, ['Rotsehen', '100 Rote versenkt.'], ['Seeing red', 'Potted 100 reds.']),
  A('colours100', 'snooker', 'colours', 100, ['Farbenfroh', '100 Farben versenkt.'], ['Colourful', 'Potted 100 colours.']),
  A('blacks50', 'snooker', 'blacks', 50, ['Schwarzmaler', '50-mal die Schwarze versenkt.'], ['Black magic', 'Potted the black 50 times.']),
  A('bigWin', 'snooker', 'bigWins', 1, ['Deutlich', 'Eine Snooker-Partie mit 50 Punkten Vorsprung gewonnen.'], ['Comfortable', 'Won a snooker frame by 50 points.']),
  // Technik (14)
  A('bank', 'technique', 'banks', 1, ['Über Bande', 'Eine Kugel über die Bande versenkt.'], ['Bank shot', 'Potted a ball off a cushion.']),
  A('bank10', 'technique', 'banks', 10, ['Bandenspieler', '10 Kugeln über die Bande versenkt.'], ['Rail rider', 'Potted 10 bank shots.']),
  A('bank50', 'technique', 'banks', 50, ['Bandenkönig', '50 Kugeln über die Bande versenkt.'], ['Bank king', 'Potted 50 bank shots.']),
  A('combo', 'technique', 'combos', 1, ['Kombination', 'Eine Kugel über eine andere versenkt.'], ['Combination', 'Potted a ball off another one.']),
  A('combo10', 'technique', 'combos', 10, ['Kettenreaktion', '10 Kombinationen versenkt.'], ['Chain reaction', 'Potted 10 combinations.']),
  A('kick', 'technique', 'kicks', 1, ['Umweg', 'Mit dem Spielball erst die Bande, dann eine Kugel versenkt.'], ['Kick shot', 'Potted after the cue ball came off a cushion first.']),
  A('kick10', 'technique', 'kicks', 10, ['Bandenläufer', '10 Kick-Stöße versenkt.'], ['Kick master', 'Potted 10 kick shots.']),
  A('jump', 'technique', 'jumps', 1, ['Gesprungen', 'Mit einem Sprungstoß versenkt.'], ['Jump shot', 'Potted with a jump shot.']),
  A('jump5', 'technique', 'jumps', 5, ['Springer', '5 Sprungstöße versenkt.'], ['Jumper', 'Potted 5 jump shots.']),
  A('masse', 'technique', 'masses', 1, ['Massé', 'Mit steiler Queue und Effet versenkt.'], ['Massé', 'Potted with a steep cue and side spin.']),
  A('masse5', 'technique', 'masses', 5, ['Kurvenkünstler', '5 Massé-Stöße versenkt.'], ['Curve artist', 'Potted 5 massé shots.']),
  A('draw10', 'technique', 'draws', 10, ['Rückläufer', '10 Kugeln mit starkem Rückläufer versenkt.'], ['Draw', 'Potted 10 balls with strong draw.']),
  A('follow10', 'technique', 'follows', 10, ['Nachläufer', '10 Kugeln mit starkem Nachläufer versenkt.'], ['Follow', 'Potted 10 balls with strong follow.']),
  A('long10', 'technique', 'longPots', 10, ['Weitschuss', '10 Kugeln über mehr als 1,5 m versenkt.'], ['Long pot', 'Potted 10 balls from over 1.5 m.']),
  // Gefühl (6)
  A('soft10', 'touch', 'softPots', 10, ['Samtpfote', '10 Kugeln mit ganz sanftem Stoß versenkt.'], ['Velvet', 'Potted 10 balls with a very soft stroke.']),
  A('power10', 'touch', 'powerPots', 10, ['Volle Kraft', '10 Kugeln mit voller Kraft versenkt.'], ['Full power', 'Potted 10 balls at full power.']),
  A('noFoulWin', 'touch', 'noFoulWins', 1, ['Fair Play', 'Eine Partie ohne eigenes Foul gewonnen.'], ['Fair play', 'Won a frame without a foul of your own.']),
  A('noFoulWin10', 'touch', 'noFoulWins', 10, ['Gentleman', '10 Partien ohne eigenes Foul gewonnen.'], ['Gentleman', 'Won 10 frames without a foul of your own.']),
  A('clean50', 'touch', 'bestCleanStreak', 50, ['Uhrwerk', '50 Stöße in Folge ohne Foul.'], ['Clockwork', '50 strokes in a row without a foul.']),
  // gegen den Computer (7)
  A('ai0', 'computer', 'aiWin0', 1, ['Anfänger geschlagen', 'Den Computer auf Anfänger besiegt.'], ['Beginner beaten', 'Beat the computer on Beginner.']),
  A('ai1', 'computer', 'aiWin1', 1, ['Amateur geschlagen', 'Den Computer auf Amateur besiegt.'], ['Amateur beaten', 'Beat the computer on Amateur.']),
  A('ai2', 'computer', 'aiWin2', 1, ['Fortgeschrittenen geschlagen', 'Den Computer auf Fortgeschritten besiegt.'], ['Advanced beaten', 'Beat the computer on Advanced.']),
  A('ai3', 'computer', 'aiWin3', 1, ['Profi geschlagen', 'Den Computer auf Profi besiegt.'], ['Pro beaten', 'Beat the computer on Pro.']),
  A('aiClean3', 'computer', 'aiCleanWin3', 1, ['Makellos', 'Den Profi ohne eigenes Foul besiegt.'], ['Flawless', 'Beat the Pro without a foul of your own.']),
  A('aiSnooker3', 'computer', 'aiSnookerWin3', 1, ['Profi am grünen Tisch', 'Den Profi im Snooker besiegt.'], ['Baize master', 'Beat the Pro at snooker.']),
  A('aiWins10', 'computer', 'aiWins', 10, ['Maschinenstürmer', '10 Siege gegen den Computer.'], ['Machine breaker', 'Won 10 frames against the computer.']),
  // online (5)
  A('online10', 'online', 'onlineFrames', 10, ['Netzwerker', '10 Partien online gespielt.'], ['Networker', 'Played 10 frames online.']),
  A('onlineWin', 'online', 'onlineWins', 1, ['Fernduell', 'Eine Partie online gewonnen.'], ['Remote duel', 'Won a frame online.']),
  A('onlineWins5', 'online', 'onlineWins', 5, ['Gefürchtet', '5 Partien online gewonnen.'], ['Feared', 'Won 5 frames online.']),
  A('onlineWins25', 'online', 'onlineWins', 25, ['Weltklasse', '25 Partien online gewonnen.'], ['World class', 'Won 25 frames online.']),
  A('rematch', 'online', 'rematches', 1, ['Revanche', 'Online eine Revanche gespielt.'], ['Rematch', 'Played a rematch online.']),
  // Training (3)
  A('training50', 'training', 'trainingStrokes', 50, ['Übung', '50 Stöße im Training.'], ['Practice', '50 strokes in practice.']),
  A('training500', 'training', 'trainingStrokes', 500, ['Trainingsweltmeister', '500 Stöße im Training.'], ['Practice champion', '500 strokes in practice.']),
  A('trainingPots100', 'training', 'trainingPots', 100, ['Ziel erreicht', '100 Kugeln im Training versenkt.'], ['On target', 'Potted 100 balls in practice.']),
  // Ausdauer (2)
  A('strokes500', 'endurance', 'strokes', 500, ['Durchhalter', '500 Stöße gespielt.'], ['Stayer', 'Played 500 strokes.']),
  A('strokes2000', 'endurance', 'strokes', 2000, ['Marathon', '2000 Stöße gespielt.'], ['Marathon', 'Played 2000 strokes.']),
  A('nightOwl', 'endurance', 'nightOwl', 1, ['Nachteule', 'Nach Mitternacht gespielt.'], ['Night owl', 'Played after midnight.']),
]

/** The keys of the achievements reached by these counters (in list order). */
export function reached(s: Stats): string[] {
  return ACHIEVEMENTS.filter((a) => s[a.stat] >= a.goal).map((a) => a.key)
}

/** Progress of one achievement, 0..1 (for the overview's bar). */
export const progressOf = (a: Achievement, s: Stats): number => Math.min(1, s[a.stat] / a.goal)
