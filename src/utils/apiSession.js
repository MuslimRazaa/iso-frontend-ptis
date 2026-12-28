// Every request to our API carries the sign-in cookie: the API answers nobody
// who is not signed in (iso-server-backend-PTIS utils/apiAuth.js). Done once
// here, for fetch and for axios, so no page has to remember it.
//
// When the API says the sign-in is over, this tab goes back to Login and comes
// back to the same page afterwards.
import axios from 'axios'
import { API_BASE_URL } from '../config/api'
import { clearAuthKeys } from './sso'

const isOurs = (url) => {
  try {
    const u = new URL(String(url), window.location.href)
    return u.origin === new URL(API_BASE_URL).origin
  } catch { return false }
}

let leaving = false
function signedOut() {
  if (leaving || window.location.pathname === '/') return
  leaving = true
  clearAuthKeys()
  const back = window.location.pathname + window.location.search
  window.location.assign(`/?redirect=${encodeURIComponent(back)}`)
}

const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = input && typeof input === 'object' && 'url' in input ? input.url : input
  if (!isOurs(url)) return realFetch(input, init)
  const res = await realFetch(input, { ...(init || {}), credentials: 'include' })
  if (res.status === 401) {
    res.clone().json().then((b) => { if (b && b.authRequired) signedOut() }).catch(() => {})
  }
  return res
}

axios.interceptors.request.use((config) => {
  if (isOurs(axios.getUri(config))) config.withCredentials = true
  return config
})
axios.interceptors.response.use(undefined, (error) => {
  if (error.response?.status === 401 && error.response.data?.authRequired) signedOut()
  return Promise.reject(error)
})

// Checks the admin password on the server and signs this browser in as the admin.
// Returns '' when it is right, otherwise what to tell the person.
export async function adminLogin(password) {
  try {
    const res = await fetch(`${API_BASE_URL}/api/sso/admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    if (res.ok) return ''
    return (await res.json().catch(() => ({}))).error || 'Invalid admin password'
  } catch {
    return 'Network error. Please try again.'
  }
}
