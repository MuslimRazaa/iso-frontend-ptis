import { formatSignatureDate } from './signature'
import { formatDate } from '../../utils/dateFormat'

/**
 * A "Date & Time" value as people read it: "03-09-2026, 03:45 PM". The value is
 * stored as "YYYY-MM-DDTHH:mm" (or just the date when no time was picked), and
 * the same wording is used on the screen and in the PDF.
 */
export const formatDateTimeValue = (value) => {
  const v = String(value || '').trim()
  if (!v) return ''
  if (!v.includes('T')) {
    return formatDate(v) || v
  }
  return formatSignatureDate(v)
}

/** A "Time" value ("HH:mm", 24-hour) the way it is read: "2:05 PM". */
export const formatTimeValue = (value) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim())
  if (!m) return String(value || '').trim()
  const h = Number(m[1])
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`
}

/** Right now as a "Date & Time" value ("YYYY-MM-DDTHH:mm", local time). */
export const nowDateTimeValue = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

// True when a required field has no usable value yet — shared by FormFiller
// (requester fields) and FormDetail (approver fields filled at decision time).
export const isFieldEmpty = (field, value) => {
  if (field.type === 'checkbox-group' || field.type === 'employee-multi') return !Array.isArray(value) || value.length === 0
  if (field.type === 'checkbox') return false
  // The score is worked out from the ticked rows, never typed.
  if (field.type === 'score') return false
  // The running number is given by the server when the form is saved.
  if (field.type === 'autonumber') return false
  // A signature is stamped on submit / on decision, not typed, so it is never
  // the thing standing between someone and sending the form.
  if (field.type === 'signature') return false
  return value === undefined || value === null || value === ''
}

const ROW_NUMBER = /^Row\s+(\d+)\s*[\u2014\u2013-]/i

// Whether a value is something a person actually entered. A ticked box counts, an
// unticked one (or an empty choice list) does not.
export const hasContent = (value) => {
  if (Array.isArray(value)) return value.length > 0
  if (value && typeof value === 'object') return Boolean(String(value.name || '').trim())
  return value !== undefined && value !== null && value !== false && String(value).trim() !== ''
}

/**
 * The signature fields that should be stamped on submit / decision.
 *
 * A register template prints far more rows than a form usually needs, and each
 * row has its own signature cell. Stamping them all signs rows nobody filled in,
 * so a signature is held back when its whole row is empty. A row is the set of
 * fields named "Row N — …" that sit on one line of the page (same page, within a
 * few points vertically), so two tables that both number their rows from 1 do not
 * count as one row. A signature field that is not part of a numbered row is always
 * stamped, as before, and so is one whose row has anything filled in — or one a
 * person already typed a name into.
 */
const numberedRows = (fields) => {
  const rows = []
  for (const f of fields) {
    const m = ROW_NUMBER.exec(String(f.label || ''))
    if (!m) continue
    const page = f.pdfCoords?.page ?? 0
    const y = Number(f.pdfCoords?.y)
    const hit = rows.find(r => r.no === m[1] && r.page === page &&
      (!Number.isFinite(y) || !Number.isFinite(r.y) || Math.abs(r.y - y) <= 8))
    if (hit) hit.fields.push(f)
    else rows.push({ no: m[1], page, y, fields: [f] })
  }
  return rows
}

/**
 * The fields sharing a printed register row with `field` (itself included), or null when
 * it is not in a numbered row, or is the only field in it. Used to give a row's
 * "Date & Time" the moment the row is first filled in, instead of every row at once.
 */
export const rowOfField = (fields, field) => {
  const row = numberedRows(fields).find(r => r.fields.includes(field))
  return row && row.fields.length >= 2 ? row.fields : null
}

/**
 * Ids of the "Date & Time" and signature fields that only look filled because the form
 * stamped them on its own: in a numbered row where nothing else was entered. Forms saved
 * before rows were stamped one at a time carry them in every row, used or not, so the
 * completed PDF leaves them out (and dashes them) rather than show unused rows as signed.
 */
// The points of a rating: Excellent 5, Good 4, Satisfactory 3, Unsatisfactory 0. Compared on letters only,
// so "UN SATISFACTORY" and "Unsatisfactory" are the same answer.
const RATING_POINTS = { excellent: 5, good: 4, satisfactory: 3, unsatisfactory: 0 }
const ratingKey = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '')
const isRatingRow = (f) => (f.owner || 'requester') === 'requester' && f.type === 'radio'
  && String(f.options || '').split(',').some(o => ratingKey(o) in RATING_POINTS)

/**
 * Score % boxes: the total of the ticked rating rows as a percentage of the most they could earn (5 points a row).
 * It grows with each tick, so a form of 10 rows moves in steps of 2%. Blank until the first row is ticked.
 * Returns { fieldId: '90%' | '' } for every Score field. `values` is that page's values, by field id.
 */
export const scoreValues = (fields, values) => {
  const boxes = fields.filter(f => f.type === 'score')
  if (!boxes.length) return {}
  const rows = fields.filter(isRatingRow)
  const ticked = rows.filter(r => ratingKey(values[r.id]) in RATING_POINTS)
  const total = ticked.reduce((n, r) => n + RATING_POINTS[ratingKey(values[r.id])], 0)
  const out = {}
  for (const f of boxes) out[f.id] = rows.length && ticked.length ? `${Math.round((total / (rows.length * 5)) * 100)}%` : ''
  return out
}

/**
 * The S.No fields' values for one page: a row's number once anything has been entered on that row, blank
 * while it is empty. A row is the fields on the same printed line (see rowOfField), or failing that the
 * fields within a few points of the S.No box on the page. The number is the one in the field's own
 * "Row N — …" name, else its place from the top among the page's S.No boxes in the same column.
 * Returns { fieldId: '3' | '' } for every S.No field. `values` is that page's values, by field id.
 * `page` is the entry page (1 = first): a form given more pages carries on counting, table by table,
 * so a table of 21 rows on page 1 starts page 2 at 22.
 */
export const serialValues = (fields, values, page = 1) => {
  const serials = fields.filter(f => f.type === 'serial')
  if (!serials.length) return {}
  const midY = (c) => Number(c.y) + (Number(c.height) || 0) / 2
  const entered = (x) => !['serial', 'autonumber', 'datetime', 'signature', 'designation'].includes(x.type) && hasContent(values[x.id])
  const out = {}
  // Each table counts on its own: the S.No boxes of one column, from the top down, make a table, and a new
  // table starts where the numbering starts over (a second "Row 1") or the boxes are far apart. A form given
  // more pages carries each table on from where it ended on the page before (21 rows → page 2 starts at 22).
  const rowNo = (f) => { const m = ROW_NUMBER.exec(String(f.label || '')); return m ? Number(m[1]) : null }
  const tableOf = new Map()   // field -> { list, index }
  const placed = serials.filter(f => f.pdfCoords && Number.isFinite(Number(f.pdfCoords.y)))
  const columns = []
  for (const f of placed) {
    const col = columns.find(c => c.page === f.pdfCoords.page && Math.abs(c.x - Number(f.pdfCoords.x)) <= 10)
    if (col) col.list.push(f); else columns.push({ page: f.pdfCoords.page, x: Number(f.pdfCoords.x), list: [f] })
  }
  for (const col of columns) {
    col.list.sort((a, b) => Number(b.pdfCoords.y) - Number(a.pdfCoords.y))
    const gaps = col.list.slice(1).map((f, i) => Number(col.list[i].pdfCoords.y) - Number(f.pdfCoords.y)).filter(g => g > 0)
    const pitch = gaps.length ? Math.min(...gaps) : 0
    let table = []
    const close = () => { table.forEach((f, i) => tableOf.set(f, { list: table, index: i })); table = [] }
    col.list.forEach((f, i) => {
      const prev = col.list[i - 1]
      const restart = prev && (
        (rowNo(f) !== null && rowNo(prev) !== null && rowNo(f) <= rowNo(prev)) ||
        (pitch > 0 && Number(prev.pdfCoords.y) - Number(f.pdfCoords.y) > pitch * 2.5))
      if (restart) close()
      table.push(f)
    })
    close()
  }
  for (const f of serials) {
    const own = tableOf.get(f) || { list: serials, index: Math.max(0, serials.indexOf(f)) }
    const offset = Math.max(0, page - 1) * own.list.length
    let mates = rowOfField(fields, f)
    if (!mates) {
      const at = f.pdfCoords
      mates = at && Number.isFinite(Number(at.y))
        ? fields.filter(x => x.pdfCoords && x.pdfCoords.page === at.page && Number.isFinite(Number(x.pdfCoords.y)) && Math.abs(midY(x.pdfCoords) - midY(at)) <= 8)
        : []
    }
    if (!mates.some(entered)) { out[f.id] = ''; continue }
    const n = rowNo(f)
    out[f.id] = String((n !== null ? n : own.index + 1) + offset)
  }
  return out
}

export const selfStampedBlanks = (fields, values) => {
  const blank = new Set()
  for (const row of numberedRows(fields)) {
    if (row.fields.length < 2) continue
    const stamps = row.fields.filter(f => f.type === 'datetime' || f.type === 'signature')
    if (!stamps.length || row.fields.some(f => !stamps.includes(f) && hasContent(values[f.id]))) continue
    stamps.forEach(f => blank.add(f.id))
  }
  return blank
}

export const signaturesToStamp = (fields, values) => {
  const rows = numberedRows(fields)

  const stamp = new Set()
  for (const f of fields) {
    if (f.type !== 'signature') continue
    const row = rows.find(r => r.fields.includes(f))
    // Not in a numbered row, or alone in it: nothing to judge it by.
    if (!row || row.fields.length < 2) { stamp.add(f.id); continue }
    if (row.fields.some(x => hasContent(values[x.id]))) stamp.add(f.id)
  }
  return stamp
}
