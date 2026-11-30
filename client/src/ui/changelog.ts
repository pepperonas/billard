/**
 * CHANGELOG.md (Keep a Changelog) read at build time (a Vite `?raw` import in ui/about.ts) and parsed here into
 * releases for the About dialog. Pure: no DOM. Only what the file uses is understood: `## [x.y.z] - date` headings,
 * `### Section` headings and `- item` lines (an indented line continues the item above). `## [Unreleased]` and
 * anything before the first release heading are skipped; inline markdown is reduced to plain text.
 */
export type ChangeSection = { title: string; items: string[] }
export type Release = { version: string; date: string; sections: ChangeSection[] }

const RELEASE = /^##\s+\[?(\d+\.\d+\.\d+)\]?\s*(?:[-–—]\s*(\d{4}-\d{2}-\d{2}))?\s*$/
const SECTION = /^###\s+(.+?)\s*$/
const ITEM = /^[-*]\s+(.+)$/

/** `**bold**`, `` `code` `` and `[text](url)` as plain text. */
export const plain = (s: string): string =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim()

export function parseChangelog(md: string): Release[] {
  const out: Release[] = []
  let rel: Release | null = null
  let sec: ChangeSection | null = null
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (line.startsWith('## ')) {
      const m = RELEASE.exec(line)
      rel = m ? { version: m[1]!, date: m[2] ?? '', sections: [] } : null
      if (rel) out.push(rel)
      sec = null
      continue
    }
    if (!rel) continue
    const s = SECTION.exec(line)
    if (s) {
      sec = { title: plain(s[1]!), items: [] }
      rel.sections.push(sec)
      continue
    }
    const it = ITEM.exec(line)
    if (it) {
      if (!sec) {
        sec = { title: '', items: [] }
        rel.sections.push(sec)
      }
      sec.items.push(plain(it[1]!))
      continue
    }
    // an indented line continues the item above
    if (/^\s+\S/.test(raw) && sec && sec.items.length) sec.items[sec.items.length - 1] += ' ' + plain(line)
  }
  return out
}
