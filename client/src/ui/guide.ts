import { currentLang, t, type Lang } from '../i18n.ts'
import type { PadVendor } from '../input/pad-nav.ts'
import { openModal, type Modal } from './dialogs.ts'
import { padLabels } from './hint.ts'

/**
 * „Anleitung / How to play“ from the start menu: the game and its modes in short sections, „du“, no jargon (or jargon
 * explained in one line). Each section is a `<details>`, the first one open. Every fact here matches the game: the
 * controls follow input/* and the controls help (hint.ts), the rules follow shared/rules (eightball.ts, snooker.ts),
 * the modes follow ui/menu.ts and the online rooms (server/rooms.ts). Controller lines carry glyph placeholders
 * (`{a}`, `{ls}` …, hint.ts `padLabels`), filled with the pad used last.
 */
export type GuideBlock = { p: string } | { ul: string[] }
export type GuideSection = { id: string; title: string; blocks: GuideBlock[] }

const de: GuideSection[] = [
  {
    id: 'about',
    title: 'Worum es geht',
    blocks: [
      { p: 'Mit dem Queue triffst du immer die weiße Kugel. Mit ihr spielst du die farbigen Kugeln in eine der sechs Taschen. Im Training kannst du jeden Stoß in Ruhe ausprobieren.' },
      { p: 'Es gibt zwei Spiele: 8-Ball (die bekannte Kneipenvariante mit Vollen und Halben) und Snooker (Rot und Farben, Punkte zählen). Spielen kannst du mit 2 Spielern an einem Gerät, gegen die KI, online gegen jemand anderen oder allein im Training.' },
      { p: 'Die Kugeln rollen nach echter Physik: Tempo, Effet und Banden wirken wie am Tisch.' },
    ],
  },
  {
    id: 'stroke',
    title: 'So stößt du',
    blocks: [
      { p: 'Maus' },
      {
        ul: [
          'Übers Tuch ziehen: die Queue dreht sich, so zielst du. Mit gedrückter Umschalttaste geht es feiner.',
          'Auf den Spielball drücken, nach hinten ziehen, loslassen: Stoß. Je weiter du ziehst, desto fester.',
          'Zurückschieben, bevor du loslässt: kein Stoß.',
          'Unten rechts: die Scheibe wählt, wo die Queue den Ball trifft (Effet), der Schieber hebt die Queue an. ↺ stellt beides zurück.',
        ],
      },
      { p: 'Finger (Handy, Tablet)' },
      {
        ul: [
          'Wischen: zielen. Das Fadenkreuz (oder zwei Finger) schaltet auf feines Zielen um.',
          'Lege einen Finger auf „Halten“ und lass ihn dort. Zieh mit dem zweiten Finger den Kraftregler nach unten. Je weiter du ziehst, desto kräftiger wird der Stoß. Heb den zweiten Finger ab und tippe damit auf „Stoßen“. Hebst du stattdessen den ersten Finger von „Halten“, brichst du ab.',
          'Zwei Finger spreizen: zoomen (kurzer Zwei-Finger-Tipp setzt den Zoom zurück).',
        ],
      },
      { p: 'Tastatur' },
      {
        ul: [
          '← →: zielen (mit Umschalttaste fein), ↑ ↓: Queue anheben.',
          'W A S D: Effet, 0: zurück auf die Mitte.',
          'Leertaste halten und loslassen: Stoß. Je länger du hältst, desto fester.',
          'Esc: Pausenmenü.',
        ],
      },
      { p: 'Controller' },
      {
        ul: [
          '{ls} ← →: zielen ({lb} halten: fein).',
          '{rs} ↑ ↓: Kraft stufenlos einstellen ({lb} halten: fein).',
          '{a} antippen: Stoß mit dieser Kraft.',
          '{rb} + {rs}: Effet, {rt}/{lt}: Queue anheben oder senken, {b} / {r3}: zurück.',
          'Steuerkreuz ↑ ↓: Zoom. In Menüs wählt das Steuerkreuz, {a} bestätigt, {b} geht zurück.',
        ],
      },
      { p: 'Ball in Hand heißt: Du darfst den Spielball selbst hinlegen. Zieh ihn an seinen Platz oder tipp dorthin; ein roter Ring zeigt, dass er dort nicht liegen darf. Bis zum Stoß kannst du ihn noch einmal umsetzen (lang drücken und ziehen, oder der Knopf „Ball neu setzen“).' },
    ],
  },
  {
    id: 'camera',
    title: 'Kamera, Zoom, Wiederholung',
    blocks: [
      {
        ul: [
          'Kamera: der Knopf oben rechts oder die Taste C wechselt zwischen Zielen (hinter dem Spielball), Oben, TV und vier Zuschauern rund um den Tisch.',
          'Zoom: Mausrad, zwei Finger oder + und −.',
          'Wiederholung: der Knopf oben rechts oder die Taste R zeigt deinen letzten Stoß noch einmal. Eine beliebige Taste oder ein Tippen bricht ab.',
          'Knappe Momente, etwa wenn eine Kugel an der Tasche wackelt, laufen von selbst kurz in Zeitlupe.',
          'Ziellinie: die Taste G schaltet zwischen Kurz, Lang (mit Geisterkugel) und Aus.',
        ],
      },
    ],
  },
  {
    id: 'eight',
    title: '8-Ball',
    blocks: [
      { p: 'Es gibt die Kugeln 1 bis 7 (Volle), 9 bis 15 (Halbe) und die schwarze 8. Ziel: erst alle Kugeln deiner Gruppe versenken, dann die 8.' },
      {
        ul: [
          'Anstoß: Du stößt vom Kopffeld (hinter der Linie) in das Dreieck. Gültig ist er, wenn eine Kugel fällt oder mindestens vier Kugeln eine Bande berühren. Sonst entscheidet der Gegner, wie es weitergeht.',
          'Nach dem Anstoß ist der Tisch offen: Wer zuerst eine Kugel richtig versenkt, bekommt deren Gruppe.',
          'Du bleibst am Tisch, solange du eine Kugel deiner Gruppe versenkst und kein Foul machst.',
          'Die 8: Ist deine Gruppe weg, sagst du vor dem Stoß eine Tasche an (auf die Nummer tippen). Fällt die 8 dort, hast du gewonnen.',
          'Verloren hast du, wenn die 8 zu früh fällt, in die falsche Tasche oder zusammen mit einem Foul.',
        ],
      },
      { p: 'Ein Foul ist ein Fehler. Typisch: Der Spielball fällt in eine Tasche, du triffst zuerst keine Kugel deiner Gruppe, oder nach dem Treffen berührt keine Kugel eine Bande. Nach einem Foul hat der Gegner Ball in Hand auf dem ganzen Tisch.' },
      { p: 'Regeln: Offiziell (WPA) oder Kneipe. Du wählst sie im Startmenü. Sie unterscheiden sich nur beim Anstoß:' },
      {
        ul: [
          'Offiziell: Nach dem Anstoß ist der Tisch immer offen. Fällt die 8 beim Anstoß, kommt sie zurück auf den Tisch, oder es wird neu aufgebaut.',
          'Kneipe: Versenkst du beim Anstoß nur Volle oder nur Halbe, gehört dir diese Gruppe. Fällt die 8 beim Anstoß, hast du sofort gewonnen, mit einem Foul dabei sofort verloren.',
        ],
      },
    ],
  },
  {
    id: 'snooker',
    title: 'Snooker',
    blocks: [
      { p: 'Snooker wird mit 15 Roten und sechs Farben gespielt. Wer am Ende mehr Punkte hat, gewinnt.' },
      {
        ul: [
          'Punkte: Rot 1, Gelb 2, Grün 3, Braun 4, Blau 5, Rosa 6, Schwarz 7.',
          'Immer im Wechsel: erst eine Rote, dann eine Farbe deiner Wahl, dann wieder eine Rote. Die Farbe kommt danach zurück auf ihren Punkt.',
          'Die Farbe wählst du in der Leiste über dem Tisch. Wählst du keine, zählt die Farbe, die du zuerst triffst.',
          'Sind alle Roten weg, kommen die Farben der Reihe nach: Gelb, Grün, Braun, Blau, Rosa, Schwarz. Jetzt bleiben sie im Loch.',
          'Du bleibst am Tisch, solange du richtig versenkst.',
        ],
      },
      { p: 'Foul: Du triffst die falsche Kugel zuerst, gar keine, oder der Spielball fällt. Dann bekommt der Gegner Punkte, mindestens 4, bei einer höheren Kugel deren Wert. Danach wählt er: selbst weiterspielen oder dich noch einmal spielen lassen.' },
      {
        ul: [
          'Miss: Hast du die richtige Kugel klar verfehlt, darf der Gegner alles zurücklegen lassen, und du spielst noch einmal. Wer dreimal so verfehlt, obwohl die Kugel zu sehen war, verliert.',
          'Free Ball: Kommt der Gegner nach deinem Foul an keine richtige Kugel direkt heran, darf er eine beliebige Farbe als richtige Kugel spielen.',
          'Das Spiel endet, wenn die Schwarze als letzte Kugel fällt. Steht es dann unentschieden, wird die Schwarze noch einmal aufgesetzt.',
        ],
      },
    ],
  },
  {
    id: 'modes',
    title: 'Modi',
    blocks: [
      { p: 'Den Modus wählst du im Startmenü.' },
      {
        ul: [
          '2 Spieler: Ihr spielt abwechselnd am selben Gerät. Jeder behält sein eigenes Effet.',
          'Gegen KI: Im ersten Spiel stößt du an. Die Stärke reicht von Leicht über Mittel und Stark bis Profi. Auf Leicht verfehlt die KI oft, der Profi trifft fast alles und denkt einen Stoß voraus.',
          'Online: „Raum erstellen“ gibt dir einen Code aus sechs Zeichen und einen Link. Schick den Link, oder dein Gegner wählt „Beitreten“ und tippt den Code ein. Wer den Raum erstellt, stößt an. Pro Stoß oder Regelentscheidung hast du fünf Minuten (300 Sekunden). Bei einem Verbindungsabbruch bleibt dein Platz eine Minute frei. Ein Raum ohne Spielaktionen wird nach sechs Minuten geschlossen.',
          'Training: freie Stöße ohne Regeln. „Zurück“ nimmt einen Stoß zurück, „Aufstellen“ baut neu auf, Kugeln verschiebst du mit langem Drücken oder Alt-Ziehen.',
        ],
      },
    ],
  },
  {
    id: 'tips',
    title: 'Tipps',
    blocks: [
      {
        ul: [
          'Lieber sanft stoßen: Ein ruhiger Stoß bringt die Kugel sicherer ins Loch.',
          'Die Geisterkugel (Taste G) zeigt, wo dein Spielball die Kugel treffen muss.',
          'Unten getroffen (Effet unten) läuft der Spielball zurück, oben getroffen rollt er nach.',
          'Schau dir mit der Kamera „Oben“ den ganzen Tisch an, bevor du zielst.',
          'Alle Tasten findest du jederzeit im Pausenmenü unter „Bedienung“.',
          'Das Spiel lässt sich als App installieren und läuft dann auch offline gegen den Computer.',
        ],
      },
    ],
  },
]

