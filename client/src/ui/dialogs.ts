import { optionHelp, optionText, t, tf } from '../i18n.ts'
import { attr, txt } from './retext.ts'
import type { EightOption, SnookerOption } from '../../../shared/game/index.ts'

/**
 * Modal dialogs on a stack (the settings over the pause menu): the top one holds the focus (Tab cycles inside it), gets
 * the keys, and Escape closes it only if it is dismissible — a rule decision is not (a decision is required). Closing
 * gives the focus back to where it was.
 */
/** Texts are functions: they are written again in place after a language change (`retext.ts`). */
type Text = () => string
/** `extra`: a quieter secondary button (the start menu's guide and about); `danger`: destructive confirmation. */
export type Button = { label: Text; primary?: boolean; extra?: boolean; danger?: boolean; id?: string; onClick: () => void }
export interface ModalOptions {
  title: Text
  /** Extra class on the panel (layout per dialog). */
  className?: string
  /** Text under the title, or a whole element. */
  body?: Text | HTMLElement
  buttons?: Button[]
  /** Escape closes it (and calls `onDismiss`). */
  dismissible: boolean
  onDismiss?: () => void
  /** Called once when the modal closes, by any path (a button, Escape, closeAll): drop listeners it holds. */
  onClose?: () => void
  /** The element focused first (default: the first button). */
  focus?: () => HTMLElement | null
  /** Focus it without scrolling (a long text focused as a whole keeps its title in view). */
  focusNoScroll?: boolean
}
export type Modal = { el: HTMLElement; close(): void; readonly open: boolean }

const stack: Modal[] = []
let root: HTMLElement | null = null
const listeners = new Set<() => void>()

/** Any modal open (input on the table is off then). */
export const modalOpen = (): boolean => stack.length > 0
/** Called when a modal opens or closes. */
export const onModal = (cb: () => void): void => void listeners.add(cb)
const changed = () => listeners.forEach((cb) => cb())
/** What Escape does on each open modal (closes it if dismissible): the controller's B / Start use it too. */
const escapes = new WeakMap<Modal, () => void>()
/** The top modal's panel, or null. */
export const topModal = (): HTMLElement | null => stack[stack.length - 1]?.el ?? null
/** Escape on the top modal (a controller's B / Start): closes it if it is dismissible, a decision stays. */
export function dismissTop(): void {
  const m = stack[stack.length - 1]
  if (m) escapes.get(m)?.()
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select, textarea, a[href], [tabindex]:not([tabindex="-1"])'

/** How long a closing dialog stays to sink and fade (CSS `.closing`, 0.16 s). */
const LEAVE_MS = 170
/**
 * Takes a dialog's backdrop out: at once with reduced motion, else after its closing animation. While it fades it is
 * inert and its ids are dropped, so a dialog opened again at once (the same ids) is the only one found.
 */
function leave(back: HTMLElement): void {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
    back.remove()
    return
  }
  for (const e of back.querySelectorAll('[id]')) e.removeAttribute('id')
  back.inert = true
  back.classList.add('closing')
  setTimeout(() => back.remove(), LEAVE_MS)
}

export function openModal(o: ModalOptions): Modal {
  root ??= document.getElementById('modal-root')!
  const before = document.activeElement as HTMLElement | null
  const back = document.createElement('div')
  back.className = 'modal-back'
  const panel = document.createElement('section')
  panel.className = `panel modal ${o.className ?? ''}`
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  const h = document.createElement('h2')
  h.id = `modal-title-${Math.random().toString(36).slice(2)}`
  txt(h, o.title)
  panel.setAttribute('aria-labelledby', h.id)
  panel.append(h)
  if (typeof o.body === 'function') {
    const p = document.createElement('p')
    p.className = 'modal-text'
    txt(p, o.body)
    panel.append(p)
  } else if (o.body) panel.append(o.body)
  const btns: HTMLButtonElement[] = []
  if (o.buttons?.length) {
    const row = document.createElement('div')
    row.className = 'modal-buttons'
    for (const b of o.buttons) {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = b.danger ? 'btn danger' : b.primary ? 'btn primary' : b.extra ? 'btn extra' : 'btn'
      if (b.id) el.id = b.id
      txt(el, b.label)
      el.addEventListener('click', b.onClick)
      row.append(el)
      btns.push(el)
    }
    panel.append(row)
  }
  back.append(panel)
  root.append(back)
  let open = true
  const m: Modal = {
    el: panel,
    get open() {
      return open
    },
    close() {
      if (!open) return
      open = false
      leave(back)
      const i = stack.indexOf(m)
      if (i >= 0) stack.splice(i, 1)
      window.removeEventListener('keydown', onKey, true)
      o.onClose?.()
      const top = stack[stack.length - 1]
      // back to what opened it when that lies in the dialog below (the menu's „Anleitung“), else its first control
      if (top) (before && top.el.contains(before) ? before : (top.el.querySelector<HTMLElement>(FOCUSABLE) ?? top.el)).focus()
      else if (before && document.contains(before)) before.focus()
      changed()
    },
  }
  function escape(): void {
    if (!o.dismissible || !open) return
    m.close()
    o.onDismiss?.()
  }
  escapes.set(m, escape)
  function onKey(e: KeyboardEvent): void {
    if (stack[stack.length - 1] !== m) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      escape()
      return
    }
    if (e.key === 'Tab') {
      const f = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null)
      if (!f.length) return
      const first = f[0]!
      const last = f[f.length - 1]!
      if (e.shiftKey && document.activeElement === first) {
        last.focus()
        e.preventDefault()
      } else if (!e.shiftKey && document.activeElement === last) {
        first.focus()
        e.preventDefault()
      }
    }
  }
  window.addEventListener('keydown', onKey, true)
  stack.push(m)
  // never scroll on opening: a tall dialog opens at its top (the start menu on a phone used to jump down to „Spielen“
  // and cut off its title); `focusNoScroll` is kept for callers, it is the rule now
  ;(o.focus?.() ?? btns[0] ?? panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel).focus({ preventScroll: true })
  panel.scrollTop = 0
  changed()
  return m
}

