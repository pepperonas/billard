import { eightRulesOf, pointsRemaining, type EightRules, type EightState, type Game, type Group, type Player, type SnookerOn, type SnookerState, type Verdict } from '../../../shared/game/index.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import { ballLook } from '../render/balls.ts'
import { trayModel, type TrayStroke, type TrayBall } from '../game/tray.ts'

/**
 * The scoreboard: a pure model from the game (what to show) and its DOM. Per player a tray of small ball icons
 * (game/tray.ts): 8-ball the group with its potted balls filled (the open table: what each potted), snooker the reds
 * and colours potted with counts; 8-ball also the group's name; snooker: points, the break, the points
 * still on the table and the ball on; both: who is at the table, ball in hand, the winner. Training has no players.
 */
export type PlayerView = { name: string; active: boolean; score?: number; group?: Group | null; tray?: TrayBall[] }
export type HudModel = {
  mode: 'match' | 'training'
  kind: Game['kind']
  players: [PlayerView, PlayerView]
  /** `rules`: the 8-ball rules (the scoreboard names the pub variant, WPA is the default and stays unnamed). */
  eight?: { breakShot: boolean; open: boolean; rules: EightRules }
  snooker?: { breakPoints: number; remaining: number; on: SnookerOn; freeBall: boolean }
  ballInHand: 'kitchen' | 'd' | 'anywhere' | null
  over: { winner: Player; name: string } | null
}

const NO_POTS: readonly TrayStroke[] = []
/**
 * The trays of the last scoreboard model: the scoreboard is built every idle frame, the trays change only with a stroke,
 * a decision or the log. Keyed by the game, its rules and world objects (a decision or a debug patch replaces them), its
 * stroke number, the log array, its length and whether it is complete.
 */
let trayMemo: { g: Game; rules: unknown; world: unknown; shotNo: number; log: readonly TrayStroke[]; len: number; complete: boolean; trays: ReturnType<typeof trayModel> } | null = null
export function traysOf(g: Game, log: readonly TrayStroke[], complete: boolean): ReturnType<typeof trayModel> {
  const m = trayMemo
  if (m && m.g === g && m.rules === g.rules && m.world === g.world && m.shotNo === g.shotNo && m.log === log && m.len === log.length && m.complete === complete) return m.trays
  const trays = trayModel(g, log, complete)
  trayMemo = { g, rules: g.rules, world: g.world, shotNo: g.shotNo, log, len: log.length, complete, trays }
  return trays
}

/**
 * `pots`: the shot controller's log of who potted what (for the trays; none = empty trays at the open table).
 * `potsComplete`: false when that log does not reach back to the frame's start (`PotLog.complete`).
 */
export function hudModel(o: { mode: 'match' | 'training'; game: Game; names: [string, string]; pots?: readonly TrayStroke[]; potsComplete?: boolean }): HudModel {
  const g = o.game
  const r = g.rules
  if (o.mode === 'training')
    return { mode: 'training', kind: g.kind, players: [{ name: o.names[0], active: false }, { name: o.names[1], active: false }], ballInHand: null, over: null }
  const trays = traysOf(g, o.pots ?? NO_POTS, o.potsComplete ?? true)
  const over = r.phase === 'over' && r.winner !== null ? { winner: r.winner, name: o.names[r.winner] } : null
  const player = (p: Player): PlayerView => {
    const base = { name: o.names[p], active: r.phase !== 'over' && r.turn === p }
    if (r.kind === '8ball') return { ...base, group: r.groups[p], tray: trays[p] }
    return { ...base, score: r.scores[p], tray: trays[p] }
  }
  const m: HudModel = { mode: 'match', kind: g.kind, players: [player(0), player(1)], ballInHand: r.ballInHand === 'none' ? null : r.ballInHand, over }
  if (r.kind === '8ball') m.eight = { breakShot: r.phase === 'break', open: r.groups[0] === null, rules: eightRulesOf(r) }
  else m.snooker = { breakPoints: r.breakPoints, remaining: pointsRemaining(r, g.world), on: r.on, freeBall: r.freeBall }
  return m
}