const en: GuideSection[] = [
  {
    id: 'about',
    title: 'What it is about',
    blocks: [
      { p: 'Billiards at a real table, right in your browser: you strike the white cue ball to send the other balls into the six pockets.' },
      { p: 'There are two games: 8-ball (the well-known pub game with solids and stripes) and snooker (reds and colours, points count). You can play 2 players on one device, against the AI, online against someone else, or on your own in practice.' },
      { p: 'The balls roll with real physics: speed, spin and cushions behave as at a table.' },
    ],
  },
  {
    id: 'stroke',
    title: 'How to strike',
    blocks: [
      { p: 'Mouse' },
      {
        ul: [
          'Drag across the cloth: the cue turns, that is how you aim. Hold Shift for finer aim.',
          'Press on the cue ball, pull back, let go: strike. The further you pull, the harder.',
          'Push back before you let go: no stroke.',
          'Bottom right: the disc chooses where the cue hits the ball (spin), the slider raises the cue. ↺ resets both.',
        ],
      },
      { p: 'Fingers (phone, tablet)' },
      {
        ul: [
          'Swipe: aim. The crosshair on the left (or two fingers) switches to fine aiming.',
          'Keep one finger on Hold. Pull the power slider down with a second finger and lift it. Then tap Strike with that finger. Lift the holding finger to cancel. Slide toward the center of the table for fine power control. Open ⋯ to switch sides or use one-hand mode.',
          'Spread two fingers: zoom (two-finger tap resets zoom).',
        ],
      },
      { p: 'Keyboard' },
      {
        ul: [
          '← →: aim (with Shift: fine), ↑ ↓: raise the cue.',
          'W A S D: spin, 0: back to the centre.',
          'Hold Space and let go: strike. The longer you hold, the harder.',
          'Esc: pause menu.',
        ],
      },
      { p: 'Controller' },
      {
        ul: [
          '{ls} ← →: aim (hold {lb}: fine).',
          '{rs} ↑ ↓: set the power smoothly (hold {lb}: fine).',
          'Tap {a}: strike with that power.',
          '{rb} + {rs}: spin, {rt}/{lt}: raise or lower the cue, {b} / {r3}: reset.',
          'D-pad ↑ ↓: zoom. In menus the D-pad chooses, {a} confirms, {b} goes back.',
        ],
      },
      { p: 'Ball in hand means you may place the cue ball yourself. Drag it to its spot or tap there; a red ring shows it may not lie there. Until you strike you can move it again (press and hold, then drag, or the “Move cue ball” button).' },
    ],
  },
  {
    id: 'camera',
    title: 'Camera, zoom, replay',
    blocks: [
      {
        ul: [
          'Camera: the button top right or the key C switches between Aim (behind the cue ball), Top, TV and four spectators round the table.',
          'Zoom: mouse wheel, two fingers or + and −.',
          'Replay: the button top right or the key R shows your last stroke again. Any key or a tap skips it.',
          'Close moments, such as a ball rattling in a pocket, play in slow motion by themselves.',
          'Aiming guide: the key G switches between short, full (with ghost ball) and off.',
        ],
      },
    ],
  },
  {
    id: 'eight',
    title: '8-ball',
    blocks: [
      { p: 'There are the balls 1 to 7 (solids), 9 to 15 (stripes) and the black 8. The goal: pot all balls of your group first, then the 8.' },
      {
        ul: [
          'The break: you strike from the kitchen (behind the line) into the rack. It is legal if a ball drops or at least four balls touch a cushion. Otherwise your opponent decides how to go on.',
          'After the break the table is open: whoever first pots a ball properly gets its group.',
          'You stay at the table as long as you pot a ball of your group and make no foul.',
          'The 8: once your group is gone, you call a pocket before the stroke (tap its number). If the 8 drops there, you win.',
          'You lose if the 8 drops too early, into the wrong pocket, or together with a foul.',
        ],
      },
      { p: 'A foul is a mistake. Typical ones: the cue ball drops into a pocket, you hit no ball of your group first, or after the contact no ball touches a cushion. After a foul your opponent has ball in hand anywhere on the table.' },
      { p: 'Rules: official (WPA) or pub. You choose them in the start menu. They only differ on the break:' },
      {
        ul: [
          'Official: after the break the table is always open. If the 8 drops on the break, it goes back on the table, or the balls are racked again.',
          'Pub: if you pot only solids or only stripes on the break, that group is yours. If the 8 drops on the break, you win at once; with a foul at the same time you lose at once.',
        ],
      },
    ],
  },
  {
    id: 'snooker',
    title: 'Snooker',
    blocks: [
      { p: 'Snooker is played with 15 reds and six colours. Whoever has more points at the end wins.' },
      {
        ul: [
          'Points: red 1, yellow 2, green 3, brown 4, blue 5, pink 6, black 7.',
          'Always in turn: first a red, then a colour of your choice, then a red again. The colour goes back on its spot afterwards.',
          'You choose the colour in the bar above the table. If you choose none, the colour you hit first counts.',
          'Once all reds are gone, the colours come in order: yellow, green, brown, blue, pink, black. Now they stay down.',
          'You stay at the table as long as you pot correctly.',
        ],
      },
      { p: 'Foul: you hit the wrong ball first, no ball at all, or the cue ball drops. Then your opponent gets points, at least 4, or the value of a higher ball involved. Then they choose: play on themselves or make you play again.' },
      {
        ul: [
          'Miss: if you clearly missed the right ball, your opponent may have everything put back and you play again. Whoever misses like that three times while the ball was in sight loses.',
          'Free ball: if after your foul your opponent cannot hit a right ball directly, they may play any colour as the right ball.',
          'The frame ends when the black drops as the last ball. If the score is level then, the black is put back once more.',
        ],
      },
    ],
  },
  {
    id: 'modes',
    title: 'Modes',
    blocks: [
      { p: 'You choose the mode in the start menu.' },
      {
        ul: [
          '2 Players: you take turns on the same device. Each keeps their own spin.',
          'Vs AI: you break in the first frame. The level goes from Easy through Medium and Hard to Pro. Easy misses often, Pro hits almost everything and thinks a stroke ahead.',
          'Online: “Create room” gives you a code of six characters and a link. Send the link, or your opponent chooses “Join” and types the code. Whoever creates the room breaks. You have five minutes (300 seconds) per shot or rule decision. If you lose your connection, you have a minute to return. A room with no play activity closes after six minutes.',
          'Practice: free strokes without rules. “Undo” takes a stroke back, “Re-rack” sets up again, and you move balls with a long press or Alt-drag.',
        ],
      },
    ],
  },
  {
    id: 'tips',
    title: 'Tips',
    blocks: [
      {
        ul: [
          'Strike gently: a calm stroke sends the ball into the pocket more safely.',
          'The ghost ball (key G) shows where your cue ball has to meet the ball.',
          'Hit low (spin at the bottom) and the cue ball comes back; hit high and it follows through.',
          'Look at the whole table with the Top camera before you aim.',
          'Every key is listed in the pause menu under “Controls”.',
          'The game can be installed as an app and then also plays offline against the computer.',
        ],
      },
    ],
  },
]

