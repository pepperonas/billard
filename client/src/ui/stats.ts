import type { GameKind } from '../../../shared/game/index.ts'
import { currentLang, t, tf, type Key } from '../i18n.ts'
import type { PlayedGame } from '../achievements/history.ts'
import { overview, spanParts, trend, TREND_MIN, TREND_SPAN, type Measure, type Overview, type Tally, type TrendPoint } from '../achievements/overview.ts'
import type { Profile, ProfileStore } from '../achievements/profiles.ts'
import { openModal, type Modal } from './dialogs.ts'
import { ballIcon } from './hud.ts'
import { createPlayerBar, type PlayerPick } from './player-pick.ts'
import { addGlide, segBox } from './seg.ts'

/** Games in the form row. */
export const FORM_GAMES = 20
const SVG = 'http://www.w3.org/2000/svg'
const locale = () => (currentLang() === 'de' ? 'de-DE' : 'en-GB')
const num = (n: number) => n.toLocaleString(locale())
/** "48 %" (with the narrow space German sets); a rate nobody has measured yet is a dash. */
/** „49 %“ in German, “49%” in English. */
export const percent = (r: number | null) => (r === null ? '–' : r.toLocaleString(locale(), { style: 'percent', maximumFractionDigits: 0 }))
const day = (d: Date) => d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
const clock = (d: Date) => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })

/** "3 h 12 min", "12 min", "40 s". */
export function duration(secs: number): string {
  const p = spanParts(secs)
  if (p.h) return p.min ? `${num(p.h)} h ${p.min} min` : `${num(p.h)} h`
  return p.min ? `${p.min} min` : `${p.s} s`
}

type Child = Node | string | null | undefined | false
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  e.append(...kids.filter((k): k is Node | string => !!k))
  return e
}
function svg(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  if (text !== undefined) e.textContent = text
  return e
}

const kindName = (k: GameKind) => t(k === '8ball' ? 'menu.eight' : 'menu.snooker')
const levelName = (l: 0 | 1 | 2 | 3) => t(`ai.level${l}` as Key)
/** „gegen KI (Profi)“, „zu zweit“, „online“. */
const against = (o: PlayedGame['opponent']) => (o.type === 'ai' ? tf('stats.vsAi', { level: levelName(o.level) }) : t(o.type === 'duel' ? 'stats.vsDuel' : 'stats.vsOnline'))
const winsOf = (r: Tally) => tf(r.games === 1 ? 'stats.winsOf1' : 'stats.winsOf', { wins: num(r.wins), games: num(r.games) })
const count = (n: number, one: Key, many: Key) => tf(n === 1 ? one : many, { n: num(n) })
const bestOf = (g: PlayedGame) => (g.kind === '8ball' ? count(g.best, 'stats.balls1', 'stats.balls') : count(g.best, 'stats.points1', 'stats.points'))

function section(id: string, title: string, ...kids: Child[]): HTMLElement {
  const h = el('h3', '', title)
  h.id = `stats-h-${id}`
  const s = el('section', `st-sec st-${id}`, h, ...kids)
  s.setAttribute('aria-labelledby', h.id)
  return s
}

/** One figure: label, value, what it is made of. */
function figure(id: string, label: string, value: string, sub: Child, cls = ''): HTMLElement {
  const d = el('div', `st-fig ${cls}`, el('dt', '', label), el('dd', '', value), sub ? el('dd', 'st-sub', sub) : null)
  d.dataset.fig = id
  return d
}

// --- the last games as balls ------------------------------------------------------------------------------------------

/** The last games as a row of balls, the newest on the right: a win is a full ball, a loss an empty ring. */
function formRow(games: readonly PlayedGame[]): HTMLElement {
  const last = games.slice(0, FORM_GAMES).reverse()
  const row = el('div', 'st-form')
  row.setAttribute('role', 'img')
  row.setAttribute('aria-label', tf('stats.formLabel', { n: last.length, wins: last.filter((g) => g.won).length }))
  last.forEach((g, i) => {
    const b = el('span', `st-ball ${g.won ? 'won' : 'lost'}`)
    b.style.setProperty('--i', String(i))
    b.title = `${t(g.won ? 'stats.won' : 'stats.lost')} – ${kindName(g.kind)}, ${against(g.opponent)}, ${day(g.at)}`
    row.append(b)
  })
  return row
}
const formKey = () => el('p', 'st-key', el('span', 'st-ball won'), t('stats.won'), el('span', 'st-ball lost'), t('stats.lost'))

