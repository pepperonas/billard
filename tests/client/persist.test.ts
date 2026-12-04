import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearLiveState,
  LIVE_STATE_KEY,
  loadLiveState,
  loadMenuScroll,
  MENU_SCROLL_KEY,
  saveLiveState,
  saveMenuScroll,
  type LiveState,
} from '../../client/src/app/persist.ts'

function makeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v))
    },
  }
}

describe('reload persistence (sessionStorage)', () => {
  const prev = globalThis.sessionStorage
  beforeEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', { value: makeStorage(), configurable: true, writable: true })
  })
  afterEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', { value: prev, configurable: true, writable: true })
  })

  it('saves, loads and clears a live match state cleanly', () => {
    expect(loadLiveState()).toBeNull()
    const state: LiveState = {
      v: 1,
      menuUp: false,
      mode: 'match',
      kind: '8ball',
      pairing: { ai: 2, first: 0 },
      cam: 'top',
      aim: { dir: { x: 1, y: 0 }, a: 0.1, b: -0.2, elev: 0.087 },
    }
    saveLiveState(state)
    expect(loadLiveState()).toEqual(state)
    clearLiveState()
    expect(loadLiveState()).toBeNull()
  })

  it('rejects corrupt or mismatched-version entries gracefully', () => {
    sessionStorage.setItem(LIVE_STATE_KEY, '{not json')
    expect(loadLiveState()).toBeNull()
    sessionStorage.setItem(LIVE_STATE_KEY, JSON.stringify({ v: 99, kind: '8ball', mode: 'match' }))
    expect(loadLiveState()).toBeNull()
    sessionStorage.setItem(LIVE_STATE_KEY, JSON.stringify({ v: 1, kind: 'invalid', mode: 'match', pairing: { ai: null, first: 0 } }))
    expect(loadLiveState()).toBeNull()
  })

  it('persists and clamps start menu scroll position', () => {
    expect(loadMenuScroll()).toBe(0)
    saveMenuScroll(245.6)
    expect(loadMenuScroll()).toBe(246)
    saveMenuScroll(-50)
    expect(loadMenuScroll()).toBe(0)
    sessionStorage.setItem(MENU_SCROLL_KEY, 'nan')
    expect(loadMenuScroll()).toBe(0)
  })
})
