import { onLang, t, tf } from '../i18n.ts'
import type { OnlineGame } from '../net/online.ts'
import { awayText, clockView, roomLine } from '../ui/online.ts'

/**
 * The online parts of the HUD: the shot clock under the scoreboard (text and bar, the warning from 10 s) and the line
 * that tells about the room — the opponent away with the countdown, the opponent gone, the connection lost, connecting.
 * Both are shown and hidden by `visibility` (class `off`), never `display`; while a stroke starts or runs (`busy`) the
 * clock is hidden and nothing else is written (no DOM change in a stroke's frames, see flow.ts).
 */
export function createOnlineHud(o: {
  clock: HTMLElement
  line: HTMLElement
  /** The banner for a short news (the opponent is back) and the screen reader. */
  news: (text: string) => void
  say: (text: string) => void
}) {
  o.clock.replaceChildren()
  const bar = document.createElement('span')
  bar.className = 'sc-bar'
  const fill = document.createElement('i')
  bar.append(fill)
  const text = document.createElement('span')
  text.className = 'sc-text'
  o.clock.append(bar, text)
  o.clock.setAttribute('role', 'timer')
  const label = () => o.clock.setAttribute('aria-label', t('online.clockLabel'))
  label()
  onLang(label)
  let clockText = ''
  let clockFrac = -1
  let clockWarn: boolean | null = null
  let clockSeat = ''
  let lineText = ''
  let lineKey = ''
  let wasAway = false
  let wasLeft = false
  const show = (el: HTMLElement, on: boolean) => {
    if (el.classList.contains('off') === on) el.classList.toggle('off', !on)
  }
  return {
    /**
     * Once per frame. `room`: the page's room (null offline); `names`: the names shown; `busy`: a stroke starts or runs.
     */
    frame(room: OnlineGame | null, names: [string, string], busy: boolean): void {
      if (busy) {
        show(o.clock, false)
        return
      }
      // a page in a room: the prompt line moves down under the clock (set at rest, it changes only with the room)
      const inRoom = !!room?.started
      if (document.body.classList.contains('online') !== inRoom) document.body.classList.toggle('online', inRoom)
      // the clock: only in a running frame, at rest
      const v = room && room.started && !room.over && !room.gone ? clockView(room.clockLeft(), room.clockFull) : null
      if (v && room?.clock) {
        if (v.text !== clockText) text.textContent = clockText = v.text
        const f = Math.round(v.frac * 200) / 200
        if (f !== clockFrac) fill.style.transform = `scaleX(${(clockFrac = f)})`
        if (v.warn !== clockWarn) o.clock.classList.toggle('warn', (clockWarn = v.warn))
        const seat = `p${room.clock.seat}`
        if (seat !== clockSeat) o.clock.dataset.seat = clockSeat = seat
      }
      show(o.clock, !!v)
      // the room's line: the connection first, then the opponent gone, away, or still connecting
      let key = ''
      let line = ''
      if (room && !room.gone && !room.refused) {
        const other = room.seat === null ? 1 : room.seat === 0 ? 1 : 0
        key = roomLine(room)
        if (key === 'lost') line = t('online.lost')
        else if (key === 'left') line = tf('online.left', { name: names[other] })
        else if (key === 'away') line = awayText(names[other], room.awayLeft() ?? 0)
        else if (key === 'connecting') line = t('online.connecting')
        const away = room.opponentAway !== null
        if (wasAway && !away && room.started && !room.opponentLeft && !room.over) o.news(tf('online.back', { name: names[other] }))
        wasAway = away
        const left = room.opponentLeft
        if (left && !wasLeft && room.started) o.news(tf('online.left', { name: names[other] }))
        wasLeft = left
      } else {
        wasAway = false
        wasLeft = false
      }
      if (line !== lineText) o.line.textContent = lineText = line
      // the screen reader hears a new kind of line once, not every second of the countdown
      if (key !== lineKey) {
        if (line) o.say(line)
        lineKey = key
      }
      show(o.line, !!line)
    },
    /** What is shown now (debug): the clock's text and the line, null where hidden. */
    shown: () => ({ clock: o.clock.classList.contains('off') ? null : clockText, warn: !!clockWarn, line: o.line.classList.contains('off') ? null : lineText }),
  }
}
