import type { GameKind } from '../../../shared/game/index.ts'
import type { TrajectoryData } from '../aim/trajectory.ts'
import { currentLang } from '../i18n.ts'
import { ballIcon, ballName } from './hud.ts'

export type TrajOverlay = {
  update(kind: GameKind, trajectory: TrajectoryData | null): void
}

/**
 * Floating HUD overlay for the full-trajectory preview: shows every ball that will be potted as a shaded 3D ball chip
 * (plus a scratch warning when the cue ball drops). Visibility-only show/hide, memoised so idle frames do zero DOM work.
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
      const key = `${lang}:${kind}:${scratch ? 1 : 0}:${objects.map((o) => o.id).join(',')}`
      if (key === lastKey) return
      lastKey = key

      el.replaceChildren()
      el.classList.toggle('has-pots', objects.length > 0)
      el.classList.toggle('has-scratch', scratch)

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
      head.append(dot, title)
      el.append(head)

      if (objects.length > 0 || scratch) {
        const list = document.createElement('div')
        list.className = 'traj-balls'
        for (const o of objects) {
          const item = document.createElement('span')
          item.className = 'traj-ball'
          const ico = ballIcon(kind, o.id)
          const label = document.createElement('span')
          label.className = 'traj-ball-name'
          label.textContent = kind === 'snooker' ? (o.id <= 15 ? (lang === 'de' ? 'Rot' : 'Red') : ballName(o.id)) : `#${o.id}`
          item.append(ico, label)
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
