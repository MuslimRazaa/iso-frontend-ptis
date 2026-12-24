/* ================================================================
   The "in progress" screen, the same as Premier ERP's.

   Anything that changes data (POST / PUT / PATCH / DELETE to our API,
   through fetch or axios) covers the page until it is finished: it is up
   the moment Save is pressed, says what is going on ("Saving…",
   "Deleting…", "Uploading…"), and takes the clicks and keys meanwhile, so
   nothing is pressed twice. The button that was pressed shows a small
   spinner too. A new Save button anywhere has all this without being told.

   Only work somebody asked for: a request that starts within 2 s of a
   click, a key or a form being sent (or while the screen is already up).
   Work the page does by itself - course progress every few seconds,
   notifications, push, the shared sign-in - never shows it.

   For one request:
     fetch(url, { method: 'POST', busy: 'Checking the file…' })  own text
     fetch(url, { method: 'POST', quiet: true })                 never shown
   For work that is not a request (drawing a PDF): busyRun('Preparing…', fn)

   Steps that follow each other closely read as one: it stays up for a
   moment after each, and never for less than 0.4 s (no flash). After 15 s
   it offers a way out, so a dead connection does not lock the page.
   ================================================================ */
import { API_BASE_URL } from '../config/api'
import '../assets/loaders.css'

const GESTURE_MS = 2000
const LONG_MS = 15000
// Background traffic, never covered
const QUIET = [
  /^\/api\/notifications(\/|\?|$)/,
  /^\/api\/push\//,
  /^\/api\/sso\//,
  /^\/api\/users\/fcm-token/,
  /^\/api\/employees\/login/,
]

let n = 0, at = 0, offT = null, longT = null, hidden = false, el = null
let gestureAt = 0, gestureEl = null
const busyBtns = []

function overlay() {
  if (el) return el
  el = document.createElement('div')
  el.id = 'iso-pagebusy'
  el.setAttribute('role', 'status')
  el.setAttribute('aria-live', 'polite')
  el.innerHTML = '<div class="pb-box"><div class="pb-ring"></div><b class="pb-text">Saving…</b><small>Please wait</small>' +
    '<div class="pb-long">This is taking longer than usual. It is still in progress, so there is no need to press again.<br>' +
    '<button type="button" class="pb-btn">Hide and keep working</button></div></div>'
  el.querySelector('.pb-btn').addEventListener('click', busyDismiss)
  document.body.appendChild(el)
  return el
}

const isUp = () => !!el && el.classList.contains('on')
export const isBusyBlocking = () => isUp() && !el.classList.contains('done')

function markButton() {
  const b = gestureEl
  if (!b || !b.isConnected || Date.now() - gestureAt > GESTURE_MS || busyBtns.includes(b) || b.closest('#iso-pagebusy')) return
  b.classList.add('iso-btn-busy')
  b.setAttribute('aria-busy', 'true')
  if (b.tagName === 'BUTTON') {
    const s = document.createElement('span')
    s.className = 'iso-btn-spin'
    s.setAttribute('aria-hidden', 'true')
    b.appendChild(s)
    // A button with a "Saving…" of its own turns itself off: no second spinner on it
    requestAnimationFrame(() => setTimeout(() => { if (b.disabled) s.remove() }, 0))
  }
  busyBtns.push(b)
}
function unmarkButtons() {
  while (busyBtns.length) {
    const b = busyBtns.pop()
    b.classList.remove('iso-btn-busy')
    b.removeAttribute('aria-busy')
    b.querySelectorAll(':scope > .iso-btn-spin').forEach(s => s.remove())
  }
}

export function busyShow(text) {
  if (!n) markButton()
  n++
  clearTimeout(offT)
  if (hidden) return
  const o = overlay()
  if (!isBusyBlocking()) {
    at = Date.now()
    o.querySelector('.pb-text').textContent = text || 'Please wait…'
    clearTimeout(longT)
    longT = setTimeout(() => o.classList.add('long'), LONG_MS)
  }
  o.classList.remove('done')
  o.classList.add('on')
}

export function busyHide() {
  n = Math.max(0, n - 1)
  if (n) return
  clearTimeout(offT)
  offT = setTimeout(() => { // nothing followed: the page is free again
    hidden = false
    clearTimeout(longT)
    unmarkButtons()
    if (!el) return
    el.classList.add('done')
    offT = setTimeout(() => el.classList.remove('on', 'done', 'long'), Math.max(0, 400 - (Date.now() - at)))
  }, 120)
}

