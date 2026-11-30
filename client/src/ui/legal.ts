import privacyPage from '../../public/datenschutz.html?raw'
import imprintPage from '../../public/impressum.html?raw'
import { t } from '../i18n.ts'
import { openModal, type Modal } from './dialogs.ts'

/**
 * Datenschutz and Impressum inside the app. The standalone pages (client/public/datenschutz.html, impressum.html) are
 * the one source of each text: the build imports them raw, `legalContent` cuts out their `<main>`, and the dialog shows
 * that. The links to them stay real `<a href>` (no-JS visitors and crawlers reach the pages); `bindLegalLinks` turns a
 * plain click on one into the dialog.
 */
export type LegalDoc = 'privacy' | 'imprint'
export const LEGAL_PAGES: Record<LegalDoc, string> = { privacy: './datenschutz.html', imprint: './impressum.html' }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!)

/**
 * A legal page's `<main>` for the dialog (pure): its `<h1>` becomes the title (tags dropped, entities decoded), the
 * rest is the body, with every element of class `page-only` removed (the way back to the game: the dialog has „Fertig“)
 * and the headings one level down (the dialog's own title is the `<h2>`). Throws on a page without `<main>` or `<h1>`.
 */
export function legalContent(html: string): { title: string; body: string } {
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)
  if (!main) throw new Error('legal page without <main>')
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(main[1]!)
  if (!h1) throw new Error('legal page without <h1>')
  const title = decode(h1[1]!.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()
  const body = main[1]!
    .replace(h1[0], '')
    .replace(/<(\w+)\b[^>]*\bclass="[^"]*\bpage-only\b[^"]*"[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(\/?)h([2-5])\b/gi, (_, slash: string, n: string) => `<${slash}h${Number(n) + 1}`)
    .trim()
  return { title, body }
}

const PAGES: Record<LegalDoc, string> = { privacy: privacyPage, imprint: imprintPage }

/** Which legal page an address names (`./impressum.html`, `impressum.html`, `/impressum.html`), or null. */
export function legalDocOf(href: string | null): LegalDoc | null {
  const f = /^(?:\.?\/)?(datenschutz|impressum)\.html$/.exec(href ?? '')
  return f ? (f[1] === 'datenschutz' ? 'privacy' : 'imprint') : null
}

let intercept = true
/** Debug (`&nolegal=1`, the e2e counter): legal links navigate to their pages again. */
export const setLegalIntercept = (on: boolean): void => void (intercept = on)

/**
 * A plain click (or Enter) on a link to a legal page inside `root` opens it as a dialog. Clicks with a modifier or
 * another button keep the browser's way (a new tab).
 */
export function bindLegalLinks(root: HTMLElement): void {
  root.addEventListener('click', (e) => {
    if (!intercept || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]')
    const doc = a && root.contains(a) ? legalDocOf(a.getAttribute('href')) : null
    if (!doc) return
    e.preventDefault()
    legalDialog(doc)
  })
}

/** The legal dialog: the page's title, its text scrolling under it, „Fertig“ (Escape and B close it too). */
export function legalDialog(doc: LegalDoc): Modal {
  const { title, body: html } = legalContent(PAGES[doc])
  const body = document.createElement('div')
  body.className = 'legal-body'
  body.lang = 'de'
  body.dataset.doc = doc
  // the page's own text, bundled at build time (never anything from outside)
  body.innerHTML = html
  // keyboard: the text itself takes the focus first (without scrolling the title away), so the arrows scroll it
  body.tabIndex = 0
  for (const a of body.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')) {
    a.target = '_blank'
    a.rel = 'noopener'
  }
  bindLegalLinks(body)
  let m: Modal | null = null
  m = openModal({
    title: () => title,
    className: `menu legal-dialog legal-${doc}`,
    body,
    dismissible: true,
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'legal-done', onClick: () => m?.close() }],
    focus: () => body,
    focusNoScroll: true,
  })
  return m
}
