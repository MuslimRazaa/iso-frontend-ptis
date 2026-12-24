import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { X, Download, Pencil, Plus, Trash2, Save, Upload } from 'lucide-react'
import ptisLogo from '/ptisLogo.png'
import { busyRun } from '../../utils/pageBusy'

// The CV of one employee, laid out as the company's CV (Format B with Training Hours): A4 pages with a grey column on
// the left (photo, contact, personal details) and the CV on the right — Education, Training & Certifications, Field
// Experience and Training Hours, one after the other, on as many pages as they take (a CV that fits on one page has no
// page 2). A section that does not fit in the room left on a page goes to the next page whole; of Training Hours only
// the part that does not fit (such as the field training table) goes, and the rest of it stays (see paginate).
// Operation, Calibration and QHSE CVs show every section; other departments' CVs leave
// out the empty sections of the CV column (see showsAllSections). The photo, contact and personal details are always
// shown.
//
// It opens to read; "Edit" turns every value into a box in its place: what came from the records can be corrected or
// filled in, every list takes extra rows, Personal Details takes extra fields, and whole extra sections can be added.
// Linked so far: the name, designation, location, photo (the ERP's employee files), contact and personal details,
// Training & Certifications (the tests passed and the Courses of the ERP's Training & Competence, each as "Passed" with
// the certificate no.), field experience and field training hours (the Job
// Log), course training hours (the LMS courses and the Training & Competence courses with their credit hours, each with
// its start and end date) and Education (the Qualifications of Training & Competence). A saved edit is kept on the
// server (the page does the saving: onSave).

const BRAND = '#d32f2f'
const ORANGE = '#f2a31b'
const INK = '#1f1f24'
const GREY = '#6f6f78'
const LIGHT = '#9a9aa3'
const RULE = '#e4e4e8'
const SIDE_BG = '#f0f0f0'
const EMPTY = '#c4c4cc'
const COMPANY = 'Premier Tubular Inspection Services'
const PAGE_W = 794            // A4 at 96 dpi
const PAGE_H = 1123
const SIDE_W = 250
const VIEWER_PAD = 14         // grey space round the pages in the modal
const MAIN_W = PAGE_W - SIDE_W - 48 - 44   // the CV column: the page less the grey column and the main column's side padding
// The room on a page for its content: the page less the main column's top and bottom padding and the footer.
const PAGE_ROOM = PAGE_H - (34 + 26) - 48 - 6
// Training Hours: with more courses than this, the course table takes the whole width (one line a course).
const WIDE_AFTER = 4
const MAX_ZOOM = 1.15        // the most the pages are zoomed on screen (the modal is made just wide enough for it)
// The site's own font (src/assets/style.css), so the CV and its PDF read like the rest of the system.
const FONT = '"montserrat", "montserrat-fallback", sans-serif'

const CONTACT = [['phone', 'Phone'], ['email', 'Email'], ['address', 'Address']]
const PERSONAL = [
  ['fatherName', "Father's Name"], ['dob', 'Date of Birth'], ['gender', 'Gender'], ['nationality', 'Nationality'],
  ['maritalStatus', 'Marital Status'], ['cnic', 'CNIC No.'], ['licence', 'Driving Licence'],
]
// The lists of the CV: a new row's boxes, and what an empty list says it will be filled from.
const LISTS = {
  education:      { blank: { degree: '', year: '', institute: '', grade: '', start: '', end: '' }, from: 'Qualifications from Training & Competence' },
  certifications: { blank: { course: '', status: '', certificate: '' }, from:'Tests passed in Testing & Certification, and courses from Training & Competence' },
  jobs:           { blank: { type: '', count: '' }, from: 'Jobs from the Job Log, counted by type' },
  courseHours:    { blank: { course: '', hours: '', start: '', end: '' }, from: 'Hours of each LMS course and credit hours of each Training & Competence course' },
  fieldHours:     { blank: { type: '', hours: '' }, from: 'Field hours from the Job Log, by job type' },
}

const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : 0 }
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const sum = (rows, k) => rows.reduce((s, r) => s + num(r[k]), 0)
const copy = (v) => JSON.parse(JSON.stringify(v))
const today = () => {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en-GB', { month: 'short' })}-${d.getFullYear()}`
}
// A record's YYYY-MM-DD as the CV writes dates ("10-Dec-2026"); anything else as it is.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const cvDate = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''))
  return m ? `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}` : String(s || '').trim()
}
// A row's start and end dates as one line: "10-Dec-2026 – 20-Dec-2026", or whichever of them there is.
const period = (r) => [String(r.start || '').trim(), String(r.end || '').trim()].filter(Boolean).join(' – ')
// The CVs of Operation, Calibration and Quality, Health & Safety Environment (QHSE) show every section, an empty one
// with its heading (and, on screen, what it will be filled from). Every other department's CV leaves out a section
// that has nothing in it. Matched loosely: "Operation" / "Operations", "QHSE" / "HSE" / "Quality Health & Safety …".
export const showsAllSections = (department) => {
  const raw = String(department || '')
  const s = raw.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '')
  return s.startsWith('operation') || s.includes('calibration') || /\bq?hse\b/i.test(raw) ||
    (s.includes('quality') && s.includes('health') && s.includes('safety'))
}
// "Passed", "Passed (92%)" are passes; anything else (In Progress, Failed, …) is shown in red.
const passed = (s) => /^\s*pass/i.test(String(s || ''))
// The CV says only "Passed", not the percentage — also on a CV saved when it still said "Passed (92%)".
const noPercent = (s) => String(s || '').replace(/\s*\(\s*[\d.]+\s*%\s*\)/g, '')

// The photo cut to the frame's shape (filling it, from the top centre) at up to `width` px across, as a JPEG data URL.
// Drawn from the original, so it is as sharp as the file is. '' if the picture cannot be read.
async function croppedPhoto(src, ratio, width) {
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    let sw = img.naturalWidth, sh = img.naturalHeight
    if (sw / sh > ratio) sw = sh * ratio; else sh = sw / ratio
    const sx = (img.naturalWidth - sw) / 2
    const outW = Math.max(1, Math.min(Math.round(sw), width))
    const outH = Math.max(1, Math.round(outW / ratio))
    const c = document.createElement('canvas')
    c.width = outW; c.height = outH
    const g = c.getContext('2d')
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, outW, outH)
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, sx, 0, sw, sh, 0, 0, outW, outH)
    return c.toDataURL('image/jpeg', 0.88)
  } catch {
    return ''
  }
}

/** The CV of an employee: what the records give (the employee list, and `profile` — contact, personal details,
 *  training & certifications and field experience from GET /api/cv-generator/employees/:id/cv), with what was changed
 *  and saved over it. Only the changes are kept (see overridesOf), so whatever was not changed follows the records. */
export function cvOf(employee, saved, profile) {
  if (saved) return saved
  const e = employee || {}
  const p = profile || {}
  const fromRecords = recordsCv(e, p)
  const sv = p.saved && p.saved.data ? p.saved : null
  if (!sv) return fromRecords
  const cv = sv.data.v === 2 ? applyOverrides(fromRecords, sv.data) : legacySnapshot(fromRecords, sv.data)
  // The photo: the one uploaded, none if it was taken off, otherwise the records' own.
  cv.photo = sv.photoRemoved ? '' : (sv.photo || fromRecords.photo)
  return cv
}

