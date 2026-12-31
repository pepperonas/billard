import type { GameKind } from '../../../shared/game/index.ts'
import type { ShotVerdict, TrajectoryData } from '../aim/trajectory.ts'
import { currentLang } from '../i18n.ts'
import { ballIcon, ballName } from './hud.ts'

export type TrajOverlay = {
  update(kind: GameKind, trajectory: TrajectoryData | null): void
}

const SVG_ARROW =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M12 19V5m0 0-6 6m6-6 6 6"/></svg>'
const SVG_CROSS =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>'
const SVG_SKULL =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C7.03 2 3 5.8 3 10.5c0 2.75 1.38 5.2 3.5 6.72V20a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2.78c2.12-1.52 3.5-3.97 3.5-6.72C21 5.8 16.97 2 12 2Zm-3 10a1.75 1.75 0 1 1 0-3.5A1.75 1.75 0 0 1 9 12Zm3 3.2-1.2-1.7h2.4L12 15.2Zm3-3.2a1.75 1.75 0 1 1 0-3.5A1.75 1.75 0 0 1 15 12Zm-5.5 7v-2h1.5v2H9.5Zm3.5 0v-2h1.5v2H13Z"/></svg>'

function safetyTier(s: number): 'safe' | 'warn' | 'risk' {
  return s >= 80 ? 'safe' : s >= 50 ? 'warn' : 'risk'
}

/**
 * Floating HUD overlay + animated bottom-left verdict medallion for the full-trajectory preview:
 * - Top-left card: potted balls as shaded 3D ball chips with safety score, magnet badge & live power %.
 * - Bottom-left medallion: animated green arrow (good shot), red cross (foul), or skull (illegal 8-ball pot).
 */
export function createTrajOverlay(el: HTMLElement, verdictEl: HTMLElement | null = null): TrajOverlay {
  let lastKey = ''
  let lastVerdict: ShotVerdict | '' = ''

  function updateVerdict(v: ShotVerdict | null, lang: 'de' | 'en'): void {
    if (!verdictEl) return
    const next: ShotVerdict | '' = v && v !== 'neutral' ? v : ''
    if (next === lastVerdict) return
    lastVerdict = next
    if (!next) {
      verdictEl.classList.remove('show', 'good', 'foul', 'skull')
      return
    }
    verdictEl.classList.remove('good', 'foul', 'skull')
    verdictEl.replaceChildren()
    const ico = document.createElement('span')
    ico.className = 'tv-ico'
    ico.innerHTML = next === 'good' ? SVG_ARROW : next === 'skull' ? SVG_SKULL : SVG_CROSS
    const lbl = document.createElement('span')
    lbl.className = 'tv-label'
    lbl.textContent =
      next === 'good'
        ? lang === 'de'
          ? 'Treffer'
          : 'On target'
        : next === 'skull'
          ? lang === 'de'
            ? '8 versenkt!'
            : '8-ball lost!'
          : 'Foul'
    verdictEl.append(ico, lbl)
    // restart entrance/state animation cleanly on verdict transitions
    void verdictEl.offsetWidth
    verdictEl.classList.add('show', next)
  }

  return {
    update(kind, trajectory) {
      const lang = currentLang()
      if (!trajectory) {
        if (lastKey !== '') {
          lastKey = ''
          el.classList.remove('show', 'has-pots', 'has-scratch', 'snapped')
        }
        updateVerdict(null, lang)
        return
      }
      updateVerdict(trajectory.verdict, lang)

      const potted = trajectory.tracks.filter((tr) => tr.potted)
      const objects = potted.filter((tr) => !tr.cue)
      const scratch = potted.some((tr) => tr.cue)
      const key = `${lang}:${kind}:${trajectory.powerPct}:${trajectory.snapped ? 1 : 0}:${scratch ? 1 : 0}:${objects.map((o) => `${o.id}@${o.safety ?? ''}`).join(',')}`
      if (key === lastKey) return
      lastKey = key

      el.replaceChildren()
      el.classList.toggle('has-pots', objects.length > 0)
      el.classList.toggle('has-scratch', scratch)
      el.classList.toggle('snapped', !!trajectory.snapped)

      const head = document.createElement('div')
      head.className = 'traj-head'
      const dot = document.createElement('span')
      dot.className = 'traj-dot'
      const title = document.createElement('span')
      title.className = 'traj-title'
      if (objects.length > 0) {
        title.textContent = lang === 'de' ? (objects.length === 1 ? 'Wird eingelocht' : `${objects.length} Kugeln eingelocht`) : objects.length === 1 ? 'Potted' : `${objects.length} balls potted`
      } else if (scratch) {
        title.textContent = lang === 'de' ? 'Foul · Weiß fällt' : 'Scratch · Cue ball'
      } else {
        title.textContent = lang === 'de' ? 'Keine Kugel' : 'No pot'
      }
      const pwr = document.createElement('span')
      pwr.className = 'traj-power'
      pwr.textContent = `${trajectory.powerPct}%`
      if (trajectory.snapped) {
        const mag = document.createElement('span')
        mag.className = 'traj-snap'
        mag.textContent = lang === 'de' ? 'Magnet' : 'Snap'
        head.append(dot, title, mag, pwr)
      } else {
        head.append(dot, title, pwr)
      }
      el.append(head)

      if (objects.length > 0 || scratch) {
        const list = document.createElement('div')
        list.className = 'traj-balls'
        for (const o of objects) {
          // the score comes a moment after the path
          const s = o.safety ?? null
          const tier = s === null ? 'open' : safetyTier(s)
          const item = document.createElement('span')
          item.className = `traj-ball ${tier}`
          const ico = ballIcon(kind, o.id)
          const label = document.createElement('span')
          label.className = 'traj-ball-name'
          label.textContent = kind === 'snooker' ? (o.id <= 15 ? (lang === 'de' ? 'Rot' : 'Red') : ballName(o.id)) : `#${o.id}`
          const safe = document.createElement('span')
          safe.className = 'traj-ball-safe'
          safe.textContent = s === null ? '…' : `${s}%`
          item.append(ico, label, safe)
          list.append(item)
        }
        if (scratch) {
          const item = document.createElement('span')
          item.className = 'traj-ball scratch'
          const ico = ballIcon(kind, 0)
          const label = document.createElement('span')
          label.className = 'traj-ball-name'
          label.textContent = lang === 'de' ? 'Weiß' : 'Cue'
          item.append(ico, label)
          list.append(item)
        }
        el.append(list)
      }

      el.classList.add('show')
    },
  }
}
