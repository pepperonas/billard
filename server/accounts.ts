import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import Database from 'better-sqlite3'
import { readRow } from '../client/src/achievements/history.ts'
import { cleanProfiles, mergeProfile, same, type Profile } from '../client/src/achievements/profiles.ts'

/**
 * Accounts: a Google sign-in (only the `sub` is kept) owning the player profiles of the devices it signed in on. Each
 * device holds a random key in an HttpOnly cookie; the server stores only its hash. Profiles are merged by name
 * (counters per field the larger, achievements the union with the earlier date, the last finished games the union); deleting a profile leaves a
 * tombstone, so another device's older copy does not bring it back.
 */
/**
 * Cookie names. Behind the proxy (https) they carry the `__Host-` prefix: the browser then accepts them only Secure,
 * with Path=/ and without a Domain, so no other *.celox.io site can plant one (a planted state cookie would let an
 * attacker sign a victim into the attacker's account, and the victim's profiles would be uploaded there).
 */
export const COOKIE = 'billard_acct'
const STATE_COOKIE = 'billard_gstate'
export const cookieNames = (secure: boolean) => (secure ? { acct: `__Host-${COOKIE}`, state: `__Host-${STATE_COOKIE}` } : { acct: COOKIE, state: STATE_COOKIE })
const COOKIE_AGE = 2 * 365 * 24 * 3600
/** A sync carries profiles of a device (24 at most, up to about 11 KB each); this app sends them in parts of 15 KB. */
export const MAX_BODY = 96 * 1024
export const MAX_WRITES = 60
export const MAX_DEVICES = 10
const MAX_STATES = 5000
const STATE_TTL = 10 * 60_000
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const OWNER_EMAIL_HASH = '35fe4c40104945197894e1d3809c09064d2ae848ef06660465c92f601cea0aa4'

export interface GoogleConfig {
  clientId: string
  secret: string
  /** For tests: stands in for the token endpoint. */
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; json(): Promise<unknown> }>
}

const SCHEMA = [
  `CREATE TABLE accounts (id INTEGER PRIMARY KEY, sub TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, seen INTEGER NOT NULL, profiles TEXT NOT NULL DEFAULT '[]', tombstones TEXT NOT NULL DEFAULT '{}');
   CREATE TABLE device_keys (hash TEXT PRIMARY KEY, account INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created INTEGER NOT NULL);
   CREATE INDEX device_keys_account ON device_keys(account);`,
  `ALTER TABLE accounts ADD COLUMN vip INTEGER NOT NULL DEFAULT 0;`,
]

export type Tombstones = Record<string, number>

/** Profiles merged with tombstones: a deleted name stays deleted unless that copy changed after the deletion. */
export function mergeSync(stored: Profile[], incoming: Profile[], tombs: Tombstones): Profile[] {
  const out: Profile[] = []
  for (const p of [...stored, ...incoming]) {
    const dead = Object.entries(tombs).find(([n]) => same(n, p.name))
    if (dead && p.updated <= dead[1]) continue
    const i = out.findIndex((q) => same(q.name, p.name))
    if (i >= 0) out[i] = mergeProfile(out[i]!, p)
    else out.push(p)
  }
  return cleanProfiles(out)
}

/** Tombstones from untrusted JSON: names (≤ 16 characters) with a time; at most 200, the newest kept. */
export function cleanTombs(x: unknown): Tombstones {
  const out: Tombstones = {}
  if (!x || typeof x !== 'object' || Array.isArray(x)) return out
  const e = Object.entries(x as Record<string, unknown>).filter(([n, t]) => n.trim().length > 0 && n.length <= 16 && typeof t === 'number' && Number.isFinite(t))
  e.sort((a, b) => (b[1] as number) - (a[1] as number))
  for (const [n, t] of e.slice(0, 200)) out[n] = t as number
  return out
}

