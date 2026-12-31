import type { Profile, ProfileStore } from './profiles.ts'

/** The account as the page sees it: sign-in on (the server has credentials), signed in, the last sync's outcome. */
export type AccountState = { enabled: boolean; signedIn: boolean; syncing: boolean; error: boolean; vip?: boolean }

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
const SYNC_DELAY = 2000
/**
 * The largest request body (bytes). The site's proxy takes 16 KB (deploy/billard.celox.io.conf), so a device's profiles go
 * in several requests: the server merges each into the account, a part never removes what it does not mention.
 */
export const SYNC_BYTES = 15_000

/** Profiles in parts whose JSON stays under `max` bytes with `head` bytes of other content; at least one (maybe empty) part. */
export function syncParts(list: readonly Profile[], head: number, max = SYNC_BYTES): Profile[][] {
  const bytes = (p: Profile) => new TextEncoder().encode(JSON.stringify(p)).length + 1
  const out: Profile[][] = [[]]
  let size = head
  for (const p of list) {
    const n = bytes(p)
    if (out[out.length - 1]!.length > 0 && size + n > max) {
      out.push([])
      size = 0
    }
    out[out.length - 1]!.push(p)
    size += n
  }
  return out
}

/**
 * The page's side of the account: asks the server once at load, syncs the profiles after a sign-in and (debounced)
 * after every change, and on sign-out / delete. Offline or failing requests leave the local profiles as they are.
 */
export class Account {
  state: AccountState = { enabled: false, signedIn: false, syncing: false, error: false }
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners: (() => void)[] = []
  /** Name → `updated` of the copies the account has: only changed profiles are sent again on this visit. */
  private known = new Map<string, number>()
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
      const sent = { names: this.store.list.map((p) => p.name), deleted: { ...this.store.deleted } }
      const head = new TextEncoder().encode(JSON.stringify(sent.deleted)).length + 40
      const parts = syncParts(this.store.list.filter((p) => this.known.get(p.name) !== p.updated), head).map((profiles, i) => JSON.stringify({ profiles, tombstones: i === 0 ? sent.deleted : {} }))
      let reply: Profile[] = []
      for (const part of parts) {
        const r = await this.f('./api/profiles', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: part })
        if (r.status === 401) return this.set({ signedIn: false, syncing: false, vip: false }), false
        if (!r.ok) throw new Error(String(r.status))
        // the last reply carries all of the account
        reply = ((await r.json()) as { profiles: Profile[] }).profiles
      }
      this.known = new Map(reply.map((p) => [p.name, p.updated]))
      this.store.replace(reply, sent)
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