// A CV saved before only the changes were kept is a whole CV: shown as it was saved.
function legacySnapshot(rec, d) {
  return {
    ...rec, ...d,
    header: { ...rec.header, ...(d.header || {}) },
    contact: { ...rec.contact, ...(d.contact || {}) },
    personal: { ...rec.personal, ...(d.personal || {}) },
  }
}

// What is saved with a CV is only what was changed from the records ("overrides"), so a record that comes later (a new
// test result, job, course) shows up on its own. Single values: the ones that differ from the records. Lists that come
// from the records: a row is known by its first box (the course, the job type, …); a row that was changed or added by
// hand is kept ("pinned") and a row that was taken off stays off ("removed"); every other row is the records'.
const GROUPS = ['header', 'contact', 'personal']
const FROM_RECORDS = { education: 'degree', certifications: 'course', jobs: 'type', courseHours: 'course', fieldHours: 'type' }
const BY_HAND = ['personalExtra', 'extraSections']   // no records behind these: kept whole
const txt = (v) => String(v ?? '').trim()
// Row keys: the first box, lower case, and which time it is seen ("h2s awareness", "h2s awareness#2").
function keysOf(rows, box) {
  const seen = {}
  return rows.map(r => { const k = txt(r[box]).toLowerCase(); seen[k] = (seen[k] || 0) + 1; return seen[k] > 1 ? `${k}#${seen[k]}` : k })
}
const sameRow = (a, b, boxes) => boxes.every(f => txt(a[f]) === txt(b[f]))
const blank = (r) => Object.values(r).every(v => !txt(v))

/** What to save for a CV that was edited into `cv`: its changes from what the records give. */
export function overridesOf(employee, profile, cv) {
  const p = profile ? { ...profile, saved: undefined } : {}
  const rec = recordsCv(employee || {}, p)
  const out = { v: 2 }
  for (const g of GROUPS) {
    const diff = {}
    for (const k of Object.keys(cv[g] || {})) if (txt(cv[g][k]) !== txt((rec[g] || {})[k])) diff[k] = cv[g][k]
    if (Object.keys(diff).length) out[g] = diff
  }
  if (txt(cv.jobsTotal) !== txt(rec.jobsTotal)) out.jobsTotal = cv.jobsTotal
  for (const l of BY_HAND) out[l] = cv[l] || []
  for (const [list, box] of Object.entries(FROM_RECORDS)) {
    const boxes = Object.keys(LISTS[list].blank)
    const recRows = rec[list], finRows = (cv[list] || []).filter(r => !blank(r))
    const recKeys = keysOf(recRows, box), finKeys = keysOf(finRows, box)
    const recByKey = new Map(recKeys.map((k, i) => [k, recRows[i]]))
    const pinned = []
    finRows.forEach((r, i) => {
      const was = recByKey.get(finKeys[i])
      if (was && sameRow(was, r, boxes)) return            // as the records have it
      pinned.push({ for: was ? finKeys[i] : null, row: r })   // changed, or added by hand
    })
    const kept = new Set(finKeys)
    const removed = recKeys.filter(k => !kept.has(k))
    if (pinned.length || removed.length) out[list] = { removed, pinned }
  }
  return out
}

function applyOverrides(rec, ov) {
  const cv = copy(rec)
  for (const g of GROUPS) if (ov[g]) cv[g] = { ...cv[g], ...ov[g] }
  if (ov.jobsTotal !== undefined) cv.jobsTotal = ov.jobsTotal
  for (const l of BY_HAND) if (Array.isArray(ov[l])) cv[l] = ov[l]
  for (const [list, box] of Object.entries(FROM_RECORDS)) {
    const o = ov[list]
    if (!o) continue
    const recRows = rec[list]
    const recKeys = keysOf(recRows, box)
    const removed = new Set(o.removed || [])
    const pinnedFor = new Map((o.pinned || []).filter(x => x.for).map(x => [x.for, x.row]))
    const rows = []
    recRows.forEach((r, i) => {
      if (removed.has(recKeys[i])) return
      rows.push(pinnedFor.has(recKeys[i]) ? pinnedFor.get(recKeys[i]) : r)
    })
    for (const x of (o.pinned || [])) if (!x.for) rows.push(x.row)
    cv[list] = rows
  }
  return cv
}

function recordsCv(e, p) {
  return {
    header: { fullName: e.full_name || '', designation: e.designation || '', location: e.location || '' },
    photo: typeof p.photo === 'string' && p.photo.startsWith('data:image/') ? p.photo : '',
    contact: { phone: '', address: '', ...(p.contact || {}), email: (p.contact && p.contact.email) || e.email || '' },
    personal: { ...Object.fromEntries(PERSONAL.map(([k]) => [k, ''])), ...(p.personal || {}) },
    personalExtra: [],
    // Qualifications from the ERP's Training & Competence.
    education: Array.isArray(p.education) ? p.education.map(q => ({ degree: q.degree || '', year: '', institute: q.institute || q.provider || '', grade: '', start: cvDate(q.start), end: cvDate(q.end) })) : [],
    // The tests passed and the Courses of the ERP's Training & Competence, alike: "Passed" and the certificate no.
    certifications: Array.isArray(p.certifications) ? p.certifications.map(c => ({ course: c.course || '', status: c.status || '', certificate: c.certificate || '' })) : [],
    // The number of jobs, from the Job Log: not the types added up, since a job of two types is in both.
    jobsTotal: p.fieldExperience && p.fieldExperience.total ? String(p.fieldExperience.total) : '',
    jobs: p.fieldExperience && Array.isArray(p.fieldExperience.types) ? p.fieldExperience.types.map(t => ({ type: t.type || '', count: String(t.count ?? '') })) : [],
    // The LMS courses and the Training & Competence courses (credit hours), each with its start and end date.
    courseHours: Array.isArray(p.courseHours) ? p.courseHours.map(c => ({ course: c.course || '', hours: String(c.hours ?? ''), start: cvDate(c.start), end: cvDate(c.end) })) : [],
    fieldHours: p.fieldExperience && Array.isArray(p.fieldExperience.fieldHours) ? p.fieldExperience.fieldHours.map(f => ({ type: f.type || '', hours: String(f.hours ?? '') })) : [],
    extraSections: [],
  }
}