/** Closes every open modal (a new game, the main menu). */
export function closeAll(): void {
  for (const m of [...stack].reverse()) m.close()
}

/** The rule decision: one button per offered option with its explanation; the first is focused; Escape does nothing. */
export function decisionDialog(name: string, options: readonly (EightOption | SnookerOption)[], choose: (o: EightOption | SnookerOption) => void): Modal {
  const list = document.createElement('div')
  list.className = 'options'
  let m: Modal | null = null
  const buttons: HTMLButtonElement[] = []
  for (const o of options) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'option'
    b.dataset.option = o
    const title = document.createElement('span')
    title.className = 'option-title'
    txt(title, () => optionText(o))
    const help = document.createElement('span')
    help.className = 'option-help'
    txt(help, () => optionHelp(o))
    b.append(title, help)
    b.addEventListener('click', () => {
      m?.close()
      choose(o)
    })
    list.append(b)
    buttons.push(b)
  }
  m = openModal({ title: () => t('decide.title'), className: 'decide', body: wrap(() => tf('decide.prompt', { name }), list), dismissible: false, focus: () => buttons[0] ?? null })
  return m
}

function wrap(text: Text, el: HTMLElement): HTMLElement {
  const d = document.createElement('div')
  const p = document.createElement('p')
  p.className = 'modal-text'
  txt(p, text)
  d.append(p, el)
  return d
}

/**
 * The end of a game: the winner, the result (score or groups), "again" and "menu". Not dismissible. `note`: a line under
 * the winner (online: who forfeited, the rematch, the opponent gone — the caller keeps it current). `stayOnAgain`
 * (online): "again" asks the opponent and the dialog stays until the next frame starts.
 */
export function gameOverDialog(
  winner: string,
  result: HTMLElement | null,
  again: () => void,
  menu: () => void,
  o: { note?: HTMLElement; stayOnAgain?: boolean; achievements?: HTMLElement } = {},
): Modal {
  const body = document.createElement('div')
  body.className = 'over-body'
  const w = document.createElement('p')
  w.className = 'over-winner'
  txt(w, () => tf('over.winner', { name: winner }))
  body.append(w)
  if (o.note) body.append(o.note)
  if (result) body.append(result)
  if (o.achievements) body.append(o.achievements)
  let m: Modal | null = null
  m = openModal({
    title: () => t('over.title'),
    className: o.achievements ? 'over has-ach' : 'over',
    body,
    dismissible: false,
    buttons: [
      { label: () => t('over.again'), primary: true, id: 'over-again', onClick: () => (o.stayOnAgain ? again() : (m?.close(), again())) },
      { label: () => t('over.menu'), id: 'over-menu', onClick: () => (m?.close(), menu()) },
    ],
  })
  return m
}

/**
 * Online, the room made and nobody there yet: the code (large), the link to send, „Link kopieren“ (to the clipboard,
 * else the link is selected for copying by hand) and „Abbrechen“ (leaves the room). Not dismissible: Escape must not
 * close a room someone is about to join.
 */
