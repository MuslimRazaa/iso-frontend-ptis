// QHSE's rating of the service the customer felt it got: ten points of the inspection service, each rated
// 5 (best) down to 0 on the Job Log entry itself, one column each. The same list as the server's
// utils/serviceRatings.js (which checks and stores them) — if one changes, change the other.

export const MAX_RATING = 5
export const RATING_CHOICES = ['5', '4', '3', '2', '1', '0']

// col: the entry's field (also the database column) · name: the column's heading · label: the point in full
export const RATING_ITEMS = [
  { col: 'rate_risk_assessment', name: 'Risk Assessment', label: 'Proper risk assessment and control before job' },
  { col: 'rate_ppe_safety_signs', name: 'PPE & Safety Signs', label: "Use of PPE's / safety signs" },
  { col: 'rate_punctuality', name: 'Punctuality', label: 'Punctuality on job' },
  { col: 'rate_communication', name: 'Communication', label: 'Communication reply / message delivery' },
  { col: 'rate_inspection_procedure', name: 'Inspection Procedure', label: 'Command of inspection procedure' },
  { col: 'rate_tools_equipment', name: 'Tools & Equipment', label: 'Tools and equipment conditions' },
  { col: 'rate_job_responsibility', name: 'Job Responsibility', label: 'Job responsibility' },
  { col: 'rate_training_awareness', name: 'Training & Awareness', label: 'Training and awareness of staff' },
  { col: 'rate_completion_timing', name: 'Completion Timing', label: 'Services completion timing' },
  { col: 'rate_reporting_services', name: 'Reporting Services', label: 'Reporting supported services' },
]
export const RATING_COLS = RATING_ITEMS.map(i => i.col)

const given = (v) => v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v))

/** The entry's Feedback %: its ten ratings' total as a share of 50; null until all ten are given. */
export function feedbackPercent(entry) {
  let total = 0
  for (const col of RATING_COLS) {
    if (!given(entry && entry[col])) return null
    total += Number(entry[col])
  }
  return Math.round((total / (RATING_COLS.length * MAX_RATING)) * 100)
}

/** The colour a single rating reads in: 5–4 green, 3 amber, 2–0 red. */
export const ratingTone = (v) => (Number(v) >= 4 ? { bg: '#eafaf1', color: '#1d814c', border: '#bfe8d0' }
  : Number(v) === 3 ? { bg: '#fff8e1', color: '#a87800', border: '#f4dd9d' }
    : { bg: '#fdecec', color: '#c62828', border: '#f5c2c2' })

/** The colour a percentage reads in: 80% and over green, 60% and over amber, below that red. */
export const percentTone = (p) => (p >= 80 ? ratingTone(5) : p >= 60 ? ratingTone(3) : ratingTone(0))