// The sample CV the format came with, to see the design filled in.
export const SAMPLE_EMPLOYEE = { id: 'sample', employee_id: 'EMP-0457', full_name: 'Ahmed Raza', designation: 'NDT Inspector (Level II)', location: 'Karachi', email: 'ahmed.raza@premiertubular.com' }
export const SAMPLE_CV = {
  header: { fullName: 'Ahmed Raza', designation: 'NDT Inspector (Level II)', location: 'Karachi' },
  photo: '',
  contact: { phone: '+92 300 1234567', email: 'ahmed.raza@premiertubular.com', address: 'House 12, Street 4, Block 13-D,\nGulshan-e-Iqbal, Karachi' },
  personal: { fatherName: 'Muhammad Raza', dob: '12-Mar-1992', gender: 'Male', nationality: 'Pakistani', maritalStatus: 'Married', cnic: '42101-1234567-1', licence: 'LTV – Valid till 05-Aug-2028' },
  personalExtra: [],
  education: [
    { degree: 'B.Tech (Hons) – Mechanical Technology', institute: 'NED University of Engineering & Technology, Karachi', grade: 'CGPA 3.2 / 4.0', start: '01-Sep-2010', end: '30-Jun-2014' },
    { degree: 'Intermediate – Pre-Engineering', institute: 'Government Degree Science College, Karachi', grade: 'Grade A', start: '15-Aug-2008', end: '30-Jun-2010' },
  ],
  certifications: [
    { course: 'Drill String Inspection – DS-1 CAT III-V', status: 'Passed', certificate: 'PTIS-DS1-0457' },
    { course: 'Magnetic Particle Inspection', status: 'Passed', certificate: 'PTIS-MPI-0457' },
    { course: 'OCTG Inspection – API 5CT', status: 'Passed', certificate: '' },
    { course: 'H2S Awareness', status: 'Passed', certificate: 'H2S-1182' },
    { course: 'First Aid & CPR', status: 'Passed', certificate: 'FA-0931' },
  ],
  jobs: [
    { type: 'Drill Pipe Inspection', count: '46' }, { type: 'Drill Collars / BHA Inspection', count: '38' },
    { type: 'Tubing & Casing', count: '27' }, { type: 'Stabilizers, Subs & Cross-overs', count: '21' },
    { type: 'Lifting Equipment Inspection', count: '9' }, { type: 'Thread Gauging', count: '7' },
  ],
  courseHours: [
    { course: 'Ultrasonic Thickness Measurement', hours: '16', start: '02-Sep-2024', end: '10-Sep-2024' },
    { course: 'OCTG Inspection – API 5CT', hours: '20', start: '05-Feb-2024', end: '14-Feb-2024' },
    { course: 'H2S Awareness', hours: '8', start: '10-Jan-2024', end: '11-Jan-2024' },
    { course: 'First Aid & CPR', hours: '12', start: '15-Nov-2023', end: '16-Nov-2023' },
    { course: 'HSE Induction', hours: '8', start: '03-Jan-2022', end: '04-Jan-2022' },
  ],
  fieldHours: [
    { type: 'Drill Pipe Inspection', hours: '184' }, { type: 'Drill Collars / BHA Inspection', hours: '152' },
    { type: 'Tubing & Casing', hours: '108' }, { type: 'Stabilizers, Subs & Cross-overs', hours: '63' },
    { type: 'Lifting Equipment Inspection', hours: '36' }, { type: 'Thread Gauging', hours: '21' },
  ],
  extraSections: [],
}

// ── Small pieces (outside the modal, so a box being typed in keeps its cursor) ──
const inputStyle = {
  width: '100%', boxSizing: 'border-box', padding: '5px 8px', border: '1px solid #cfcfd8', borderRadius: 6,
  fontSize: 12.5, fontFamily: 'inherit', color: INK, background: '#fff', outline: 'none', fontWeight: 'inherit',
}
const Input = ({ value, onChange, placeholder, style, multiline }) => (multiline
  ? <textarea value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} rows={2} style={{ ...inputStyle, resize: 'vertical', ...style }} />
  : <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} style={{ ...inputStyle, ...style }} />)

const AddBtn = ({ onClick, children }) => (
  <button type="button" onClick={onClick} style={{
    display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 8, padding: '4px 10px', fontSize: 11.5, fontWeight: 700,
    color: BRAND, background: '#fff5f5', border: `1px dashed ${BRAND}`, borderRadius: 999, cursor: 'pointer', fontFamily: 'inherit',
  }}><Plus size={12} /> {children}</button>
)
const RemoveBtn = ({ onClick, title = 'Remove' }) => (
  <button type="button" onClick={onClick} title={title} style={{ border: 'none', background: 'none', color: LIGHT, cursor: 'pointer', padding: 3, display: 'inline-flex', flexShrink: 0 }}>
    <Trash2 size={13} />
  </button>
)

// A heading of the main column: the words and a short red bar under them.
const Heading = ({ title, right }) => (
  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', margin: '30px 0 12px' }}>
    <div>
      <div style={{ fontSize: 17, fontWeight: 700, color: INK }}>{title}</div>
      <div style={{ width: 44, height: 4, background: BRAND, marginTop: 6 }} />
    </div>
    {right && <div style={{ fontSize: 12, color: GREY, paddingTop: 4 }}>{right}</div>}
  </div>
)
// A heading of the grey column.
const SideHeading = ({ title }) => (
  <div style={{ margin: '30px 0 12px' }}>
    <div style={{ fontSize: 13, fontWeight: 700, color: INK }}>{title}</div>
    <div style={{ width: 34, height: 3, background: BRAND, marginTop: 6 }} />
  </div>
)
// The thin rule under the name, ending in a red and an orange stripe.
const Rule = () => (
  <div style={{ display: 'flex', alignItems: 'flex-end', marginTop: 16 }}>
    <div style={{ flex: 1, height: 1, background: '#8a8a92' }} />
    <div style={{ width: 96, height: 3, background: BRAND }} />
    <div style={{ width: 80, height: 3, background: ORANGE }} />
  </div>
)
// One line that never runs past its box: its font is made smaller, down to `min` px, until it fits. What is inside
// sizes itself in `em`, so it all shrinks together. Measured again once the fonts have loaded (they change widths).
// Font size rather than a zoom or transform, so the PDF (cvPdf.js, which writes each word at its laid-out size) matches.
function Fit({ size, min = 6, style, children }) {
  const ref = useRef(null)
  const [px, setPx] = useState(size)
  const [, setFontsReady] = useState(false)
  useEffect(() => {
    let live = true
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (live) setFontsReady(true) })
    return () => { live = false }
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let f = size
    el.style.fontSize = `${f}px`
    while (f > min && el.scrollWidth > el.clientWidth + 0.5) { f -= 0.5; el.style.fontSize = `${f}px` }
    setPx(f)
  })
  return <div ref={ref} style={{ ...style, fontSize: px, whiteSpace: 'nowrap', overflow: 'hidden', minWidth: 0 }}>{children}</div>
}

const Empty = ({ children }) =><div style={{ fontSize: 12, color: EMPTY, fontStyle: 'italic', padding: '6px 0' }}>{children}</div>

// One A4 page: the grey column with its red bar on top, and the main column with the footer at the bottom.
// `pageRef` is what the PDF is made from; `flat` drops the shadow while it is.
const Page = ({ side, children, n, of, generated, pageRef, flat }) => (
  <div ref={pageRef} style={{ width: PAGE_W, minHeight: PAGE_H, background: '#fff', display: 'flex', boxShadow: flat ? 'none' : '0 4px 20px rgba(20,20,28,0.12)', flexShrink: 0, fontFamily: FONT, color: INK }}>
    <div style={{ width: SIDE_W, background: SIDE_BG, flexShrink: 0, position: 'relative', padding: '0 26px 30px', boxSizing: 'border-box' }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 14, background: BRAND }} />
      <div style={{ paddingTop: 44 }}>{side}</div>
    </div>
    {/* The main column keeps its side margins: a long word breaks onto the next line rather than running past them. */}
    <div style={{ flex: 1, minWidth: 0, padding: '34px 44px 26px 48px', display: 'flex', flexDirection: 'column', boxSizing: 'border-box', overflowWrap: 'break-word' }}>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
      <Fit size={9} style={{ marginTop: 28, paddingTop: 8, borderTop: `1px solid ${RULE}`, display: 'flex', justifyContent: 'space-between', gap: 12, color: LIGHT }}>
        <span>{COMPANY} &nbsp;|&nbsp; Confidential – personal data &nbsp;|&nbsp; Generated {generated}</span>
        <span>Page {n} of {of}</span>
      </Fit>
    </div>
  </div>
)

