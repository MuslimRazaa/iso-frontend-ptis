import React, { useEffect, useMemo, useState } from 'react'
import { Download, Eye, Pencil, FileText, Search, User, BookOpen, GraduationCap, Award, Briefcase } from 'lucide-react'
import { API_ENDPOINTS, API_BASE_URL } from '../../config/api'
import StyledSelect from '../../components/StyledSelect'
import PaginationBar from '../../components/PaginationBar'
import ClearFilterButton from '../../components/ClearFilterButton'
import { showToast } from '../../components/Toast'
import CVPreviewModal, { cvOf, overridesOf, SAMPLE_CV, SAMPLE_EMPLOYEE } from '../components/CVPreviewModal'

// CV Generator: every employee in one table, each with their CV ready to preview and download. Nobody is picked and
// nothing has to be typed: the CV is made from what the system already holds, and "Edit" corrects it or adds to it.
// The list is the employee directory. An edit is kept on the server (services/cvSaved.js) as only what was changed, so
// whatever was not changed keeps following the records; the download makes the PDF of the CV as shown.

const BRAND  = '#d7263d'
const INK    = '#14141c'
const MUTED  = '#7a7a8c'
const SUBTLE = '#9a9aaa'
const BORDER = '#ececf0'
const PAGE_SIZE = 25

// What each CV holds, shown above the table.
const CONTENTS = [
  { icon: <User size={16} />, title: 'Contact & Personal Details', text: 'Phone, email, address, father name, date of birth, CNIC, licence and more' },
  { icon: <BookOpen size={16} />, title: 'Education', text: 'Degrees and qualifications' },
  { icon: <Award size={16} />, title: 'Training & Certifications', text: 'Each course with its result and certificate' },
  { icon: <Briefcase size={16} />, title: 'Field Experience', text: 'Inspection jobs, counted by job type' },
  { icon: <GraduationCap size={16} />, title: 'Training Hours', text: 'Course hours and field hours, with totals' },
]

// The two letters in the box before a name: from the name itself, not a title in front of it ("Mr Hussain Sharif" → HS).
const TITLES = /^(mr|mrs|ms|miss)\.?$/i
const initials = (name) => {
  const words = String(name || '').split(/\s+/).filter(Boolean)
  const real = words.filter(w => !TITLES.test(w))
  return (real.length ? real : words).map(p => p[0]).slice(0, 2).join('').toUpperCase()
}

const selectStyle = {
  border: `1px solid ${BORDER}`, borderRadius: 12, padding: '10px 14px', background: '#fff',
  color: INK, fontFamily: 'inherit', fontSize: 14, cursor: 'pointer', minWidth: 190, boxSizing: 'border-box',
}