export function busyDismiss() {
  hidden = true
  if (el) el.classList.remove('on', 'done', 'long')
}

/* The screen stays up until p settles; p is handed back as it is. */
export function busyHold(text, p) {
  busyShow(text)
  Promise.resolve(p).then(busyHide, busyHide)
  return p
}

/* Runs fn under the screen. It is painted first, so it shows even when fn
   keeps the browser busy (drawing a PDF). */
export function busyRun(text, fn) {
  return busyHold(text, new Promise(r => {
    let d = 0
    const go = () => { if (!d) { d = 1; r() } }
    requestAnimationFrame(() => setTimeout(go, 0))
    setTimeout(go, 120)
  }).then(fn))
}

/* What the screen says for a request, or '' when it stays away. */
function textFor(method, url, opts) {
  const m = String(method || 'GET').toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return ''
  if (opts.quiet || opts.keepalive) return ''
  if (window.location.pathname === '/') return '' // the sign-in page has its own
  const href = new URL(String(url), window.location.href).href
  if (!href.startsWith(API_BASE_URL)) return ''
  const path = href.slice(API_BASE_URL.length)
  if (QUIET.some(r => r.test(path))) return ''
  if (m === 'PUT' && /^\/api\/course-progress/.test(path)) return '' // saved every few seconds while a course is open
  if (!(Date.now() - gestureAt < GESTURE_MS || isUp())) return ''
  if (opts.busy) return opts.busy
  if (m === 'DELETE') return 'Deleting…'
  return typeof FormData !== 'undefined' && opts.body instanceof FormData ? 'Uploading…' : 'Saving…'
}

function install() {
  if (typeof window === 'undefined' || window.__isoPageBusy) return
  window.__isoPageBusy = true

  // What was pressed last, and when
  const ACT = 'button,[role="button"],input[type="submit"],input[type="button"]'
  const pressed = (e) => { gestureAt = Date.now(); gestureEl = (e.target && e.target.closest && e.target.closest(ACT)) || null }
  document.addEventListener('click', pressed, true)
  document.addEventListener('submit', (e) => {
    gestureAt = Date.now()
    gestureEl = e.submitter || (e.target.querySelector && e.target.querySelector('[type="submit"]')) || gestureEl
  }, true)
  document.addEventListener('change', () => { gestureAt = Date.now() }, true) // a file picked, a status chosen
  document.addEventListener('drop', () => { gestureAt = Date.now(); gestureEl = null }, true)
  document.addEventListener('keydown', (e) => {
    if (isBusyBlocking() && !(e.target && e.target.closest && e.target.closest('#iso-pagebusy'))) {
      e.preventDefault(); e.stopPropagation(); return
    }
    if (e.key === 'Enter' || e.key === ' ') pressed(e)
  }, true)

  // fetch
  const realFetch = window.fetch.bind(window)
  window.fetch = function (input, init) {
    let t = ''
    try {
      const o = init || {}
      const method = o.method || (input && typeof input === 'object' && input.method) || 'GET'
      const url = input && typeof input === 'object' && 'url' in input ? input.url : input
      t = textFor(method, url, o)
    } catch { t = '' }
    if (!t) return realFetch(input, init)
    busyShow(t)
    const p = realFetch(input, init)
    p.then(busyHide, busyHide)
    return p
  }

  // XMLHttpRequest (axios)
  const XP = window.XMLHttpRequest && window.XMLHttpRequest.prototype
  if (XP) {
    const open = XP.open, send = XP.send
    XP.open = function (method, url, ...rest) { this.__isoReq = [method, url]; return open.call(this, method, url, ...rest) }
    XP.send = function (body) {
      let t = ''
      try { if (this.__isoReq) t = textFor(this.__isoReq[0], this.__isoReq[1], { body }) } catch { t = '' }
      if (!t) return send.call(this, body)
      busyShow(t)
      let ended = false
      const end = () => { if (!ended) { ended = true; busyHide() } }
      this.addEventListener('loadend', end)
      try { return send.call(this, body) } catch (e) { end(); throw e }
    }
  }
}

install()
