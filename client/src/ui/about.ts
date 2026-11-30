import changelogMd from '../../../CHANGELOG.md?raw'
import { t, tf, type Key } from '../i18n.ts'
import { BUILD } from '../net/version.ts'
import { parseChangelog, type Release } from './changelog.ts'
import { openModal, type Modal } from './dialogs.ts'
import { bindLegalLinks, LEGAL_PAGES } from './legal.ts'
import { txt } from './retext.ts'

/** The app's semver (package.json via the Vite `define`); "dev" when run from source. */
export const VERSION: string = typeof __VERSION__ === 'string' ? __VERSION__ : 'dev'

/** Everything the About dialog links to, in one place (pinned by tests/client/about.test.ts). */
export const ABOUT = {
  author: 'Martin Pfeffer',
  website: 'https://celox.io',
  websiteLabel: 'celox.io',
  source: 'https://github.com/pepperonas/billard',
  privacy: LEGAL_PAGES.privacy,
  imprint: LEGAL_PAGES.imprint,
  donate: 'https://www.paypal.com/donate/?business=martin.pfeffer@celox.io&currency_code=EUR&item_name=Billard',
  license: 'https://github.com/pepperonas/billard/blob/main/LICENSE',
  three: 'https://threejs.org',
  ws: 'https://github.com/websockets/ws',
  polyhaven: 'https://polyhaven.com',
} as const

/** The four link chips: source, changelog (opens the in-app changelog), privacy and imprint (open as dialogs, legal.ts). */
export const ABOUT_CHIPS: readonly { id: string; key: Key; href: string | null; external: boolean }[] = [
  { id: 'about-source', key: 'about.source', href: ABOUT.source, external: true },
  { id: 'about-changelog', key: 'about.changelog', href: null, external: false },
  { id: 'about-privacy', key: 'menu.privacy', href: ABOUT.privacy, external: false },
  { id: 'about-imprint', key: 'menu.imprint', href: ABOUT.imprint, external: false },
]

/** CHANGELOG.md, parsed once at load (it is part of the bundle). */
export const RELEASES: Release[] = parseChangelog(changelogMd)

function link(href: string, text: () => string, external: boolean, cls = ''): HTMLAnchorElement {
  const a = txt(document.createElement('a'), text)
  a.href = href
  if (cls) a.className = cls
  if (external) {
    a.target = '_blank'
    a.rel = 'noopener'
  }
  return a
}

/** Text with `{name}` slots replaced by elements (a link inside a sentence). */
function sentence(text: string, slots: Record<string, HTMLElement>): DocumentFragment {
  const f = document.createDocumentFragment()
  for (const part of text.split(/(\{\w+\})/)) {
    const m = /^\{(\w+)\}$/.exec(part)
    f.append(m && slots[m[1]!] ? slots[m[1]!]! : document.createTextNode(part))
  }
  return f
}

/** „Über die App“: icon, name, version + build, author, tagline, link chips, licences and the donation. */
export function aboutDialog(o: { version?: string; build?: string } = {}): Modal {
  const version = o.version ?? VERSION
  const build = o.build ?? BUILD
  const body = document.createElement('div')
  body.className = 'about'
  const head = document.createElement('div')
  head.className = 'about-head'
  const icon = document.createElement('img')
  icon.src = './favicon.svg'
  icon.alt = ''
  icon.width = 64
  icon.height = 64
  icon.className = 'about-icon'
  const ver = document.createElement('p')
  ver.className = 'about-version'
  ver.id = 'about-version'
  txt(ver, () => tf('about.version', { version, build }))
  const by = document.createElement('p')
  by.className = 'about-by'
  // (the language cannot change while this dialog is open: built once, links inside the sentences)
  by.append(sentence(tf('about.madeBy', { name: ABOUT.author }), { site: link(ABOUT.website, () => ABOUT.websiteLabel, true) }))
  head.append(icon, ver, by)
  const tag = txt(document.createElement('p'), () => t('about.tagline'))
  tag.className = 'about-tagline'
  const chips = document.createElement('nav')
  chips.className = 'about-chips'
  for (const c of ABOUT_CHIPS) {
    if (c.href) {
      const a = link(c.href, () => t(c.key), c.external, 'chip')
      a.id = c.id
      chips.append(a)
    } else {
      const b = txt(document.createElement('button'), () => t(c.key))
      b.type = 'button'
      b.className = 'chip'
      b.id = c.id
      b.addEventListener('click', () => void changelogDialog())
      chips.append(b)
    }
  }
  const lic = document.createElement('p')
  lic.className = 'about-license'
  lic.append(
    sentence(t('about.license'), {
      mit: link(ABOUT.license, () => t('about.mit'), true),
      polyhaven: link(ABOUT.polyhaven, () => 'Poly Haven', true),
      three: link(ABOUT.three, () => 'three.js', true),
      ws: link(ABOUT.ws, () => 'ws', true),
    }),
  )
  const donate = link(ABOUT.donate, () => t('about.donate'), true, 'btn donate')
  donate.id = 'about-donate'
  const hint = txt(document.createElement('p'), () => t('about.donateHint'))
  hint.className = 'about-donate-hint'
  body.append(head, tag, chips, lic, hint, donate)
  bindLegalLinks(chips)
  let m: Modal | null = null
  m = openModal({
    title: () => t('about.title'),
    className: 'menu about-dialog',
    body,
    dismissible: true,
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'about-done', onClick: () => m?.close() }],
    focus: () => document.getElementById('about-source'),
  })
  return m
}

/** The changelog in English (it is a changelog, whatever the UI language), newest release first. */
export function changelogDialog(releases: Release[] = RELEASES): Modal {
  const body = document.createElement('div')
  body.className = 'changelog'
  body.lang = 'en'
  // Focus the text, not „Done“: the button sits sticky at the end of the scrolling panel,
  // and focusing it scrolled the panel to somewhere in the middle of the list.
  body.tabIndex = 0
  for (const r of releases) {
    const sec = document.createElement('section')
    sec.className = 'release'
    sec.dataset.version = r.version
    const h = document.createElement('h3')
    h.textContent = r.version
    if (r.date) {
      const d = document.createElement('span')
      d.className = 'release-date'
      d.textContent = r.date
      h.append(' ', d)
    }
    sec.append(h)
    for (const s of r.sections) {
      if (s.title) {
        const st = document.createElement('h4')
        st.textContent = s.title
        sec.append(st)
      }
      const ul = document.createElement('ul')
      for (const i of s.items) {
        const li = document.createElement('li')
        li.textContent = i
        ul.append(li)
      }
      sec.append(ul)
    }
    body.append(sec)
  }
  let m: Modal | null = null
  m = openModal({
    title: () => 'Changelog',
    className: 'menu changelog-dialog',
    body,
    dismissible: true,
    buttons: [{ label: () => t('settings.done'), primary: true, id: 'changelog-done', onClick: () => m?.close() }],
    focus: () => body,
    focusNoScroll: true,
  })
  return m
}
