import { currentLang, t, tf } from '../i18n.ts'
import { ACHIEVEMENTS, GROUP_NAME, GROUPS, progressOf, type Achievement } from '../achievements/defs.ts'
import type { Profile, ProfileStore } from '../achievements/profiles.ts'
import type { Unlock } from '../achievements/index.ts'
import type { Account } from '../achievements/account.ts'
import { confirmDialog, openModal, type Modal } from './dialogs.ts'
import { createDropdown, type Dropdown, type DropdownItem } from './dropdown.ts'
import { createPlayerBar, type PlayerPick } from './player-pick.ts'
import { animOf, medalSvg, tierOf } from './ach-badge.ts'

export const achName = (a: Achievement) => a[currentLang()][0]
export const achDesc = (a: Achievement) => a[currentLang()][1]
const byKey = new Map(ACHIEVEMENTS.map((a) => [a.key, a]))

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(currentLang() === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  } catch {
    return iso.slice(0, 10)
  }
}

/** The overview of one profile's achievements: count, then one section per group (earned first, open ones with a bar). */
export function achievementList(p: Profile | null): HTMLElement {
  const box = document.createElement('div')
  box.className = 'ach-list'
  const got = p ? Object.keys(p.unlocked).length : 0
  const sum = document.createElement('div')
  sum.className = 'ach-sum'
  sum.id = 'ach-count'
  const bar = document.createElement('span')
  bar.className = 'ach-sum-bar'
  bar.style.setProperty('--p', String(got / ACHIEVEMENTS.length))
  const label = document.createElement('span')
  label.textContent = tf('ach.count', { n: String(got), total: String(ACHIEVEMENTS.length) })
  sum.append(label, bar)
  box.append(sum)
  for (const g of GROUPS) {
    const items = ACHIEVEMENTS.filter((a) => a.group === g)
    const done = items.filter((a) => p?.unlocked[a.key]).length
    const d = document.createElement('details')
    d.className = done === items.length ? 'guide-section ach-group done' : done > 0 ? 'guide-section ach-group has' : 'guide-section ach-group'
    d.dataset.group = g
    const s = document.createElement('summary')
    const name = document.createElement('span')
    name.textContent = GROUP_NAME[g][currentLang()]
    const c = document.createElement('span')
    c.className = 'ach-group-count'
    c.textContent = `${done}/${items.length}`
    s.append(name, c)
    d.append(s)
    const ul = document.createElement('ul')
    ul.className = 'ach-items'
    const sorted = [...items].sort((a, b) => Number(!!p?.unlocked[b.key]) - Number(!!p?.unlocked[a.key]))
    for (const a of sorted) {
      const on = p?.unlocked[a.key]
      const tier = tierOf(a)
      const li = document.createElement('li')
      li.className = on ? `ach on tier-${tier}` : 'ach'
      li.dataset.key = a.key
      const ico = document.createElement('span')
      ico.className = 'ach-ico'
      ico.innerHTML = medalSvg(a, { locked: !on })
      const txt = document.createElement('div')
      txt.className = 'ach-txt'
      const h = document.createElement('strong')
      h.textContent = achName(a)
      const desc = document.createElement('span')
      desc.className = 'ach-desc'
      desc.textContent = achDesc(a)
      txt.append(h, desc)
      const meta = document.createElement('span')
      meta.className = 'ach-meta'
      if (on) meta.textContent = fmtDate(on)
      else if (a.goal > 1 && p) {
        const v = Math.min(p.stats[a.stat], a.goal)
        meta.textContent = `${v}/${a.goal}`
        const pb = document.createElement('span')
        pb.className = 'ach-bar'
        pb.style.setProperty('--p', String(progressOf(a, p.stats)))
        txt.append(pb)
      }
      li.append(ico, txt, meta)
      ul.append(li)
    }
    d.append(ul)
    box.append(d)
  }
  return box
}

/**
 * „Spieler & Erfolge“: the account strip (Google sign-in, sync, export), the player row shared with the statistics
 * (ui/player-pick.ts) and the chosen player's achievements. `toStats` opens the statistics of the same player instead.
 */
