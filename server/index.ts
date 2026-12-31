import { randomBytes, randomInt } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { CODE_ALPHABET, CODE_LENGTH, MAX_MESSAGE, parseClient, versionRefused } from '../shared/net/index.ts'
import { addressKey, clientAddress } from './address.ts'
import { CSP } from './csp.ts'
import { Rooms, type Conn } from './rooms.ts'
import { makeSend } from './send.ts'
import { AccountStore, createApi, type GoogleConfig } from './accounts.ts'

/** More messages than this in one second from one connection are not a person playing. */
export const MAX_RATE = 100
/** Open connections from one address: generous, because a mobile carrier puts many players behind one. */
export const MAX_PER_ADDRESS = 32
const HEARTBEAT_MS = 15_000
const TICK_MS = 250

/**
 * One `Range: bytes=a-b` (also `a-` and `-n`) of a file of `size` bytes: null when there is no usable range header (the
 * whole file is sent), 'bad' when it lies outside the file (416).
 */
export function byteRange(header: string, size: number): { start: number; end: number } | 'bad' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  let start: number
  let end: number
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]))
  }
  return start > end || start >= size ? 'bad' : { start, end }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.hdr': 'image/vnd.radiance',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.ktx2': 'image/ktx2',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
}

/** The bundles Vite names by content hash (`index-AbCd1234.js`) directly under assets/ never change. Textures and light maps keep their names. */
const HASHED = /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.(js|css|wasm)$/

export interface Running {
  port: number
  rooms: Rooms
  close(): Promise<void>
}

export interface StartOptions {
  port: number
  host?: string
  root: string
  /** Behind a reverse proxy on this machine that overwrites X-Real-IP with the player's address. Off: every connection counts as the address it comes from. */
  trustProxy?: boolean
  /** Clock lengths in ms (the end-to-end test uses short ones). */
  clockMs?: { shot: number; decide: number }
  /** Ping interval; only tests change it. */
  heartbeatMs?: number
  /** Debug only: the server's game drifts from the clients' after every stroke (see RoomsOptions.desync). */
  desync?: boolean
  /** Debug only: send the production CSP (server/csp.ts) with every file, to check it in a browser without nginx. */
  csp?: boolean
  /** The accounts' database file (e.g. /var/lib/billard/billard.db); ':memory:' in tests; absent: no accounts. */
  db?: string
  /** Google sign-in; absent (no credentials): the API says it is off and the page shows no sign-in. */
  google?: GoogleConfig | null
}