// The file name of a downloaded CV: "CV - Ahmed Raza (EMP-0457).pdf".
const fileNameOf = (name, code) => `CV - ${String(name || 'Employee').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}${code ? ` (${String(code).replace(/[\\/:*?"<>|]+/g, '-')})` : ''}.pdf`

// The heights of the pieces of the CV column, laid out unseen (the [data-piece] boxes): { key: { h, rows: [[top,
// bottom] of each row] } }, in px from the top of the piece. offsetTop and offsetHeight are the sizes as laid out,
// whatever zoom or transform is on the screen.
function measurePieces(box) {
  const within = (el, root) => { let y = 0; while (el && el !== root) { y += el.offsetTop; el = el.offsetParent } return y }
  const m = {}
  for (const el of box.querySelectorAll('[data-piece]')) {
    const rows = [...el.querySelectorAll('[data-row]')].map(r => { const top = within(r, el); return [top, top + r.offsetHeight] })
    m[el.dataset.piece] = { h: el.offsetHeight, rows }
  }
  return m
}

// The pieces of the CV column on pages, in order: [[{ key, a, b }, …] a page, …] (rows a to b of a piece).
// `room1` / `roomN`: the height there is for them on page 1 and on each page after it.
// A piece goes where the last one ended if it fits in the room left; otherwise it starts the next page, whole, and
// what is already on the page stays there. Only a piece longer than a whole page is split: as many of its rows as fit,
// then the rest at the top of the next page (a table with its column titles again); a row is never cut. A piece kept with the
// next one (the heading of Training Hours) only stays where it is when that one — or, if that one is split, its first
// row — fits after it.
const SAFETY = 4   // px kept free at the foot of each page, against rounding
function paginate(pieces, m, room1, roomN) {
  const pages = [[]]
  let left = room1 - SAFETY
  const cur = () => pages[pages.length - 1]
  const rowsOf = (p) => { const r = m[p.key] && m[p.key].rows; return p.n > 0 && r && r.length === p.n ? r : null }
  // rows a to b of a piece: its top (heading) part, the rows, and on its last part what comes under the rows (the total)
  const height = (p, a = 0, b = p.n) => {
    const h = (m[p.key] && m[p.key].h) || 0
    const r = rowsOf(p)
    if (!r) return h
    return r[0][0] + (r[b - 1][1] - r[a][0]) + (b >= p.n ? h - r[p.n - 1][1] : 0)
  }
  // as `placed` in the modal puts them: the rest of a split section with no heading gets 24 px at the top of its page
  const gap = (p, a = 0) => (cur().length ? p.gap : a > 0 && !p.gapFirst ? 24 : p.gapFirst) || 0
  const put = (p, a, b) => { left -= height(p, a, b) + gap(p, a); cur().push({ key: p.key, a, b }) }
  const newPage = () => { pages.push([]); left = roomN - SAFETY }
  pieces.forEach((p, i) => {
    const r = rowsOf(p)
    const n = r ? p.n : 0
    const whole = height(p, 0, n)
    let after = 0
    const nx = p.keepWithNext && pieces[i + 1]
    if (nx) {
      const nxWhole = height(nx)
      after = (nx.gap || 0) + (!rowsOf(nx) || nxWhole + (nx.gapFirst || 0) <= roomN - SAFETY ? nxWhole : height(nx, 0, 1))
    }
    if (whole + gap(p) + after <= left) return put(p, 0, n)
    if (cur().length && whole + (p.gapFirst || 0) + after <= roomN - SAFETY) { newPage(); return put(p, 0, n) }
    if (!r) { if (cur().length) newPage(); return put(p, 0, n) }   // longer than a page and not in rows: a page of its own
    if (cur().length && height(p, 0, 1) + gap(p) > left) newPage()
    for (let a = 0; a < n;) {
      let b = a + 1
      while (b < n && height(p, a, b + 1) + gap(p, a) <= left) b++
      put(p, a, b)
      a = b
      if (a < n) newPage()
    }
  })
  return pages
}

export default function CVPreviewModal({ employee, cv, startEditing = false, readOnly = false, autoDownload = false, onSave, onClose }) {
  const [editing, setEditing] = useState(startEditing && !readOnly)
  const [draft, setDraft] = useState(() => copy(cv))
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(cv)
  const generated = today()
  const pageRefs = useRef([])
  const [printing, setPrinting] = useState(false)   // the PDF is being made: placeholders and shadows are hidden
  // The pages are A4 (794 px wide); on screen they are zoomed to fill the viewer's width (not while the PDF is made).
  const viewerRef = useRef(null)
  const [fit, setFit] = useState(1)
  useEffect(() => {
    const el = viewerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const room = el.clientWidth - VIEWER_PAD * 2 - 4
      setFit(Math.min(MAX_ZOOM, Math.max(0.6, Math.floor((room / PAGE_W) * 100) / 100)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The PDF: each page as it is laid out, written as real text (cvPdf.js), on an A4 page of its own.
  const photoRef = useRef(null)
  const busy = useRef(false)   // state is stale inside a closure; this stops a second PDF (StrictMode runs effects twice)
  const downloadPdf = async () => {
    if (busy.current) return null
    busy.current = true
    setPrinting(true)
    try {
      // under the "in progress" screen (utils/pageBusy.js), painted before the work starts
      return await busyRun('Preparing the PDF…', async () => {
        const { cvPdf } = await import('./cvPdf')
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 60)))   // let the placeholders go first
        await document.fonts?.ready   // laid out in Montserrat, not the stand-in shown while it loads
        // The photo, cut to its frame, at full sharpness (the frame itself is left empty while the PDF is made).
        const box = photoRef.current && photoRef.current.getBoundingClientRect()
        const crop = v.photo && box ? await croppedPhoto(v.photo, box.width / box.height, Math.round(box.width * 3)) : ''
        const pdf = await cvPdf(pageRefs.current.filter(Boolean), crop ? { data: crop, el: photoRef.current } : null)
        pdf.save(fileNameOf(v.header.fullName || employee.full_name, employee.employee_id))
        return true
      })
    } catch (err) {
      window.alert(`Could not make the PDF: ${err.message}`)
      return false
    } finally {
      busy.current = false
      setPrinting(false)
    }
  }
  // Opened by the list's Download button: make the PDF straight away, then close.
  useEffect(() => {
    if (!autoDownload) return
    downloadPdf().then(done => { if (done !== null) onClose() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = () => {
    if (dirty && !window.confirm('You have changes that are not saved. Close without saving?')) return
    onClose()
  }
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const set = (path, value) => setDraft(d => {
    const next = copy(d)
    let o = next
    for (let i = 0; i < path.length - 1; i++) o = o[path[i]]
    o[path[path.length - 1]] = value
    return next
  })
  const addRow = (list, row) => setDraft(d => ({ ...d, [list]: [...d[list], copy(row)] }))
  const removeRow = (list, i) => setDraft(d => ({ ...d, [list]: d[list].filter((_, j) => j !== i) }))

  const startEdit = () => { setDraft(copy(cv)); setEditing(true) }
  const cancelEdit = () => {
    if (dirty && !window.confirm('Discard your changes?')) return
    setDraft(copy(cv)); setEditing(false)
  }
  const [saving, setSaving] = useState(false)
  // The page keeps the CV (onSave returns once it is kept, or throws); on a failure it stays open to edit, nothing lost.
  const save = async () => {
    if (saving) return
    setSaving(true)
    try { await onSave(draft); setEditing(false) } catch { /* the page has said why */ } finally { setSaving(false) }
  }

  // The chosen picture is scaled to at most 900 px on its long side (a phone photo is several MB; this is plenty for a
  // 1.9 x 2.2 inch photo) and kept as a JPEG.
  const pickPhoto = (file) => {
    if (!file) return
    const r = new FileReader()
    r.onload = () => {
      const original = String(r.result || '')
      const img = new Image()
      img.onload = () => {
        try {
          const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight))
          const c = document.createElement('canvas')
          c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k))
          const g = c.getContext('2d')
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height)
          g.imageSmoothingQuality = 'high'
          g.drawImage(img, 0, 0, c.width, c.height)
          set(['photo'], c.toDataURL('image/jpeg', 0.9))
        } catch { set(['photo'], original) }
      }
      img.onerror = () => window.alert('That file could not be read as a picture.')
      img.src = original
    }
    r.readAsDataURL(file)
  }

  const v = editing ? draft : cv
  const get = (path) => path.reduce((o, k) => (o == null ? o : o[k]), v) ?? ''
  // A value where it stands on the CV: its text, a dash while it is empty, or its box while editing.
  const t = (path, placeholder, style = {}, opts = {}) => {
    if (editing) return <Input value={get(path)} placeholder={placeholder} onChange={x => set(path, x)} multiline={opts.multiline} style={opts.inputStyle} />
    const s = String(get(path)).trim()
    return s ? <span style={{ whiteSpace: 'pre-line', ...style }}>{s}</span> : <span style={{ ...style, color: EMPTY, fontWeight: 400 }}>—</span>
  }
  const addRowBtn = (key, label = 'Add row') => editing && <AddBtn onClick={() => addRow(key, LISTS[key].blank)}>{label}</AddBtn>
  const listEmpty = (key) => !editing && !printing && v[key].length === 0 && <Empty>{LISTS[key].from}</Empty>
  const rowLine = (i, rows) => ({ padding: '9px 0', borderBottom: i < rows.length - 1 ? `1px solid ${RULE}` : 'none' })

  const name = (v.header.fullName || employee.full_name || '').toUpperCase()
  // The Job Log's number of jobs; without one (typed rows only), the rows added up.
  const totalJobs = String(v.jobsTotal || '').trim() ? num(v.jobsTotal) : sum(v.jobs, 'count')
  const hasJobs = v.jobs.length > 0 || !!String(v.jobsTotal || '').trim()
  const maxJobs = Math.max(1, ...v.jobs.map(r => num(r.count)))
  const courseTotal = sum(v.courseHours, 'hours')
  const fieldTotal = sum(v.fieldHours, 'hours')

  // Which sections of the CV column are on the CV: all of them while editing (so rows can be added) and for the
  // departments that show every section (see showsAllSections); otherwise only those with something in them. The grey
  // column (photo, contact, personal details) is always shown, filled or not.
  const fullCv = editing || showsAllSections(employee.department)
  const has = {
    education: v.education.length > 0,
    certifications: v.certifications.length > 0,
    field: hasJobs,
    courseHours: v.courseHours.length > 0,
    fieldHours: v.fieldHours.length > 0,
  }
  const show = (k) => fullCv || has[k]

  // A label over its value, as the grey column lists them.
  const sideItem = (label, path, opts) => (
    <div key={path.join('.')} style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 9.5, color: LIGHT, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: 13, lineHeight: 1.35, wordBreak: 'break-word' }}>{t(path, label, {}, opts)}</div>
    </div>
  )

  // An hours table of Training Hours (by course, or by job type): rows a to b of it, all of them unless the table is
  // longer than a page (see paginate). A part after the first repeats the table's column titles; the last has the total.
  // `dated`: each row also has a start and an end date, under its name.
  // `wide`: the table has the whole width (a long course list) — each row on one line: name, dates, hours.
  // Hours of 0 (none entered) show as "—" rather than "0".
  const hoursTable = (key, title, nameKey, namePh, dated = false, wide = false, a = 0, b = v[key].length) => {
    const all = v[key]
    const rows = all.slice(a, b)
    const last = b >= all.length
    const heading = title
    const total = sum(all, 'hours')
    const hrs = (r) => (num(r.hours) ? r.hours : <span style={{ color: LIGHT, fontWeight: 400 }}>—</span>)
    if (wide && !editing) {
      const cols = dated ? 'minmax(0, 1fr) 150px 44px' : 'minmax(0, 1fr) 44px'
      return (
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'grid', gridTemplateColumns: cols, columnGap: 14, fontSize: 10.5, fontWeight: 700, paddingBottom: 7, borderBottom: '1.5px solid #555', whiteSpace: 'nowrap' }}>
            <span>{heading}</span>
            {dated && <span style={{ color: LIGHT, fontWeight: 400 }}>DATES</span>}
            <span style={{ color: LIGHT, fontWeight: 400, textAlign: 'right' }}>HRS</span>
          </div>
          {a === 0 && listEmpty(key)}
          {rows.map((r, j) => (
            <div key={a + j} data-row="" style={{ display: 'grid', gridTemplateColumns: cols, columnGap: 14, alignItems: 'baseline', padding: '6px 0', borderBottom: `1px solid ${RULE}`, fontSize: 12 }}>
              <span style={{ lineHeight: 1.3 }}>{r[nameKey] || '—'}</span>
              {dated && <span style={{ fontSize: 10.5, color: GREY, whiteSpace: 'nowrap' }}>{period(r)}</span>}
              <span style={{ fontWeight: 700, textAlign: 'right' }}>{hrs(r)}</span>
            </div>
          ))}
          {last && all.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: cols, columnGap: 14, padding: '7px 0', fontSize: 12.5, fontWeight: 700 }}>
              <span>Total</span>{dated && <span />}<span style={{ color: BRAND, textAlign: 'right' }}>{fmtNum(total)}</span>
            </div>
          )}
        </div>
      )
    }
    return (
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10.5, fontWeight: 700, paddingBottom: 7, borderBottom: '1.5px solid #555', whiteSpace: 'nowrap' }}>
          <span>{heading}</span><span style={{ color: LIGHT, fontWeight: 400 }}>HRS</span>
        </div>
        {a === 0 && listEmpty(key)}
        {rows.map((r, j) => { const i = a + j; return (
          <div key={i} data-row="" style={{ display: 'flex', alignItems: editing ? 'center' : 'flex-start', gap: 10, padding: '7px 0', borderBottom: `1px solid ${RULE}`, fontSize: 12.5 }}>
            <div style={{ flex: 1, minWidth: 0, lineHeight: 1.3 }}>
              {t([key, i, nameKey], namePh)}
              {dated && (editing ? (
                <div style={{ display: 'flex', gap: 6, marginTop: 5 }}>
                  {t([key, i, 'start'], 'Start date')}
                  {t([key, i, 'end'], 'End date')}
                </div>
              ) : period(r) && (
                <div style={{ fontSize: 10.5, color: GREY, marginTop: 2, whiteSpace: 'nowrap' }}>{period(r)}</div>
              ))}
            </div>
            <div style={{ width: editing ? 54 : 'auto', fontWeight: 700, textAlign: 'right' }}>{editing ? t([key, i, 'hours'], 'Hrs', {}, { inputStyle: { textAlign: 'right' } }) : hrs(r)}</div>
            {editing && <RemoveBtn onClick={() => removeRow(key, i)} title="Remove this row" />}
          </div>
        ) })}
        {last && (all.length > 0 || editing) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', fontSize: 12.5, fontWeight: 700 }}>
            <span>Total</span><span style={{ color: BRAND }}>{all.length ? fmtNum(total) : '—'}</span>
          </div>
        )}
        {last && addRowBtn(key)}
      </div>
    )
  }

  // ── The CV column, in pieces laid out on the pages one after the other (see paginate) ──
  // A piece is a section (Education, Training & Certifications, Field Experience), a part of Training Hours (the
  // heading with the figures, the course table, the field table) or a section added by hand. A piece that does not fit
  // in the room left on a page goes to the next page whole; the pieces before it stay where they are. So a section
  // moves as a whole, and of Training Hours only the part that does not fit moves. Only a piece longer than a whole
  // page is split, between rows.
  // Each piece: key, n (its rows), render(a, b) (rows a to b), gap (space above it, after another piece), gapFirst
  // (space above it at the top of a page), keepWithNext (never last on a page).
  const eduRow = (r, i) => (editing ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        {t(['education', i, 'degree'], 'Degree / Qualification')}
        {/* A year typed on an older CV stays editable; new rows use the start and end dates. */}
        {String(r.year || '').trim() && <div style={{ width: 80, flexShrink: 0 }}>{t(['education', i, 'year'], 'Year')}</div>}
        <RemoveBtn onClick={() => removeRow('education', i)} title="Remove this row" />
      </div>
      <div style={{ display: 'flex', gap: 6, paddingRight: 22 }}>
        {t(['education', i, 'institute'], 'Institute')}
        <div style={{ width: 150, flexShrink: 0 }}>{t(['education', i, 'grade'], 'Grade / CGPA')}</div>
      </div>
      <div style={{ display: 'flex', gap: 6, paddingRight: 22 }}>
        <div style={{ width: 130 }}>{t(['education', i, 'start'], 'Start date')}</div>
        <div style={{ width: 130 }}>{t(['education', i, 'end'], 'End date')}</div>
      </div>
    </div>
  ) : (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 14, fontWeight: 700 }}>
        <span>{r.degree || '—'}</span>
        <span style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{period(r) || r.year}</span>
      </div>
      <div style={{ fontSize: 12, color: GREY, marginTop: 3 }}>{[r.institute, r.grade].filter(Boolean).join('  ·  ')}</div>
    </>
  ))
  // Tests passed and Training & Competence courses alike: the name and "Passed", then the certificate no.
  // (a course's credit hours are in Training Hours).
  const certRow = (r, i) => (editing ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        {t(['certifications', i, 'course'], 'Course / Test')}
        <div style={{ width: 110, flexShrink: 0 }}>{t(['certifications', i, 'status'], 'Passed')}</div>
        <RemoveBtn onClick={() => removeRow('certifications', i)} title="Remove this row" />
      </div>
      <div style={{ paddingRight: 22 }}>{t(['certifications', i, 'certificate'], 'Certificate no.')}</div>
    </div>
  ) : (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 14, fontWeight: 700 }}>
        <span>{r.course || '—'}</span>
        <span style={{ fontSize: 12, whiteSpace: 'nowrap', color: r.status && !passed(r.status) ? BRAND : INK }}>{noPercent(r.status)}</span>
      </div>
      {String(r.certificate || '').trim() && (
        <div style={{ fontSize: 12, color: GREY, marginTop: 3 }}>Cert. No. {String(r.certificate).trim()}</div>
      )}
    </>
  ))
  // A list section (Education, Training & Certifications): its heading, then its rows.
  const listPiece = (key, title, row, right) => ({
    key, n: v[key].length,
    render: (a, b) => (
      <>
        {a === 0 && <Heading title={title} right={right} />}
        {a === 0 && listEmpty(key)}
        {v[key].slice(a, b).map((r, j) => <div key={a + j} data-row="" style={rowLine(a + j, v[key])}>{row(r, a + j)}</div>)}
        {b >= v[key].length && addRowBtn(key)}
      </>
    ),
  })

  const showCourse = show('courseHours'), showFieldHrs = show('fieldHours')
  const wideHours = !editing && v.courseHours.length > WIDE_AFTER
  const stats = [
    showCourse && [courseTotal, 'course', BRAND, v.courseHours.length],
    showFieldHrs && [fieldTotal, 'field', ORANGE, v.fieldHours.length],
    showCourse && showFieldHrs && [courseTotal + fieldTotal, 'total', '#3a3a40', v.courseHours.length + v.fieldHours.length],
  ].filter(Boolean)
  const courseTable = (a, b) => hoursTable('courseHours', 'COURSE TRAINING (BY COURSE)', 'course', 'Course', true, wideHours, a, b)
  const fieldTable = (a, b) => hoursTable('fieldHours', 'FIELD TRAINING (BY JOB TYPE)', 'type', 'Job type', false, wideHours, a, b)

  const pieces = []
  if (show('education')) pieces.push(listPiece('education', 'EDUCATION', eduRow))
  if (show('certifications')) {
    const c = v.certifications.length
    pieces.push(listPiece('certifications', 'TRAINING & CERTIFICATIONS', certRow, c ? `${c} course${c === 1 ? '' : 's'}` : null))
  }
  if (show('field')) pieces.push({
    key: 'field', n: v.jobs.length,
    render: (a, b) => (
      <>
        {a === 0 && <Heading title="FIELD EXPERIENCE" />}
        {a === 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            {editing
              ? <div style={{ width: 90 }}><Input value={v.jobsTotal || ''} placeholder={String(sum(v.jobs, 'count') || 'Total')} onChange={x => set(['jobsTotal'], x)} style={{ fontSize: 20, fontWeight: 700, textAlign: 'center' }} /></div>
              : <span style={{ fontSize: 38, fontWeight: 700, color: hasJobs ? INK : EMPTY }}>{hasJobs ? fmtNum(totalJobs) : '—'}</span>}
            <span style={{ fontSize: 13, color: GREY, lineHeight: 1.35 }}>inspection jobs<br />across {v.jobs.length} job type{v.jobs.length === 1 ? '' : 's'}</span>
          </div>
        )}
        {a === 0 && listEmpty('jobs')}
        {v.jobs.slice(a, b).map((r, j) => { const i = a + j; return (
          <div key={i} data-row="" style={{ display: 'grid', gridTemplateColumns: editing ? '1fr 70px 22px' : '235px 1fr 44px', alignItems: 'center', gap: editing ? 6 : 0, padding: '8px 0', fontSize: 13 }}>
            {editing ? (
              <>
                {t(['jobs', i, 'type'], 'Type of job')}
                {t(['jobs', i, 'count'], 'Jobs', {}, { inputStyle: { textAlign: 'right' } })}
                <RemoveBtn onClick={() => removeRow('jobs', i)} title="Remove this row" />
              </>
            ) : (
              <>
                <span style={{ paddingRight: 12, lineHeight: 1.3 }}>{r.type || '—'}</span>
                <div style={{ height: 12, background: '#ececef' }}>
                  <div style={{ height: '100%', width: `${(num(r.count) / maxJobs) * 100}%`, background: BRAND }} />
                </div>
                <span style={{ textAlign: 'right', fontWeight: 700 }}>{r.count || '—'}</span>
              </>
            )}
          </div>
        ) })}
        {b >= v.jobs.length && addRowBtn('jobs')}
      </>
    ),
  })
  if (showCourse || showFieldHrs) {
    // The heading and the figures: never left alone at the foot of a page.
    pieces.push({
      key: 'hours', n: 0, keepWithNext: true,
      render: () => (
        <>
          <Heading title="TRAINING HOURS" />
          {/* Each figure keeps to its third of the width: a long number makes its figure and words smaller. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, marginBottom: 24 }}>
            {stats.map(([n, label, color, any]) => (
              <div key={label} style={{ minWidth: 0 }}>
                <div style={{ width: 36, height: 4, background: color, marginBottom: 10 }} />
                <Fit size={28} min={12} style={{ display: 'flex', alignItems: 'center', gap: '0.28em' }}>
                  <span style={{ fontSize: '1em', fontWeight: 700, color: any ? INK : EMPTY }}>{any ? fmtNum(n) : '—'}</span>
                  <span style={{ fontSize: '0.45em', color: GREY, lineHeight: 1.25 }}>{label}<br />training hours</span>
                </Fit>
              </div>
            ))}
          </div>
        </>
      ),
    })
    // Few courses: the two tables side by side, as one piece. More than WIDE_AFTER: one above the other, the whole
    // width, each course on one line with its dates — each table a piece of its own.
    if (showCourse && showFieldHrs && !editing && !wideHours) {
      pieces.push({
        key: 'hoursTables', n: 0,
        render: () => (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 36, alignItems: 'start' }}>
            {courseTable()}
            {fieldTable()}
          </div>
        ),
      })
    } else {
      if (showCourse) pieces.push({ key: 'courseHours', n: v.courseHours.length, gapFirst: 30, render: courseTable })
      if (showFieldHrs) pieces.push({ key: 'fieldHours', n: v.fieldHours.length, gap: showCourse ? (editing ? 22 : 26) : 0, gapFirst: 30, render: fieldTable })
    }
  }
  // Sections added by hand
  v.extraSections.forEach((s, i) => pieces.push({
    key: `extra-${i}`, n: 0,
    render: () => (editing ? (
      <div style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <Input value={s.title} placeholder="Section heading, e.g. Languages, Skills, Projects" onChange={x => set(['extraSections', i, 'title'], x)} style={{ fontWeight: 700 }} />
          <RemoveBtn onClick={() => removeRow('extraSections', i)} title="Remove this section" />
        </div>
        <Input multiline value={s.text} placeholder="What it says" onChange={x => set(['extraSections', i, 'text'], x)} />
      </div>
    ) : (
      <>
        <Heading title={(s.title || 'Additional Information').toUpperCase()} />
        <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-line' }}>{s.text || <span style={{ color: EMPTY }}>—</span>}</div>
      </>
    )),
  }))
  if (editing) pieces.push({
    key: 'add-section', n: 0,
    render: () => (
      <div style={{ marginTop: 26, textAlign: 'center' }}>
        <AddBtn onClick={() => addRow('extraSections', { title: '', text: '' })}>Add a new section</AddBtn>
      </div>
    ),
  })
  const pieceOf = Object.fromEntries(pieces.map(p => [p.key, p]))

  // The top of page 1 (the name, designation and the line under them, with the logo on the right) and of the pages after it.
  const head1 = (
    <>
      <div style={{ position: 'relative' }}>
        <img src={ptisLogo} alt="PTIS" style={{ position: 'absolute', top: 0, right: 0, height: 52, objectFit: 'contain' }} />
        <div style={{ paddingTop: 36, paddingRight: editing ? 110 : 0 }}>
          {editing
            ? <Input value={v.header.fullName} placeholder="Full name" onChange={x => set(['header', 'fullName'], x)} style={{ fontSize: 22, fontWeight: 700 }} />
            : <div style={{ fontSize: 36, fontWeight: 700, lineHeight: 1.05, paddingRight: 120 }}>{name}</div>}
          <div style={{ fontSize: 17, fontWeight: 700, color: BRAND, marginTop: 10 }}>{t(['header', 'designation'], 'Designation')}</div>
          {/* Wraps rather than squeezing: a long location takes the company name onto the next line instead of running over it. */}
          <div style={{ fontSize: 10.5, color: GREY, marginTop: 10, display: 'flex', alignItems: 'center', columnGap: 8, rowGap: 4, flexWrap: 'wrap', whiteSpace: 'nowrap' }}>
            <span>Employee ID&nbsp; {employee.employee_id || '—'}</span>
            <span style={{ color: LIGHT }}>|</span>
            <span style={{ minWidth: editing ? 110 : 0 }}>{t(['header', 'location'], 'Location')}</span>
            <span style={{ color: LIGHT }}>|</span>
            <span>{COMPANY}</span>
          </div>
        </div>
      </div>
      <Rule />
    </>
  )
  const headNext = (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <img src={ptisLogo} alt="PTIS" style={{ height: 52, objectFit: 'contain' }} />
      </div>
      <Rule />
    </>
  )

  // Which piece goes on which page: worked out from the pieces as laid out (they are also laid out unseen, below, to
  // be measured), again whenever the CV changes and once the fonts have loaded. While editing it is left as it was, so a
  // box being typed in does not jump from one page to another (a piece shown only while editing goes with the one
  // before it); while the PDF is made it is left as the preview shows it.
  const measureRef = useRef(null)
  const [plan, setPlan] = useState(null)
  const [, setFontsLoaded] = useState(false)
  useEffect(() => {
    let live = true
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (live) setFontsLoaded(true) })
    return () => { live = false }
  }, [])
  useLayoutEffect(() => {
    const box = measureRef.current
    if (editing || printing || !box) return
    const heads = box.querySelectorAll(':scope > [data-head]')
    const next = paginate(pieces, measurePieces(box), PAGE_ROOM - heads[0].offsetHeight, PAGE_ROOM - heads[1].offsetHeight)
    setPlan(p => (JSON.stringify(p) === JSON.stringify(next) ? p : next))
  })
  // The pages, each a list of { key, a, b } (rows a to b of a piece).
  let pageList
  if (!editing && plan) {
    pageList = plan.map(items => items.filter(c => pieceOf[c.key]).map(c => ({ ...c, b: Math.min(c.b, pieceOf[c.key].n) })))
  } else {
    // Before the first measuring (a CV opened straight into editing): Education and Training & Certifications on page 1.
    const pageOfKey = {}
    if (plan) plan.forEach((items, i) => items.forEach(c => { if (!(c.key in pageOfKey)) pageOfKey[c.key] = i }))
    else pieces.forEach(p => { pageOfKey[p.key] = p.key === 'education' || p.key === 'certifications' ? 0 : 1 })
    pageList = [[]]
    let at = 0
    for (const p of pieces) {
      at = pageOfKey[p.key] ?? at
      while (pageList.length <= at) pageList.push([])
      pageList[at].push({ key: p.key, a: 0, b: p.n })
    }
    // a section split over pages is whole on its first page while editing: no page is left empty
    pageList = pageList.filter((items, i) => i === 0 || items.length)
  }
  // A piece (or the part of it) where it stands on its page.
  const placed = (c, idx) => {
    const p = pieceOf[c.key]
    // the rest of a section longer than a page starts the next page with no heading: a little room under the line
    const gap = (idx ? p.gap : c.a > 0 && !p.gapFirst ? 24 : p.gapFirst) || 0
    return <div key={`${c.key}:${c.a}`} style={{ display: 'flow-root', paddingTop: gap || undefined }}>{p.render(c.a, c.b)}</div>
  }

  return (
    <div className="modal-overlay" onClick={close}>
      <div className="modal-content" style={{ maxWidth: `min(${Math.ceil(PAGE_W * MAX_ZOOM) + VIEWER_PAD * 2 + 56}px, 96vw)`, maxHeight: '95vh', padding: '20px 24px', borderRadius: 24 }} onClick={ev => ev.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0, fontSize: 22 }}>{readOnly ? 'Sample CV' : editing ? 'Edit CV' : 'CV Preview'}</h2>
            <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>{employee.full_name} · {employee.employee_id || '—'}</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {editing ? (
              <>
                <button type="button" className="ghost-btn" onClick={cancelEdit} disabled={saving}>Cancel</button>
                <button type="button" className="primary-btn" onClick={save} disabled={saving} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Save size={15} /> {saving ? 'Saving…' : 'Save changes'}
                </button>
              </>
            ) : !readOnly && (
              <>
                <button type="button" className="ghost-btn" onClick={startEdit} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Pencil size={14} /> Edit
                </button>
                <button type="button" className="primary-btn" onClick={downloadPdf} disabled={printing} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Download size={15} /> {printing ? 'Preparing PDF…' : 'Download CV'}
                </button>
              </>
            )}
            <button type="button" className="close-modal-btn" onClick={close} style={{ display: 'inline-flex', alignItems: 'center' }}><X size={18} /></button>
          </div>
        </div>

        {editing && (
          <div style={{ background: '#eef4ff', border: '1px solid #cfdcf5', color: '#2c4f86', borderRadius: 12, padding: '10px 14px', fontSize: 13, margin: '0 0 10px' }}>
            Correct or fill in anything on the CV, add rows to any list, then press <strong>Save changes</strong>.
          </div>
        )}

        {/* The pages, as a document viewer shows them */}
        <div ref={viewerRef} style={{ overflow: 'auto', flex: '1 1 auto', minHeight: 0, background: '#e6e6ec', borderRadius: 12, padding: VIEWER_PAD }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, width: 'max-content', margin: '0 auto', zoom: printing ? 1 : fit }}>

            {/* ══ PAGE 1 ══ */}
            <Page n={1} of={pageList.length} generated={generated} pageRef={el => { pageRefs.current[0] = el }} flat={printing} side={(
              <>
                {/* A framed portrait: white mount, fine border, and the CV's red and orange rule under it. The photo is a
                    background (not an <img>) so the PDF crops it to fill the frame instead of stretching it. */}
                <div style={{ width: 176, margin: '0 auto', background: '#fff', border: '1px solid #d4d4da', padding: 7, boxSizing: 'border-box', boxShadow: printing ? 'none' : '0 3px 10px rgba(20,20,28,0.12)' }}>
                  <div ref={photoRef} style={{ width: '100%', height: 200, background: v.photo ? (printing ? '#e9e9ee' : `#e9e9ee url("${v.photo}") center top / cover no-repeat`) : '#f6f6f8', border: v.photo ? 'none' : '1px dashed #cfcfd8', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>
                    {!v.photo && <span style={{ fontSize: 11, color: LIGHT, letterSpacing: 1 }}>PHOTO</span>}
                  </div>
                  <div style={{ display: 'flex', height: 4, marginTop: 7 }}>
                    <div style={{ flex: 2, background: BRAND }} />
                    <div style={{ flex: 1, background: ORANGE }} />
                  </div>
                </div>
                {editing && (
                  <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 8 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 700, color: BRAND, cursor: 'pointer' }}>
                      <Upload size={12} /> {v.photo ? 'Change photo' : 'Upload photo'}
                      <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { pickPhoto(e.target.files && e.target.files[0]); e.target.value = '' }} />
                    </label>
                    {v.photo && <button type="button" onClick={() => set(['photo'], '')} style={{ border: 'none', background: 'none', color: LIGHT, fontSize: 11.5, cursor: 'pointer', fontFamily: 'inherit' }}>Remove</button>}
                  </div>
                )}

                <SideHeading title="CONTACT" />
                {CONTACT.map(([k, label]) => sideItem(label, ['contact', k], k === 'address' ? { multiline: true } : undefined))}

                <SideHeading title="PERSONAL DETAILS" />
                {PERSONAL.map(([k, label]) => sideItem(label, ['personal', k]))}
                {v.personalExtra.map((f, i) => (
                  <div key={`x-${i}`} style={{ marginBottom: 12 }}>
                    {editing ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <Input value={f.label} placeholder="Field name" onChange={x => set(['personalExtra', i, 'label'], x)} style={{ fontSize: 11 }} />
                          <RemoveBtn onClick={() => removeRow('personalExtra', i)} title="Remove this field" />
                        </div>
                        <Input value={f.value} placeholder="Value" onChange={x => set(['personalExtra', i, 'value'], x)} />
                      </div>
                    ) : (
                      <>
                        <div style={{ fontSize: 9.5, color: LIGHT, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 3 }}>{f.label || 'Field'}</div>
                        <div style={{ fontSize: 13 }}>{f.value || <span style={{ color: EMPTY }}>—</span>}</div>
                      </>
                    )}
                  </div>
                ))}
                {editing && <AddBtn onClick={() => addRow('personalExtra', { label: '', value: '' })}>Add field</AddBtn>}
              </>
            )}>
              {head1}
              {pageList[0].map(placed)}
            </Page>

            {/* ══ THE PAGES AFTER IT (only when page 1 has no room for all of it) ══ */}
            {pageList.slice(1).map((items, k) => (
              <Page key={k + 2} n={k + 2} of={pageList.length} generated={generated} pageRef={el => { pageRefs.current[k + 1] = el }} flat={printing} side={(
                <>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>{name || '—'}</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: BRAND, marginTop: 6 }}>{v.header.designation || <span style={{ color: EMPTY }}>—</span>}</div>
                  <div style={{ fontSize: 12, color: GREY, marginTop: 4 }}>{employee.employee_id || '—'}</div>
                </>
              )}>
                {headNext}
                {items.map(placed)}
              </Page>
            ))}
          </div>
        </div>

        {/* The tops of the pages and every piece of the CV column whole, as they would be laid out in the column,
            unseen, for their heights (see paginate) */}
        {!editing && (
          <div ref={measureRef} aria-hidden="true" style={{ position: 'absolute', left: -99999, top: 0, width: MAIN_W, visibility: 'hidden', pointerEvents: 'none', fontFamily: FONT, color: INK }}>
            <div data-head="1" style={{ display: 'flow-root' }}>{head1}</div>
            <div data-head="2" style={{ display: 'flow-root' }}>{headNext}</div>
            {pieces.map(p => (
              <div key={p.key} data-piece={p.key} style={{ display: 'flow-root', position: 'relative' }}>{p.render(0, p.n)}</div>
            ))}
          </div>
        )}

        {!readOnly && (
          <p style={{ margin: '10px 2px 0', fontSize: 12, color: '#9a9aaa' }}>
            A dash (—) is a value still to be linked to the records. What you change is kept for this employee; everything you did not change keeps following the records.
          </p>
        )}
      </div>
    </div>
  )
}