export const GUIDE: Record<Lang, GuideSection[]> = { de, en }

/** `{a}`, `{ls}` … filled with a pad vendor's glyphs (unknown names stay as they are). */
export const fillGlyphs = (s: string, v: PadVendor): string => {
  const g = padLabels(v) as Record<string, string>
  return s.replace(/\{(\w+)\}/g, (m, k: string) => g[k] ?? m)
}

/** The guide dialog: sections as `<details>` (the first open), Escape or „Fertig“ closes it and gives the focus back. */
export function guideDialog(vendor: () => PadVendor = () => 'xbox', lang: Lang = currentLang(), tour?: () => void): Modal {
  const body = document.createElement('div')
  body.className = 'guide'
  // the controls as short videos, first: most questions are „how do I strike?“
  if (tour) {
    const b = document.createElement('button')
    b.type = 'button'
    b.id = 'guide-tour'
    b.className = 'btn primary guide-tour'
    b.textContent = `▶  ${t('tour.open')}`
    b.addEventListener('click', tour)
    body.append(b)
  }
  GUIDE[lang].forEach((s, i) => {
    const d = document.createElement('details')
    d.className = 'guide-section'
    d.dataset.section = s.id
    if (i === 0) d.open = true
    const sum = document.createElement('summary')
    sum.textContent = s.title
    d.append(sum)
    const inner = document.createElement('div')
    inner.className = 'guide-inner'
    for (const b of s.blocks) {
      if ('p' in b) {
        const p = document.createElement('p')
        // a one-line block before a list is that list's label (Mouse, Keyboard …)
        if (!/[.:!?]$/.test(b.p)) p.className = 'guide-label'
        p.textContent = fillGlyphs(b.p, vendor())
        inner.append(p)
      } else {
        const ul = document.createElement('ul')
        for (const l of b.ul) {
          const li = document.createElement('li')
          li.textContent = fillGlyphs(l, vendor())
          ul.append(li)
        }
        inner.append(ul)
      }
    }
    d.append(inner)
    body.append(d)
  })
  let m: Modal | null = null
  m = openModal({
    title: () => t('guide.title'),
    className: 'menu guide-dialog',
    body,
    dismissible: true,
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'guide-done', onClick: () => m?.close() }],
    focus: () => body.querySelector<HTMLElement>('#guide-tour') ?? body.querySelector('summary'),
  })
  return m
}
