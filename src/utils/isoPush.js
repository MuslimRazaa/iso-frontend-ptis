import { API_BASE_URL } from '../config/api'

// Desktop (Windows / macOS) pop-up notifications for ISO Forms, through the
// browser's own Web Push. public/iso-push-sw.js shows them; the backend side is
// services/webPush.js. Only ISO Forms notices are pushed for now.

export const pushSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export const pushPermission = () => (pushSupported() ? Notification.permission : 'unsupported')

const keyBytes = (b64url) => {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

// The worker is told where the API lives, since it is served from the site, not the API.
const workerUrl = () => `/iso-push-sw.js?api=${encodeURIComponent(API_BASE_URL)}`

const activeWorker = (registration) => new Promise((resolve) => {
  if (registration.active) return resolve()
  const worker = registration.installing || registration.waiting
  if (!worker) return resolve()
  const done = () => { if (worker.state === 'activated' || worker.state === 'redundant') resolve() }
  worker.addEventListener('statechange', done)
  setTimeout(resolve, 10000)
})

/**
 * Subscribe this browser for `email`'s ISO notices. Asks for permission only when
 * `ask` is true (call it from a click); otherwise works only if already allowed.
 * Returns the resulting permission ('granted', 'denied', 'default' or 'unsupported').
 */
export async function enableIsoPush(email, { ask = false } = {}) {
  if (!pushSupported() || !email) return pushPermission()
  let permission = Notification.permission
  if (permission === 'default' && ask) permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission

  try {
    // Its own scope, so it never controls (or caches) the app's pages — it only
    // receives pushes. That also means serviceWorker.ready never resolves for it,
    // so wait for it to become active by hand: subscribing needs an active worker.
    const registration = await navigator.serviceWorker.register(workerUrl(), { scope: '/iso-push/' })
    await activeWorker(registration)
    const res = await fetch(`${API_BASE_URL}/api/push/public-key`)
    if (!res.ok) throw new Error('no public key')
    const { key } = await res.json()

    let sub = await registration.pushManager.getSubscription()
    // A subscription made with a different server key cannot be used — replace it.
    if (sub && sub.options?.applicationServerKey) {
      const current = new Uint8Array(sub.options.applicationServerKey)
      const wanted = keyBytes(key)
      if (current.length !== wanted.length || current.some((b, i) => b !== wanted[i])) {
        await sub.unsubscribe().catch(() => {})
        sub = null
      }
    }
    if (!sub) {
      sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) })
    }
    await fetch(`${API_BASE_URL}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, endpoint: sub.endpoint }),
    })
  } catch (err) {
    console.warn('Desktop notifications could not be turned on:', err.message)
  }
  return permission
}

/** Stop pop-ups on this browser (e.g. on logout, so the next person does not get them). */
export async function disableIsoPush() {
  if (!pushSupported()) return
  try {
    const registration = await navigator.serviceWorker.getRegistration('/iso-push/')
    const sub = await registration?.pushManager.getSubscription()
    if (!sub) return
    await fetch(`${API_BASE_URL}/api/push/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {})
    await sub.unsubscribe().catch(() => {})
  } catch { /* nothing to undo */ }
}