export class AccountStore {
  readonly db: Database.Database
  constructor(file: string) {
    this.db = new Database(file)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    const v = this.db.pragma('user_version', { simple: true }) as number
    for (let i = v; i < SCHEMA.length; i++)
      this.db.transaction(() => {
        this.db.exec(SCHEMA[i]!)
        this.db.pragma(`user_version = ${i + 1}`)
      })()
  }
  private hash = (key: string) => createHash('sha256').update(key).digest('hex')
  /** The account behind a device key, or null. */
  byKey(key: string | null): number | null {
    if (!key) return null
    const r = this.db.prepare('SELECT account FROM device_keys WHERE hash = ?').get(this.hash(key)) as { account: number } | undefined
    return r?.account ?? null
  }
  /** The account of a Google `sub` (made when new), with a fresh device key for it (the oldest device gives way past MAX_DEVICES). */
  signIn(sub: string, now: number, vip = false): { account: number; key: string } {
    return this.db.transaction(() => {
      const flag = vip ? 1 : 0
      let row = this.db.prepare('SELECT id FROM accounts WHERE sub = ?').get(sub) as { id: number } | undefined
      if (!row) row = { id: Number(this.db.prepare('INSERT INTO accounts (sub, created, seen, vip) VALUES (?, ?, ?, ?)').run(sub, now, now, flag).lastInsertRowid) }
      else this.db.prepare('UPDATE accounts SET vip = ?, seen = ? WHERE id = ?').run(flag, now, row.id)
      const key = randomBytes(24).toString('base64url')
      this.db.prepare('INSERT INTO device_keys (hash, account, created) VALUES (?, ?, ?)').run(this.hash(key), row.id, now)
      const n = (this.db.prepare('SELECT COUNT(*) AS n FROM device_keys WHERE account = ?').get(row.id) as { n: number }).n
      if (n > MAX_DEVICES) this.db.prepare('DELETE FROM device_keys WHERE hash IN (SELECT hash FROM device_keys WHERE account = ? ORDER BY created LIMIT ?)').run(row.id, n - MAX_DEVICES)
      return { account: row.id, key }
    })()
  }
  signOut(key: string): void {
    this.db.prepare('DELETE FROM device_keys WHERE hash = ?').run(this.hash(key))
  }
  remove(account: number): void {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(account)
  }
  get(account: number): { profiles: Profile[]; tombstones: Tombstones; created: number; vip: boolean } | null {
    const r = this.db.prepare('SELECT profiles, tombstones, created, vip FROM accounts WHERE id = ?').get(account) as { profiles: string; tombstones: string; created: number; vip: number } | undefined
    if (!r) return null
    return { profiles: cleanProfiles(JSON.parse(r.profiles)), tombstones: cleanTombs(JSON.parse(r.tombstones)), created: r.created, vip: r.vip === 1 }
  }
  /** Merges a device's profiles and deletions into the account; returns the merged state. */
  sync(account: number, incoming: Profile[], tombs: Tombstones, now: number): { profiles: Profile[]; tombstones: Tombstones } {
    return this.db.transaction(() => {
      const cur = this.get(account)
      if (!cur) throw new Error('no account')
      const t = cleanTombs({ ...cur.tombstones, ...Object.fromEntries(Object.entries(tombs).map(([n, v]) => [n, Math.max(v, cur.tombstones[n] ?? 0)])) })
      const profiles = mergeSync(cur.profiles, incoming, t)
      this.db.prepare('UPDATE accounts SET profiles = ?, tombstones = ?, seen = ? WHERE id = ?').run(JSON.stringify(profiles), JSON.stringify(t), now, account)
      return { profiles, tombstones: t }
    })()
  }
  close(): void {
    this.db.close()
  }
}

/** Verified Google id_token claims: `sub` and whether the verified email matches the owner hash. */
export function googleClaims(idToken: unknown, clientId: string, nowSeconds: number): { sub: string; vip: boolean } | null {
  if (typeof idToken !== 'string') return null
  try {
    const p = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>
    if (!GOOGLE_ISSUERS.includes(p.iss as string) || p.aud !== clientId) return null
    if (typeof p.exp !== 'number' || p.exp < nowSeconds) return null
    if (typeof p.sub !== 'string' || !/^[\w-]{1,255}$/.test(p.sub)) return null
    const vip =
      p.email_verified === true &&
      typeof p.email === 'string' &&
      createHash('sha256').update(p.email.trim().toLowerCase()).digest('hex') === OWNER_EMAIL_HASH
    return { sub: p.sub, vip }
  } catch {
    return null
  }
}

