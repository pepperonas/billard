import { currentLang, t, tf } from '../i18n.ts'
import { ACHIEVEMENTS, GROUP_NAME, GROUPS, progressOf, type Achievement } from '../achievements/defs.ts'
import type { Profile, ProfileStore } from '../achievements/profiles.ts'
import type { Unlock } from '../achievements/index.ts'
import type { Account } from '../achievements/account.ts'
import { openModal, type Modal } from './dialogs.ts'

const TROPHY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V17h3v3H8v-3h3v-2.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3Zm10 4v3a2 2 0 0 0 1-1.7V7h-1ZM6 7v1.3A2 2 0 0 0 7 10V7H6Z"/></svg>'
const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 10V7a4 4 0 1 1 8 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h1Zm2 0h4V7a2 2 0 1 0-4 0v3Z"/></svg>'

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
      const li = document.createElement('li')
      li.className = on ? 'ach on' : 'ach'
      li.dataset.key = a.key
      const ico = document.createElement('span')
      ico.className = 'ach-ico'
      ico.innerHTML = on ? TROPHY : LOCK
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
 * „Erfolge“: a chip per profile on this device (the one playing first), its achievements, and rename / delete of the
 * chosen profile (delete asks first). `current` = the names playing now (the first one is chosen).
 */
export function achievementsDialog(store: ProfileStore, current: readonly string[], account: Account | null = null): Modal {
  const body = document.createElement('div')
  body.className = 'ach-box'
  let chosen = current.find((n) => store.find(n)) ?? store.list[0]?.name ?? null
  const chips = document.createElement('div')
  chips.className = 'ach-profiles'
  chips.setAttribute('role', 'radiogroup')
  chips.setAttribute('aria-label', t('ach.players'))
  const view = document.createElement('div')
  const tools = document.createElement('div')
  tools.className = 'ach-tools'
  function draw(): void {
    chips.replaceChildren()
    for (const p of store.list) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'chip ach-chip'
      b.setAttribute('role', 'radio')
      b.setAttribute('aria-checked', String(p.name === chosen))
      b.textContent = `${p.name} · ${Object.keys(p.unlocked).length}`
      b.addEventListener('click', () => {
        chosen = p.name
        draw()
      })
      chips.append(b)
    }
    chips.append(
      toolBtn('ach-add', t('ach.add'), () => {
        const n = window.prompt(t('ach.addPrompt'), '')
        const created = n ? store.create(n) : null
        if (created) {
          chosen = created.name
          draw()
        }
      }),
    )
    const p = chosen ? store.find(chosen) : null
    view.replaceChildren(p ? achievementList(p) : empty())
    tools.replaceChildren()
    if (p) {
      tools.append(
        toolBtn('ach-rename', t('ach.rename'), () => {
          const n = window.prompt(t('ach.renamePrompt'), p.name)
          if (n && store.rename(p.name, n)) {
            chosen = store.find(n)?.name ?? chosen
            draw()
          }
        }),
        toolBtn('ach-delete', t('ach.delete'), () => {
          if (!window.confirm(tf('ach.deleteConfirm', { name: p.name }))) return
          store.remove(p.name)
          chosen = store.list[0]?.name ?? null
          draw()
        }),
      )
    }
  }
  function empty(): HTMLElement {
    const e = document.createElement('div')
    e.append(achievementList(null))
    const note = document.createElement('p')
    note.className = 'ach-empty'
    note.textContent = t('ach.empty')
    e.prepend(note)
    return e
  }
  const acct = document.createElement('div')
  acct.className = 'ach-account'
  function drawAccount(): void {
    acct.replaceChildren()
    const st = account?.state
    if (!account || !st?.enabled) {
      acct.classList.add('gone')
      return
    }
    acct.classList.remove('gone')
    const p = document.createElement('p')
    p.className = 'ach-account-text'
    p.id = 'ach-account-text'
    const row = document.createElement('div')
    row.className = 'ach-tools'
    if (!st.signedIn) {
      p.textContent = t('acct.pitch')
      const a = document.createElement('a')
      a.className = 'chip ach-signin'
      a.id = 'ach-signin'
      a.href = './api/google/start'
      a.textContent = t('acct.signIn')
      row.append(a)
    } else {
      p.textContent = st.syncing ? t('acct.syncing') : st.error ? t('acct.syncError') : t('acct.signedIn')
      const ex = document.createElement('a')
      ex.className = 'chip'
      ex.id = 'ach-export'
      ex.href = './api/me/export'
      ex.setAttribute('download', 'billard-konto.json')
      ex.textContent = t('acct.export')
      row.append(
        toolBtn('ach-sync', t('acct.syncNow'), () => void account.sync()),
        ex,
        toolBtn('ach-signout', t('acct.signOut'), () => void account.signOut()),
        toolBtn('ach-delete-account', t('acct.delete'), () => {
          if (window.confirm(t('acct.deleteConfirm'))) void account.remove()
        }),
      )
    }
    acct.append(p, row)
  }
  const unsubAcct = account?.onChange(() => {
    if (!body.isConnected) return
    drawAccount()
    if (!chosen || !store.find(chosen)) chosen = store.list[0]?.name ?? null
    draw()
  })
  const unsubStore = store.onChange(() => {
    if (body.isConnected) draw()
  })
  body.append(acct, chips, tools, view)
  draw()
  drawAccount()
  let m: Modal | null = null
  m = openModal({
    title: () => t('ach.title'),
    className: 'menu guide-dialog ach-dialog',
    body,
    dismissible: true,
    onClose: () => {
      unsubAcct?.()
      unsubStore()
    },
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'ach-done', onClick: () => m?.close() }],
    focus: () => body.querySelector<HTMLElement>('.ach-chip[aria-checked="true"]') ?? body.querySelector<HTMLElement>('#ach-signin, #ach-add') ?? body.querySelector('summary'),
  })
  return m
}

function toolBtn(id: string, label: string, f: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'chip'
  b.id = id
  b.textContent = label
  b.addEventListener('click', f)
  return b
}

/**
 * The unlock toast: a small card under the camera button, one at a time for `SHOW_MS`, sliding in (no slide with reduced
 * motion, CSS). Shown and hidden by a class (visibility + transform, never `display`: the HUD rule). Announced politely.
 */
export const SHOW_MS = 3200
export function createAchToast(el: HTMLElement, announce: (text: string) => void, multi: () => boolean): (u: Unlock[]) => void {
  const queue: Unlock[] = []
  let timer: number | null = null
  const title = document.createElement('span')
  title.className = 'ach-toast-title'
  const name = document.createElement('strong')
  const who = document.createElement('span')
  who.className = 'ach-toast-who'
  const ico = document.createElement('span')
  ico.className = 'ach-ico'
  ico.innerHTML = TROPHY
  const col = document.createElement('span')
  col.className = 'ach-toast-col'
  col.append(title, name, who)
  el.append(ico, col)
  function next(): void {
    timer = null
    const u = queue.shift()
    if (!u) {
      el.classList.remove('show')
      return
    }
    const a = byKey.get(u.key)
    if (!a) return next()
    title.textContent = t('ach.unlocked')
    name.textContent = achName(a)
    who.textContent = multi() ? u.profile : achDesc(a)
    el.classList.add('show')
    announce(tf('ach.announce', { name: achName(a), player: u.profile }))
    timer = window.setTimeout(() => {
      el.classList.remove('show')
      timer = window.setTimeout(next, 350)
    }, SHOW_MS)
  }
  return (us) => {
    queue.push(...us)
    if (timer === null) next()
  }
}
