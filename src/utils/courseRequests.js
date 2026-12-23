import { API_BASE_URL } from '../config/api'

// A course request is kept in this browser's localStorage (so the button flips the
// moment it is clicked) AND on the server. Only the server learns when an admin
// approves or rejects it, so the local copy must be checked against it — otherwise a
// rejected request stays "Request Pending" on the employee's side for good.
//
// Returns the requests still pending, and rewrites localStorage to match:
//  - dropped when the server's latest request for that course is rejected / approved,
//  - dropped when the course has been assigned (`assignedIds`),
//  - kept when the server has no record (e.g. the request could not be sent) or can't be reached.
export async function syncCourseRequests(email, assignedIds = new Set()) {
  const key = `courseRequests_${email}`
  let stored = []
  try { stored = JSON.parse(localStorage.getItem(key) || '[]') } catch { stored = [] }
  const before = stored.length

  try {
    const res = await fetch(`${API_BASE_URL}/api/course-requests?email=${encodeURIComponent(email)}`)
    if (res.ok) {
      const rows = await res.json()
      const mine = String(email).toLowerCase().trim()
      // Rows come newest first, so the first one seen per course is its latest request.
      const latest = new Map()
      for (const r of rows) {
        if (String(r.employee_email || '').toLowerCase().trim() !== mine) continue
        if (!latest.has(String(r.course_id))) latest.set(String(r.course_id), r.status)
      }
      stored = stored.filter((r) => {
        const status = latest.get(String(r.courseId))
        return !status || status === 'pending'
      })
    }
  } catch { /* offline: keep what is stored */ }

  stored = stored.filter((r) => !assignedIds.has(r.courseId))
  if (stored.length !== before) localStorage.setItem(key, JSON.stringify(stored))
  return stored
}