/** The `sub` of an id_token from Google's token endpoint (fetched over TLS from Google itself, so not signature-checked), or null. */
export function googleSub(idToken: unknown, clientId: string, nowSeconds: number): string | null {
  return googleClaims(idToken, clientId, nowSeconds)?.sub ?? null
}

export function cookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) {
      const val = v.join('=')
      return /^[A-Za-z0-9_-]{20,128}$/.test(val) ? val : null
    }
  }
  return null
}

/** A writing request comes from a page of this host (every *.celox.io app is the same "site" for SameSite cookies). */
export function fromThisSite(h: { origin?: string; host?: string }): boolean {
  if (!h.origin || !h.host) return false
  try {
    return new URL(h.origin).host === h.host
  } catch {
    return false
  }
}

/** Per-address request counting in one-minute windows, the table bounded. */
export class Brake {
  private m = new Map<string, { start: number; n: number }>()
  constructor(private max: number, private size = 10_000) {}
  hit(ip: string, now: number): boolean {
    let e = this.m.get(ip)
    if (!e || now - e.start >= 60_000) {
      if (!e && this.m.size >= this.size) {
        for (const [k, v] of this.m) if (now - v.start >= 60_000) this.m.delete(k)
        if (this.m.size >= this.size) this.m.delete(this.m.keys().next().value!)
      }
      e = { start: now, n: 0 }
      this.m.set(ip, e)
    }
    return ++e.n <= this.max
  }
}

export interface ApiOptions {
  store: AccountStore | null
  google: GoogleConfig | null
  /** Behind the proxy: cookies are Secure and the redirect URI uses https. */
  secure: boolean
  now?: () => number
}

/**
 * The account API at /api/: `GET /api/me`, `PUT /api/profiles`, `POST /api/logout`, `DELETE /api/me`,
 * `GET /api/me/export`, `GET /api/google`, `GET /api/google/start`, `GET /api/google/callback`. Returns false when the
 * path is not the API's (the caller serves files).
 */