// --- the development --------------------------------------------------------------------------------------------------

/**
 * The line chart: the running average as a line, each game's own value as a small dot (pot rate only). A range input lies
 * over the plot, so pointer, touch, keyboard (←/→) and controller all walk the games; the readout under the title names
 * the chosen one.
 */
function chart(points: readonly TrendPoint[], measure: Measure, width: number): HTMLElement {
  const H = width < 480 ? 150 : 176
  const L = 40
  const R = 46
  const T = 10
  const B = 24
  const top = measure === 'wins' ? 1 : Math.min(1.6, Math.max(0.4, Math.ceil(Math.max(...points.map((p) => Math.max(p.value ?? 0, p.avg))) * 5) / 5))
  const n = points.length
  const x = (i: number) => L + (n === 1 ? 0 : (i / (n - 1)) * (width - L - R))
  const y = (v: number) => T + (1 - Math.min(1, v / top)) * (H - T - B)
  const g = svg('svg', { width, height: H, viewBox: `0 0 ${width} ${H}`, 'aria-hidden': 'true' })
  for (const f of [0, 0.5, 1]) {
    g.append(svg('line', { class: 'st-grid-line', x1: L, x2: width - R, y1: y(f * top), y2: y(f * top) }))
    g.append(svg('text', { class: 'st-tick', x: L - 8, y: y(f * top) + 4, 'text-anchor': 'end' }, percent(f * top)))
  }
  g.append(svg('text', { class: 'st-tick', x: L, y: H - 5 }, day(points[0]!.game.at)))
  g.append(svg('text', { class: 'st-tick', x: width - R, y: H - 5, 'text-anchor': 'end' }, day(points[n - 1]!.game.at)))
  if (measure === 'pots') for (const [i, p] of points.entries()) g.append(svg('circle', { class: 'st-dot', cx: x(i), cy: y(p.value!), r: 2.5 }))
  g.append(svg('path', { class: 'st-line', d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.avg).toFixed(1)}`).join('') }))
  const end = points[n - 1]!
  g.append(svg('circle', { class: 'st-end', cx: x(n - 1), cy: y(end.avg), r: 4.5 }))
  g.append(svg('text', { class: 'st-value', x: width - R + 9, y: y(end.avg) + 4.5 }, percent(end.avg)))
  const cross = svg('line', { class: 'st-cross', x1: 0, x2: 0, y1: T, y2: H - B })
  const mark = svg('circle', { class: 'st-end st-mark', cx: 0, cy: 0, r: 4.5 })
  g.append(cross, mark)

  const read = el('p', 'st-read')
  const range = el('input')
  range.type = 'range'
  range.id = 'stats-walk'
  range.min = '0'
  range.max = String(n - 1)
  range.step = '1'
  range.value = String(n - 1)
  range.style.left = `${L - 12}px`
  range.style.right = `${R - 12}px`
  range.setAttribute('aria-label', t('stats.walk'))
  const box = el('div', 'st-plot')
  const idle = () => {
    read.textContent = tf(measure === 'wins' ? 'stats.trendWins' : 'stats.trendPots', { n: TREND_SPAN[measure] })
    box.classList.remove('on')
  }
  const say = (i: number) => {
    const p = points[i]!
    const own = p.value === null ? '' : `, ${tf('stats.potShort', { p: percent(p.value) })}`
    const text = `${day(p.game.at)}: ${t(p.game.won ? 'stats.won' : 'stats.lost')} – ${kindName(p.game.kind)}, ${against(p.game.opponent)}${own}. ${tf('stats.avgShort', { p: percent(p.avg) })}`
    read.textContent = text
    range.setAttribute('aria-valuetext', text)
    for (const k of ['x1', 'x2']) cross.setAttribute(k, String(x(i)))
    mark.setAttribute('cx', String(x(i)))
    mark.setAttribute('cy', String(y(p.avg)))
    box.classList.add('on')
  }
  range.addEventListener('input', () => say(Number(range.value)))
  range.addEventListener('focus', () => range.matches(':focus-visible') && say(Number(range.value)))
  range.addEventListener('blur', idle)
  range.addEventListener('pointermove', (e) => {
    const r = range.getBoundingClientRect()
    const i = Math.round(((e.clientX - r.left - 12) / Math.max(1, r.width - 24)) * (n - 1))
    range.value = String(Math.max(0, Math.min(n - 1, i)))
    say(Number(range.value))
  })
  range.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && document.activeElement !== range && idle())
  box.append(g, range)
  idle()
  return el('div', 'st-chart', read, box)
}

function seg<T extends string>(name: string, label: string, options: readonly (readonly [T, string])[], value: T, change: (v: T) => void): HTMLElement {
  const fs = el('fieldset', 'st-seg', el('legend', 'sr-only', label))
  const box = segBox(options.length)
  for (const [v, text] of options) {
    const input = el('input')
    input.type = 'radio'
    input.name = name
    input.id = `${name}-${v}`
    input.value = v
    input.checked = v === value
    input.addEventListener('change', () => input.checked && change(v))
    box.append(el('label', '', input, el('span', '', text)))
  }
  addGlide(box)
  fs.append(box)
  return fs
}

/** What the development shows; kept while the dialog is open, over a change of player. */
type View = { measure: Measure; kind: GameKind | 'all' }

function development(games: readonly PlayedGame[], view: View): { el: HTMLElement; destroy(): void } {
  const plot = el('div', 'st-plot-box')
  let width = 0
  const draw = () => {
    const pts = trend(games, view.measure, view.kind)
    if (pts.length < TREND_MIN) {
      const left = TREND_MIN - pts.length
      plot.replaceChildren(el('p', 'st-none', tf(left === 1 ? 'stats.trendNeeds1' : 'stats.trendNeeds', { n: left, game: view.kind === 'all' ? '' : `${kindName(view.kind)}-` })))
      return
    }
    if (width > 0) plot.replaceChildren(chart(pts, view.measure, width))
  }
  // the chart is drawn in real pixels (its text never scales): again when the width changes
  const watch = new ResizeObserver(([e]) => {
    const w = Math.floor(e!.contentRect.width)
    if (w === width) return
    width = w
    draw()
  })
  watch.observe(plot)
  const s = section(
    'trend',
    t('stats.trend'),
    el(
      'div',
      'st-filters',
      seg<Measure>('stats-measure', t('stats.measure'), [['wins', t('stats.winRate')], ['pots', t('stats.potRate')]], view.measure, (v) => ((view.measure = v), draw())),
      seg<GameKind | 'all'>('stats-kind', t('menu.game'), [['all', t('stats.all')], ['8ball', t('menu.eight')], ['snooker', t('menu.snooker')]], view.kind, (v) => ((view.kind = v), draw())),
    ),
    plot,
  )
  return { el: s, destroy: () => watch.disconnect() }
}

// --- the other sections -----------------------------------------------------------------------------------------------

function opponents(o: Overview): HTMLElement {
  const list = el('ul', 'st-bars')
  const name = { ai0: () => tf('stats.ai', { level: levelName(0) }), ai1: () => tf('stats.ai', { level: levelName(1) }), ai2: () => tf('stats.ai', { level: levelName(2) }), ai3: () => tf('stats.ai', { level: levelName(3) }), duel: () => t('menu.match'), online: () => t('menu.online') }
  for (const r of o.opponents) {
    const bar = el('span', 'st-bar')
    bar.style.setProperty('--p', String(r.record.rate ?? 0))
    const what = r.record.games ? winsOf(r.record) : r.earlier ? count(r.earlier, 'stats.earlier1', 'stats.earlier') : t('stats.notPlayed')
    const li = el('li', r.record.games ? '' : 'none', el('span', 'st-bar-name', name[r.key]()), el('span', 'st-bar-what', what), bar, el('b', '', percent(r.record.rate)))
    li.dataset.opponent = r.key
    list.append(li)
  }
  return section('opponents', mark(t('stats.opponents'), o.gap), list)
}
/** A label whose figures began with a later version carries the footnote's sign. */
const mark = (text: string, gap: boolean) => (gap ? `${text} *` : text)

function facts(rows: readonly (readonly [string, string])[]): HTMLElement {
  return el('dl', 'st-facts', ...rows.map(([k, v]) => el('div', '', el('dt', '', k), el('dd', '', v))))
}

function gameCard(kind: GameKind, o: Overview): HTMLElement {
  const r = kind === '8ball' ? o.pool.record : o.snooker.record
  const head = el('p', 'st-card-head', r.games ? `${percent(r.rate)} – ${winsOf(r)}` : t('stats.notPlayed'))
  const rows: [string, string][] =
    kind === '8ball'
      ? [
          [t('stats.bestVisit'), o.pool.bestVisit ? count(o.pool.bestVisit, 'stats.balls1', 'stats.balls') : '–'],
          [t('stats.clearances'), num(o.pool.clearances)],
          [t('stats.breakAndRun'), num(o.pool.breakAndRun)],
          [mark(t('stats.potRate'), o.gap), percent(o.pool.potRate)],
        ]
      : [
          [t('stats.bestBreak'), o.snooker.bestBreak ? count(o.snooker.bestBreak, 'stats.points1', 'stats.points') : '–'],
          [mark(t('stats.fifties'), o.gap), num(o.snooker.fifties)],
          [t('stats.centuries'), num(o.snooker.centuries)],
          [mark(t('stats.potRate'), o.gap), percent(o.snooker.potRate)],
        ]
  const s = section(kind === '8ball' ? 'pool' : 'snooker', kindName(kind), head, facts(rows))
  s.querySelector('h3')!.prepend(ballIcon(kind, kind === '8ball' ? 8 : 1))
  s.classList.toggle('none', r.games === 0)
  return s
}

function gamesList(games: readonly PlayedGame[]): HTMLElement {
  const ol = el('ol', 'st-games')
  for (const g of games) {
    const right = g.whole ? [el('b', '', tf('stats.potShort', { p: percent(g.pots / g.strokes) })), el('span', '', `${bestOf(g)}, ${duration(g.secs)}`)] : [el('span', '', t('stats.partial'))]
    ol.append(el('li', '', el('span', `st-ball ${g.won ? 'won' : 'lost'}`), el('span', 'st-game', el('b', '', el('span', 'st-word', `${t(g.won ? 'stats.won' : 'stats.lost')}, `), against(g.opponent)), el('span', '', `${kindName(g.kind)}, ${day(g.at)}`, el('span', 'st-clock', `, ${clock(g.at)}`))), el('span', 'st-game right', ...right)))
  }
  const d = el('details', 'guide-section st-all', el('summary', '', count(games.length, 'stats.games1', 'stats.games')), ol)
  d.id = 'stats-games'
  return d
}

/** Everything the statistics show of one player. `empty`: what to do when there is nothing yet. */
function statsView(p: Profile | null, view: View, play?: () => void): { el: HTMLElement; destroy(): void } {
  const o = p ? overview(p) : null
  if (!p || !o || o.empty) {
    const rack = el('span', 'st-rack')
    rack.setAttribute('aria-hidden', 'true')
    for (let i = 0; i < 15; i++) rack.append(el('i'))
    const go = play && el('button', 'btn primary', t('stats.emptyPlay'))
    if (go) {
      go.type = 'button'
      go.id = 'stats-play'
      go.addEventListener('click', play)
    }
    const e = el('div', 'st-empty', rack, el('h3', '', p ? tf('stats.emptyTitle', { name: p.name }) : t('stats.emptyNobody')), el('p', '', t('stats.empty')), go)
    e.id = 'stats-empty'
    return { el: e, destroy: () => {} }
  }
  const streak = o.streak.now > 0 ? count(o.streak.now, 'stats.streakNow1', 'stats.streakNow') : t('stats.streakNone')
  const figures = el(
    'dl',
    'st-figures',
    figure('wins', t('stats.winRate'), percent(o.total.rate), o.total.games ? winsOf(o.total) : t('stats.noGame'), 'hero'),
    figure('streak', t('stats.bestStreak'), num(o.streak.best), streak),
    figure('pots', t('stats.potRate'), percent(o.potRate), tf('stats.potsOf', { pots: num(o.pots), strokes: num(o.strokes) })),
    figure('fouls', mark(t('stats.foulsPerGame'), o.gap), o.foulsPerGame === null ? '–' : o.foulsPerGame.toLocaleString(locale(), { maximumFractionDigits: 1 }), tf('stats.foulsAll', { n: num(o.fouls) })),
    figure('time', mark(t('stats.time'), o.gap), o.secs ? duration(o.secs) : '–', t('stats.timeHow')),
  )
  const parts: HTMLElement[] = [figures]
  if (o.games.length) parts.push(section('form', o.games.length === 1 ? t('stats.form1') : tf('stats.form', { n: Math.min(FORM_GAMES, o.games.length) }), formRow(o.games), formKey()))
  const dev = o.games.length ? development(o.games, view) : null
  if (dev) parts.push(dev.el)
  const shots = section('shots', t('stats.shots'), facts(o.shots.map((s) => [t(`stats.${s.key}` as Key), num(s.n)] as const)))
  const training = o.training.strokes ? section('training', t('menu.training'), facts([[t('stats.strokes'), num(o.training.strokes)], [t('stats.potted'), num(o.training.pots)], [t('stats.potRate'), percent(o.training.potRate)]])) : null
  parts.push(el('div', 'st-pair', gameCard('8ball', o), gameCard('snooker', o)), opponents(o), shots)
  if (training) parts.push(training)
  if (o.games.length) parts.push(gamesList(o.games))
  if (o.gap) {
    const since = el('p', 'st-since', p.since ? tf('stats.since', { v: p.since.v, date: new Date(p.since.at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) }) : t('stats.sinceNext'))
    since.id = 'stats-since'
    parts.push(since)
  }
  const box = el('div', 'st-view', ...parts)
  return { el: box, destroy: () => dev?.destroy() }
}

/**
 * „Statistik“: one player's games in figures — win rate, streaks, form, development, opponents, the two games, special
 * strokes. The player row is the one of the achievements (`pick` is shared), `toAchievements` opens those instead.
 * `quiet`: false while a stroke starts or runs — a change that comes in then (a sync) is drawn once the balls rest.
 */
export function statsDialog(o: { store: ProfileStore; pick: PlayerPick; toAchievements?: () => void; play?: () => void; quiet?: () => boolean }): Modal {
  const body = el('div', 'ach-box st-box')
  const holder = el('div')
  const view: View = { measure: 'wins', kind: 'all' }
  let shown: { destroy(): void } | null = null
  let waiting = 0
  const bar = createPlayerBar({ store: o.store, pick: o.pick, meta: (p) => count(p.stats.frames, 'stats.games1', 'stats.games'), changed: () => draw() })
  function draw(): void {
    bar.draw()
    shown?.destroy()
    const v = statsView(bar.current(), view, o.play && (() => (m?.close(), o.play!())))
    shown = v
    holder.replaceChildren(v.el)
  }
  const later = () => {
    cancelAnimationFrame(waiting)
    if (!body.isConnected) return
    if (o.quiet && !o.quiet()) waiting = requestAnimationFrame(later)
    else draw()
  }
  body.append(bar.el, holder)
  let m: Modal | null = null
  draw()
  const off = o.store.onChange(later)
  m = openModal({
    title: () => t('menu.stats'),
    className: 'menu guide-dialog stats-dialog',
    body,
    dismissible: true,
    onClose: () => {
      off()
      cancelAnimationFrame(waiting)
      shown?.destroy()
      bar.destroy()
    },
    buttons: [
      { label: () => t('settings.done'), primary: true, id: 'stats-done', onClick: () => m?.close() },
      ...(o.toAchievements ? [{ label: () => t('menu.achievements'), id: 'stats-achievements', onClick: () => (m?.close(), o.toAchievements!()) }] : []),
    ],
    focus: () => body.querySelector<HTMLElement>('#stats-play') ?? body.querySelector<HTMLElement>('#ach-player-select, #ach-add'),
  })
  return m
}
