import type { GameKind } from '../../../shared/game/index.ts'
import type { TrajectoryData } from '../aim/trajectory.ts'
import { currentLang } from '../i18n.ts'
import { ballIcon, ballName } from './hud.ts'

export type TrajOverlay = {
  update(kind: GameKind, trajectory: TrajectoryData | null): void
}

function safetyTier(s: number): 'safe' | 'warn' | 'risk' {
  return s >= 80 ? 'safe' : s >= 50 ? 'warn' : 'risk'
}

/**
 * Floating HUD overlay for the full-trajectory preview: shows every ball that will be potted as a shaded 3D ball chip
 * with its safety score (0–100%), the preview power percentage, and a scratch warning when the cue ball drops.
 */
export function createTrajOverlay(el: HTMLElement): TrajOverlay {
  let lastKey = ''
  return {
    update(kind, trajectory) {
      if (!trajectory) {
        if (lastKey !== '') {
          lastKey = ''
          el.classList.remove('show', 'has-pots', 'has-scratch')
        }
        return
      }
      const potted = trajectory.tracks.filter((tr) => tr.potted)
      const objects = potted.filter((tr) => !tr.cue)
      const scratch = potted.some((tr) => tr.cue)
      const lang = currentLang()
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
          const s = o.safety ?? 100
          const tier = safetyTier(s)
          const item = document.createElement('span')
          item.className = `traj-ball ${tier}`
          const ico = ballIcon(kind, o.id)
          const label = document.createElement('span')
          label.className = 'traj-ball-name'
          label.textContent = kind === 'snooker' ? (o.id <= 15 ? (lang === 'de' ? 'Rot' : 'Red') : ballName(o.id)) : `#${o.id}`
          const safe = document.createElement('span')
          safe.className = 'traj-ball-safe'
          safe.textContent = `${s}%`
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
