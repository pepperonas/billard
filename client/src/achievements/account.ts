import type { Profile, ProfileStore } from './profiles.ts'

/** The account as the page sees it: sign-in on (the server has credentials), signed in, the last sync's outcome. */
export type AccountState = { enabled: boolean; signedIn: boolean; syncing: boolean; error: boolean; vip?: boolean }

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
const SYNC_DELAY = 2000

/**
 * The page's side of the account: asks the server once at load, syncs the profiles after a sign-in and (debounced)
 * after every change, and on sign-out / delete. Offline or failing requests leave the local profiles as they are.
 */
export class Account {
  state: AccountState = { enabled: false, signedIn: false, syncing: false, error: false }
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners: (() => void)[] = []
  constructor(private store: ProfileStore, private f: Fetch = (u, i) => fetch(u, i)) {
    store.onChange(() => this.later())
  }
  onChange(fn: () => void): () => void {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }
  private set(s: Partial<AccountState>): void {
    this.state = { ...this.state, ...s }
    for (const l of this.listeners) l()
  }
  async init(): Promise<void> {
    try {
      const [g, me] = await Promise.all([this.f('./api/google'), this.f('./api/me', { credentials: 'same-origin' })])
      const enabled = g.ok && ((await g.json()) as { enabled?: boolean }).enabled === true
      const meBody = me.ok ? ((await me.json()) as { signedIn?: boolean; vip?: boolean }) : null
      const signedIn = meBody?.signedIn === true
      this.set({ enabled, signedIn, vip: signedIn && meBody?.vip === true })
      if (signedIn) await this.sync()
    } catch {
      /* offline, or no server (a static preview): no account */
    }
  }
  private later(): void {
    if (!this.state.signedIn) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.sync(), SYNC_DELAY)
  }
  async sync(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.set({ syncing: true })
    try {
      const r = await this.f('./api/profiles', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profiles: this.store.list, tombstones: this.store.deleted }),
      })
      if (r.status === 401) return this.set({ signedIn: false, syncing: false, vip: false }), false
      if (!r.ok) throw new Error(String(r.status))
      const body = (await r.json()) as { profiles: Profile[] }
      this.store.replace(body.profiles)
      this.set({ syncing: false, error: false })
      return true
    } catch {
      this.set({ syncing: false, error: true })
      return false
    }
  }
  /** Signs this device out; its profiles stay here. */
  async signOut(): Promise<void> {
    try {
      await this.f('./api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' })
    } finally {
      this.set({ signedIn: false, vip: false })
    }
  }
  /** Deletes the account and everything stored with it on the server; this device's profiles stay. */
  async remove(): Promise<boolean> {
    try {
      const r = await this.f('./api/me', { method: 'DELETE', credentials: 'same-origin' })
      if (!r.ok) return false
      this.set({ signedIn: false, vip: false })
      return true
    } catch {
      return false
    }
  }
}