function CVGeneratorHome() {
  const [employees, setEmployees] = useState([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('')
  const [status, setStatus] = useState('Active')
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState(null)   // { employee, editing }
  const [showSample, setShowSample] = useState(false)
  // The CVs that have been edited and saved (employee ids), and the saved CV of each one opened or saved on this page.
  const [editedIds, setEditedIds] = useState(() => new Set())
  const [savedMap, setSavedMap] = useState({})
  // The records of each CV (contact, personal details, training & certifications), by employee id: read when it is first opened.
  const [profiles, setProfiles] = useState({})
  const [opening, setOpening] = useState(null)   // id of the employee whose CV is being read

  useEffect(() => {
    let active = true
    const get = (url) => fetch(url).then(r => (r.ok ? r.json() : Promise.reject(new Error(`Server error ${r.status}`))))
    Promise.all([get(API_ENDPOINTS.EMPLOYEES), get(`${API_ENDPOINTS.EMPLOYEES}/designations`).catch(() => ({}))])
      .then(([list, designations]) => {
        if (!active) return
        const rows = (Array.isArray(list) ? list : [])
          .map(e => ({ ...e, designation: (designations && designations[e.id]) || e.designation || '' }))
          .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')))
        setEmployees(rows)
      })
      .catch(() => { if (active) setFailed(true) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    fetch(`${API_BASE_URL}/api/cv-generator/edited`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`Server error ${r.status}`))))
      .then(j => { if (active && Array.isArray(j.data)) setEditedIds(new Set(j.data)) })
      .catch(() => { /* the badges are only a hint */ })
    return () => { active = false }
  }, [])

  // The records of a CV with its saved version (if one was saved here since they were read) over them.
  const profileFor = (id) => {
    const p = profiles[id]
    const sv = savedMap[id]
    return (p || sv !== undefined) ? { ...(p || {}), ...(sv !== undefined ? { saved: sv } : {}) } : undefined
  }

  // Keeps an edited CV on the server: the CV as text and, when it changed, the photo as a file.
  const saveCv = async (employee, cv) => {
    const id = employee.id
    try {
      const { photo } = cv
      const was = cvOf(employee, null, profileFor(id)).photo || ''
      const fd = new FormData()
      fd.append('data', JSON.stringify(overridesOf(employee, profiles[id], cv)))   // only what was changed from the records
      let action = 'keep'
      if ((photo || '') !== was) {
        if (photo) {
          action = 'set'
          fd.append('photo', await (await fetch(photo)).blob(), 'photo.jpg')
        } else action = 'remove'
      }
      fd.append('photoAction', action)
      const r = await fetch(`${API_BASE_URL}/api/cv-generator/employees/${id}/cv-edit`, { method: 'PUT', body: fd })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.data) throw new Error(j.error || `Server error ${r.status}`)
      setSavedMap(m => ({ ...m, [id]: j.data }))
      setEditedIds(s => new Set(s).add(id))
      showToast(`CV of ${employee.full_name} saved.`, 'success')
    } catch (err) {
      showToast(`Could not save the CV of ${employee.full_name}: ${err.message}`, 'error')
      throw err
    }
  }

  const departments = useMemo(() => [...new Set(employees.map(e => String(e.department || '').trim()).filter(Boolean))].sort(), [employees])
  const statuses = useMemo(() => [...new Set(employees.map(e => e.status || 'Active'))].sort(), [employees])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return employees.filter(e =>
      (!department || String(e.department || '').trim() === department) &&
      (!status || (e.status || 'Active') === status) &&
      (!q || [e.full_name, e.employee_id, e.designation, e.department, e.location, e.email].some(v => String(v || '').toLowerCase().includes(q))))
  }, [employees, search, department, status])

  useEffect(() => { setPage(1) }, [search, department, status])
  // Back to how the page opens: no search, every department, active employees.
  const hasActiveFilters = Boolean(search.trim() || department || status !== 'Active')
  const clearFilters = () => { setSearch(''); setDepartment(''); setStatus('Active') }
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  // Opens a CV once its details are read. A failed read still opens it, with a note.
  // `download`: the list's Download button — the CV opens, makes its PDF and closes by itself.
  const openCv = async (e, editing, download = false) => {
    if (profiles[e.id]) { setPreview({ employee: e, editing, download }); return }
    setOpening(e.id)
    try {
      const r = await fetch(`${API_BASE_URL}/api/cv-generator/employees/${e.id}/cv`)
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.data) throw new Error(j.error || `Server error ${r.status}`)
      setProfiles(m => ({ ...m, [e.id]: j.data }))
    } catch (err) {
      showToast(`Could not read the details of ${e.full_name}: ${err.message}`, 'error')
    } finally {
      setOpening(null)
      setPreview({ employee: e, editing, download })
    }
  }

  return (
    <div style={{ padding: 'clamp(24px, 4vw, 52px) clamp(24px, 5vw, 60px)', display: 'flex', flexDirection: 'column', gap: 28 }}>

      {/* ══ HERO ════════════════════════════════════════════ */}
      <div style={{
        background: 'linear-gradient(135deg, #fff5f6 0%, #ffffff 60%)',
        border: `1px solid ${BORDER}`, borderRadius: 24, padding: 'clamp(24px, 3.5vw, 40px)',
        position: 'relative', overflow: 'hidden', boxShadow: '0 4px 32px rgba(215,38,61,0.06)',
      }}>
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: BRAND }} />
        <span style={{
          fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.16em',
          color: BRAND, padding: '3px 12px', borderRadius: 999,
          background: 'rgba(215,38,61,0.08)', border: '1px solid rgba(215,38,61,0.18)',
        }}>Bid CV Library</span>
        <h1 style={{ margin: '14px 0 10px', fontSize: 'clamp(24px, 2.8vw, 34px)', fontWeight: 800, color: INK, lineHeight: 1.2 }}>
          Every Employee's CV, <span style={{ color: BRAND }}>Ready to Download</span>
        </h1>
        <p style={{ margin: 0, fontSize: 15, color: '#595966', lineHeight: 1.7, maxWidth: 640 }}>
          Each CV is made from the records PTIS already holds. Find the employee below and download it, or press Edit to correct it or add more.
        </p>
        <button type="button" className="ghost-btn" onClick={() => setShowSample(true)} style={{ marginTop: 18, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FileText size={15} /> View sample CV
        </button>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginTop: 22 }}>
          {CONTENTS.map(c => (
            <div key={c.title} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', background: '#fff', border: `1px solid ${BORDER}`, borderRadius: 14, padding: '12px 14px' }}>
              <span style={{ width: 32, height: 32, borderRadius: 10, background: '#fdf2f3', color: BRAND, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{c.icon}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: INK }}>{c.title}</div>
                <div style={{ fontSize: 12, color: MUTED, lineHeight: 1.45, marginTop: 2 }}>{c.text}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ══ THE EMPLOYEES ════════════════════════════════════ */}
      <div className="lms-table-panel" style={{ margin: 0 }}>
        <header>
          <div>
            <p className="eyebrow">Employee CVs</p>
            <h2>All Employees</h2>
            <p className="panel-subtitle">{loading ? 'Loading…' : `${filtered.length} of ${employees.length} employees`}</p>
          </div>
        </header>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 16px' }}>
          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 420 }}>
            <Search size={16} style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: SUBTLE }} />
            <input
              type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search name, ID, designation…"
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 14px 10px 38px', border: `1px solid ${BORDER}`, borderRadius: 12, fontSize: 14, fontFamily: 'inherit', outline: 'none', background: '#fff' }}
            />
          </div>
          <StyledSelect value={department} onChange={setDepartment} options={departments} emptyOptionLabel="All departments" style={selectStyle} />
          <StyledSelect value={status} onChange={setStatus} options={statuses} emptyOptionLabel="All statuses" style={selectStyle} />
          <ClearFilterButton visible={hasActiveFilters} onClick={clearFilters} />
        </div>

        {loading ? (
          <div style={{ padding: 36, textAlign: 'center', color: MUTED }}>Loading employees…</div>
        ) : failed ? (
          <div style={{ padding: 36, textAlign: 'center', color: BRAND }}>Could not load the employees. Please refresh the page.</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: MUTED }}>No employee matches your search.</div>
        ) : (
          <>
            <div className="table-wrapper">
              <table className="employee-table">
                <thead>
                  <tr>
                    <th style={{ width: 56 }}>S.No</th>
                    <th>Employee</th>
                    <th>Employee ID</th>
                    <th>Department</th>
                    <th>Location</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((e, i) => (
                    <tr key={e.id}>
                      <td style={{ color: SUBTLE }}>{(page - 1) * PAGE_SIZE + i + 1}</td>
                      <td>
                        <div className="employee-ident">
                          <span className="avatar-circle" aria-hidden="true" style={{ flex: '0 0 46px' }}>{initials(e.full_name)}</span>
                          <div>
                            <strong>{e.full_name}{editedIds.has(e.id) && <span title="This CV has been edited and saved" style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, color: '#2c4f86', background: '#eef4ff', border: '1px solid #cfdcf5', borderRadius: 999, padding: '1px 8px', verticalAlign: 1 }}>Edited</span>}</strong>
                          </div>
                        </div>
                      </td>
                      <td>{e.employee_id || '—'}</td>
                      <td>{e.department || '—'}</td>
                      <td>{e.location || '—'}</td>
                      <td><span className={`status-pill small ${String(e.status || 'active').toLowerCase()}`}>{e.status || 'Active'}</span></td>
                      <td>
                        <div style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                          <button type="button" className="ghost-btn small" onClick={() => openCv(e, false)} disabled={opening === e.id} title="Preview CV" aria-label="Preview CV">
                            <Eye size={15} />
                          </button>
                          <button type="button" className="ghost-btn small" onClick={() => openCv(e, true)} disabled={opening === e.id} title="Edit CV" aria-label="Edit CV">
                            <Pencil size={15} />
                          </button>
                          <button type="button" className="ghost-btn small" onClick={() => openCv(e, false, true)} disabled={opening === e.id} title="Download CV as PDF" aria-label="Download CV as PDF">
                            <Download size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar page={page} totalPages={totalPages} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} itemLabel="employees" />
          </>
        )}
      </div>

      {showSample && (
        <CVPreviewModal employee={SAMPLE_EMPLOYEE} cv={SAMPLE_CV} readOnly onClose={() => setShowSample(false)} />
      )}

      {preview && (
        <CVPreviewModal
          key={`${preview.employee.id}-${preview.editing}-${preview.download ? 'd' : ''}`}
          employee={preview.employee}
          cv={cvOf(preview.employee, null, profileFor(preview.employee.id))}
          startEditing={preview.editing}          autoDownload={!!preview.download}
          onSave={(cv) => saveCv(preview.employee, cv)}
          onClose={() => setPreview(null)} />
      )}
    </div>
  )
}

export default CVGeneratorHome
