import { t, tf } from '../i18n.ts'
import { same, type Profile, type ProfileStore } from '../achievements/profiles.ts'
import { confirmDialog, promptDialog } from './dialogs.ts'
import { createDropdown, type Dropdown, type DropdownItem } from './dropdown.ts'
import { NAME_MAX } from './settings.ts'

/** The player whose achievements and statistics are shown: one object shared by both dialogs. */
export type PlayerPick = { name: string | null }

/** The first of these names that has a profile, else the first profile, else nobody. */
export const firstPlayer = (store: ProfileStore, names: readonly (string | null)[]): string | null =>
  names.map((n) => (n ? store.find(n)?.name : undefined)).find((n) => n !== undefined) ?? store.list[0]?.name ?? null

/**
 * The player row above the achievements and the statistics: a dropdown to choose (and add) a player, one to rename or
 * delete the chosen one. `meta`: a player's short figure; `changed`: another player, or this one renamed or gone.
 */
export function createPlayerBar(o: { store: ProfileStore; pick: PlayerPick; meta: (p: Profile) => string; changed: () => void }): { el: HTMLElement; draw(): void; current(): Profile | null; destroy(): void } {
  const { store, pick } = o
  const el = document.createElement('div')
  el.className = 'ach-player-bar'
  let open: Dropdown[] = []
  const destroy = () => {
    for (const d of open) d.destroy()
    open = []
  }
  const current = (): Profile | null => {
    const p = pick.name ? store.find(pick.name) : null
    if (p) return p
    pick.name = store.list[0]?.name ?? null
    return store.list[0] ?? null
  }

  function invalid(raw: string, own?: string): string | null {
    const clean = raw.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
    if (!clean) return t('ach.nameEmpty')
    if (store.find(clean) && (!own || !same(clean, own))) return t('ach.nameTaken')
    return null
  }
  const add = () =>
    void promptDialog({
      title: () => t('ach.addTitle'),
      placeholder: () => t('ach.addPrompt'),
      maxLength: NAME_MAX,
      confirm: () => t('ach.save'),
      validate: (v) => invalid(v),
      onConfirm: (v) => {
        const made = store.create(v)
        if (made) pick.name = made.name
        o.changed()
      },
    })
  const rename = (p: Profile) =>
    void promptDialog({
      title: () => t('ach.rename'),
      placeholder: () => t('ach.renamePrompt'),
      initial: p.name,
      maxLength: NAME_MAX,
      confirm: () => t('ach.save'),
      validate: (v) => invalid(v, p.name),
      onConfirm: (v) => {
        if (store.rename(p.name, v)) pick.name = store.find(v)?.name ?? pick.name
        o.changed()
      },
    })
  const remove = (p: Profile) =>
    void confirmDialog({
      title: () => t('ach.delete'),
      message: () => tf('ach.deleteConfirm', { name: p.name }),
      confirm: () => t('ach.delete'),
      danger: true,
      onConfirm: () => {
        store.remove(p.name)
        pick.name = store.list[0]?.name ?? null
        o.changed()
      },
    })

  function draw(): void {
    destroy()
    el.replaceChildren()
    const p = current()
    if (!p) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'chip'
      b.id = 'ach-add'
      b.textContent = t('ach.add')
      b.addEventListener('click', add)
      el.append(b)
      return
    }
    const choose = createDropdown({
      id: 'ach-player-select',
      className: 'dd-grow',
      label: () => p.name,
      ariaLabel: () => `${t('ach.players')}: ${p.name}`,
      items: (): DropdownItem[] => [
        ...store.list.map((q) => ({ label: q.name, meta: o.meta(q), active: q === p, onSelect: () => { pick.name = q.name; o.changed() } })),
        { label: '', divider: true },
        { id: 'ach-add', label: t('ach.add'), onSelect: add },
      ],
    })
    const manage = createDropdown({
      id: 'ach-player-actions',
      className: 'dd-compact',
      align: 'right',
      label: () => t('ach.actions'),
      ariaLabel: () => t('ach.actions'),
      items: (): DropdownItem[] => [
        { id: 'ach-rename', label: t('ach.rename'), onSelect: () => rename(p) },
        { label: '', divider: true },
        { id: 'ach-delete', label: t('ach.delete'), danger: true, onSelect: () => remove(p) },
      ],
    })
    open = [choose, manage]
    el.append(choose.el, manage.el)
  }
  return { el, draw, current, destroy }
}
