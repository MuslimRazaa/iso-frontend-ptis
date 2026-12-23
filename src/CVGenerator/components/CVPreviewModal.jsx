import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { X, Download, Pencil, Plus, Trash2, Save, Upload } from 'lucide-react'
import ptisLogo from '/ptisLogo.png'

// The CV of one employee, laid out as the company's CV (Format B with Training Hours): A4 pages with a grey column on
// the left (photo, contact, personal details) and the CV on the right — Education and Training & Certifications first,
// then Field Experience and Training Hours, on page 1 as far as there is room and otherwise on page 2 (a CV that fits
// on one page has no page 2). Operation, Calibration and QHSE CVs show every section; other departments' CVs leave
// out the empty sections of the CV column (see showsAllSections). The photo, contact and personal details are always
// shown.
//
// It opens to read; "Edit" turns every value into a box in its place: what came from the records can be corrected or
// filled in, every list takes extra rows, Personal Details takes extra fields, and whole extra sections can be added.
// Linked so far: the name, designation, location, photo (the ERP's employee files), contact and personal details,
// training & certifications, field
// experience and field training hours (the Job Log), course training hours (the LMS, and the Courses of the ERP's
// Training & Competence, each with its start and end date) and Education (the Qualifications of Training &
// Competence). A saved edit is kept on the server (the page does the saving: onSave).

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
// The PDF's pictures: the page at PDF_SCALE x its screen size, as a JPEG of PDF_QUALITY. Lower is a smaller file.
const PDF_SCALE = 1.6
const PDF_QUALITY = 0.8
const MAX_ZOOM = 1.15         // the most the pages are zoomed on screen (the modal is made just wide enough for it)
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
  certifications: { blank: { course: '', certificate: '', status: '' }, from: 'Test results and certificates from Testing & Certification' },
  jobs:           { blank: { type: '', count: '' }, from: 'Jobs from the Job Log, counted by type' },
  courseHours:    { blank: { course: '', hours: '', start: '', end: '' }, from: 'Hours of each LMS course and Training & Competence course' },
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
    certifications: Array.isArray(p.certifications) ? p.certifications.map(c => ({ course: c.course || '', certificate: c.certificate || '', status: c.status || '' })) : [],
    // The number of jobs, from the Job Log: not the types added up, since a job of two types is in both.
    jobsTotal: p.fieldExperience && p.fieldExperience.total ? String(p.fieldExperience.total) : '',
    jobs: p.fieldExperience && Array.isArray(p.fieldExperience.types) ? p.fieldExperience.types.map(t => ({ type: t.type || '', count: String(t.count ?? '') })) : [],
    // The LMS courses and the Training & Competence courses, each with its start and end date.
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
    { degree: 'B.Tech (Hons) – Mechanical Technology', year: '2014', institute: 'NED University of Engineering & Technology, Karachi', grade: 'CGPA 3.2 / 4.0' },
    { degree: 'Intermediate – Pre-Engineering', year: '2010', institute: 'Government Degree Science College, Karachi', grade: 'Grade A' },
  ],
  certifications: [
    { course: 'Drill String Inspection – DS-1 CAT III-V', certificate: 'DS-1 Drill Stem Inspector', status: 'Passed (92%)' },
    { course: 'Magnetic Particle Inspection', certificate: 'MT Level II – ASNT SNT-TC-1A', status: 'Passed (88%)' },
    { course: 'Ultrasonic Thickness Measurement', certificate: 'UT Thickness Level I', status: 'Passed (85%)' },
    { course: 'OCTG Inspection – API 5CT', certificate: 'OCTG Inspection Practitioner', status: 'Passed (90%)' },
    { course: 'H2S Awareness', certificate: 'H2S Awareness Certificate', status: 'Passed' },
    { course: 'HSE Induction', certificate: 'HSE Induction Certificate', status: 'Passed' },
    { course: 'First Aid & CPR', certificate: 'Certificate pending', status: 'In Progress' },
  ],
  jobs: [
    { type: 'Drill Pipe Inspection', count: '46' }, { type: 'Drill Collars / BHA Inspection', count: '38' },
    { type: 'Tubing & Casing', count: '27' }, { type: 'Stabilizers, Subs & Cross-overs', count: '21' },
    { type: 'Lifting Equipment Inspection', count: '9' }, { type: 'Thread Gauging', count: '7' },
  ],
  courseHours: [
    { course: 'Drill String Inspection – DS-1 CAT III-V', hours: '24' }, { course: 'Magnetic Particle Inspection', hours: '40' },
    { course: 'Ultrasonic Thickness Measurement', hours: '16' }, { course: 'OCTG Inspection – API 5CT', hours: '20' },
    { course: 'H2S Awareness', hours: '8' }, { course: 'HSE Induction', hours: '8' }, { course: 'First Aid & CPR', hours: '8' },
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
const Empty = ({ children }) => <div style={{ fontSize: 12, color: EMPTY, fontStyle: 'italic', padding: '6px 0' }}>{children}</div>

// One A4 page: the grey column with its red bar on top, and the main column with the footer at the bottom.
// `pageRef` is what the PDF is made from; `flat` drops the shadow while it is.
const Page = ({ side, children, n, of, generated, pageRef, flat }) => (
  <div ref={pageRef} style={{ width: PAGE_W, minHeight: PAGE_H, background: '#fff', display: 'flex', boxShadow: flat ? 'none' : '0 4px 20px rgba(20,20,28,0.12)', flexShrink: 0, fontFamily: FONT, color: INK }}>
    <div style={{ width: SIDE_W, background: SIDE_BG, flexShrink: 0, position: 'relative', padding: '0 26px 30px', boxSizing: 'border-box' }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 14, background: BRAND }} />
      <div style={{ paddingTop: 44 }}>{side}</div>
    </div>
    <div style={{ flex: 1, minWidth: 0, padding: '34px 44px 26px 48px', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>
      <div style={{ flex: 1 }}>{children}</div>
      <div style={{ marginTop: 28, paddingTop: 8, borderTop: `1px solid ${RULE}`, display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 9, color: LIGHT, whiteSpace: 'nowrap' }}>
        <span>{COMPANY} &nbsp;|&nbsp; Confidential – personal data &nbsp;|&nbsp; Generated {generated}</span>
        <span>Page {n} of {of}</span>
      </div>
    </div>
  </div>
)

// The file name of a downloaded CV: "CV - Ahmed Raza (EMP-0457).pdf".
const fileNameOf = (name, code) => `CV - ${String(name || 'Employee').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}${code ? ` (${String(code).replace(/[\\/:*?"<>|]+/g, '-')})` : ''}.pdf`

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

  // The PDF: each page as it is shown, on an A4 page of its own (a page that has grown past A4 goes on over the next).
  const photoRef = useRef(null)
  const busy = useRef(false)   // state is stale inside a closure; this stops a second PDF (StrictMode runs effects twice)
  const downloadPdf = async () => {
    if (busy.current) return null
    busy.current = true
    setPrinting(true)
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 60)))   // let the placeholders go first
      await document.fonts?.ready   // the PDF is drawn in Montserrat, not the stand-in shown while it loads
      const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true })
      const W = pdf.internal.pageSize.getWidth()
      const H = pdf.internal.pageSize.getHeight()
      let first = true
      for (const el of pageRefs.current.filter(Boolean)) {
        const canvas = await html2canvas(el, { scale: PDF_SCALE, backgroundColor: '#ffffff', useCORS: true, logging: false })
        const sliceH = Math.floor(canvas.width * (H / W))
        for (let y = 0; y < canvas.height; y += sliceH) {
          const h = Math.min(sliceH, canvas.height - y)
          if (y > 0 && h < 40) break   // a sliver left over from rounding
          const part = document.createElement('canvas')
          part.width = canvas.width; part.height = h
          part.getContext('2d').drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h)
          if (!first) pdf.addPage()
          first = false
          pdf.addImage(part.toDataURL('image/jpeg', PDF_QUALITY), 'JPEG', 0, 0, W, (h * W) / canvas.width)
        }
        // The photo was left out of the page picture (see the frame below) and goes on at its own, full sharpness.
        if (el === pageRefs.current[0] && v.photo && photoRef.current) {
          const page = el.getBoundingClientRect()
          const box = photoRef.current.getBoundingClientRect()
          const k = W / page.width
          const crop = await croppedPhoto(v.photo, box.width / box.height, Math.round(box.width * 3))
          if (crop) {
            pdf.setPage(1)
            pdf.addImage(crop, 'JPEG', (box.left - page.left) * k, (box.top - page.top) * k, box.width * k, box.height * k)
          }
        }
      }
      pdf.save(fileNameOf(v.header.fullName || employee.full_name, employee.employee_id))
      return true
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

  // An hours table of the second page (by course, or by job type).
  // `dated`: each row also has a start and an end date, under its name.
  const hoursTable = (key, title, nameKey, namePh, dated = false) => {
    const rows = v[key]
    const total = sum(rows, 'hours')
    return (
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10.5, fontWeight: 700, paddingBottom: 7, borderBottom: '1.5px solid #555', whiteSpace: 'nowrap' }}>
          <span>{title}</span><span style={{ color: LIGHT, fontWeight: 400 }}>HRS</span>
        </div>
        {listEmpty(key)}
        {rows.map((r, i) => (
          <div key={i} style={{ display: 'flex', alignItems: editing ? 'center' : 'flex-start', gap: 10, padding: '7px 0', borderBottom: `1px solid ${RULE}`, fontSize: 12.5 }}>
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
            <div style={{ width: editing ? 54 : 'auto', fontWeight: 700, textAlign: 'right' }}>{t([key, i, 'hours'], 'Hrs', {}, { inputStyle: { textAlign: 'right' } })}</div>
            {editing && <RemoveBtn onClick={() => removeRow(key, i)} title="Remove this row" />}
          </div>
        ))}
        {(rows.length > 0 || editing) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', fontSize: 12.5, fontWeight: 700 }}>
            <span>Total</span><span style={{ color: BRAND }}>{rows.length ? fmtNum(total) : '—'}</span>
          </div>
        )}
        {addRowBtn(key)}
      </div>
    )
  }

  // Where Field Experience and Training Hours go (see `place` below).
  const fieldBlock = show('field') && (
    <>
              <Heading title="FIELD EXPERIENCE" />
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                {editing
                  ? <div style={{ width: 90 }}><Input value={v.jobsTotal || ''} placeholder={String(sum(v.jobs, 'count') || 'Total')} onChange={x => set(['jobsTotal'], x)} style={{ fontSize: 20, fontWeight: 700, textAlign: 'center' }} /></div>
                  : <span style={{ fontSize: 38, fontWeight: 700, color: hasJobs ? INK : EMPTY }}>{hasJobs ? fmtNum(totalJobs) : '—'}</span>}
                <span style={{ fontSize: 13, color: GREY, lineHeight: 1.35 }}>inspection jobs<br />across {v.jobs.length} job type{v.jobs.length === 1 ? '' : 's'}</span>
              </div>
              {listEmpty('jobs')}
              {v.jobs.map((r, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: editing ? '1fr 70px 22px' : '235px 1fr 44px', alignItems: 'center', gap: editing ? 6 : 0, padding: '8px 0', fontSize: 13 }}>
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
              ))}
              {addRowBtn('jobs')}
    </>
  )

  // Training Hours (the figures and the two tables), then the sections added by hand.
  const showCourse = show('courseHours'), showFieldHrs = show('fieldHours')
  const stats = [
    showCourse && [courseTotal, 'course', BRAND, v.courseHours.length],
    showFieldHrs && [fieldTotal, 'field', ORANGE, v.fieldHours.length],
    showCourse && showFieldHrs && [courseTotal + fieldTotal, 'total', '#3a3a40', v.courseHours.length + v.fieldHours.length],
  ].filter(Boolean)
  const trainingBlock = (
    <>
              {(showCourse || showFieldHrs) && (
                <>
                  <Heading title="TRAINING HOURS" />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 24 }}>
                    {stats.map(([n, label, color, any]) => (
                      <div key={label}>
                        <div style={{ width: 36, height: 4, background: color, marginBottom: 10 }} />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 28, fontWeight: 700, color: any ? INK : EMPTY }}>{any ? fmtNum(n) : '—'}</span>
                          <span style={{ fontSize: 12.5, color: GREY, lineHeight: 1.25, whiteSpace: 'nowrap' }}>{label}<br />training hours</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: editing || !(showCourse && showFieldHrs) ? '1fr' : '1fr 1fr', gap: editing ? 22 : 36, alignItems: 'start' }}>
                    {showCourse && hoursTable('courseHours', 'COURSE TRAINING (BY COURSE)', 'course', 'Course', true)}
                    {showFieldHrs && hoursTable('fieldHours', 'FIELD TRAINING (BY JOB TYPE)', 'type', 'Job type')}
                  </div>
                </>
              )}

              {/* Extra sections, added by hand */}
              {v.extraSections.map((s, i) => (
                <div key={`s-${i}`}>
                  {editing ? (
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
                  )}
                </div>
              ))}
              {editing && (
                <div style={{ marginTop: 26, textAlign: 'center' }}>
                  <AddBtn onClick={() => addRow('extraSections', { title: '', text: '' })}>Add a new section</AddBtn>
                </div>
              )}
    </>
  )

  // Page 1 holds the name, Education and Training & Certifications; after them, as far as the room left allows and
  // in order, Field Experience and then Training Hours (with the sections added by hand):
  //   'all'   both fit on page 1 — the CV is one page;
  //   'field' Field Experience fits, Training Hours opens page 2;
  //   'none'  page 2 starts with Field Experience.
  // Worked out from the sizes as laid out (the blocks are also laid out unseen, below, to be measured). While editing
  // it is left as it was, so a box being typed in does not jump from one page to the other.
  const p1Ref = useRef(null)
  const feRef = useRef(null)
  const trRef = useRef(null)
  const [place, setPlace] = useState('none')
  useLayoutEffect(() => {
    if (editing || !p1Ref.current || !feRef.current || !trRef.current) return
    // offsetHeight is the height as laid out, whatever the on-screen zoom is.
    const used = p1Ref.current.offsetHeight
    const fe = feRef.current.offsetHeight
    const tr = trRef.current.offsetHeight
    setPlace(used + fe + tr <= PAGE_ROOM ? 'all' : used + fe <= PAGE_ROOM ? 'field' : 'none')
  }, [editing, fullCv, v.header, v.education, v.certifications, v.jobs, v.jobsTotal, v.courseHours, v.fieldHours, v.extraSections])
  const pages = place === 'all' ? 1 : 2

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

        {/* The pages (one or two), as a document viewer shows them */}
        <div ref={viewerRef} style={{ overflow: 'auto', flex: '1 1 auto', minHeight: 0, background: '#e6e6ec', borderRadius: 12, padding: VIEWER_PAD }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, width: 'max-content', margin: '0 auto', zoom: printing ? 1 : fit }}>

            {/* ══ PAGE 1 ══ */}
            <Page n={1} of={pages} generated={generated} pageRef={el => { pageRefs.current[0] = el }} flat={printing} side={(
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
              <div ref={p1Ref} style={{ display: 'flow-root' }}>
              {/* Name, designation and the line under them, with the logo on the right */}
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

              {show('education') && <>
              <Heading title="EDUCATION" />
              {listEmpty('education')}
              {v.education.map((r, i, rows) => (
                <div key={i} style={rowLine(i, rows)}>
                  {editing ? (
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
                  )}
                </div>
              ))}
              {addRowBtn('education')}
              </>}

              {show('certifications') && <>
              <Heading title="TRAINING & CERTIFICATIONS" right={v.certifications.length ? `${v.certifications.length} course${v.certifications.length === 1 ? '' : 's'}` : null} />
              {listEmpty('certifications')}
              {v.certifications.map((r, i, rows) => (
                <div key={i} style={rowLine(i, rows)}>
                  {editing ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {t(['certifications', i, 'course'], 'Course / Test')}
                        <div style={{ width: 130, flexShrink: 0 }}>{t(['certifications', i, 'status'], 'Passed (90%)')}</div>
                        <RemoveBtn onClick={() => removeRow('certifications', i)} title="Remove this row" />
                      </div>
                      <div style={{ paddingRight: 22 }}>{t(['certifications', i, 'certificate'], 'Certificate name')}</div>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 14, fontWeight: 700 }}>
                        <span>{r.course || '—'}</span>
                        <span style={{ color: r.status && !passed(r.status) ? BRAND : INK, whiteSpace: 'nowrap' }}>{r.status}</span>
                      </div>
                      <div style={{ fontSize: 12, color: GREY, marginTop: 3 }}>{r.certificate}</div>
                    </>
                  )}
                </div>
              ))}
              {addRowBtn('certifications')}
              </>}
              </div>
              {place !== 'none' && fieldBlock}
              {place === 'all' && trainingBlock}
            </Page>

            {/* ══ PAGE 2 (only when page 1 has no room for all of it) ══ */}
            {place !== 'all' && <Page n={2} of={pages} generated={generated} pageRef={el => { pageRefs.current[1] = el }} flat={printing} side={(
              <>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{name || '—'}</div>
                <div style={{ fontSize: 12, fontWeight: 700, color: BRAND, marginTop: 6 }}>{v.header.designation || <span style={{ color: EMPTY }}>—</span>}</div>
                <div style={{ fontSize: 12, color: GREY, marginTop: 4 }}>{employee.employee_id || '—'}</div>
              </>
            )}>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <img src={ptisLogo} alt="PTIS" style={{ height: 52, objectFit: 'contain' }} />
              </div>
              <Rule />

              {place === 'none' && fieldBlock}
              {trainingBlock}
            </Page>}
          </div>
        </div>

        {/* Field Experience and Training Hours as they would be laid out in the CV column, unseen, for their heights */}
        {!editing && (
          <>
            <div ref={feRef} aria-hidden="true" style={{ position: 'absolute', left: -99999, top: 0, width: MAIN_W, visibility: 'hidden', display: 'flow-root', pointerEvents: 'none', fontFamily: FONT, color: INK }}>
              {fieldBlock}
            </div>
            <div ref={trRef} aria-hidden="true" style={{ position: 'absolute', left: -99999, top: 0, width: MAIN_W, visibility: 'hidden', display: 'flow-root', pointerEvents: 'none', fontFamily: FONT, color: INK }}>
              {trainingBlock}
            </div>
          </>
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
