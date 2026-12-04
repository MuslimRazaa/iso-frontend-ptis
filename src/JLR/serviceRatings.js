// QHSE's rating of the service the customer felt it got: ten points of the inspection service, each rated
// 5 (best) down to 0 on the Job Log entry itself, one column each — or NF (not filled) when the customer did not fill
// the form in. The same list as the server's utils/serviceRatings.js (which checks and stores them) — if one
// changes, change the other.
//
// NF is an answer (the entry is done with) that counts for nothing: it is left out of every average and
// percentage, never scored as 0.

export const MAX_RATING = 5
export const NF = 'NF'
export const RATING_CHOICES = ['5', '4', '3', '2', '1', '0', NF]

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

/**
 * The entry's ratings after `col` is set to `value`. NF is the whole form not being filled in, so it is all
 * ten or none: choosing NF on one point sets all ten to NF; taking a point off NF (to a number, or to blank)
 * lets the other nine NF go blank, so a half-NF form cannot be made.
 */
export function withRating(state, col, value) {
  const next = { ...state, [col]: value }
  if (value === NF) { for (const c of RATING_COLS) next[c] = NF; return next }
  if (state[col] === NF) { for (const c of RATING_COLS) if (c !== col && state[c] === NF) next[c] = '' }
  return next
}

const answered = (v) => v !== '' && v !== null && v !== undefined
const isNF = (v) => String(v).trim().toUpperCase() === NF
const isNumber = (v) => answered(v) && !isNF(v) && Number.isFinite(Number(v))

/**
 * The entry's Feedback %: its ratings' total as a share of 5 for each rated point (NF left out).
 * A number once all ten are answered; 'NF' when all ten are NF; null until all ten are answered.
 */
export function feedbackPercent(entry) {
  let total = 0
  let numbers = 0
  for (const col of RATING_COLS) {
    const v = entry && entry[col]
    if (!answered(v)) return null
    if (isNumber(v)) { total += Number(v); numbers += 1 }
  }
  return numbers ? Math.round((total / (numbers * MAX_RATING)) * 100) : NF
}

const GREY = { bg: '#f4f4f7', color: '#7a7a8c', border: '#e0e0e6' }

/** The colour a single rating reads in: 5–4 green, 3 amber, 2–0 red, NF grey. */
export const ratingTone = (v) => (isNF(v) ? GREY
  : Number(v) >= 4 ? { bg: '#eafaf1', color: '#1d814c', border: '#bfe8d0' }
    : Number(v) === 3 ? { bg: '#fff8e1', color: '#a87800', border: '#f4dd9d' }
      : { bg: '#fdecec', color: '#c62828', border: '#f5c2c2' })

/** The colour a percentage reads in: 80% and over green, 60% and over amber, below that red, NF grey. */
export const percentTone = (p) => (p === NF ? GREY : p >= 80 ? ratingTone(5) : p >= 60 ? ratingTone(3) : ratingTone(0))