/** `rules`: the room's 8-ball rules as a line („Regeln: Kneipe“); none for snooker. */
export function lobbyDialog(code: string, link: string, cancel: () => void, rules?: () => string): Modal {
  const body = document.createElement('div')
  body.className = 'lobby-body'
  const p = document.createElement('p')
  p.className = 'modal-text lobby-status'
  p.id = 'lobby-text'
  txt(p, () => tf('online.lobby', { code }))
  const codeCard = document.createElement('button')
  codeCard.type = 'button'
  codeCard.className = 'lobby-code-card'
  const big = document.createElement('span')
  big.className = 'lobby-code'
  big.textContent = code
  let codeCopied = false
  const hint = document.createElement('span')
  hint.className = 'lobby-code-hint'
  txt(hint, () => t(codeCopied ? 'online.codeCopied' : 'online.codeCopyHint'))
  codeCard.append(big, hint)
  codeCard.addEventListener('click', () => {
    const done = () => {
      codeCopied = true
      codeCard.classList.add('copied')
      hint.textContent = t('online.codeCopied')
    }
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(done, () => {})
  })
  const field = document.createElement('label')
  field.className = 'name-field lobby-link'
  const input = document.createElement('input')
  input.type = 'text'
  input.id = 'lobby-link'
  input.readOnly = true
  input.value = link
  attr(input, 'aria-label', () => t('online.link'))
  input.addEventListener('focus', () => input.select())
  field.append(input)
  body.append(p, codeCard)
  if (rules) {
    const r = document.createElement('p')
    r.className = 'modal-text lobby-rules'
    r.id = 'lobby-rules'
    txt(r, rules)
    body.append(r)
  }
  body.append(field)
  let m: Modal | null = null
  let copied = false
  const copyBtn = (): HTMLElement | null => m?.el.querySelector('#lobby-copy') ?? null
  m = openModal({
    title: () => t('menu.online'),
    className: 'lobby',
    body,
    dismissible: false,
    buttons: [
      {
        label: () => t(copied ? 'online.copied' : 'online.copy'),
        primary: true,
        id: 'lobby-copy',
        onClick: () => {
          const done = () => {
            copied = true
            const b = copyBtn()
            if (b) b.textContent = t('online.copied')
          }
          const byHand = () => {
            input.focus()
            input.select()
            try {
              if (document.execCommand('copy')) done()
            } catch {
              /* the link stays selected for copying by hand */
            }
          }
          if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(done, byHand)
          else byHand()
        },
      },
      { label: () => t('online.cancel'), id: 'lobby-cancel', onClick: () => (m?.close(), cancel()) },
    ],
  })
  return m
}

/** A short message with one way on (online: the room not found, full, gone). Not dismissible. */
export function messageDialog(title: () => string, button: () => string, done: () => void, id = 'message-ok'): Modal {
  let m: Modal | null = null
  m = openModal({ title, className: 'message', dismissible: false, buttons: [{ label: button, primary: true, id, onClick: () => (m?.close(), done()) }] })
  return m
}

/** Custom confirmation dialog (replaces native window.confirm), stacked over the current modal. */
export function confirmDialog(o: { title: Text; message: Text; confirm: Text; cancel?: Text; danger?: boolean; onConfirm: () => void }): Modal {
  let m: Modal | null = null
  m = openModal({
    title: o.title,
    className: 'confirm-dialog',
    body: o.message,
    dismissible: true,
    buttons: [
      {
        label: o.confirm,
        primary: !o.danger,
        danger: !!o.danger,
        id: 'confirm-ok',
        onClick: () => {
          m?.close()
          o.onConfirm()
        },
      },
      { label: o.cancel ?? (() => t('online.cancel')), id: 'confirm-cancel', onClick: () => m?.close() },
    ],
    focus: () => document.getElementById(o.danger ? 'confirm-cancel' : 'confirm-ok'),
  })
  return m
}

/** Custom text input dialog (replaces native window.prompt), stacked over the current modal. */
export function promptDialog(o: {
  title: Text
  placeholder?: Text
  initial?: string
  maxLength?: number
  confirm: Text
  cancel?: Text
  validate?: (value: string) => string | null
  onConfirm: (value: string) => void
}): Modal {
  const body = document.createElement('div')
  body.className = 'prompt-body'
  const field = document.createElement('label')
  field.className = 'name-field prompt-field'
  const input = document.createElement('input')
  input.type = 'text'
  input.id = 'prompt-input'
  input.autocomplete = 'off'
  input.spellcheck = false
  if (o.maxLength) input.maxLength = o.maxLength
  if (o.placeholder) {
    input.placeholder = o.placeholder()
    attr(input, 'aria-label', o.placeholder)
  }
  input.value = o.initial ?? ''
  const err = document.createElement('p')
  err.className = 'prompt-error gone'
  err.id = 'prompt-error'
  field.append(input)
  body.append(field, err)
  let m: Modal | null = null
  function submit(): void {
    const msg = o.validate?.(input.value) ?? null
    if (msg) {
      err.textContent = msg
      err.classList.remove('gone')
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      return
    }
    m?.close()
    o.onConfirm(input.value)
  }
  input.addEventListener('input', () => {
    err.classList.add('gone')
    input.removeAttribute('aria-invalid')
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      submit()
    }
  })
  m = openModal({
    title: o.title,
    className: 'prompt-dialog',
    body,
    dismissible: true,
    buttons: [
      { label: o.confirm, primary: true, id: 'prompt-ok', onClick: submit },
      { label: o.cancel ?? (() => t('online.cancel')), id: 'prompt-cancel', onClick: () => m?.close() },
    ],
    focus: () => {
      input.select()
      return input
    },
  })
  return m
}
