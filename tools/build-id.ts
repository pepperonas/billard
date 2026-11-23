import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/**
 * The build version client and server are built with (`__BUILD__`, vite.config.ts and vite.server.config.ts): the
 * client sends it with create / join / resume, and a server of another build answers `error version` — an old page
 * cached by the service worker never plays against a newer server, nor a new page against the old process during a
 * deploy's switch window.
 *
 * `BILLARD_BUILD` if set (the e2e update check labels its two builds), else the content hash alone: the hash of every
 * file under shared/, server/ and client/src/ — the code that decides what client and server say to each other. Two
 * builds of the same tree agree (the deploy builds client and server one after the other), an uncommitted change is
 * another version, and a commit that changes nothing there (docs, tests, deploy files) is the same version: open pages
 * keep playing. No git hash for that reason. The service worker has its own version (tools/sw-precache.ts): a new
 * shell is offered by its update toast, it does not make a page incompatible with the server. Must match the
 * protocol's format (shared/net/protocol.ts: ≤ 32 characters of [0-9a-z.-]).
 */
export function buildId(env: Record<string, string | undefined> = process.env, root = process.cwd()): string {
  const label = env.BILLARD_BUILD
  if (label !== undefined) {
    if (!/^[0-9a-z.-]{1,32}$/.test(label)) throw new Error(`BILLARD_BUILD must be 1–32 characters of [0-9a-z.-]: ${JSON.stringify(label)}`)
    return label
  }
  return contentHash(root)
}

/** The trees whose code decides what client and server say to each other and how a stroke plays. */
const TREES = ['shared', 'server', join('client', 'src')]

/** 8 hex digits of a SHA-256 over the path and content of every file in TREES, in a fixed order. */
export function contentHash(root: string): string {
  const files: string[] = []
  for (const t of TREES) {
    const dir = join(root, t)
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      const p = join(dir, f)
      if (statSync(p).isFile()) files.push(p)
    }
  }
  const h = createHash('sha256')
  for (const p of files.map((f) => relative(root, f).split(sep).join('/')).sort()) {
    h.update(p).update('\0').update(readFileSync(join(root, p))).update('\0')
  }
  return h.digest('hex').slice(0, 8)
}
