import { attr, txt } from './retext.ts'

export type DropdownItem = {
  id?: string
  label: string
  meta?: string
  active?: boolean
  danger?: boolean
  divider?: boolean
  href?: string
  download?: string
  onSelect?: () => void
}

export interface DropdownOptions {
  id?: string
  label: () => string
  ariaLabel?: () => string
  className?: string
  align?: 'left' | 'right'
  items: () => DropdownItem[]
}

export type Dropdown = {
  el: HTMLElement
  button: HTMLButtonElement
  refresh(): void
  close(): void
  destroy(): void
}

/**
 * Custom styled dropdown menu (no native <select>): button with chevron + animated popover menu,
 * keyboard navigation (ArrowDown / ArrowUp / Home / End / Escape), click-outside dismiss, and
 * Escape interception so closing the dropdown never closes the parent modal behind it.
 */
export function createDropdown(o: DropdownOptions): Dropdown {
  const wrap = document.createElement('div')
  wrap.className = `dd${o.align === 'right' ? ' dd-right' : ''}${o.className ? ` ${o.className}` : ''}`
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'dd-btn'
  if (o.id) btn.id = o.id
  btn.setAttribute('aria-haspopup', 'menu')
  btn.setAttribute('aria-expanded', 'false')
  if (o.ariaLabel) attr(btn, 'aria-label', o.ariaLabel)
  const labelEl = txt(document.createElement('span'), o.label)
  labelEl.className = 'dd-label'
  const chev = document.createElement('span')
  chev.className = 'dd-chev'
  chev.setAttribute('aria-hidden', 'true')
  btn.append(labelEl, chev)

  const menu = document.createElement('div')
  menu.className = 'dd-menu'
  menu.setAttribute('role', 'menu')
  menu.hidden = true

  wrap.append(btn, menu)

  let isOpen = false

  function renderItems(): HTMLElement[] {
    menu.replaceChildren()
    const els: HTMLElement[] = []
    for (const item of o.items()) {
      if (item.divider) {
        const sep = document.createElement('div')
        sep.className = 'dd-sep'
        sep.setAttribute('role', 'separator')
        menu.append(sep)
        continue
      }
      const el = item.href ? document.createElement('a') : document.createElement('button')
      el.className = `dd-item${item.active ? ' active' : ''}${item.danger ? ' danger' : ''}`
      el.setAttribute('role', 'menuitem')
      if (item.id) el.id = item.id
      if (item.href && el instanceof HTMLAnchorElement) {
        el.href = item.href
        if (item.download) el.setAttribute('download', item.download)
      } else if (el instanceof HTMLButtonElement) {
        el.type = 'button'
      }
      const text = document.createElement('span')
      text.className = 'dd-item-label'
      text.textContent = item.label
      el.append(text)
      if (item.meta) {
        const meta = document.createElement('span')
        meta.className = 'dd-item-meta'
        meta.textContent = item.meta
        el.append(meta)
      }
      el.addEventListener('click', () => {
        close()
        item.onSelect?.()
      })
      menu.append(el)
      els.push(el)
    }
    return els
  }

  function open(focusFirst = false): void {
    if (isOpen) return
    const els = renderItems()
    if (!els.length) return
    isOpen = true
    wrap.classList.add('open')
    menu.hidden = false
    btn.setAttribute('aria-expanded', 'true')
    if (focusFirst) (els.find((e) => e.classList.contains('active')) ?? els[0])?.focus()
  }

  function close(restoreFocus = false): void {
    if (!isOpen) return
    isOpen = false
    wrap.classList.remove('open')
    menu.hidden = true
    btn.setAttribute('aria-expanded', 'false')
    if (restoreFocus) btn.focus()
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    if (isOpen) close()
    else open()
  })

  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      open(true)
    }
  })

  function onDocPointerDown(e: Event): void {
    if (isOpen && !wrap.contains(e.target as Node)) close()
  }

  function onDocKeyDown(e: KeyboardEvent): void {
    if (!isOpen) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      close(true)
      return
    }
    const items = [...menu.querySelectorAll<HTMLElement>('.dd-item')]
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(idx + 1 + items.length) % items.length]!.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(idx - 1 + items.length) % items.length]!.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]!.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]!.focus()
    }
  }

  document.addEventListener('pointerdown', onDocPointerDown, true)
  window.addEventListener('keydown', onDocKeyDown, true)

  return {
    el: wrap,
    button: btn,
    refresh() {
      labelEl.textContent = o.label()
      if (isOpen) renderItems()
    },
    close: () => close(),
    destroy() {
      close()
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      window.removeEventListener('keydown', onDocKeyDown, true)
    },
  }
}
