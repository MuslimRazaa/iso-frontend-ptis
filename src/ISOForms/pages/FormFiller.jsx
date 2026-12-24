import React, { useEffect, useRef, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import FormLayoutView from '../components/FormLayoutView'
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom'
import API_BASE_URL, { API_ENDPOINTS } from '../../config/api'
import { Eye, Download, Trash2 } from 'lucide-react'
import { ActionButton, ActionButtons } from '../../components/ActionButton'
import DynamicField from '../components/DynamicField'
import TemplatePreviewModal from '../components/TemplatePreviewModal'
import { isFieldEmpty, signaturesToStamp, nowDateTimeValue, rowOfField, hasContent, serialValues, scoreValues } from '../utils/fieldHelpers'
import { SEED_TEMPLATES, SEED_VERSION, SEED_EMPLOYEES } from '../seedTemplates'
import { ensureSeeded, getOfflineTemplates, getOfflineTemplate, addOfflineEntry } from '../utils/offlineStore'
import { getCurrentEmployeeId } from '../utils/currentEmployee'
import { resolveSignerName, stampSignature } from '../utils/signature'
import { fileToDataUrl } from '../utils/fileToDataUrl'
import { viewAttachment, downloadAttachment } from '../utils/attachments'
import EmployeeMultiPicker from '../components/EmployeeMultiPicker'
import { showToast } from '../../components/Toast'
import StyledSelect from '../../components/StyledSelect'
import { getActorId, getActorName } from '../../utils/actorIdentity'
import { base64ToBytes } from '../utils/base64'
import { PAGES_KEY, pageCountOf, pageKey, compactPages, valuesForPage } from '../utils/formPages'

// One column per ~340px of available width, so the same markup is a single
// column on a laptop-narrow pane and four across on a wide monitor.
const FIELD_COLUMNS = 'repeat(auto-fit, minmax(340px, 1fr))'


// A saved form's name is the template's name plus the submitter's label in brackets:
// "First Aid Box Checklist (First Floor)" -> { base: "First Aid Box Checklist", label: "First Floor" }.
const splitEntryName = (name) => {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(String(name || ''))
  return m && m[1] ? { base: m[1], label: m[2].trim() } : { base: String(name || ''), label: '' }
}

function FormFiller() {
  // The same screen fills a new form (`new/:templateId`) and revises a
  // submitted one (`entries/:id/edit`) — the fields, validation and layout are
  // identical, and a second copy of them would drift.
  const { templateId, id: entryId } = useParams()
  const isEdit = Boolean(entryId)
  const navigate = useNavigate()
  const location = useLocation()
  const isUserSide = location.pathname.startsWith('/user')
  const base = isUserSide ? '/user/iso-forms' : '/iso-forms'

  const isAdmin = !isUserSide || (() => {
    try { return JSON.parse(localStorage.getItem('userPermissions') || '{}').iso_forms_admin === true } catch { return false }
  })()

  const [templates, setTemplates] = useState([])
  const [templateSearch, setTemplateSearch] = useState('')
  // The blank template PDF being looked at (from the picker or from the form itself).
  const [previewTemplate, setPreviewTemplate] = useState(null)
  const [template, setTemplate] = useState(null)
  const [loadingTemplates, setLoadingTemplates] = useState(!templateId && !entryId)
  const [loadingTemplate, setLoadingTemplate] = useState(Boolean(templateId))

  const [entry, setEntry] = useState(null)
  const [loadingEntry, setLoadingEntry] = useState(isEdit)
  // Attachments already stored on the entry; the backend keeps exactly these.
  const [storedAttachments, setStoredAttachments] = useState([])

  const [values, setValues] = useState({})
  const [attachments, setAttachments] = useState([])
  const [employees, setEmployees] = useState([])
  // One entry per approval role: { [role_key]: employee_id }. A template with
  // no named roles still has exactly one — the legacy 'approver' role — so
  // this always has at least one key once a template has loaded.
  const [roleApprovers, setRoleApprovers] = useState({})
  // Roles already decided (approved/rejected) when editing — their assignee
  // can't be changed here (the backend leaves a decided role's row alone on
  // resync, so letting the picker imply otherwise would be misleading).
  const [decidedRoles, setDecidedRoles] = useState({})
  // A form can be changed while it waits for its approvers (Pending) or, when it needs none, while it is In Process.
  // Once any approver has approved or rejected it, or it has been Submitted, it is the filed record and no one edits it.
  const editLocked = isEdit && Boolean(entry) && (!['pending', 'in_process'].includes(entry.status || 'pending') || (Array.isArray(entry.approvals) && entry.approvals.some(a => ['approved', 'rejected'].includes(a.status))))
  const lockedMessage = entry && entry.status === 'submitted'
    ? 'This form has already been submitted, so it can no longer be edited.'
    : 'This form has already been approved or rejected, so it can no longer be edited.'


  const [submitting, setSubmitting] = useState(false)
  // The optional name shown in brackets after the form name (edit mode keeps it editable).
  const [editLabel, setEditLabel] = useState('')
  const [askLabel, setAskLabel] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  // Pages: a form with one printed page can be given more ("Add page"), each a copy of the page filled in on its own.
  const [activePage, setActivePage] = useState(1)
  const [singlePage, setSinglePage] = useState(false)
  const pageCount = pageCountOf(values)
  const addPageOnLoad = useRef(new URLSearchParams(location.search).get('addPage') === '1')
  // A template that needs no approval is not filed at once: it is saved as In Process, so it can still be
  // changed or given more pages, and its author submits it from the form's own page.
  const savesInProcess = !isEdit && template?.requiresApproval === false

  // Template picker (when no templateId is in the URL)
  useEffect(() => {
    if (templateId || entryId) return
    fetch(API_ENDPOINTS.ISO_FORMS_TEMPLATES)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => {
        const rows = json?.data ?? json
        if (!Array.isArray(rows)) throw new Error('bad response')
        setTemplates(rows)
        setOffline(false)
      })
      .catch(() => {
        ensureSeeded(SEED_TEMPLATES, SEED_VERSION)
        setTemplates(getOfflineTemplates())
        setOffline(true)
      })
      .finally(() => setLoadingTemplates(false))
  }, [templateId, entryId])

  // Load the form being revised, and prefill from what was submitted.
  useEffect(() => {
    if (!entryId) return
    let active = true
    fetch(`${API_ENDPOINTS.ISO_FORMS_ENTRIES}/${entryId}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => {
        if (!active) return
        setEntry(json)
        setEditLabel(splitEntryName(json.template_name).label)
        const parsed = typeof json.form_data === 'string' ? JSON.parse(json.form_data || '{}') : (json.form_data || {})
        setValues(parsed && typeof parsed === 'object' ? parsed : {})
        const approvals = Array.isArray(json.approvals) ? json.approvals : []
        if (approvals.length) {
          setRoleApprovers(Object.fromEntries(approvals.map(a => [a.role_key, a.approver_employee_id != null ? String(a.approver_employee_id) : ''])))
          setDecidedRoles(Object.fromEntries(approvals.filter(a => ['approved', 'rejected'].includes(a.status)).map(a => [a.role_key, true])))
        } else if (json.related_employee_id) {
          // Pre-migration entry with no approvals rows yet (shouldn't happen
          // once the backfill has run, but keeps this screen from breaking).
          setRoleApprovers({ approver: String(json.related_employee_id) })
        }
        const files = typeof json.attachments === 'string' ? JSON.parse(json.attachments || '[]') : (json.attachments || [])
        setStoredAttachments(Array.isArray(files) ? files : [])
      })
      .catch(() => { if (active) setError('Could not load this form.') })
      .finally(() => { if (active) { setLoadingEntry(false); setLoadingTemplate(true) } })
    return () => { active = false }
  }, [entryId])

  // Load the selected template's field schema
  const schemaId = templateId || entry?.template_id
  useEffect(() => {
    if (!schemaId) return
    let active = true
    const applyTemplate = (json, isOffline) => {
      if (!active || !json) return
      const parsedFields = typeof json.fields === 'string' ? JSON.parse(json.fields) : json.fields
      const fields = Array.isArray(parsedFields) ? parsedFields.map(f => ({ owner: 'requester', ...f })) : []
      // Only the requester fills fields at submission time — approver fields
      // (e.g. Impact Analysis, Closing Details) are filled in at decision time.
      // A field listed twice under one id (a template that was duplicated) is one input.
      const seenIds = new Set()
      const requesterFields = fields.filter(f => (f.owner || 'requester') === 'requester' && !seenIds.has(f.id) && seenIds.add(f.id))
      setTemplate({ ...json, fields: requesterFields })
      setOffline(isOffline)
      // A new form opens with "Date & Time" fields already set to now. It is only a
      // starting point — the person can change it — and a form being revised keeps
      // what it was submitted with.
      // A "Date & Time" in a register row is left out: it is set when that row is first
      // filled in (see setFieldValue), so rows nobody uses stay empty — and unsigned.
      if (!entryId) {
        const now = nowDateTimeValue()
        const stamped = requesterFields.filter(f => f.type === 'datetime' && !rowOfField(requesterFields, f))
        if (stamped.length) setValues(prev => ({ ...Object.fromEntries(stamped.map(f => [f.id, now])), ...prev }))
      }
    }
    fetch(`${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${schemaId}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => applyTemplate(json, false))
      .catch(() => {
        ensureSeeded(SEED_TEMPLATES, SEED_VERSION)
        applyTemplate(getOfflineTemplate(schemaId), true)
      })
      .finally(() => { if (active) setLoadingTemplate(false) })
    return () => { active = false }
  }, [schemaId, entryId])

  // Only a form printed on one page can be given more pages.
  useEffect(() => {
    if (!template?.originalPdf) { setSinglePage(false); return undefined }
    let active = true
    PDFDocument.load(base64ToBytes(template.originalPdf), { ignoreEncryption: true })
      .then(d => { if (active) setSinglePage(d.getPageCount() === 1) })
      .catch(() => { if (active) setSinglePage(false) })
    return () => { active = false }
  }, [template?.originalPdf])

  // Pre-fill a role's picker from the template's saved default employee, once
  // the template is in. This is only a suggestion — never overwrites a value
  // already set, since editing an existing entry already prefilled
  // roleApprovers from its saved approvals, and a role the requester has
  // already picked by hand should not be silently swapped out from under them.
  useEffect(() => {
    if (!template) return
    const roles = template.approvalRoles?.length ? template.approvalRoles : []
    const toFill = roles.filter(r => r.defaultEmployeeId && !roleApprovers[r.key])
    if (!toFill.length) return
    setRoleApprovers(prev => {
      const next = { ...prev }
      for (const role of toFill) {
        if (next[role.key]) continue
        next[role.key] = String(role.defaultEmployeeId)
      }
      return next
    })
  }, [template, roleApprovers])

  // Employees list, for the related-employee (approver) picker
  useEffect(() => {
    fetch(API_ENDPOINTS.EMPLOYEES)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => {
        if (!Array.isArray(json) || json.length === 0) throw new Error('empty')
        setEmployees(json)
      })
      .catch(() => setEmployees(SEED_EMPLOYEES))
  }, [])

  // Who a signature field signs as when its name is left blank. Resolved here
  // so the field can offer it as a placeholder, and used again on submit.
  const [myEmployeeId, setMyEmployeeId] = useState(null)
  useEffect(() => { getCurrentEmployeeId().then(setMyEmployeeId) }, [])
  const signerName = resolveSignerName({ employees, employeeId: myEmployeeId })

  // Designations by employee id, for the Designation field.
  const [designations, setDesignations] = useState({})
  useEffect(() => {
    fetch(`${API_ENDPOINTS.EMPLOYEES}/designations`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => { if (json && typeof json === 'object') setDesignations(json) })
      .catch(() => {})
  }, [])

  // Which Employee Picker a Designation (or a Signature) field follows. A register has one picker per row, and
  // the designation and signature on that printed line belong to it: the picker on the same line of the PDF,
  // else the one in the same numbered row. A Designation with neither goes with the closest picker above it
  // in the form (a plain form has just the one); `strict` (a Signature) does not guess like that.
  const pickerFor = (own, field, strict = false) => {
    const pickers = own.filter(f => f.type === 'employee')
    const at = field.pdfCoords
    const midY = (c) => Number(c.y) + (Number(c.height) || 0) / 2
    if (at && Number.isFinite(Number(at.y))) {
      const same = pickers
        .filter(p => p.pdfCoords && p.pdfCoords.page === at.page && Number.isFinite(Number(p.pdfCoords.y))
          && Math.abs(midY(p.pdfCoords) - midY(at)) <= 10)
        .sort((a, b) => Math.abs(Number(a.pdfCoords.x) - Number(at.x)) - Math.abs(Number(b.pdfCoords.x) - Number(at.x)))[0]
      if (same) return same
    }
    const row = rowOfField(own, field)
    const inRow = row && row.find(f => f.type === 'employee')
    if (inRow) return inRow
    if (strict) return null
    const i = own.indexOf(field)
    for (let j = i - 1; j >= 0; j--) if (own[j].type === 'employee') return own[j]
    return pickers[0] || null
  }

  // A signature shows the name without a title: "Mr Abdul Qadeer" signs as "Abdul Qadeer".
  const signingName = (employeeId) => {
    const e = employees.find(x => String(x.id) === String(employeeId))
    return String((e && (e.full_name || e.name)) || '').replace(/^\s*(mr|mrs|miss|ms)\b\.?\s*/i, '').replace(/\s+/g, ' ').trim()
  }

  // What a requester's own fields start as: an Employee Picker holds whoever is logged
  // in, and a Designation field holds the designation of whoever that picker has.
  // Only a new form, and only until the person changes them.
  useEffect(() => {
    if (isEdit || !template || !myEmployeeId) return
    setValues(prev => {
      let next = prev
      const own = (template.fields || []).filter(f => (f.owner || 'requester') === 'requester')
      // Only the first picker: a register has one per row, and its other rows are for the other people.
      const firstPicker = own.find(f => f.type === 'employee')
      if (firstPicker && !next[firstPicker.id]) next = { ...next, [firstPicker.id]: String(myEmployeeId) }
      for (const f of own) {
        if (f.type !== 'designation') continue
        const mine = pickerFor(own, f)
        const who = mine ? next[mine.id] : myEmployeeId
        if (mine && !next[mine.id]) continue
        const d = designations[who] || ''
        if (d && next[f.id] !== d) next = { ...next, [f.id]: d }
      }
      return next
    })
  }, [template, myEmployeeId, designations, isEdit])

  const setFieldValue = (fieldId, val) => setValues(prev => {
    const k = (id) => pageKey(id, activePage)   // the key this page keeps the field's value under
    const next = { ...prev, [k(fieldId)]: val }
    const changed = (template?.fields || []).find(f => f.id === fieldId)
    const own = (template?.fields || []).filter(f => (f.owner || 'requester') === 'requester')
    if (changed && changed.type === 'employee') {
      // Every designation that follows this picker (the one in its row, in a register) takes the new person's.
      const d = designations[val] || ''
      for (const f of own) if (f.type === 'designation' && pickerFor(own, f)?.id === fieldId) next[k(f.id)] = d
      // The signature on the same line takes the name too (the date is stamped when the form is submitted).
      const who = signingName(val)
      for (const f of own) {
        if (f.type !== 'signature' || pickerFor(own, f, true)?.id !== fieldId) continue
        const cur = prev[k(f.id)]
        if (cur && typeof cur === 'object' && cur.at) continue   // already signed: a revision does not re-sign it
        if (who) next[k(f.id)] = { name: who }
        else delete next[k(f.id)]
      }
    }
    // The first thing entered in a register row dates the row; the person can still change it.
    if (changed && changed.type !== 'datetime' && hasContent(val)) {
      const mates = rowOfField(own, changed)
      for (const f of mates || []) if (f.type === 'datetime' && !next[k(f.id)]) next[k(f.id)] = nowDateTimeValue()
    }
    // S.No boxes number their row once something is entered on it, and go blank again when it is emptied.
    const allFields = template?.fields || []
    if (allFields.some(f => f.type === 'serial')) {
      const serials = serialValues(allFields, valuesForPage(next, allFields, activePage), activePage)
      for (const [id, v] of Object.entries(serials)) { if (v) next[k(id)] = v; else delete next[k(id)] }
    }
    // Score % boxes add up the ticked rating rows as they are ticked.
    if (allFields.some(f => f.type === 'score')) {
      const scores = scoreValues(allFields, valuesForPage(next, allFields, activePage))
      for (const [id, v] of Object.entries(scores)) { if (v) next[k(id)] = v; else delete next[k(id)] }
    }
    return next
  })

  // Location presets: a saved set of the form's location boxes (see the template builder). Each page picks its own.
  // A long preset carries on over more pages: picking it adds them; "Add page" by hand gives an empty page.
  const presets = template?.locationPresets || []
  const [pickedPreset, setPickedPreset] = useState({})   // { page: preset name }
  // The preset's values for the page it starts on and, when it is a long one, for the pages after it.
  const presetValues = (name, startPage) => {
    const preset = presets.find(p => p.name === name)
    if (!preset) return { values: {}, pages: 0 }
    const sets = [preset.values || {}, ...((singlePage ? preset.more : []) || [])]
    const out = {}
    sets.forEach((set, i) => { for (const [id, v] of Object.entries(set)) out[pageKey(id, startPage + i)] = v })
    return { values: out, pages: sets.length }
  }
  // What each page was last filled from: { startPage: { name, pages } }, so that choosing a shorter preset instead
  // takes back the pages the longer one had brought in.
  const [appliedPreset, setAppliedPreset] = useState({})
  // A page is "untouched" while it still holds exactly what that preset put there and nothing else.
  const pageHoldsOnly = (vals, page, set) => (template?.fields || []).every(f => {
    const v = vals[pageKey(f.id, page)]
    return set[f.id] !== undefined ? String(v ?? '') === String(set[f.id]) : !hasContent(v)
  })
  const applyPreset = (name) => {
    setPickedPreset(prev => ({ ...prev, [activePage]: name }))
    if (!name) return
    const { values: filled, pages } = presetValues(name, activePage)
    const last = Math.min(20, activePage + pages - 1)
    if (activePage + pages - 1 > 20) showToast('A form can have at most 20 pages, so the rest of this location list was left out.', 'error')
    const before = appliedPreset[activePage]
    const oldPreset = before ? presets.find(p => p.name === before.name) : null
    const oldSets = oldPreset ? [oldPreset.values || {}, ...((singlePage ? oldPreset.more : []) || [])] : []
    // Worked out from the values on screen now (not inside an updater, which React may run twice).
    let next = values
    let removed = 0
    // Pages the earlier preset added that this one does not need — only while nobody has written on them.
    for (let q = activePage + oldSets.length - 1; q >= activePage + pages; q--) {
      if (q <= pageCountOf(next) && pageHoldsOnly(next, q, oldSets[q - activePage] || {})) { next = withoutPage(next, q); removed += 1 }
    }
    // A preset that carries on over more pages brings those pages in by itself.
    setValues({ ...next, ...filled, ...(last > pageCountOf(next) ? { [PAGES_KEY]: String(last) } : null) })
    setAppliedPreset(prev => ({ ...prev, [activePage]: { name, pages } }))
    if (removed) showToast(removed + ' extra page' + (removed === 1 ? '' : 's') + ' from the earlier location list removed.', 'success')
  }
  const addPage = () => {
    if (pageCount >= 20) { showToast('A form can have at most 20 pages.', 'error'); return }
    const n = pageCount + 1
    setValues(prev => {
      const next = { ...prev, [PAGES_KEY]: String(n) }
      // The new page starts with what the first page already says outside its table (date, venue, type of
      // training …): only the register rows are for new entries. Signatures and S.No are never copied.
      const own = (template?.fields || []).filter(f => (f.owner || 'requester') === 'requester')
      const hasRows = own.some(f => rowOfField(own, f))
      for (const f of hasRows ? own : []) {
        if (['signature', 'serial', 'score', 'autonumber'].includes(f.type) || rowOfField(own, f)) continue
        if (hasContent(prev[f.id]) && next[pageKey(f.id, n)] === undefined) next[pageKey(f.id, n)] = prev[f.id]
      }
      return next
    })
    setActivePage(n)
  }
  // The values with one page taken out: the pages after it move up one.
  const withoutPage = (prev, page) => {
    const ids = (template?.fields || []).map(f => f.id)
    const count = pageCountOf(prev)
    const next = { ...prev }
    for (let q = page; q < count; q++) {
      for (const id of ids) {
        const from = pageKey(id, q + 1), to = pageKey(id, q)
        if (prev[from] !== undefined) next[to] = prev[from]; else delete next[to]
      }
    }
    for (const id of ids) delete next[pageKey(id, count)]
    if (count - 1 <= 1) delete next[PAGES_KEY]; else next[PAGES_KEY] = String(count - 1)
    return next
  }
  const removePage = (page) => {
    setValues(prev => withoutPage(prev, page))
    setActivePage(a => Math.max(1, Math.min(a, pageCount - 1)))
  }
  // Opened from a form's page with "Add page": one more page is ready as soon as the form has loaded.
  useEffect(() => {
    if (!addPageOnLoad.current || !singlePage || loadingEntry || loadingTemplate || editLocked) return
    addPageOnLoad.current = false
    addPage()
  })   // eslint-disable-line react-hooks/exhaustive-deps

  const addAttachment = () => setAttachments(prev => [...prev, null])
  const updateAttachment = (index, file) =>
    setAttachments(prev => prev.map((f, i) => (i === index ? file : f)))
  const removeAttachment = (index) =>
    setAttachments(prev => prev.filter((_, i) => i !== index))

  // `label` is the optional name asked for when a new form is submitted; undefined means
  // "not asked yet", so the prompt opens once the form itself has passed validation.
  const handleSubmit = async (e, label) => {
    e.preventDefault()
    setError('')

    if (!template) return
    // The completed form is produced by drawing values onto the template's own
    // PDF, so a template without one has nothing to produce.
    if (!template.originalPdf) {
      setError('This template has no PDF attached, so a completed form cannot be generated. Ask an admin to edit the template and import its PDF first.')
      return
    }
    const missing = template.fields.filter(f => f.required && isFieldEmpty(f, values[f.id]))
    if (missing.length) { setError(`Please fill: ${missing.map(f => f.label).join(', ')}`); return }
    // A template that needs no approval asks for no approver at all.
    const roles = template.requiresApproval === false ? [] : (template.approvalRoles?.length ? template.approvalRoles : [{ key: 'approver', label: 'Approver' }])
    const missingRole = roles.find(r => !roleApprovers[r.key])
    if (missingRole) { setError(`Please select who fills the "${missingRole.label || missingRole.key}" role.`); return }
    if (!isEdit && label === undefined) { setLabelDraft(''); setAskLabel(true); return }
    setAskLabel(false)

    setSubmitting(true)
    // One row per role — who it's assigned to, by name (the backend has no
    // auth session, so names are sent explicitly rather than looked up there).
    const approvals = roles.map(r => {
      const ids = String(roleApprovers[r.key] || '').split(',').filter(Boolean)
      const names = ids.map(id => { const emp = employees.find(e => String(e.id) === id); return emp?.full_name || emp?.name || id })
      return {
        role_key: r.key,
        role_label: r.label || r.key,
        approver_employee_id: roleApprovers[r.key],
        approver_employee_name: names.join(', '),
      }
    })
    const resolvedEmployeeId = await getCurrentEmployeeId()

    // Seal the requester's signature fields: the date is stamped now, and the
    // name is whatever was typed on the form, falling back to whoever is logged
    // in. A signature that already carries a date is left alone — revising a
    // form corrects what it says, it does not re-sign it under a later date.
    const myName = resolveSignerName({ employees, employeeId: resolvedEmployeeId })
    const signedValues = { ...values }
    // A row left completely empty is not signed. Each page is signed on its own.
    for (let page = 1; page <= pageCount; page++) {
      // The S.No of every row that has something in it (also rows filled by a location list).
      for (const [id, v] of Object.entries(serialValues(template.fields, valuesForPage(values, template.fields, page), page))) {
        const key = pageKey(id, page)
        if (v) signedValues[key] = v; else delete signedValues[key]
      }
      for (const [id, v] of Object.entries(scoreValues(template.fields, valuesForPage(values, template.fields, page)))) {
        const key = pageKey(id, page)
        if (v) signedValues[key] = v; else delete signedValues[key]
      }
      const toStamp = signaturesToStamp(template.fields, valuesForPage(values, template.fields, page))
      for (const field of template.fields) {
        if (field.type !== 'signature' || !toStamp.has(field.id)) continue
        const key = pageKey(field.id, page)
        signedValues[key] = stampSignature(signedValues[key], myName)
      }
    }
    // Pages after the first with nothing written on them are left out (no blank pages in the PDF).
    // In a form with register rows, an extra page counts only when one of its rows was filled in (the header
    // values it was started with do not make it a page of its own).
    const rowFields = template.fields.filter(f => (f.owner || 'requester') === 'requester')
    const hasRows = rowFields.some(f => rowOfField(rowFields, f))
    const finalValues = compactPages(signedValues, template.fields, (f, v) =>
      !isFieldEmpty(f, v) && f.type !== 'serial' && f.type !== 'score' && f.type !== 'autonumber' && (!hasRows || Boolean(rowOfField(rowFields, f))))

    // ── Revising an existing form ───────────────────────────────────────────
    // No offline fallback here: the form already exists on the server, so a
    // failed save must be reported rather than written to the demo store where
    // the entries list — which reloads from the server — would never show it.
    if (isEdit) {
      if (editLocked) { setError(lockedMessage); return }
      try {
        const body = new FormData()
        body.append('form_data', JSON.stringify(finalValues))
        body.append('approvals', JSON.stringify(approvals))
        const { base: baseName } = splitEntryName(entry?.template_name || template.name)
        const trimmedLabel = editLabel.trim()
        body.append('template_name', trimmedLabel ? `${baseName} (${trimmedLabel})` : baseName)
        body.append('keep_attachments', JSON.stringify(storedAttachments.map(a => a.file_path)))
        if (isAdmin) body.append('admin', '1')
        if (resolvedEmployeeId || localStorage.getItem('userEmail')) {
          body.append('editor', resolvedEmployeeId || localStorage.getItem('userEmail'))
        }
        attachments.forEach(file => { if (file) body.append('attachments', file) })

        const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_ENTRIES}/${entryId}`, { method: 'PUT', body })
        if (!res.ok) {
          const failed = await res.json().catch(() => ({}))
          const message = failed.error || `Could not save the changes (HTTP ${res.status}).`
          showToast(message, 'error')
          setSubmitting(false)
          return
        }
      } catch {
        const message = 'Could not reach the server to save the changes.'
        showToast(message, 'error')
        setSubmitting(false)
        return
      }
      setSubmitting(false)
      showToast('Changes saved.', 'success')
      navigate(`${base}/entries/${entryId}`)
      return
    }

    const createdBy = resolvedEmployeeId || getActorId()
    const createdByName = getActorName()
    // "First Aid Box Checklist" + "First Floor" -> "First Aid Box Checklist (First Floor)"
    const entryName = label && label.trim() ? `${template.name || ''} (${label.trim()})` : (template.name || '')
    let goTo = `${base}/entries`
    try {
      const formData = new FormData()
      formData.append('template_id', template.id)
      formData.append('template_name', entryName)
      formData.append('form_data', JSON.stringify(finalValues))
      formData.append('approvals', JSON.stringify(approvals))
      if (createdBy) formData.append('created_by', createdBy)
      if (createdByName) formData.append('created_by_name', createdByName)
      attachments.forEach(file => { if (file) formData.append('attachments', file) })

      const res = await fetch(API_ENDPOINTS.ISO_FORMS_ENTRIES, { method: 'POST', body: formData })
      if (!res.ok) throw new Error('submit failed')
      const created = await res.json().catch(() => null)
      if (created && created.status === 'in_process' && created.id != null) {
        // Not filed yet: it opens on its own page, where it can be edited, given more pages, and submitted.
        showToast('Saved as In Process. Edit it or add pages if you need to, then submit it.', 'success')
        goTo = `${base}/entries/${created.id}`
      } else {
        showToast('Form submitted.', 'success')
      }
    } catch {
      // No backend yet — record the submission in the local demo store instead.
      // Inline the actual file content as a data URL so "View" works without a backend.
      const storedAttachments = await Promise.all(
        attachments.filter(Boolean).map(async (f) => ({
          file_name: f.name,
          file_path: '',
          data_url: await fileToDataUrl(f),
        }))
      )
      const primary = approvals[0] || {}
      addOfflineEntry({
        id: `local-${Date.now()}`,
        template_id: template.id,
        template_name: entryName,
        form_data: JSON.stringify(finalValues),
        related_employee_id: primary.approver_employee_id || '',
        related_employee_name: primary.approver_employee_name || '',
        approvals: approvals.map(a => ({ ...a, status: 'pending' })),
        created_by: resolvedEmployeeId || getActorId(),
        created_by_name: getActorName(),
        status: approvals.length ? 'pending' : 'in_process',
        remarks: '',
        attachments: JSON.stringify(storedAttachments),
        created_at: new Date().toISOString(),
      })
      showToast('Could not reach the server — saved to this browser only (demo mode).', 'error')
    } finally {
      setSubmitting(false)
    }
    navigate(goTo)
  }

  // ── Template picker screen ──────────────────────────────────────
  if (!templateId && !entryId) {
    return (
      <div style={{ padding: 'clamp(24px, 4vw, 48px)' }}>
        <p className="eyebrow" style={{ margin: 0 }}>ISO Forms</p>
        <h1 style={{ margin: '4px 0 24px', fontSize: 26, fontWeight: 800, color: '#14141c' }}>Choose a Form to Fill</h1>

        {offline && (
          <div style={{ background: '#fff7e6', border: '1px solid #ffe1a8', color: '#92660a', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
            Demo mode — showing templates saved in this browser since the backend isn't connected yet.
          </div>
        )}
        {error && (
          <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
            {error}
          </div>
        )}

        {!loadingTemplates && templates.length > 0 && (
          <div style={{ position: 'relative', maxWidth: 360, marginBottom: 20 }}>
            <svg viewBox="0 0 20 20" fill="none" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', width: 16, height: 16, color: '#9a9aaa', pointerEvents: 'none' }}>
              <circle cx="8.5" cy="8.5" r="5.75" stroke="currentColor" strokeWidth="1.5"/>
              <path d="M12.5 12.5L16 16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
            <input
              type="text"
              value={templateSearch}
              onChange={(e) => setTemplateSearch(e.target.value)}
              placeholder="Search forms by name, code or description…"
              style={{
                width: '100%', boxSizing: 'border-box', padding: '12px 14px 12px 40px',
                border: '1px solid #e0e0e6', borderRadius: 12, fontSize: 14, outline: 'none',
                color: '#14141c',
              }}
            />
          </div>
        )}

        {loadingTemplates ? (
          <div style={{ color: '#7a7a8c' }}>Loading…</div>
        ) : templates.length === 0 ? (
          <div style={{ color: '#7a7a8c' }}>No form templates have been created yet.</div>
        ) : (() => {
          const q = templateSearch.trim().toLowerCase()
          const filteredTemplates = q
            ? templates.filter(t => [t.name, t.description, t.form_code].filter(Boolean).join(' ').toLowerCase().includes(q))
            : [...templates]
          filteredTemplates.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base', numeric: true }))
          return filteredTemplates.length === 0 ? (
            <div style={{ color: '#7a7a8c' }}>No forms match "{templateSearch}".</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
              {filteredTemplates.map(t => (
                <div key={t.id} className="panel form-template-card" style={{ padding: 20, height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <Link to={`${base}/new/${t.id}`} style={{ textDecoration: 'none', flex: 1 }}>
                    <div style={{ fontWeight: 700, color: '#14141c', marginBottom: 6 }}>{t.name}</div>
                    <div style={{ fontSize: 13, color: '#7a7a8c' }}>{t.description || 'No description'}</div>
                  </Link>
                  <button type="button" className="ghost-btn small" onClick={() => setPreviewTemplate(t)}
                    style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Eye size={14} /> View template
                  </button>
                </div>
              ))}
            </div>
          )
        })()}
        {previewTemplate && <TemplatePreviewModal template={previewTemplate} onClose={() => setPreviewTemplate(null)} />}
      </div>
    )
  }

  // The people this role may be given to: everyone, unless the template limited it to
  // some departments and/or some named people. Anyone already picked (say on an
  // older form) stays in the list so their name still shows.
  const pickableFor = (role) => {
    const depts = new Set((role.allowedDepartments || []).map(d => String(d).trim().toLowerCase()))
    const ids = new Set((role.allowedEmployeeIds || []).map(String))
    if (!depts.size && !ids.size) return employees
    const already = new Set(String(roleApprovers[role.key] || '').split(',').filter(Boolean))
    return employees.filter(e => ids.has(String(e.id)) || already.has(String(e.id))
      || depts.has(String(e.department_name || e.department || '').trim().toLowerCase()))
  }

  const renderField = (field) => (
    <>
      <label style={{ display: 'block', marginBottom: 6, fontWeight: 600, fontSize: 13.5 }}>
        {field.label}{field.required && <span style={{ color: '#d7263d' }}> *</span>}
      </label>
      <DynamicField
        field={field}
        value={values[pageKey(field.id, activePage)]}
        onChange={(val) => setFieldValue(field.id, val)}
        employees={employees}
        signerName={signerName}
        reviseSigned={isEdit}
      />
    </>
  )

  if (loadingEntry || loadingTemplate) return <div style={{ padding: 40 }}>Loading form…</div>
  if (!template) return <div style={{ padding: 40, color: '#b42318' }}>Could not load this form template.</div>

  return (
    // Full bleed on purpose: a long form in a 860px column is mostly scrolling
    // past empty margins, so the fields flow into however many columns the
    // screen affords and the page gets shorter instead of narrower.
    <div style={{ padding: 'clamp(14px, 2vw, 28px)', width: '100%', boxSizing: 'border-box' }}>
      {/* Back to the list of forms to fill (or, when revising, to the form itself). */}
      <Link
        to={isEdit ? `${base}/entries/${entryId}` : `${base}/new`}
        className="back-link"
        style={{ display: 'inline-block', marginBottom: 12, fontSize: 13, textDecoration: 'none' }}
      >
        ← Back
      </Link>
      <p className="eyebrow" style={{ margin: 0 }}>ISO Forms{isEdit ? ' — Editing' : ''}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', margin: '4px 0 8px' }}>
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: '#14141c' }}>{template.name}</h1>
        <button type="button" className="ghost-btn small" onClick={() => setPreviewTemplate(template)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Eye size={14} /> View template
        </button>
      </div>
      {previewTemplate && <TemplatePreviewModal template={previewTemplate} onClose={() => setPreviewTemplate(null)} />}
      {isEdit && entry && editLocked && (
        <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14 }}>
          {lockedMessage}
        </div>
      )}
      {template.description && <p style={{ margin: '0 0 24px', color: '#7a7a8c' }}>{template.description}</p>}

      {error && (
        <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        {isEdit && (
          <article className="panel" style={{ padding: 24, marginBottom: 20 }}>
            <label style={{ display: 'block', marginBottom: 12, fontWeight: 600, fontSize: 14 }}>
              Name (optional)
            </label>
            <input
              type="text"
              value={editLabel}
              maxLength={80}
              placeholder="e.g. First Floor"
              onChange={(e) => setEditLabel(e.target.value)}
              style={{ width: '100%', padding: '12px 15px', border: '2px solid #e0e0e6', borderRadius: 12, fontSize: 14, boxSizing: 'border-box', margin: 0 }}
            />
            <p style={{ margin: '12px 0 0', fontSize: 12, color: '#7a7a8c' }}>
              Shown in brackets after the form name: {splitEntryName(entry?.template_name || template.name).base} ({editLabel.trim() || '…'}). Leave empty for no name.
            </p>
          </article>
        )}
        {singlePage && !editLocked && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '0 0 16px' }}>
            {Array.from({ length: pageCount }, (_, i) => i + 1).map(p => (
              <button key={p} type="button" className={p === activePage ? 'primary-btn small' : 'ghost-btn small'}
                onClick={() => setActivePage(p)}>Page {p}</button>
            ))}
            <button type="button" className="ghost-btn small" onClick={addPage}
              title="Add another page of this form, to carry on filling it in">+ Add page</button>
            {activePage > 1 && (
              <button type="button" className="ghost-btn small" onClick={() => removePage(activePage)}
                style={{ color: '#b42318' }}>Remove this page</button>
            )}
            {pageCount > 1 && (
              <span style={{ fontSize: 12.5, color: '#7a7a8c' }}>
                Each page is its own copy of the form. A page with nothing written on it is left out when you save.
              </span>
            )}
          </div>
        )}
        {presets.length > 0 && !editLocked && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, margin: '0 0 16px' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Location{pageCount > 1 ? ` (page ${activePage})` : ''}</span>
            <StyledSelect
              style={{ minWidth: 260, padding: '10px 14px', border: '2px solid #e0e0e6', borderRadius: 12, background: '#fff', fontSize: 14, cursor: 'pointer' }}
              value={pickedPreset[activePage] || ''}
              onChange={applyPreset}
              options={[]}
              extraOptions={[{ value: '', label: 'Select location' }, ...presets.map(p => ({ value: p.name, label: p.name }))]}
            />
            <span style={{ fontSize: 12.5, color: '#7a7a8c' }}>Fills in the location boxes below. You can still change any of them.</span>
          </div>
        )}
        <FormLayoutView
          key={activePage}
          fields={template.fields}
          renderField={renderField}
          renderCell={(field) => (
            <DynamicField
              field={field}
              value={values[pageKey(field.id, activePage)]}
              onChange={(val) => setFieldValue(field.id, val)}
              employees={employees}
              signerName={signerName}
              reviseSigned={isEdit}
              compact
            />
          )}
        />

        <div style={{ display: 'grid', gridTemplateColumns: FIELD_COLUMNS, gap: 20, marginBottom: 20, alignItems: 'start' }}>
          {(template.requiresApproval === false ? [] : (template.approvalRoles?.length ? template.approvalRoles : [{ key: 'approver', label: 'Approver' }])).map(role => {
            const locked = Boolean(decidedRoles[role.key])
            const assignedNames = locked
              ? String(roleApprovers[role.key] || '').split(',').filter(Boolean).map(id => { const emp = employees.find(e => String(e.id) === id); return emp?.full_name || emp?.name || id }).join(', ')
              : ''
            return (
              <article className="panel" style={{ padding: 24 }} key={role.key}>
                <label style={{ display: 'block', marginBottom: 16, fontWeight: 600, fontSize: 14 }}>
                  {role.label || role.key}{!locked && <span style={{ color: '#d7263d' }}> *</span>}
                </label>
                {locked ? (
                  <p style={{ margin: 0, padding: '12px 15px', background: '#f4f4f7', borderRadius: 12, fontSize: 14, color: '#595966' }}>
                    {assignedNames || roleApprovers[role.key]} — already decided, can't be reassigned.
                  </p>
                ) : (
                  // Several people can be picked; the role is decided by whichever of
                  // them approves or rejects first. Stored as "12,45".
                  <EmployeeMultiPicker
                    value={String(roleApprovers[role.key] || '').split(',').filter(Boolean)}
                    onChange={(ids) => setRoleApprovers(prev => ({ ...prev, [role.key]: ids.join(',') }))}
                    employees={pickableFor(role)}
                    style={{ width: '100%', padding: '12px 15px', border: '2px solid #e0e0e6', borderRadius: 12, fontSize: 14, cursor: 'text', boxSizing: 'border-box' }}
                  />
                )}
                <p style={{ margin: '12px 0 0', fontSize: 12, color: '#7a7a8c' }}>
                  The people picked here are all told, and any one of them can approve or reject the form once submitted.
                </p>
              </article>
            )
          })}

          <article className="panel" style={{ padding: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 12 }}>
              <label style={{ fontWeight: 600, fontSize: 14 }}>Attachments</label>
              <button type="button" className="ghost-btn small" onClick={addAttachment}>+ Add Attachment</button>
            </div>
            {storedAttachments.map((file, index) => {
              const name = file.file_name || file.file_path
              const href = file.data_url || (file.file_path ? `${API_BASE_URL}${file.file_path}` : null)
              return (
                <div key={`stored-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    📎 {name}
                  </span>
                  <ActionButtons>
                    {href && (
                      <>
                        <ActionButton icon={Eye} label="View attachment" onClick={() => viewAttachment(href, name)} />
                        <ActionButton icon={Download} label="Download attachment" onClick={() => downloadAttachment(href, name)} />
                      </>
                    )}
                    <ActionButton icon={Trash2} label="Remove attachment" onClick={() => setStoredAttachments(prev => prev.filter((_, i) => i !== index))} />
                  </ActionButtons>
                </div>
              )
            })}
            {attachments.length === 0 && storedAttachments.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>No attachments added yet.</p>
            ) : attachments.map((file, index) => (
              <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                <input
                  type="file"
                  onChange={(e) => updateAttachment(index, e.target.files[0])}
                  style={{ flex: 1, minWidth: 0, fontSize: 13 }}
                />
                <ActionButton icon={Trash2} label="Remove attachment" onClick={() => removeAttachment(index)} />
              </div>
            ))}
          </article>
        </div>

        {savesInProcess && (
          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#595966', textAlign: 'right' }}>
            This form needs no approval. It is saved as <strong>In Process</strong> first, so you can still change it or add pages,
            and you submit it yourself from its page when it is ready.
          </p>
        )}
        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
          <Link to={isEdit ? `${base}/entries/${entryId}` : `${base}/new`} style={{ textDecoration: 'none' }}>
            <button type="button" className="ghost-btn">Cancel</button>
          </Link>
          <button type="submit" className="primary-btn" disabled={submitting}>
            {submitting
              ? (isEdit || savesInProcess ? 'Saving…' : 'Submitting…')
              : (isEdit ? 'Save Changes' : savesInProcess ? 'Save (In Process)' : 'Submit Form')}
          </button>
        </div>
      </form>

      {askLabel && (
        <div className="modal-overlay" onClick={() => setAskLabel(false)}>
          <div className="modal-content" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ margin: 0, fontSize: 20 }}>Name this form?</h2>
            </div>
            <form
              className="modal-form"
              onSubmit={(e) => { e.preventDefault(); handleSubmit(e, labelDraft) }}
            >
              <p style={{ margin: '0 0 12px', fontSize: 14, color: '#7a7a8c' }}>
                Optional. It is shown in brackets after the form name, e.g. {template?.name || 'Form'} ({labelDraft.trim() || 'First Floor'}).
              </p>
              <input
                type="text"
                autoFocus
                value={labelDraft}
                maxLength={80}
                placeholder="e.g. First Floor"
                onChange={(e) => setLabelDraft(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', margin: 0 }}
              />
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => handleSubmit(new Event('submit'), '')}>Skip</button>
                <button type="submit" className="primary-btn" disabled={submitting}>{savesInProcess ? 'Save (In Process)' : 'Submit Form'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default FormFiller
