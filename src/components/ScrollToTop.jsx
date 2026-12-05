import { useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

// Opening a page — from a sidebar link, a card, a button — starts it at the top, as a new page does. A single-page
// app keeps the scroll position of the page it was on unless told otherwise, so every page opened part-way down.
//
// Left alone: the browser's Back / Forward (the browser puts you back where you were), and a change of the query
// string or hash on the same page (a filter or a link inside the page — it is still the same page).
export default function ScrollToTop() {
  const { pathname } = useLocation()
  const type = useNavigationType()
  useLayoutEffect(() => {
    if (type === 'POP') return
    window.scrollTo(0, 0)
    // A page laid out inside its own scrolling box (a few are) starts at the top of that box too.
    document.querySelectorAll('[data-scroll-root]').forEach(el => { el.scrollTop = 0 })
  }, [pathname, type])
  return null
}