/** Serves the built game from `root` and the duel at /ws. */
export function start(o: StartOptions): Promise<Running> {
  const rooms = new Rooms({
    now: () => Date.now(),
    random: () => randomInt(0, 2 ** 31) / 2 ** 31,
    token: () => randomBytes(16).toString('hex'),
    seed: () => randomInt(0, 2 ** 32),
    clockMs: o.clockMs,
    desync: o.desync,
  })
  const root = resolve(o.root)
  /** The player's address as it is (rooms count it per /48, wrong guesses and connections per /64). */
  const ipOf = (remote: string | undefined, header: string | string[] | undefined) =>
    clientAddress(remote ?? '?', typeof header === 'string' ? header : undefined, !!o.trustProxy)

  const store = o.db ? new AccountStore(o.db) : null
  const api = createApi({ store, google: o.google ?? null, secure: !!o.trustProxy })

  const http = createServer((req, res) => {
    if ((req.url ?? '').startsWith('/api/')) {
      const ip = ipOf(req.socket.remoteAddress, req.headers['x-real-ip'])
      api(req, res, ip).then(
        (done) => {
          if (!done && !res.headersSent) res.writeHead(404).end()
        },
        (err) => {
          console.error('api failed', err)
          if (!res.headersSent) res.writeHead(500).end()
        },
      )
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { allow: 'GET, HEAD' }).end()
    let path: string
    try {
      path = decodeURIComponent((req.url ?? '/').split('?')[0]!)
    } catch {
      return void res.writeHead(400).end()
    }
    if (path.includes('\0')) return void res.writeHead(400).end()
    if (path === '/') path = '/index.html'
    const file = normalize(join(root, path))
    if (!file.startsWith(root + sep)) return void res.writeHead(403).end()
    let mtimeMs = -1
    let size = 0
    try {
      const st = statSync(file)
      if (st.isFile()) {
        mtimeMs = st.mtimeMs
        size = st.size
      }
    } catch {
      /* not there */
    }
    if (mtimeMs < 0) return void res.writeHead(404).end()
    const rel = file.slice(root.length + 1).split(sep).join('/')
    if (rel === 'index.html') {
      const query = new URLSearchParams(req.url?.split('?')[1])
      const code = query.get('room') ?? ''
      if (code.length === CODE_LENGTH && [...code].every((ch) => CODE_ALPHABET.includes(ch))) {
        const room = rooms.room(code)
        const hint = query.get('preview')?.match(/^(8ball|snooker)-(club|miami|dive)$/)
        const kind = room?.kind ?? hint?.[1] ?? '8ball'
        const venue = room?.location ?? hint?.[2] ?? 'club'
        const title = kind === 'snooker' ? 'Snooker' : '8-Ball'
        const host = req.headers.host === 'pool.celox.io' ? 'pool.celox.io' : 'billard.celox.io'
        const base = `https://${host}/play/`
        const image = `${base}og-${kind}-${venue}.jpg`
        const values: Record<string, string> = {
          'og:title': `${title} spielen · Raum ${code}`,
          'og:url': `${base}?room=${code}&amp;preview=${kind}-${venue}`,
          'og:description': 'Öffne die Einladung und spiel online mit.',
          'og:image': image, 'og:image:secure_url': image, 'twitter:image': image,
          'og:image:alt': `${title}-Tisch`, 'twitter:image:alt': `${title}-Tisch`,
          'twitter:title': `${title} spielen · Raum ${code}`,
          'twitter:description': 'Öffne die Einladung und spiel online mit.',
        }
        let html: string
        try {
          html = readFileSync(file, 'utf8').replace(/(<meta (?:name|property)="([^"]+)" content=")[^"]*/g,
            (tag, start: string, key: string) => values[key] === undefined ? tag : start + values[key])
        } catch {
          return void res.writeHead(404).end()
        }
        return void res.writeHead(200, {
          'content-type': TYPES['.html'], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          ...(o.csp ? { 'content-security-policy': CSP } : {}),
        }).end(req.method === 'HEAD' ? undefined : html)
      }
    }
    // HTTP dates have whole seconds: the file counts as unchanged when its mtime, cut to the second, is not after the date
    const modified = Math.floor(mtimeMs / 1000) * 1000
    const since = Date.parse(String(req.headers['if-modified-since'] ?? ''))
    const fresh = Number.isFinite(since) && modified <= since
    // the help clips: Safari plays a video only from a server that answers byte ranges
    const range = !fresh && extname(file) === '.mp4' ? byteRange(String(req.headers.range ?? ''), size) : null
    if (range === 'bad') return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
    res.writeHead(fresh ? 304 : range ? 206 : 200, {
      ...(fresh ? {} : { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }),
      ...(extname(file) === '.mp4' ? { 'accept-ranges': 'bytes' } : {}),
      ...(range ? { 'content-range': `bytes ${range.start}-${range.end}/${size}`, 'content-length': String(range.end - range.start + 1) } : {}),
      'cache-control': HASHED.test(rel) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'last-modified': new Date(modified).toUTCString(),
      'x-content-type-options': 'nosniff',
      ...(o.csp ? { 'content-security-policy': CSP } : {}),
    })
    if (fresh || req.method === 'HEAD') return void res.end()
    createReadStream(file, range ? { start: range.start, end: range.end } : undefined).on('error', () => res.destroy()).pipe(res)
  })

  // a listen error must reach `start`'s promise: registered before the websocket server, which re-emits the http
  // server's errors on itself (and would throw there with nobody listening)
  let listenFailed: ((e: unknown) => void) | null = null
  http.once('error', (e) => listenFailed?.(e))
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: MAX_MESSAGE, perMessageDeflate: false })
  // runtime errors after the listen (the websocket server's own, and the http server's, which it re-emits): logged, the
  // process goes on; a listen error goes to `start`'s promise instead
  wss.on('error', (err) => {
    if (!listenFailed) console.error('server error', err)
  })
  const alive = new WeakMap<WebSocket, boolean>()
  const perIp = new Map<string, number>()
  wss.on('connection', (ws, req) => {
    req.socket.setNoDelay(true)
    const raw = ipOf(req.socket.remoteAddress, req.headers['x-real-ip'])
    const ip = addressKey(raw)
    const open = (perIp.get(ip) ?? 0) + 1
    perIp.set(ip, open)
    ws.on('close', () => {
      const n = (perIp.get(ip) ?? 1) - 1
      if (n > 0) perIp.set(ip, n)
      else perIp.delete(ip)
    })
    ws.on('error', () => ws.terminate())
    if (open > MAX_PER_ADDRESS) return ws.close(1008, 'too many')
    const conn: Conn = { ip: raw, send: makeSend(ws), close: (code) => ws.close(code ?? 1000) }
    alive.set(ws, true)
    ws.on('pong', () => alive.set(ws, true))
    let windowStart = Date.now()
    let count = 0
    ws.on('message', (data, binary) => {
      const now = Date.now()
      if (now - windowStart > 1000) {
        windowStart = now
        count = 0
      }
      if (++count > MAX_RATE) return ws.close(1008, 'rate')
      if (binary) return
      try {
        const raw = data.toString()
        const m = parseClient(raw)
        if (m) rooms.message(conn, m)
        // a hello without a (valid) version comes from a page older than the version check: told to reload
        else conn.send({ t: 'error', reason: versionRefused(raw) ? 'version' : 'badMessage' })
      } catch (err) {
        console.error('message failed', err)
      }
    })
    ws.on('close', () => {
      try {
        rooms.closed(conn)
      } catch (err) {
        console.error('close failed', err)
      }
    })
  })

  /** Started once the server listens (a failed listen leaves nothing running). */
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let ticker: ReturnType<typeof setInterval> | undefined
  const run = () => {
    // Connections that stopped answering are terminated, which counts as a drop for their seat.
    heartbeat = setInterval(() => {
      try {
        for (const ws of wss.clients) {
          if (!alive.get(ws)) {
            ws.terminate()
            continue
          }
          alive.set(ws, false)
          ws.ping()
        }
      } catch (err) {
        console.error('heartbeat failed', err)
      }
    }, o.heartbeatMs ?? HEARTBEAT_MS)
    ticker = setInterval(() => {
      try {
        rooms.tick()
      } catch (err) {
        console.error('tick failed', err)
      }
    }, TICK_MS)
  }

  return new Promise((ok, fail) => {
    listenFailed = (e) => {
      clearInterval(heartbeat)
      clearInterval(ticker)
      wss.close()
      fail(e)
    }
    http.listen(o.port, o.host ?? '127.0.0.1', () => {
      listenFailed = null
      run()
      const a = http.address()
      ok({
        port: typeof a === 'object' && a ? a.port : o.port,
        rooms,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(heartbeat)
            clearInterval(ticker)
            for (const ws of wss.clients) ws.terminate()
            wss.close()
            http.close(() => {
              store?.close()
              done()
            })
            http.closeAllConnections()
          }),
      })
    })
  })
}