/**
 * The note after a legal 8-ball break that potted balls and keeps the breaker at the table, in plain words: what went
 * down and what follows — „Halbe versenkt – Tisch bleibt offen, du bist weiter am Zug“ (WPA: the table stays open) or,
 * where the rules gave the breaker a group on the break (a pub variant), „… – du spielst die Halben, weiter am Zug“.
 * `potted`: the stroke's object balls pocketed (game/tray.ts `potsOf`). `other`: the name of the breaker when it is not
 * a person at this screen (the computer, the online opponent) — the note then names him instead of „du“. Null for
 * anything else — also when the 8 went down on the break (note `eightOnBreak`, a decision follows: spot it or re-rack):
 * the table is then not simply open, the rule notes say what happened.
 */
export function breakNote(v: Verdict<EightState> | Verdict<SnookerState>, potted: number[], other: string | null = null): string | null {
  const st = v.state
  if (st.kind !== '8ball' || !v.notes.includes('legalBreak') || v.foul !== null || !v.continues) return null
  if (v.notes.includes('eightOnBreak') || st.phase === 'decision') return null
  const solids = potted.filter((id) => id >= 1 && id <= 7).length
  const stripes = potted.filter((id) => id >= 9 && id <= 15).length
  if (!solids && !stripes) return null
  const what = solids && stripes ? t('break.both') : solids ? t(solids > 1 ? 'break.solids' : 'break.solid') : t(stripes > 1 ? 'break.stripes' : 'break.stripe')
  const group = st.groups[st.turn]
  const g = group ? groupPl(group) : ''
  const next = other !== null ? (group ? tf('break.groupName', { name: other, group: g }) : tf('break.openName', { name: other })) : group ? tf('break.group', { group: g }) : t('break.open')
  return `${what} – ${next}`
}

/** A group as the object of a sentence: „die Halben“ / "stripes" (`hud.solids`/`hud.stripes` are the labels). */
export const groupPl = (g: Group): string => t(g === 'solids' ? 'hud.solidsPl' : 'hud.stripesPl')

/** The computer's name with its strength: „Computer (Profi)“ / "Computer (Pro)". */
export const aiName = (level: AiLevel): string => tf('ai.name', { level: t(`ai.level${level}`) })

/** The names shown: the computer's player (if one plays) gets its name with the strength, the other keeps its own. */
export function playerNames(names: [string, string], ai: { player: Player; level: AiLevel } | null): [string, string] {
  if (!ai) return names
  const out: [string, string] = [names[0], names[1]]
  out[ai.player] = aiName(ai.level)
  return out
}

/** The name of the player who comes to the table (for the announcement), or null when the turn did not change. */
export function turnChange(prev: HudModel | null, next: HudModel): string | null {
  if (next.mode !== 'match' || next.over) return null
  const i = next.players.findIndex((p) => p.active)
  if (i < 0) return null
  const was = prev?.players.findIndex((p) => p.active) ?? -1
  return was === i && prev?.mode === 'match' ? null : next.players[i]!.name
}

/** A ball's name for texts: snooker colours by name, a pool ball by its number. */
export function ballName(id: number): string {
  return id >= 16 && id <= 21 ? t(`ball.${id}` as Key) : id === 8 ? t('ball.eight') : String(id)
}

/** The ball on as text: "Rot", "Farbe" or the colour's name. */
export function onText(on: SnookerOn): string {
  return on === 'red' ? t('on.red') : on === 'colour' ? t('on.colour') : ballName(on)
}

/** A small ball icon (CSS circle in the ball's colour; stripes white with a band; the number for pool balls). */
export function ballIcon(kind: Game['kind'], id: number): HTMLElement {
  const look = ballLook(kind, id)
  const el = document.createElement('span')
  el.className = `ball-icon${look.stripe ? ' stripe' : ''}`
  el.style.setProperty('--c', look.color)
  if (look.number !== null) el.dataset.n = String(look.number)
  el.setAttribute('aria-hidden', 'true')
  return el
}

/**
 * A player's tray: the ball icons (dimmed where not potted yet), snooker with the count after each. Read out as one
 * line: „Versenkt: 9, 12“ / „Versenkt: 3 × Rot, 1 × Schwarz“ (nothing potted: „Versenkt: keine“).
 */
