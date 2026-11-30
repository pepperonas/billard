import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEGAL_PAGES, legalContent, legalDocOf } from '../../client/src/ui/legal.ts'
import { LEGAL_LINKS } from '../../client/src/ui/menu.ts'
import { ABOUT_CHIPS } from '../../client/src/ui/about.ts'

const ROOT = join(__dirname, '../..')
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')
const PRIVACY = read('client/public/datenschutz.html')
const IMPRINT = read('client/public/impressum.html')

describe('legalContent (the dialog shows the page’s <main>)', () => {
  const page = (main: string) => `<!doctype html><html><head><title>x</title></head><body><header>outside</header><main class="m">${main}</main><footer>after</footer></body></html>`

  it('takes the <h1> as the title, the rest of <main> as the body, nothing outside <main>', () => {
    const c = legalContent(page('<h1>Impressum <em>&amp;</em> mehr</h1><p>Text</p>'))
    expect(c.title).toBe('Impressum & mehr')
    expect(c.body).toBe('<p>Text</p>')
    expect(c.body).not.toContain('outside')
    expect(c.body).not.toContain('after')
  })

  it('removes every page-only element (the way back) and keeps the rest', () => {
    const c = legalContent(page('<a class="back page-only" href="./">← Zurück</a><h1>T</h1><p>keep</p><p class="dim page-only"><a href="./">Zurück</a> · <a href="./x.html">x</a></p><p class="dim">also</p>'))
    expect(c.body).toBe('<p>keep</p><p class="dim">also</p>')
  })

  it('moves the headings one level down (the dialog’s own title is the <h2>)', () => {
    const c = legalContent(page('<h1>T</h1><h2 id="a">One</h2><section><h2>Two</h2><h3>Three</h3></section>'))
    expect(c.body).toBe('<h3 id="a">One</h3><section><h3>Two</h3><h4>Three</h4></section>')
  })

  it('throws on a page without <main> or <h1>', () => {
    expect(() => legalContent('<body><h1>T</h1></body>')).toThrow(/main/)
    expect(() => legalContent(page('<p>no title</p>'))).toThrow(/h1/)
  })

  it('the real privacy page: its title and sections, no way back, the imprint linked on this site', () => {
    const c = legalContent(PRIVACY)
    expect(c.title).toBe('Datenschutzerklärung für Billard')
    expect(c.body).toContain('<h3>1. Verantwortlicher</h3>')
    expect(c.body).toContain('Berliner Beauftragte für Datenschutz')
    expect(c.body).not.toMatch(/Zurück zum Spiel|<h1|<h2|page-only/)
    expect(c.body).toContain('<a href="./impressum.html">Impressum</a>')
    expect(PRIVACY).not.toContain('celox.io/impressum')
  })

  it('the real imprint: the celox.io imprint complete, the one line under the heading', () => {
    const c = legalContent(IMPRINT)
    expect(c.title).toBe('Impressum')
    expect(c.body).toMatch(/^<p class="dim">Dieses Spiel ist ein Angebot von celox\.io\.<\/p>/)
    for (const h of ['Angaben gemäß § 5 DDG', 'Kontakt', 'Berufsbezeichnung', 'Steuernummer', 'Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV', 'Verbraucherstreitbeilegung (§ 36 VSBG)', 'Haftung für Inhalte', 'Haftung für Links', 'Urheberrecht']) {
      expect(c.body, h).toContain(`<h3>${h}</h3>`)
    }
    for (const s of ['Martin Pfeffer', 'celox.io — IT-Dienstleistungen', 'Flughafenstraße 24', '12053 Berlin', 'mailto:martin.pfeffer@celox.io', 'tel:+4915159082465', '16/470/02351', 'Finanzamt Berlin Neukölln', '§ 18 EStG']) {
      expect(c.body, s).toContain(s)
    }
    expect(c.body).not.toMatch(/Zurück zum Spiel|page-only/)
  })
})

describe('the two standalone pages look the same', () => {
  const head = (html: string) => [...html.matchAll(/<(?:link|meta)\b[^>]*>/g)].map((m) => m[0].replace(/(content|href)="[^"]*(datenschutz|impressum|Datenschutz|Impressum)[^"]*"/, '$1="…"'))
  it('the same head (legal.css, favicons, theme colour, viewport) and a way back to the start menu', () => {
    expect(head(IMPRINT)).toEqual(head(PRIVACY))
    for (const html of [PRIVACY, IMPRINT]) {
      expect(html).toContain('<link rel="stylesheet" href="./legal.css" />')
      expect(html).toContain('<link rel="icon" href="./favicon.svg" type="image/svg+xml" />')
      expect(html).toMatch(/<a class="back page-only" href="\.\/">← Zurück zum Spiel<\/a>/)
      expect(html).toContain('<html lang="de">')
    }
    expect(IMPRINT).toContain('<link rel="canonical" href="https://billard.celox.io/impressum.html" />')
  })
})

describe('legal links', () => {
  it('legalDocOf knows both pages in every spelling, nothing else', () => {
    for (const h of ['./datenschutz.html', 'datenschutz.html', '/datenschutz.html']) expect(legalDocOf(h)).toBe('privacy')
    for (const h of ['./impressum.html', 'impressum.html', '/impressum.html']) expect(legalDocOf(h)).toBe('imprint')
    for (const h of [null, './', 'https://celox.io/impressum', './impressum.html#x', 'mailto:a@b.c', './agb.html']) expect(legalDocOf(h)).toBeNull()
  })

  it('the start menu footer and the about chips link both pages of this site, which the dialogs open', () => {
    expect(LEGAL_PAGES).toEqual({ privacy: './datenschutz.html', imprint: './impressum.html' })
    expect(LEGAL_LINKS.map((l) => [l.id, l.key, l.href])).toEqual([['menu-privacy', 'menu.privacy', './datenschutz.html'], ['menu-imprint', 'menu.imprint', './impressum.html']])
    const chips = ABOUT_CHIPS.filter((c) => legalDocOf(c.href)).map((c) => [c.id, legalDocOf(c.href), c.external])
    expect(chips).toEqual([['about-privacy', 'privacy', false], ['about-imprint', 'imprint', false]])
  })
})
