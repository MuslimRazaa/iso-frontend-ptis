import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useLocation, useNavigate } from 'react-router-dom'
import API_BASE_URL, { API_ENDPOINTS } from '../../config/api'
import { showToast } from '../../components/Toast'
import { getCurrentEmployeeId } from '../utils/currentEmployee'
import DynamicField from '../components/DynamicField'
import FormLayoutView from '../components/FormLayoutView'
import { isFieldEmpty, signaturesToStamp, nowDateTimeValue } from '../utils/fieldHelpers'
import { resolveSignerName, stampSignature } from '../utils/signature'
import { getOfflineEntry, updateOfflineEntry, deleteOfflineEntry, getOfflineTemplate } from '../utils/offlineStore'
import { downloadFilledPdf, fillOriginalPdf } from '../pdf/fillOriginalPdf'
import { X, Eye, Download } from 'lucide-react'
import { ActionButton, ActionButtons } from '../../components/ActionButton'
import { PDFDocument } from 'pdf-lib'
import { base64ToBytes } from '../utils/base64'
import { pageCountOf, pageKey } from '../utils/formPages'
import { SEED_EMPLOYEES } from '../seedTemplates'
import { viewAttachment, downloadAttachment } from '../utils/attachments'
import { formatDateTime } from '../../utils/dateFormat'

const STATUS_COLORS = {
  pending:  { bg: '#fff7e6', color: '#b54708' },
  approved: { bg: '#e7f6ec', color: '#1a7f4e' },
  rejected: { bg: '#fdecea', color: '#b42318' },
  submitted: { bg: '#eef4ff', color: '#2c4f86' },
  in_process: { bg: '#f3efff', color: '#5b3fc4' },
}

const StatusBadge = ({ status }) => {
  const s = STATUS_COLORS[status] || STATUS_COLORS.pending
  return (
    <span style={{
      display: 'inline-block', padding: '5px 14px', borderRadius: 999,
      fontSize: 13, fontWeight: 700, textTransform: 'capitalize',
      background: s.bg, color: s.color,
    }}>{(status || 'pending').replace(/_/g, ' ')}</span>
  )
}

// A role can be assigned to several people; their ids are stored as "12,45".
const idsOf = (a) => String(a?.approver_employee_id || '').split(',').map(x => x.trim()).filter(Boolean)

// Labels of the employee fields that name who approved/checked the form.
const APPROVER_FIELD = /approv|review|verif|check|clos|sign|authori|decid/i

function FormDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  // Opened from the Pending Approvals queue: that view is for deciding, so no Edit button.
  const fromPending = new URLSearchParams(location.search).get('from') === 'pending'
  const isUserSide = location.pathname.startsWith('/user')
  const base = isUserSide ? '/user/iso-forms' : '/iso-forms'

  const [entry, setEntry] = useState(null)
  const [template, setTemplate] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [myEmployeeId, setMyEmployeeId] = useState(null)

  // Per role_key — one form can need sign-off from several roles, each with
  // its own remarks, its own approver-owned field values, and its own
  // approve/reject action, all independent of one another.
  const [remarksByRole, setRemarksByRole] = useState({})
  const [decidingRole, setDecidingRole] = useState(null)
  const [approverValuesByRole, setApproverValuesByRole] = useState({})
  const [downloading, setDownloading] = useState(false)
  const [submittingEntry, setSubmittingEntry] = useState(false)
  // Only a form printed on one page can be given more pages.
  const [singlePage, setSinglePage] = useState(false)
  useEffect(() => {
    if (!template?.originalPdf) { setSinglePage(false); return undefined }
    let active = true
    PDFDocument.load(base64ToBytes(template.originalPdf), { ignoreEncryption: true })
      .then(d => { if (active) setSinglePage(d.getPageCount() === 1) })
      .catch(() => { if (active) setSinglePage(false) })
    return () => { active = false }
  }, [template?.originalPdf])
  // The filled PDF shown in the page (a blob URL), and whether it is being made.
  const [pdfView, setPdfView] = useState(null)
  const [preparingView, setPreparingView] = useState(false)
  const [employees, setEmployees] = useState([])

  let isAdminOverride = !isUserSide
  try {
    const perms = JSON.parse(localStorage.getItem('userPermissions') || '{}')
    if (perms.iso_forms_admin) isAdminOverride = true
  } catch { /* ignore malformed cache */ }

  useEffect(() => { getCurrentEmployeeId().then(setMyEmployeeId) }, [])

  // Employees list, to resolve 'employee' field-type values (e.g. Change Requested By) to a name.
  useEffect(() => {
    fetch(API_ENDPOINTS.EMPLOYEES)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => {
        if (!Array.isArray(json) || json.length === 0) throw new Error('empty')
        setEmployees(json)
      })
      .catch(() => setEmployees(SEED_EMPLOYEES))
  }, [])

  const applyTemplate = (tJson) => {
    if (!tJson) return
    const parsedFields = typeof tJson.fields === 'string' ? JSON.parse(tJson.fields) : tJson.fields
    const fields = Array.isArray(parsedFields) ? parsedFields.map(f => ({ owner: 'requester', ...f })) : []
    setTemplate({ ...tJson, fields })
  }

  const loadTemplate = async (templateId) => {
    try {
      const tRes = await fetch(`${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${templateId}`)
      if (!tRes.ok) throw new Error('not found')
      applyTemplate(await tRes.json())
    } catch {
      applyTemplate(getOfflineTemplate(templateId))
    }
  }

  const load = () => {
    setLoading(true)
    fetch(`${API_ENDPOINTS.ISO_FORMS_ENTRIES}/${id}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(async (json) => {
        if (!json) throw new Error('not found')
        setEntry(json)
        setOffline(false)
        if (json.template_id) await loadTemplate(json.template_id)
        setError('')
      })
      .catch(async () => {
        const offlineEntry = getOfflineEntry(id)
        if (!offlineEntry) { setError('Could not load this form.'); return }
        setEntry(offlineEntry)
        setOffline(true)
        if (offlineEntry.template_id) await loadTemplate(offlineEntry.template_id)
        setError('')
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [id])

  const formValues = useMemo(() => {
    if (!entry?.form_data) return {}
    try {
      return typeof entry.form_data === 'string' ? JSON.parse(entry.form_data) : entry.form_data
    } catch { return {} }
  }, [entry])

  const attachments = useMemo(() => {
    if (!entry?.attachments) return []
    try {
      return typeof entry.attachments === 'string' ? JSON.parse(entry.attachments) : entry.attachments
    } catch { return Array.isArray(entry.attachments) ? entry.attachments : [] }
  }, [entry])

  // One row per role (see IsoFormEntryApproval on the backend) — the source
  // of truth for who's decided what, riding along on the entry itself.
  const approvals = useMemo(() => (Array.isArray(entry?.approvals) ? entry.approvals : []), [entry])

  // Prefills each role's own field values from what it already has saved —
  // a role that already decided keeps showing what it submitted.
  useEffect(() => {
    const next = {}
    for (const a of approvals) {
      let data = {}
      try { data = typeof a.approver_data === 'string' ? JSON.parse(a.approver_data || '{}') : (a.approver_data || {}) }
      catch { data = {} }
      // A role that has yet to decide gets its "Date & Time" fields set to now, as
      // a starting point the approver can change.
      if (a.status === 'pending') {
        for (const f of (template?.fields || [])) {
          if (f.owner === a.role_key && f.type === 'datetime' && !data[f.id]) data[f.id] = nowDateTimeValue()
          // The approver was already picked when the form was filled, so an
          // "Approved by"-style employee field starts as that person.
          if (f.owner === a.role_key && f.type === 'employee' && !data[f.id] && a.approver_employee_id
              && APPROVER_FIELD.test(f.label || '')) {
            // With several approvers, the viewer's own id when they are one of them.
            const ids = idsOf(a)
            data[f.id] = ids.includes(String(myEmployeeId)) ? String(myEmployeeId) : ids[0]
          }
        }
      }
      next[a.role_key] = data
    }
    setApproverValuesByRole(next)
  }, [approvals, template, myEmployeeId])

  const fieldsForRole = (roleKey) => (template?.fields || []).filter(f => f.owner === roleKey)

  // The roles I (or an admin, for any role) can actually decide right now —
  // still pending, and assigned to me unless I'm overriding as admin.
  const decidableApprovals = approvals.filter(a => a.status === 'pending'
    && (isAdminOverride || (myEmployeeId && idsOf(a).includes(String(myEmployeeId)))))
  const canDecideRole = (roleKey) => decidableApprovals.some(a => a.role_key === roleKey)

  // Every field that belongs on this form: the requester's, and those of each
  // approval role this entry actually has.
  const layoutFieldList = useMemo(() => (template?.fields || []).filter(f =>
    (f.owner || 'requester') === 'requester' || approvals.some(a => a.role_key === f.owner)), [template, approvals])
  const roleOf = (field) => ((field.owner || 'requester') === 'requester' ? null : approvals.find(a => a.role_key === field.owner))
  // `page`: a form with more than one page keeps each page's answers under their own keys (see formPages.js).
  const valueOf = (field, page = 1) => {
    const role = roleOf(field)
    return role ? (approverValuesByRole[role.role_key] || {})[field.id] : formValues[pageKey(field.id, page)]
  }
  // An approver fills their own role's fields while that role is still undecided.
  // An "Approved by"-style employee field already set to the approver chosen when
  // the form was filled is fixed: the approver cannot swap it.
  const canEditField = (field) => {
    const role = roleOf(field)
    if (!role || role.status !== 'pending' || !canDecideRole(role.role_key)) return false
    const v = (approverValuesByRole[role.role_key] || {})[field.id]
    return !(field.type === 'employee' && APPROVER_FIELD.test(field.label || '') &&
      role.approver_employee_id != null && idsOf(role).includes(String(v || '')))
  }
  const fieldInput = (field, compact, page = 1) => {
    const role = roleOf(field)
    const editable = canEditField(field)
    return (
      <DynamicField
        field={field}
        value={valueOf(field, page)}
        readOnly={!editable}
        onChange={editable ? (val) => setApproverValue(role.role_key, field.id, val) : undefined}
        employees={employees}
        signerName={signerName}
        compact={compact}
      />
    )
  }

  // Who may open this form at all: its author, anyone assigned to decide any
  // role on it, and an ISO Forms admin. Without this the list could scope
  // what it shows while the form itself stayed readable to anyone who typed
  // its URL.
  const canView = (() => {
    if (!entry) return true
    if (isAdminOverride) return true
    const me = [myEmployeeId, localStorage.getItem('userEmail')].filter(Boolean).map(String)
    if (!me.length) return false
    if (me.includes(String(entry.created_by || ''))) return true
    return approvals.some(a => idsOf(a).some(id => me.includes(id)))
  })()

  // Who may revise this form: its author while it is still pending, and an ISO
  // Forms admin at any time. A decided form is the record that was signed off,
  // so changing it is deliberately an admin-only act.
  // A form that any approver has already approved or rejected is locked for
  // everyone, admins included.
  // (A Submitted form — a no-approval form sent in from In Process — is filed the same way.)
  const isDecided = entry ? (!['pending', 'in_process'].includes(entry.status || 'pending') || approvals.some(a => ['approved', 'rejected'].includes(a.status))) : false
  const canEdit = (() => {
    if (!entry || isDecided || fromPending) return false
    if (isAdminOverride) return true
    const me = myEmployeeId || localStorage.getItem('userEmail')
    return Boolean(me) && String(entry.created_by || '') === String(me)
  })()

  // Who may remove this form: same rule as revising it — its author while
  // still pending, and an ISO Forms admin at any time.
  const canDelete = (() => {
    if (!entry) return false
    if (isAdminOverride) return true
    if (!['pending', 'in_process'].includes(entry.status)) return false
    const me = myEmployeeId || localStorage.getItem('userEmail')
    return Boolean(me) && String(entry.created_by || '') === String(me)
  })()

  // A form that needs no approval is saved In Process first. Its author (or an ISO Forms admin) sends it in.
  const canSubmit = Boolean(entry) && entry.status === 'in_process' && !fromPending && (() => {
    if (isAdminOverride) return true
    const me = myEmployeeId || localStorage.getItem('userEmail')
    return Boolean(me) && String(entry.created_by || '') === String(me)
  })()
  const pageTotal = pageCountOf(formValues)
  const handleSubmitEntry = async () => {
    if (!window.confirm('Submit this form now? Once submitted it is filed.')) return
    setSubmittingEntry(true)
    try {
      const me = myEmployeeId || localStorage.getItem('userEmail')
      const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_ENTRIES}/${entry.id}/submit`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ editor: me, admin: isAdminOverride ? '1' : '0' }),
      })
      if (!res.ok) {
        const failed = await res.json().catch(() => ({}))
        showToast(failed.error || `Could not submit this form (HTTP ${res.status}).`, 'error')
        return
      }
      const updated = await res.json()
      setEntry(prev => ({ ...prev, ...updated }))
      showToast('Form submitted.', 'success')
    } catch {
      showToast('Could not reach the server to submit this form.', 'error')
    } finally {
      setSubmittingEntry(false)
    }
  }

  const setApproverValue = (roleKey, fieldId, val) =>
    setApproverValuesByRole(prev => ({ ...prev, [roleKey]: { ...prev[roleKey], [fieldId]: val } }))

  // Every role's field values merged into one flat object — field ids are
  // unique across the whole template regardless of which role owns them, so
  // merging can't collide. The PDF overlay just needs "value by field id",
  // not which role filled it.
  const flatApproverValues = useMemo(
    () => Object.assign({}, ...Object.values(approverValuesByRole)),
    [approverValuesByRole]
  )

  // Who an approver signature signs as when its name is left blank.
  const signerName = resolveSignerName({ employees, employeeId: myEmployeeId })

  // The download is always the original uploaded PDF with values drawn onto
  // it. There is deliberately no HTML/snapshot fallback: a fallback that
  // silently produced a rebuilt layout is exactly what made downloads stop
  // matching the real form. If the overlay can't run, we say so instead.
  const handleDownloadPdf = async () => {
    setDownloading(true)
    setError('')
    const filename = `${(entry.template_name || template?.name || 'form').replace(/\s+/g, '-')}-${entry.id}.pdf`
    try {
      const originalPdf = template?.originalPdf
      if (!originalPdf) {
        const msg = 'This template has no PDF attached, so the form cannot be generated. Ask an admin to edit the template and import its PDF.'
        showToast(msg, 'error')
        return
      }
      const { skipped } = await downloadFilledPdf(
        originalPdf, template.fields || [], formValues, flatApproverValues, employees, filename,
      )
      if (skipped.length) {
        const msg = `Downloaded, but ${skipped.length} filled field(s) have no position on the PDF yet and were left off: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? '…' : ''}. An admin can place them under Edit Template → Field Positions.`
        setError(msg)
        showToast(`Downloaded, but ${skipped.length} field(s) were left off — see the note below.`, 'error')
      } else {
        showToast('PDF downloaded.', 'success')
      }
    } catch (err) {
      console.error('Download PDF failed:', err)
      const msg = 'Could not generate the PDF from the attached template. The stored PDF may be corrupt — re-import it on the template and try again.'
      showToast(msg, 'error')
    } finally {
      setDownloading(false)
    }
  }

  // The same filled PDF the download produces, opened in the page to read.
  const handleViewPdf = async () => {
    const originalPdf = template?.originalPdf
    if (!originalPdf) {
      showToast('This template has no PDF attached, so the form cannot be generated. Ask an admin to edit the template and import its PDF.', 'error')
      return
    }
    setPreparingView(true)
    try {
      const { bytes } = await fillOriginalPdf(originalPdf, template.fields || [], formValues, flatApproverValues, employees)
      setPdfView(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })))
    } catch (err) {
      console.error('View PDF failed:', err)
      showToast('Could not generate the PDF from the attached template. The stored PDF may be corrupt — re-import it on the template and try again.', 'error')
    } finally {
      setPreparingView(false)
    }
  }
  const closePdfView = () => {
    if (pdfView) URL.revokeObjectURL(pdfView)
    setPdfView(null)
  }

  const handleDecision = async (roleKey, status) => {
    const roleRemarks = (remarksByRole[roleKey] || '').trim()
    if (status === 'rejected' && !roleRemarks) {
      setError('Please add a remark explaining why this form is being rejected.')
      return
    }
    const roleFields = fieldsForRole(roleKey)
    const roleValues = approverValuesByRole[roleKey] || {}
    if (status === 'approved') {
      const missing = roleFields.filter(f => f.required && isFieldEmpty(f, roleValues[f.id]))
      if (missing.length) { setError(`Please fill: ${missing.map(f => f.label).join(', ')}`); return }
    }
    setDecidingRole(roleKey)
    setError('')

    // Seal this role's signature fields — the same stamp the requester's side
    // of the form carries: the date is set now, and the name is whatever was
    // typed, falling back to whoever is deciding.
    const signedValues = { ...roleValues }
    // A row left completely empty (by the requester and by every role) is not signed.
    const toStamp = signaturesToStamp(template?.fields || [], { ...formValues, ...flatApproverValues, ...roleValues })
    for (const field of roleFields) {
      if (field.type !== 'signature' || !toStamp.has(field.id)) continue
      signedValues[field.id] = stampSignature(signedValues[field.id], signerName)
    }

    try {
      const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_ENTRIES}/${id}/decision`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status, remarks: roleRemarks, approver_data: signedValues, role_key: roleKey,
          actor_id: myEmployeeId || localStorage.getItem('userEmail') || null,
          actor_name: signerName,
          admin: isAdminOverride ? '1' : undefined,
        }),
      })
      if (!res.ok) throw new Error('decision failed')
      showToast(`Form ${status} successfully!`, 'success')
    } catch {
      // No backend yet — record the decision in the local demo store instead.
      updateOfflineEntry(id, {
        status,
        remarks: roleRemarks,
        approver_data: JSON.stringify(signedValues),
        decided_at: new Date().toISOString(),
      })
      showToast('Could not reach the server — decision saved in this browser only.', 'error')
    } finally {
      setDecidingRole(null)
    }
    load()
  }

  // Confirmed first — a submitted form is a record, not a draft.
  const handleDelete = async () => {
    const label = entry?.template_name || template?.name || `Form #${id}`
    if (!window.confirm(`Delete "${label}"? This permanently removes the submission and its attachments.`)) return
    const params = new URLSearchParams()
    if (isAdminOverride) params.set('admin', '1')
    else {
      const me = myEmployeeId || localStorage.getItem('userEmail')
      if (me) params.set('editor', me)
    }
    try {
      const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_ENTRIES}/${id}?${params.toString()}`, { method: 'DELETE' })
      if (!res.ok) {
        const failed = await res.json().catch(() => ({}))
        const msg = failed.error || `Could not delete this form (HTTP ${res.status}).`
        setError(msg)
        showToast(msg, 'error')
        return
      }
      showToast('Form deleted successfully!', 'success')
    } catch {
      deleteOfflineEntry(id)
      showToast('Could not reach the server — form deleted in this browser only.', 'error')
    }
    navigate(`${base}/entries`)
  }

  if (loading) return <div style={{ padding: 40 }}>Loading form…</div>
  if (entry && !canView) {
    return (
      <div style={{ padding: 40 }}>
        <Link to={`${base}/entries`} className="back-link" style={{ display: 'inline-block', fontSize: 13, textDecoration: 'none' }}>← Back to All Forms</Link>
        <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '14px 16px', marginTop: 16, fontSize: 14 }}>
          This form belongs to someone else. You can only open forms you submitted or have to approve.
        </div>
      </div>
    )
  }
  if (error && !entry) return <div style={{ padding: 40, color: '#b42318' }}>{error}</div>
  if (!entry) return null

  return (
    <div style={{ padding: 'clamp(14px, 2vw, 28px)', width: '100%', boxSizing: 'border-box' }}>
      <Link to={`${base}/entries`} className="back-link" style={{ display: 'inline-block', fontSize: 13, textDecoration: 'none' }}>← Back to All Forms</Link>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16, margin: '12px 0 24px' }}>
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>ISO Forms</p>
          <h1 style={{ margin: '4px 0 0', fontSize: 26, fontWeight: 800, color: '#14141c' }}>
            {entry.template_name || template?.name || `Form #${entry.id}`}
          </h1>
        </div>
        {pdfView && (
          <div onClick={closePdfView} style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999,
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 16px', overflowY: 'auto',
          }}>
            <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 20, width: '100%', maxWidth: 1000 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 22px', borderBottom: '1px solid #ececf0' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 17, color: '#14141c' }}>{entry.template_name || template?.name || `Form #${entry.id}`}</div>
                  <div style={{ fontSize: 13, color: '#7a7a8c', marginTop: 2 }}>Filled form — as it downloads</div>
                </div>
                <button type="button" className="close-modal-btn" onClick={closePdfView} aria-label="Close"><X size={20} /></button>
              </div>
              <iframe src={`${pdfView}#navpanes=0&view=FitH`} title="Filled form" style={{ width: '100%', height: '80vh', border: 'none', display: 'block', borderRadius: '0 0 20px 20px' }} />
            </div>
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" className="ghost-btn" disabled={preparingView} onClick={handleViewPdf}>
            {preparingView ? 'Preparing PDF…' : '👁 View PDF'}
          </button>
          <button type="button" className="ghost-btn" disabled={downloading} onClick={handleDownloadPdf}>
            {downloading ? 'Preparing PDF…' : '⬇ Download PDF'}
          </button>
          {canEdit && (
            <Link to={`${base}/entries/${entry.id}/edit`} style={{ textDecoration: 'none' }}>
              <button type="button" className="ghost-btn">✏ Edit Form</button>
            </Link>
          )}
          {canEdit && singlePage && (
            <Link to={`${base}/entries/${entry.id}/edit?addPage=1`} style={{ textDecoration: 'none' }}>
              <button type="button" className="ghost-btn" title="Add another page of this form and carry on filling it in">+ Add Page</button>
            </Link>
          )}
          {canSubmit && (
            <button type="button" className="primary-btn" disabled={submittingEntry} onClick={handleSubmitEntry}>
              {submittingEntry ? 'Submitting…' : 'Submit Form'}
            </button>
          )}
          {canDelete && (
            <button type="button" className="ghost-btn" onClick={handleDelete} style={{ color: '#b42318' }}>
              🗑 Delete Form
            </button>
          )}
          <StatusBadge status={entry.status} />
        </div>
      </div>

      {entry.status === 'in_process' && (
        <div style={{ background: '#f3efff', border: '1px solid #d9cffa', color: '#4a2fb0', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          <strong>In Process</strong> — this form has not been submitted yet.
          {canEdit ? ' You can still edit it or add pages. Press Submit Form when it is ready.' : ' Only the person who filled it can submit it.'}
        </div>
      )}
      {pageTotal > 1 && (
        <div style={{ marginBottom: 14, fontSize: 13, color: '#595966' }}>
          This form has <strong>{pageTotal} pages</strong>. View PDF or Download PDF shows all of them; Edit Form lets you fill each page.
        </div>
      )}
      {offline && (
        <div style={{ background: '#fff7e6', border: '1px solid #ffe1a8', color: '#92660a', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          Demo mode — this form is saved in this browser only since the backend isn't connected yet.
        </div>
      )}
      {error && (
        <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          {error}
        </div>
      )}

      <article className="panel" style={{ padding: 24, marginBottom: 20 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16, marginBottom: 20 }}>
          <div>
            <div style={{ fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Created By</div>
            <div style={{ fontWeight: 700, color: '#14141c', marginTop: 4 }}>{entry.created_by_name || entry.created_by || '—'}</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {approvals.length > 1 ? 'Approvers' : 'Related To'}
            </div>
            <div style={{ fontWeight: 700, color: '#14141c', marginTop: 4 }}>
              {approvals.length
                ? approvals.map(a => a.approver_employee_name || a.approver_employee_id).filter(Boolean).join(', ') || '—'
                : (entry.related_employee_name || entry.related_employee_id || '—')}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Submitted</div>
            <div style={{ fontWeight: 700, color: '#14141c', marginTop: 4 }}>
              {entry.created_at ? formatDateTime(entry.created_at) : '—'}
            </div>
          </div>
          {entry.decided_at && (
            <div>
              <div style={{ fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Decided</div>
              <div style={{ fontWeight: 700, color: '#14141c', marginTop: 4 }}>{formatDateTime(entry.decided_at)}</div>
            </div>
          )}
        </div>

      </article>

      {/* The whole form laid out like the printed one: what the requester filled in, and
          in their own places the parts each approver fills — editable for the approver
          whose turn it is, read-only for everyone else. */}
      <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Form Details{pageTotal > 1 ? ' — Page 1' : ''}</h3>
      {template ? (
        <FormLayoutView
          fields={layoutFieldList}
          renderField={(field) => {
            const role = roleOf(field)
            return (
              <>
                <div style={{ fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                  {field.label}
                  {role && <span style={{ textTransform: 'none', letterSpacing: 0, color: '#2c4f86', fontWeight: 600 }}> · {role.role_label || role.role_key}</span>}
                  {canEditField(field) && field.required && <span style={{ color: '#d7263d' }}> *</span>}
                </div>
                {fieldInput(field, false)}
              </>
            )
          }}
          renderCell={(field) => fieldInput(field, true)}
        />
      ) : (
        <article className="panel" style={{ padding: 24, marginBottom: 20 }}>
          <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>Template details unavailable.</p>
        </article>
      )}

      {/* The other pages of a form that has more than one: the requester's part of each, as filled in. */}
      {template && pageTotal > 1 && Array.from({ length: pageTotal - 1 }, (_, i) => i + 2).map(page => (
        <div key={page}>
          <h3 style={{ margin: '8px 0 12px', fontSize: 16, fontWeight: 700 }}>Form Details — Page {page}</h3>
          <FormLayoutView
            fields={layoutFieldList.filter(f => (f.owner || 'requester') === 'requester')}
            renderField={(field) => (
              <>
                <div style={{ fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>{field.label}</div>
                {fieldInput(field, false, page)}
              </>
            )}
            renderCell={(field) => fieldInput(field, true, page)}
          />
        </div>
      ))}

      {approvals.map(approval => {
        const roleFields = fieldsForRole(approval.role_key)
        const iAmDecider = canDecideRole(approval.role_key)
        return (
          <article className="panel" key={approval.role_key} style={{ padding: 24, marginBottom: 20, display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{approval.role_label || approval.role_key}</h3>
              <StatusBadge status={approval.status} />
            </div>
            <div style={{ fontSize: 13, color: '#7a7a8c' }}>
              Assigned to <strong style={{ color: '#14141c' }}>{approval.approver_employee_name || approval.approver_employee_id || '—'}</strong>
              {approval.status !== 'pending' && approval.decided_at && (
                <> — {approval.status} on {formatDateTime(approval.decided_at)}</>
              )}
            </div>
            {approval.remarks && (
              <div style={{ background: '#fafafb', border: '1px solid #ececf0', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#595966' }}>
                <strong style={{ color: '#14141c' }}>Remarks: </strong>{approval.remarks}
              </div>
            )}

            {/* This role's own fields sit in the form above, where the printed form has them. */}
            {roleFields.length > 0 && iAmDecider && approval.status === 'pending' && (
              <div style={{ fontSize: 13, color: '#2c4f86', background: '#eef4ff', border: '1px solid #c9dafc', borderRadius: 10, padding: '10px 14px' }}>
                Fill in your part of the form above (the fields marked “{approval.role_label || approval.role_key}”), then approve or reject here.
              </div>
            )}

            {iAmDecider && approval.status === 'pending' && (
              <div>
                <textarea
                  value={remarksByRole[approval.role_key] || ''}
                  onChange={e => setRemarksByRole(prev => ({ ...prev, [approval.role_key]: e.target.value }))}
                  placeholder="Remarks (required if rejecting)"
                  rows={3}
                  style={{ width: '100%', padding: '12px 15px', border: '2px solid #e0e0e6', borderRadius: 12, fontSize: 14, boxSizing: 'border-box', marginBottom: 12, resize: 'vertical' }}
                />
                <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
                  <button type="button" className="ghost-btn" disabled={decidingRole === approval.role_key} onClick={() => handleDecision(approval.role_key, 'rejected')}>
                    Reject
                  </button>
                  <button type="button" className="primary-btn" disabled={decidingRole === approval.role_key} onClick={() => handleDecision(approval.role_key, 'approved')}>
                    Approve
                  </button>
                </div>
              </div>
            )}
          </article>
        )
      })}

      <article className="panel" style={{ padding: 24, marginBottom: 20 }}>
        <h3 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>Attachments</h3>
        {attachments.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>No attachments were uploaded with this form.</p>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {attachments.map((att, i) => {
              const path = att.file_path || att.path
              const href = att.data_url || (path ? `${API_BASE_URL}${path}` : null)
              const name = att.file_name || att.name || `Attachment ${i + 1}`
              return href ? (
                <div
                  key={i}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 14px', border: '1px solid #ececf0', borderRadius: 10, fontSize: 14, color: '#14141c',
                  }}
                >
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>📎 {name}</span>
                  {/* View shows it in a new tab (a PDF or an image; a file a browser cannot
                      display is saved instead); Download always saves it. Both go through
                      the file's own bytes, so a cross-origin file or one the server sends
                      as a download still behaves. */}
                  <ActionButtons>
                    <ActionButton icon={Eye} label="View attachment" onClick={() => viewAttachment(href, name)} />
                    <ActionButton icon={Download} label="Download attachment" onClick={() => downloadAttachment(href, name)} />
                  </ActionButtons>
                </div>
              ) : (
                <div
                  key={i}
                  title="File too large to preview in demo mode, or the backend isn't connected yet."
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 14px', border: '1px dashed #ececf0', borderRadius: 10, fontSize: 14, color: '#9a9aaa',
                  }}
                >
                  📎 {name} <span style={{ fontSize: 12 }}>(preview unavailable)</span>
                </div>
              )
            })}
          </div>
        )}
      </article>

    </div>
  )
}

export default FormDetail
