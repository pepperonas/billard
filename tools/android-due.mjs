// Decides whether a web deploy also needs an Android release (the app bundles the game offline).
// Rule: a new major or minor version ships the app; a patch alone does not.
// Override with ANDROID_RELEASE=1 (always) or ANDROID_RELEASE=0 (never).
// CLI: node tools/android-due.mjs  → prints "due <reason>" or "skip <reason>", exit 0.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const parse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** @returns {{ due: boolean, reason: string }} */
export function androidDue(webVersion, appVersion, override) {
  if (override === '1') return { due: true, reason: `forced (ANDROID_RELEASE=1), app ${appVersion} → ${webVersion}` }
  if (override === '0') return { due: false, reason: 'skipped (ANDROID_RELEASE=0)' }
  const web = parse(webVersion)
  if (!web) throw new Error(`invalid web version '${webVersion}'`)
  const app = parse(appVersion)
  if (!app) return { due: true, reason: `app version unreadable ('${appVersion}'), web ${webVersion}` }
  if (web[0] > app[0] || (web[0] === app[0] && web[1] > app[1])) {
    return { due: true, reason: `app ${appVersion} is behind web ${webVersion} (major/minor)` }
  }
  if (web[0] === app[0] && web[1] === app[1] && web[2] > app[2]) {
    return { due: false, reason: `patch only: app ${appVersion}, web ${webVersion}` }
  }
  return { due: false, reason: `app ${appVersion} is current with web ${webVersion}` }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = new URL('..', import.meta.url)
  const web = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version
  const props = readFileSync(new URL('android/app/version.properties', root), 'utf8')
  const app = /^versionName=(.*)$/m.exec(props)?.[1]
  const r = androidDue(web, app, process.env.ANDROID_RELEASE)
  console.log(`${r.due ? 'due' : 'skip'} ${r.reason}`)
}
