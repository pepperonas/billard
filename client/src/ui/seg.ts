/**
 * The box of a segmented control (menu and settings alike). `data-n` = the number of options lays it out in CSS
 * (2 and 3 in one row, 4 two by two, 5 as one wide option over four), and the glide is the gold marker that slides to
 * the checked option: positioned by CSS alone (`:has`), so a radio checked from code moves it as well.
 */
export function segBox(n: number): HTMLDivElement {
  const seg = document.createElement('div')
  seg.className = 'seg'
  seg.dataset.n = String(n)
  return seg
}

/** Adds the glide after the options (last, so `label:first-child` is still the first option). */
export function addGlide(seg: HTMLElement): void {
  const glide = document.createElement('span')
  glide.className = 'seg-glide'
  glide.setAttribute('aria-hidden', 'true')
  seg.append(glide)
}