export function trayEl(kind: Game['kind'], tray: TrayBall[]): HTMLElement {
  const el = document.createElement('span')
  el.className = 'sb-tray'
  el.setAttribute('role', 'img')
  const said: string[] = []
  for (const b of tray) {
    const icon = ballIcon(kind, b.id)
    if (!b.on) icon.classList.add('dim')
    el.append(icon)
    if (b.n !== undefined) {
      const n = document.createElement('span')
      n.className = 'tray-n'
      n.textContent = String(b.n)
      n.setAttribute('aria-hidden', 'true')
      el.append(n)
      said.push(`${b.n} × ${b.id <= 15 ? t('on.red') : ballName(b.id)}`)
    } else if (b.on) said.push(ballName(b.id))
  }
  el.setAttribute('aria-label', `${t('hud.potted')}: ${said.length ? said.join(', ') : t('hud.pottedNone')}`)
  return el
}

/** The scoreboard into `root`: rebuilt only when what it shows changed (it is fed every frame). */
export function createScoreboard(root: HTMLElement): { render(m: HudModel | null): void; refresh(): void } {
  let last = ''
  let model: HudModel | null = null
  function build(m: HudModel): void {
    root.replaceChildren()
    root.dataset.kind = m.kind
    if (m.mode === 'training') {
      const tag = document.createElement('span')
      tag.className = 'sb-training'
      tag.textContent = t('hud.training')
      root.append(tag)
      return
    }
    const card = (p: PlayerView, i: number): HTMLElement => {
      const el = document.createElement('div')
      el.className = `sb-player p${i}${p.active ? ' active' : ''}${m.over?.winner === i ? ' win' : ''}`
      const name = document.createElement('span')
      name.className = 'sb-name'
      name.textContent = p.name
      const top = document.createElement('div')
      top.className = 'sb-top'
      const marker = document.createElement('span')
      marker.className = 'sb-marker'
      marker.setAttribute('aria-hidden', 'true')
      top.append(marker, name)
      if (p.active) {
        const sr = document.createElement('span')
        sr.className = 'sr-only'
        sr.textContent = ` (${t('hud.atTable')})`
        name.append(sr)
      }
      el.append(top)
      if (m.kind === 'snooker') {
        // the score and the tray share a row: the card keeps its height
        const line = document.createElement('div')
        line.className = 'sb-line'
        const sc = document.createElement('span')
        sc.className = 'sb-score'
        sc.textContent = String(p.score ?? 0)
        sc.setAttribute('aria-label', `${t('hud.points')}: ${p.score ?? 0}`)
        line.append(sc, trayEl('snooker', p.tray ?? []))
        el.append(line)
      } else {
        const g = document.createElement('div')
        g.className = 'sb-group'
        if (p.group) {
          const lab = document.createElement('span')
          lab.className = 'sb-glabel'
          lab.textContent = t(p.group === 'solids' ? 'hud.solids' : 'hud.stripes')
          g.append(lab)
        }
        g.append(trayEl('8ball', p.tray ?? []))
        el.append(g)
      }
      return el
    }
    const mid = document.createElement('div')
    mid.className = 'sb-mid'
    if (m.snooker) {
      const s = m.snooker
      const line = (k: Key, v: string, cls = '') => {
        const d = document.createElement('div')
        d.className = `sb-stat ${cls}`
        const a = document.createElement('span')
        a.textContent = t(k)
        const b = document.createElement('b')
        b.textContent = v
        d.append(a, b)
        return d
      }
      const onEl = line(s.freeBall ? 'hud.freeBall' : 'hud.on', onText(s.on), 'on')
      if (typeof s.on === 'number' || s.on === 'red') onEl.querySelector('b')!.prepend(ballIcon('snooker', s.on === 'red' ? 1 : s.on))
      mid.append(line('hud.break', String(s.breakPoints)), onEl)
      const rem = document.createElement('div')
      rem.className = 'sb-rem'
      rem.textContent = tf('hud.remaining', { n: s.remaining })
      mid.append(rem)
    } else if (m.eight) {
      const d = document.createElement('div')
      d.className = 'sb-state'
      d.textContent = m.eight.breakShot ? t('hud.breakShot') : m.eight.open ? t('hud.openTable') : ''
      mid.append(d)
      if (m.eight.rules === 'pub') {
        const r = document.createElement('div')
        r.className = 'sb-rules'
        r.textContent = t('rules.short.pub')
        mid.append(r)
      }
    }
    root.append(card(m.players[0], 0), mid, card(m.players[1], 1))
  }
  return {
    render(m) {
      model = m
      const key = JSON.stringify(m)
      if (key === last) return
      last = key
      root.hidden = m === null
      if (m) build(m)
    },
    refresh() {
      last = ''
      this.render(model)
    },
  }
}
