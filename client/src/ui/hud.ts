import { pointsRemaining, type Game, type Group, type Player, type SnookerOn } from '../../../shared/game/index.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import { ballLook } from '../render/balls.ts'

/**
 * The scoreboard: a pure model from the game (what to show) and its DOM. 8-ball: per player the group and small icons
 * of that group's balls still on the table (the 8 once the group is cleared); snooker: points, the break, the points
 * still on the table and the ball on; both: who is at the table, ball in hand, the winner. Training has no players.
 */
export type PlayerView = { name: string; active: boolean; score?: number; group?: Group | null; balls?: number[] }
export type HudModel = {
  mode: 'match' | 'training'
  kind: Game['kind']
  players: [PlayerView, PlayerView]
  eight?: { breakShot: boolean; open: boolean }
  snooker?: { breakPoints: number; remaining: number; on: SnookerOn; freeBall: boolean }
  ballInHand: 'kitchen' | 'd' | 'anywhere' | null
  over: { winner: Player; name: string } | null
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const GROUP_IDS: Record<Group, number[]> = { solids: range(1, 7), stripes: range(9, 15) }

export function hudModel(o: { mode: 'match' | 'training'; game: Game; names: [string, string] }): HudModel {
  const g = o.game
  const r = g.rules
  if (o.mode === 'training')
    return { mode: 'training', kind: g.kind, players: [{ name: o.names[0], active: false }, { name: o.names[1], active: false }], ballInHand: null, over: null }
  const on = new Set(g.world.balls.filter((b) => !b.potted).map((b) => b.id))
  const over = r.phase === 'over' && r.winner !== null ? { winner: r.winner, name: o.names[r.winner] } : null
  const player = (p: Player): PlayerView => {
    const base = { name: o.names[p], active: r.phase !== 'over' && r.turn === p }
    if (r.kind === '8ball') {
      const group = r.groups[p]
      const left = group ? GROUP_IDS[group].filter((id) => on.has(id)) : []
      return { ...base, group, balls: group && left.length === 0 ? [8] : left }
    }
    return { ...base, score: r.scores[p] }
  }
  const m: HudModel = { mode: 'match', kind: g.kind, players: [player(0), player(1)], ballInHand: r.ballInHand === 'none' ? null : r.ballInHand, over }
  if (r.kind === '8ball') m.eight = { breakShot: r.phase === 'break', open: r.groups[0] === null }
  else m.snooker = { breakPoints: r.breakPoints, remaining: pointsRemaining(r, g.world), on: r.on, freeBall: r.freeBall }
  return m
}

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
        const sc = document.createElement('span')
        sc.className = 'sb-score'
        sc.textContent = String(p.score ?? 0)
        sc.setAttribute('aria-label', `${t('hud.points')}: ${p.score ?? 0}`)
        el.append(sc)
      } else {
        const g = document.createElement('div')
        g.className = 'sb-group'
        if (p.group) {
          const lab = document.createElement('span')
          lab.className = 'sb-glabel'
          lab.textContent = t(p.group === 'solids' ? 'hud.solids' : 'hud.stripes')
          const icons = document.createElement('span')
          icons.className = 'sb-balls'
          icons.setAttribute('aria-label', `${t('hud.ballsLeft')}: ${(p.balls ?? []).map(ballName).join(', ')}`)
          for (const id of p.balls ?? []) icons.append(ballIcon('8ball', id))
          g.append(lab, icons)
        }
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
