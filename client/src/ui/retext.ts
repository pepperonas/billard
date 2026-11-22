import { onLang } from '../i18n.ts'

/**
 * Texts that follow the language without rebuilding the element: `txt(el, () => t('…'))` writes the text now and
 * again after every language change, `attr(el, 'aria-label', …)` the same for an attribute. Open dialogs keep their
 * state (typed names, the chosen radio, the focus) because nothing is replaced. Entries of elements no longer in the
 * page are dropped on the next change.
 */
type Entry = { el: Element; apply: () => void }
let entries: Entry[] = []
onLang(() => {
  entries = entries.filter((e) => e.el.isConnected)
  for (const e of entries) e.apply()
})

export function txt<E extends Element>(el: E, text: () => string): E {
  const apply = () => {
    el.textContent = text()
  }
  apply()
  entries.push({ el, apply })
  return el
}

export function attr<E extends Element>(el: E, name: string, text: () => string): E {
  const apply = () => el.setAttribute(name, text())
  apply()
  entries.push({ el, apply })
  return el
}

/** Like `attr` for the `placeholder` / `title` properties (and anything settable as a property). */
export function prop<E extends Element, K extends keyof E>(el: E, name: K, text: () => E[K]): E {
  const apply = () => {
    el[name] = text()
  }
  apply()
  entries.push({ el, apply })
  return el
}
