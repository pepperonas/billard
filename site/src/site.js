// The break film: plays only while it is in sight, never with reduced motion, and gets one plain button instead of the
// browser's controls. Without this script the film stays a poster with the browser's own controls.
for (const v of document.querySelectorAll('.film-video')) {
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  let wanted = !still.matches
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'film-button'
  const label = () => {
    b.setAttribute('aria-label', v.paused ? v.dataset.resume : v.dataset.pause)
    b.classList.toggle('paused', v.paused)
  }
  v.controls = false
  v.after(b)
  label()
  v.addEventListener('play', label)
  v.addEventListener('pause', label)
  b.addEventListener('click', () => {
    wanted = v.paused
    if (wanted) v.play().catch(() => {})
    else v.pause()
  })
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && wanted) v.play().catch(() => {})
    else if (!e.isIntersecting) v.pause()
  }, { threshold: 0.35 }).observe(v)
}
