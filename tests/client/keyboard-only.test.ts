import { describe, expect, it } from 'vitest'
import { keyNavAction, type KeyFocus } from '../../client/src/app/pad-ui.ts'
import { nominationForKey } from '../../client/src/input/keys.ts'

const plain: KeyFocus = { typing: false, sideways: false, checkable: false }
const text: KeyFocus = { typing: true, sideways: false, checkable: false }
const radio: KeyFocus = { typing: false, sideways: true, checkable: true }

describe('keyboard only: menus and dialogs', () => {
  it('the arrows move the focus like the D-pad', () => {
    expect(keyNavAction('modal', 'ArrowDown', plain)).toEqual({ t: 'move', scope: 'modal', dir: 'down' })
    expect(keyNavAction('modal', 'ArrowUp', plain)).toEqual({ t: 'move', scope: 'modal', dir: 'up' })
    expect(keyNavAction('modal', 'ArrowRight', plain)).toEqual({ t: 'move', scope: 'modal', dir: 'right' })
  })
  it('←/→ stay the field\'s own in a text field, a segment or a slider; ↑/↓ still leave it', () => {
    expect(keyNavAction('modal', 'ArrowLeft', text)).toBeNull()
    expect(keyNavAction('modal', 'ArrowRight', radio)).toBeNull()
    expect(keyNavAction('modal', 'ArrowDown', text)).toEqual({ t: 'move', scope: 'modal', dir: 'down' })
    expect(keyNavAction('modal', 'ArrowUp', radio)).toEqual({ t: 'move', scope: 'modal', dir: 'up' })
  })
  it('Enter chooses a focused segment option; buttons and links keep their own Enter', () => {
    expect(keyNavAction('modal', 'Enter', radio)).toEqual({ t: 'activate', scope: 'modal' })
    expect(keyNavAction('modal', 'Enter', plain)).toBeNull()
  })
  it('table shortcuts never fire inside a dialog', () => {
    for (const k of ['p', 'q', 'z', 'n', 'Backspace']) expect(keyNavAction('modal', k, plain)).toBeNull()
  })
})

describe('keyboard only: the table', () => {
  it('the 8-ball call: arrows walk the pockets, Enter / Space call the focused one', () => {
    expect(keyNavAction('call', 'ArrowLeft', plain)).toEqual({ t: 'move', scope: 'call', dir: 'left' })
    expect(keyNavAction('call', 'Enter', plain)).toEqual({ t: 'activate', scope: 'call' })
    expect(keyNavAction('call', ' ', plain)).toEqual({ t: 'activate', scope: 'call' })
  })
  it('P pauses, Q calls again, Z / Backspace undo, N re-racks (no auto-repeat)', () => {
    expect(keyNavAction('table', 'p', plain)).toEqual({ t: 'pause' })
    expect(keyNavAction('table', 'P', plain)).toEqual({ t: 'pause' })
    expect(keyNavAction('table', 'q', plain)).toEqual({ t: 'recall' })
    expect(keyNavAction('table', 'z', plain)).toEqual({ t: 'click', id: 'undo-btn' })
    expect(keyNavAction('table', 'Backspace', plain)).toEqual({ t: 'click', id: 'undo-btn' })
    expect(keyNavAction('table', 'n', plain)).toEqual({ t: 'click', id: 'rerack-btn' })
    expect(keyNavAction('table', 'z', plain, true)).toBeNull()
  })
  it('the arrows at the table stay the aim (handled by the session), nothing while typing, off or in a replay', () => {
    expect(keyNavAction('table', 'ArrowLeft', plain)).toBeNull()
    expect(keyNavAction('place', 'ArrowUp', plain)).toBeNull()
    expect(keyNavAction('table', 'p', text)).toBeNull()
    expect(keyNavAction('off', 'p', plain)).toBeNull()
    expect(keyNavAction('replay', 'p', plain)).toBeNull()
  })
})

describe('keyboard only: snooker nomination', () => {
  const colours = [16, 17, 18, 19, 20, 21]
  it('2–7 name the colour of that value (yellow 2 … black 7)', () => {
    expect(nominationForKey('2', colours)).toBe(16)
    expect(nominationForKey('4', colours)).toBe(18)
    expect(nominationForKey('7', colours)).toBe(21)
  })
  it('1 names a red only when the list holds one (free ball); other keys name nothing', () => {
    expect(nominationForKey('1', colours)).toBeNull()
    expect(nominationForKey('1', [3, 9, ...colours])).toBe(3)
    expect(nominationForKey('8', colours)).toBeNull()
    expect(nominationForKey('a', colours)).toBeNull()
    expect(nominationForKey('5', [16, 17])).toBeNull()
  })
})