export function achievementsDialog(store: ProfileStore, pick: PlayerPick, account: Account | null = null, toStats?: () => void): Modal {
  const body = document.createElement('div')
  body.className = 'ach-box'
  let acctMenu: Dropdown | null = null

  const acct = document.createElement('div')
  acct.className = 'ach-account'
  function drawAccount(): void {
    acctMenu?.destroy()
    acctMenu = null
    acct.replaceChildren()
    const st = account?.state
    acct.classList.toggle('gone', !account || !st?.enabled)
    if (!account || !st?.enabled) return
    if (!st.signedIn) {
      const p = document.createElement('p')
      p.className = 'ach-account-text'
      p.id = 'ach-account-text'
      p.textContent = t('acct.pitch')
      const row = document.createElement('div')
      row.className = 'ach-tools'
      const a = document.createElement('a')
      a.className = 'chip ach-signin'
      a.id = 'ach-signin'
      a.href = './api/google/start'
      a.textContent = t('acct.signIn')
      row.append(a)
      acct.append(p, row)
      return
    }
    const bar = document.createElement('div')
    bar.className = 'ach-account-bar'
    const status = document.createElement('span')
    status.className = `ach-account-status${st.error ? ' error' : ''}`
    status.id = 'ach-account-text'
    status.textContent = st.syncing ? t('acct.syncing') : st.error ? t('acct.syncError') : t('acct.signedInShort')
    acctMenu = createDropdown({
      id: 'ach-account-menu',
      label: () => t('acct.menu'),
      ariaLabel: () => t('acct.menu'),
      align: 'right',
      className: 'dd-compact',
      items: (): DropdownItem[] => [
        { id: 'ach-sync', label: t('acct.syncNow'), onSelect: () => void account.sync() },
        { id: 'ach-export', label: t('acct.export'), href: './api/me/export', download: 'billard-konto.json' },
        { id: 'ach-signout', label: t('acct.signOut'), onSelect: () => void account.signOut() },
        { label: '', divider: true },
        {
          id: 'ach-delete-account',
          label: t('acct.delete'),
          danger: true,
          onSelect: () =>
            void confirmDialog({
              title: () => t('acct.delete'),
              message: () => t('acct.deleteConfirm'),
              confirm: () => t('acct.delete'),
              danger: true,
              onConfirm: () => void account.remove(),
            }),
        },
      ],
    })
    bar.append(status, acctMenu.el)
    acct.append(bar)
  }

  const bar = createPlayerBar({ store, pick, meta: (p) => `${Object.keys(p.unlocked).length}/${ACHIEVEMENTS.length}`, changed: () => draw() })
  const view = document.createElement('div')
  function draw(): void {
    bar.draw()
    const p = bar.current()
    const list = achievementList(p)
    if (p) return view.replaceChildren(list)
    const note = document.createElement('p')
    note.className = 'ach-empty'
    note.textContent = t('ach.empty')
    view.replaceChildren(note, list)
  }

  const unsubAcct = account?.onChange(() => {
    if (!body.isConnected) return
    drawAccount()
    draw()
  })
  const unsubStore = store.onChange(() => {
    if (body.isConnected) draw()
  })
  body.append(acct, bar.el, view)
  drawAccount()
  draw()
  let m: Modal | null = null
  m = openModal({
    title: () => t('ach.title'),
    className: 'menu guide-dialog ach-dialog',
    body,
    dismissible: true,
    onClose: () => {
      acctMenu?.destroy()
      bar.destroy()
      unsubAcct?.()
      unsubStore()
    },
    buttons: [
      { label: () => t('settings.done'), primary: true, id: 'ach-done', onClick: () => m?.close() },
      ...(toStats ? [{ label: () => t('menu.stats'), id: 'ach-stats', onClick: () => (m?.close(), toStats()) }] : []),
    ],
    focus: () => body.querySelector<HTMLElement>('#ach-player-select, #ach-signin, #ach-add') ?? body.querySelector('summary'),
  })
  return m
}

function fxSparks(count: number): HTMLElement {
  const wrap = document.createElement('span')
  wrap.className = 'ach-fx-sparks'
  for (let i = 0; i < count; i++) {
    const s = document.createElement('i')
    s.style.setProperty('--ang', `${Math.round((i * 360) / count)}deg`)
    s.style.setProperty('--d', `${(i % 2) * 0.08}s`)
    wrap.append(s)
  }
  return wrap
}

/**
 * The in-game unlock toast: a compact card under the camera button, non-blocking (`pointer-events: none`), showing
 * the achievement's bespoke medal and thematic unlock animation (`data-anim` + `data-tier`). Queue-aware so rapid
 * multi-unlocks stay brisk and never get in the way of aiming.
 */
export const SHOW_MS = 3200
export type AchToast = ((u: Unlock[]) => void) & { clear(): void }