export function createApi(o: ApiOptions) {
  const now = o.now ?? (() => Date.now())
  const brake = new Brake(MAX_WRITES)
  const states = new Map<string, { verifier: string; at: number }>()
  const names = cookieNames(o.secure)
  const cookie = (name: string, value: string, age: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${o.secure ? '; Secure' : ''}`
  const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string | string[]> = {}) => {
    res.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(body !== undefined ? { 'content-type': 'application/json; charset=utf-8' } : {}), ...headers })
    res.end(body !== undefined ? JSON.stringify(body) : undefined)
  }
  const redirect = (res: ServerResponse, to: string, headers: Record<string, string | string[]> = {}) => {
    res.writeHead(302, { location: to, 'cache-control': 'no-store', ...headers })
    res.end()
  }
  const readBody = (req: IncomingMessage): Promise<unknown> =>
    new Promise((ok, fail) => {
      let size = 0
      const parts: Buffer[] = []
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) {
          fail(Object.assign(new Error('too large'), { status: 413 }))
          req.destroy()
        } else parts.push(c)
      })
      req.on('end', () => {
        try {
          ok(JSON.parse(Buffer.concat(parts).toString('utf8')))
        } catch {
          fail(Object.assign(new Error('bad json'), { status: 400 }))
        }
      })
      req.on('error', fail)
    })

  return async function handle(req: IncomingMessage, res: ServerResponse, ip: string): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://x')
    if (!url.pathname.startsWith('/api/')) return false
    const route = `${req.method} ${url.pathname}`
    const key = cookieValue(req.headers.cookie, names.acct)
    const t = now()
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (!fromThisSite(req.headers)) return send(res, 403, { error: 'origin' }), true
      if (!brake.hit(ip, t)) return send(res, 429, { error: 'slow down' }), true
      if (req.method !== 'DELETE' && !String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'json only' }), true
    }
    const st = o.store
    try {
      switch (route) {
        case 'GET /api/google':
          return send(res, 200, { enabled: !!(o.google && st) }), true
        case 'GET /api/me': {
          const acc = st?.byKey(key) ?? null
          const data = acc !== null ? st!.get(acc) : null
          return send(res, 200, data ? { signedIn: true, profiles: data.profiles, tombstones: data.tombstones, ...(data.vip ? { vip: true } : {}) } : { signedIn: false }), true
        }
        case 'PUT /api/profiles': {
          const acc = st?.byKey(key) ?? null
          if (acc === null) return send(res, 401, { error: 'signed out' }), true
          const b = (await readBody(req)) as Record<string, unknown> | null
          if (!b || typeof b !== 'object' || Array.isArray(b)) return send(res, 400, { error: 'body' }), true
          const r = st!.sync(acc, cleanProfiles(b.profiles), cleanTombs(b.tombstones), t)
          return send(res, 200, r), true
        }
        case 'POST /api/logout':
          if (key && st) st.signOut(key)
          return send(res, 200, { ok: true }, { 'set-cookie': cookie(names.acct, '', 0) }), true
        case 'DELETE /api/me': {
          const acc = st?.byKey(key) ?? null
          if (acc === null) return send(res, 401, { error: 'signed out' }), true
          st!.remove(acc)
          return send(res, 200, { ok: true }, { 'set-cookie': cookie(names.acct, '', 0) }), true
        }
        case 'GET /api/me/export': {
          const acc = st?.byKey(key) ?? null
          const data = acc !== null ? st!.get(acc) : null
          if (!data) return send(res, 401, { error: 'signed out' }), true
          return send(res, 200, { exported: new Date(t).toISOString(), created: new Date(data.created).toISOString(), profiles: data.profiles.map(({ history, ...p }) => ({ ...p, games: history.map(readRow).map(({ whole, ...g }) => (whole ? g : { id: g.id, at: g.at, kind: g.kind, opponent: g.opponent, won: g.won })) })) }, { 'content-disposition': 'attachment; filename="billard-konto.json"' }), true
        }
        case 'GET /api/google/start': {
          if (!o.google || !st) return send(res, 404, { error: 'off' }), true
          if (states.size >= MAX_STATES) for (const [s, v] of states) if (t - v.at > STATE_TTL || states.size >= MAX_STATES) states.delete(s)
          const state = randomBytes(18).toString('base64url')
          const verifier = randomBytes(32).toString('base64url')
          states.set(state, { verifier, at: t })
          const q = new URLSearchParams({
            client_id: o.google.clientId,
            redirect_uri: redirectUri(req, o.secure),
            response_type: 'code',
            scope: 'openid email',
            state,
            code_challenge: createHash('sha256').update(verifier).digest('base64url'),
            code_challenge_method: 'S256',
            prompt: 'select_account',
          })
          return redirect(res, `${GOOGLE_AUTH}?${q}`, { 'set-cookie': cookie(names.state, state, 600) }), true
        }
        case 'GET /api/google/callback': {
          if (!o.google || !st) return send(res, 404, { error: 'off' }), true
          const state = url.searchParams.get('state') ?? ''
          const code = url.searchParams.get('code') ?? ''
          const s = states.get(state)
          states.delete(state)
          const clear = cookie(names.state, '', 0)
          const fail = () => redirect(res, '/?account=error', { 'set-cookie': clear })
          if (!s || t - s.at > STATE_TTL || cookieValue(req.headers.cookie, names.state) !== state || !code) return fail(), true
          const f = o.google.fetch ?? ((u: string, init: { method: string; headers: Record<string, string>; body: string }) => fetch(u, init))
          const r = await f(GOOGLE_TOKEN, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ code, client_id: o.google.clientId, client_secret: o.google.secret, redirect_uri: redirectUri(req, o.secure), grant_type: 'authorization_code', code_verifier: s.verifier }).toString(),
          })
          if (!r.ok) return fail(), true
          const claims = googleClaims(((await r.json()) as { id_token?: unknown }).id_token, o.google.clientId, Math.floor(t / 1000))
          if (!claims) return fail(), true
          if (key) st.signOut(key)
          const { key: fresh } = st.signIn(claims.sub, t, claims.vip)
          return redirect(res, '/?account=signedin', { 'set-cookie': [clear, cookie(names.acct, fresh, COOKIE_AGE)] }), true
        }
        default:
          return send(res, 404, { error: 'not found' }), true
      }
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status) return send(res, status, { error: (e as Error).message }), true
      console.error('api failed', e)
      return send(res, 500, { error: 'failed' }), true
    }
  }
}

function redirectUri(req: IncomingMessage, secure: boolean): string {
  return `${secure ? 'https' : 'http'}://${req.headers.host}/api/google/callback`
}
