import { onLang, t } from '../i18n.ts'

/**
 * The two badges at the bottom centre: "slow motion" while the playback runs slower, "replay" while the last stroke is
 * shown again. Their text is set once (and on a language switch); per frame only their `on` class changes, which
 * switches `visibility` — never `display`, so a stroke's frames are not disturbed.
 */
export function createBadges(root: HTMLElement) {
  const slow = root.querySelector<HTMLElement>('#slowmo-badge')!
  const replay = root.querySelector<HTMLElement>('#replay-badge')!
  const texts = () => {
    slow.textContent = t('badge.slow')
    replay.textContent = t('badge.replay')
  }
  texts()
  onLang(texts)
  const set = (el: HTMLElement, on: boolean) => {
    if (el.classList.contains('on') !== on) el.classList.toggle('on', on)
  }
  return {
    frame(s: { slow: boolean; replaying: boolean }): void {
      set(slow, s.slow)
      set(replay, s.replaying)
    },
  }
}