/** The server as the command line starts it: argv `--clock-ms=<n>`, `--desync`, `--csp` (debug); PORT, HOST, ROOT, TRUST_PROXY from `env`. */
export function main(argv: readonly string[], env: Record<string, string | undefined>): Promise<Running> {
  const host = env.HOST ?? '127.0.0.1'
  const arg = argv.find((a) => a.startsWith('--clock-ms='))
  const ms = arg ? Number(arg.slice('--clock-ms='.length)) : NaN
  return start({
    port: Number(env.PORT ?? 4279),
    host,
    root: env.ROOT ?? 'dist',
    trustProxy: env.TRUST_PROXY === '1',
    clockMs: Number.isFinite(ms) && ms > 0 ? { shot: ms, decide: ms } : undefined,
    desync: argv.includes('--desync'),
    csp: argv.includes('--csp'),
    db: env.DATA_DIR ? `${env.DATA_DIR}/billard.db` : undefined,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET } : null,
  }).then((s) => {
    console.log(`pool server on http://${host}:${s.port}`)
    return s
  })
}

/** `main`, and on failure (a taken port, a missing root) a log line and exit code 1. */
export function runEntry(argv: readonly string[], env: Record<string, string | undefined>, exit: (code: number) => void = (c) => process.exit(c)): Promise<void> {
  return main(argv, env).then(
    () => {},
    (err: unknown) => {
      console.error('pool server failed to start', err)
      exit(1)
    },
  )
}

// Run directly: `node dist-server/index.js [--clock-ms=<n>] [--desync] [--csp]` (PORT, HOST, ROOT, TRUST_PROXY from the environment).
if (process.argv[1] && /index\.(js|ts)$/.test(process.argv[1]) && process.env.VITEST === undefined) void runEntry(process.argv, process.env)