export function createAchToast(el: HTMLElement, announce: (text: string) => void, multi: () => boolean): AchToast {
  const queue: Unlock[] = []
  let timer: number | null = null
  const sheen = document.createElement('span')
  sheen.className = 'ach-toast-sheen'
  const title = document.createElement('span')
  title.className = 'ach-toast-title'
  const name = document.createElement('strong')
  const who = document.createElement('span')
  who.className = 'ach-toast-who'
  const ico = document.createElement('span')
  ico.className = 'ach-ico'
  const ring = document.createElement('span')
  ring.className = 'ach-fx-ring'
  const medalWrap = document.createElement('span')
  medalWrap.className = 'ach-medal-wrap'
  ico.append(ring, fxSparks(6), medalWrap)
  const col = document.createElement('span')
  col.className = 'ach-toast-col'
  col.append(title, name, who)
  el.append(sheen, ico, col)

  function clear(): void {
    queue.length = 0
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
    el.classList.remove('show')
  }

  function next(): void {
    timer = null
    const u = queue.shift()
    if (!u) {
      el.classList.remove('show')
      return
    }
    const a = byKey.get(u.key)
    if (!a) return next()
    const tier = tierOf(a)
    const anim = animOf(a)
    el.dataset.tier = tier
    el.dataset.anim = anim
    medalWrap.innerHTML = medalSvg(a)
    title.textContent = t('ach.unlocked')
    name.textContent = achName(a)
    who.textContent = multi() ? u.profile : achDesc(a)
    el.classList.remove('show')
    void el.offsetWidth
    el.classList.add('show')
    announce(tf('ach.announce', { name: achName(a), player: u.profile }))
    const ms = queue.length > 0 ? 2500 : tier === 'gold' || tier === 'platinum' || tier === 'legend' ? 3800 : SHOW_MS
    timer = window.setTimeout(() => {
      el.classList.remove('show')
      timer = window.setTimeout(next, 320)
    }, ms)
  }

  const push = ((us: Unlock[]) => {
    queue.push(...us)
    if (timer === null) next()
  }) as AchToast
  push.clear = clear
  return push
}

/**
 * Post-game achievements showcase for the Game Over dialog: displays all achievements unlocked by finishing the frame
 * together in a responsive grid (or a single spotlight card) with staggered, longer celebratory animations that never
 * block the „Nochmal“ / „Menü“ buttons.
 */
export function endAchievementsGrid(unlocks: readonly Unlock[], multi: boolean): HTMLElement | null {
  const seen = new Set<string>()
  const items: { u: Unlock; a: Achievement }[] = []
  for (const u of unlocks) {
    const id = `${u.profile}:${u.key}`
    if (seen.has(id)) continue
    const a = byKey.get(u.key)
    if (!a) continue
    seen.add(id)
    items.push({ u, a })
  }
  if (!items.length) return null

  const sec = document.createElement('section')
  sec.className = 'over-ach'
  const head = document.createElement('div')
  head.className = 'over-ach-head'
  head.textContent = items.length === 1 ? t('ach.unlocked') : tf('ach.frameUnlocked', { n: String(items.length) })
  sec.setAttribute('aria-label', head.textContent)
  sec.append(head)

  const grid = document.createElement('div')
  grid.className =
    items.length === 1 ? 'over-ach-grid single' : items.length >= 5 ? 'over-ach-grid compact' : 'over-ach-grid'

  items.forEach(({ u, a }, i) => {
    const tier = tierOf(a)
    const anim = animOf(a)
    const card = document.createElement('div')
    card.className = 'over-ach-card'
    card.dataset.tier = tier
    card.dataset.anim = anim
    card.dataset.key = a.key
    card.style.setProperty('--i', String(i))

    const sheen = document.createElement('span')
    sheen.className = 'over-ach-sheen'

    const ico = document.createElement('span')
    ico.className = 'over-ach-ico'
    const ring = document.createElement('span')
    ring.className = 'ach-fx-ring'
    const medalWrap = document.createElement('span')
    medalWrap.className = 'ach-medal-wrap'
    medalWrap.innerHTML = medalSvg(a)
    ico.append(ring, fxSparks(8), medalWrap)

    const meta = document.createElement('div')
    meta.className = 'over-ach-meta'
    const title = document.createElement('strong')
    title.textContent = achName(a)
    const desc = document.createElement('span')
    desc.className = 'over-ach-desc'
    desc.textContent = achDesc(a)
    meta.append(title, desc)
    if (multi) {
      const who = document.createElement('span')
      who.className = 'over-ach-who'
      who.textContent = u.profile
      meta.append(who)
    }

    card.append(sheen, ico, meta)
    grid.append(card)
  })

  sec.append(grid)
  return sec
}
