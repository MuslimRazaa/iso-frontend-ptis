import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Eye, Pencil, Trash2, Search, Calendar, Download, FileDown, Upload } from 'lucide-react'
import { API_ENDPOINTS } from '../../config/api'
import { showToast } from '../../components/Toast'
import { getActorId, getActorName } from '../../utils/actorIdentity'
import { SEED_TEMPLATES, SEED_VERSION } from '../seedTemplates'
import { ensureSeeded, getOfflineTemplates, deleteOfflineTemplate } from '../utils/offlineStore'
import { base64ToBytes } from '../utils/base64'
import PaginationBar from '../../components/PaginationBar'
import { formatDate } from '../../utils/dateFormat'
import ClearFilterButton from '../../components/ClearFilterButton'
import StyledSelect from '../../components/StyledSelect'
import StyledDatePicker from '../../components/StyledDatePicker'
import PreviewModal from '../components/TemplatePreviewModal'
import { exportTemplateFile, readTemplateFile, saveTemplate, importOver } from '../utils/templateTransfer'

const PAGE_SIZE = 100

const inputStyle = {
  background: '#fff',
  border: '1px solid #e0e0e6',
  color: '#14141c',
  borderRadius: 16,
  padding: '12px 16px',
  fontSize: 14,
  outline: 'none',
  fontFamily: 'inherit',
}

const hasPdf = (t) => Boolean(t.hasOriginalPdf ?? t.originalPdf)
const creatorOf = (t) => t.created_by_name || t.created_by || ''
// created_at arrives as an ISO timestamp; the date pickers speak YYYY-MM-DD.
const createdDay = (t) => {
  const d = t.created_at ? new Date(t.created_at) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const fieldCountOf = (t) => {
  // The list from the server carries just the count; the offline copies carry the fields.
  if (typeof t.fieldCount === 'number') return t.fieldCount
  try {
    const f = typeof t.fields === 'string' ? JSON.parse(t.fields) : t.fields
    return Array.isArray(f) ? f.length : 0
  } catch { return 0 }
}

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'fields', label: 'Most fields' },
]

function TemplatesList() {
  const location = useLocation()
  const isUserSide = location.pathname.startsWith('/user')
  const base = isUserSide ? '/user/iso-forms' : '/iso-forms'

  const isAdmin = !isUserSide || (() => {
    try { return JSON.parse(localStorage.getItem('userPermissions') || '{}').iso_forms_admin === true } catch { return false }
  })()

  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState('')
  const [previewTemplate, setPreviewTemplate] = useState(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [search, setSearch] = useState('')
  const [pdfFilter, setPdfFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sortBy, setSortBy] = useState('newest')

  const load = () => {
    fetch(API_ENDPOINTS.ISO_FORMS_TEMPLATES)
      .then(res => (res.ok ? res.json() : null))
      .then(json => {
        const rows = json?.data ?? json
        if (!Array.isArray(rows)) throw new Error('bad response')
        setTemplates(rows)
        setOffline(false)
        setError('')
      })
      .catch(() => {
        ensureSeeded(SEED_TEMPLATES, SEED_VERSION)
        setTemplates(getOfflineTemplates())
        setOffline(true)
        setError('')
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = templates.filter(t => {
      if (q && ![t.name, t.description, t.formCode].some(v => String(v || '').toLowerCase().includes(q))) return false
      if (pdfFilter === 'has' && !hasPdf(t)) return false
      if (pdfFilter === 'missing' && hasPdf(t)) return false
      const day = createdDay(t)
      if (dateFrom && (!day || day < dateFrom)) return false
      if (dateTo && (!day || day > dateTo)) return false
      return true
    })
    const byDate = (t) => new Date(t.created_at || 0).getTime()
    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' })
    if (sortBy === 'oldest') rows.sort((a, b) => byDate(a) - byDate(b))
    else if (sortBy === 'name') rows.sort(byName)
    else if (sortBy === 'fields') rows.sort((a, b) => fieldCountOf(b) - fieldCountOf(a) || byName(a, b))
    else rows.sort((a, b) => byDate(b) - byDate(a))
    return rows
  }, [templates, search, pdfFilter, dateFrom, dateTo, sortBy])

  const hasActiveFilters = Boolean(search || pdfFilter || dateFrom || dateTo || sortBy !== 'newest')
  const clearFilters = () => {
    setSearch(''); setPdfFilter('')
    setDateFrom(''); setDateTo(''); setSortBy('newest'); setCurrentPage(1)
  }
  // Every filter change returns to page 1, or a narrowed list could leave the
  // user on a page that no longer exists.
  const onFilter = (setter) => (value) => { setter(value); setCurrentPage(1) }

  const totalPages = Math.max(1, Math.ceil(filteredTemplates.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const paginatedTemplates = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE
    return filteredTemplates.slice(start, start + PAGE_SIZE)
  }, [filteredTemplates, safePage])

  // Saves the template's own blank PDF. The list leaves the (multi-MB) PDF out, so
  // it is fetched for the one template being downloaded.
  const handleDownload = async (template) => {
    try {
      let base64 = template.originalPdf
      if (!base64) {
        const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${template.id}`)
        if (res.ok) base64 = (await res.json()).originalPdf
      }
      if (!base64) { showToast('This template has no PDF attached to download.', 'error'); return }
      const url = URL.createObjectURL(new Blob([base64ToBytes(base64)], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `${String(template.name || 'template').replace(/[\\/:*?"<>|]+/g, '_').trim()}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      showToast('Could not download the template.', 'error')
    }
  }

  // ── Export / Import (moving a template from one ISO Forms to another, e.g. a local copy to the live site) ──
  const importInput = useRef(null)
  const [importing, setImporting] = useState(null)   // { file template, match: existing template or null }
  const [importBusy, setImportBusy] = useState(false)

  const handleExport = async (template) => {
    try { await exportTemplateFile(template.id); showToast('Template exported', 'success') }
    catch (e) { showToast(`Could not export: ${e.message}`, 'error') }
  }

  const onImportFile = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      const t = await readTemplateFile(file)
      const norm = (v) => String(v || '').trim().toLowerCase()
      // The same form here: the same form code, else the same name.
      const match = (t.formCode && templates.find(x => norm(x.formCode) === norm(t.formCode)))
        || templates.find(x => norm(x.name) === norm(t.name)) || null
      setImporting({ t, match })
    } catch (err) {
      showToast(err.message, 'error')
    }
  }

  const runImport = async (mode) => {
    if (!importing) return
    const { t, match } = importing
    setImportBusy(true)
    try {
      if (mode === 'over' && match) {
        const r = await importOver(match.id, t)
        showToast(`"${match.name}" updated from the file — ${r.kept} field${r.kept === 1 ? '' : 's'} kept their place in the forms already submitted${r.added ? `, ${r.added} new` : ''}${r.dropped ? `, ${r.dropped} no longer on the form` : ''}.`, 'success')
      } else {
        // A name already in use gets "(imported)" so the new one can be told apart.
        const taken = templates.some(x => String(x.name || '').trim().toLowerCase() === String(t.name).trim().toLowerCase())
        await saveTemplate({ template: { ...t, name: taken ? `${t.name} (imported)` : t.name } })
        showToast('Template imported', 'success')
      }
      setImporting(null)
      load()
    } catch (err) {
      showToast(`Could not import: ${err.message}`, 'error')
    } finally {
      setImportBusy(false)
    }
  }

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this template? Forms already submitted from it will keep their data.')) return
    const actorId = getActorId()
    const params = new URLSearchParams({ actorName: getActorName() })
    if (actorId) params.set('actorId', actorId)
    try {
      const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${id}?${params.toString()}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('delete failed')
      load()
      showToast('Template deleted successfully!', 'success')
    } catch {
      deleteOfflineTemplate(id)
      load()
      showToast('Could not reach the server — template deleted in this browser only.', 'error')
    }
  }


  return (
    <div style={{ padding: 'clamp(24px, 4vw, 48px)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>Form Templates</p>
          <h1 style={{ margin: '4px 0 0', fontSize: 26, fontWeight: 800, color: '#14141c' }}>Manage Templates</h1>
        </div>
        {isAdmin && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="ghost-btn" onClick={() => importInput.current?.click()} title="Add or update a template from a file exported from another ISO Forms"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Upload size={16} /> Import Template
            </button>
            <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={onImportFile} />
            <Link to={`${base}/templates/new`} style={{ textDecoration: 'none' }}>
              <button className="primary-btn">+ New Template</button>
            </Link>
          </div>
        )}
      </div>

      {offline && (
        <div style={{ background: '#fff7e6', border: '1px solid #ffe1a8', color: '#92660a', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          Demo mode — the ISO Forms backend isn't connected yet, so templates are saved in this browser only.
        </div>
      )}
      {error && (
        <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          {error}
        </div>
      )}

      {!loading && templates.length > 0 && (
        <div style={{
          display: 'flex', gap: 12, padding: '18px 20px',
          background: '#fff', border: '1px solid #e0e0e6', borderRadius: 16,
          flexWrap: 'wrap', alignItems: 'center', marginBottom: 20,
        }}>
          <div style={{ flex: 1, minWidth: 220, position: 'relative' }}>
            <span style={{
              position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)',
              color: '#aaa', pointerEvents: 'none', display: 'inline-flex',
            }}>
              <Search size={15} />
            </span>
            <input
              type="text"
              style={{ ...inputStyle, paddingLeft: 40, width: '100%', boxSizing: 'border-box' }}
              placeholder="Search by name, form code or description…"
              value={search}
              onChange={e => onFilter(setSearch)(e.target.value)}
            />
          </div>

          <StyledSelect
            style={{ ...inputStyle, minWidth: 140, cursor: 'pointer' }}
            value={pdfFilter}
            onChange={onFilter(setPdfFilter)}
            options={[]}
            extraOptions={[
              { value: 'has', label: 'PDF attached' },
              { value: 'missing', label: 'Needs PDF' },
            ]}
            emptyOptionLabel="All PDF Status"
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#7a7a8c', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Calendar size={13} /> From
            </span>
            <StyledDatePicker
              value={dateFrom}
              max={dateTo || undefined}
              style={{ ...inputStyle, padding: '10px 10px', minWidth: 0, cursor: 'pointer' }}
              onChange={onFilter(setDateFrom)}
            />
            <span style={{ fontSize: 12, fontWeight: 600, color: '#7a7a8c' }}>To</span>
            <StyledDatePicker
              value={dateTo}
              min={dateFrom || undefined}
              style={{ ...inputStyle, padding: '10px 10px', minWidth: 0, cursor: 'pointer' }}
              onChange={onFilter(setDateTo)}
            />
          </div>

          <StyledSelect
            style={{ ...inputStyle, minWidth: 150, cursor: 'pointer' }}
            value={sortBy}
            onChange={onFilter(setSortBy)}
            options={[]}
            extraOptions={SORT_OPTIONS}
            placeholder="Sort by"
          />

          <ClearFilterButton visible={hasActiveFilters} onClick={clearFilters} />
        </div>
      )}

      <article className="panel" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#7a7a8c' }}>Loading templates…</div>
        ) : templates.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#7a7a8c' }}>
            No templates yet. Create one to let employees start submitting this form.
          </div>
        ) : filteredTemplates.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#7a7a8c' }}>
            No templates match these filters.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#fafafb' }}>
                <th style={{ textAlign: 'left', padding: '14px 20px', fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Name</th>
                <th style={{ textAlign: 'left', padding: '14px 20px', fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Fields</th>
                <th style={{ textAlign: 'left', padding: '14px 20px', fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Created By</th>
                <th style={{ textAlign: 'left', padding: '14px 20px', fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Created</th>
                <th style={{ textAlign: 'right', padding: '14px 20px', fontSize: 12, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedTemplates.map(t => {
                const fieldCount = fieldCountOf(t)
                return (
                  <tr key={t.id} style={{ borderTop: '1px solid #ececf0' }}>
                    <td style={{ padding: '16px 20px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700, color: '#14141c' }}>{t.name}</span>
                        {offline && (
                          <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#92660a', background: '#fff7e6', border: '1px solid #ffe1a8', borderRadius: 999, padding: '2px 8px' }}>
                            Demo
                          </span>
                        )}
                        {/* No PDF = no visual base to generate a filled form from. */}
                        {!hasPdf(t) && (
                          <span
                            title="No PDF attached — this template can't be filled or downloaded until an admin imports its PDF."
                            style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#b42318', background: '#fdecea', border: '1px solid #f5c2c0', borderRadius: 999, padding: '2px 8px' }}
                          >
                            Needs PDF
                          </span>
                        )}
                      </div>
                      {t.formCode && <div style={{ fontSize: 12, fontWeight: 600, color: '#595966', marginTop: 2 }}>{t.formCode}</div>}
                      {/* The importer often saves the form code as the description too; showing both repeats it. */}
                      {t.description && t.description.trim().toLowerCase() !== String(t.formCode || '').trim().toLowerCase() && <div style={{ fontSize: 13, color: '#7a7a8c', marginTop: 2 }}>{t.description}</div>}
                    </td>
                    <td style={{ padding: '16px 20px', color: '#595966' }}>{fieldCount} field{fieldCount === 1 ? '' : 's'}</td>
                    <td style={{ padding: '16px 20px', color: '#595966' }}>{creatorOf(t) || '—'}</td>
                    <td style={{ padding: '16px 20px', color: '#595966', whiteSpace: 'nowrap' }}>{formatDate(createdDay(t)) || '—'}</td>
                    <td style={{ padding: '16px 20px', textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                        {/* Eye — preview blank form layout */}
                        <button
                          type="button"
                          title="Preview form layout"
                          className="ghost-btn small"
                          onClick={() => setPreviewTemplate(t)}
                        >
                          <Eye size={15} />
                        </button>

                        {/* Admin-only: edit template structure + delete */}
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              title="Download template PDF"
                              className="ghost-btn small"
                              onClick={() => handleDownload(t)}
                            >
                              <Download size={15} />
                            </button>
                            <button
                              type="button"
                              title="Export template (.json) — to import it into another ISO Forms"
                              className="ghost-btn small"
                              onClick={() => handleExport(t)}
                            >
                              <FileDown size={15} />
                            </button>
                            <Link to={`${base}/templates/${t.id}/edit`} style={{ textDecoration: 'none' }}>
                              <button type="button" title="Edit template" className="ghost-btn small">
                                <Pencil size={15} />
                              </button>
                            </Link>
                            <button
                              type="button"
                              title="Delete template"
                              className="ghost-btn small"
                              onClick={() => handleDelete(t.id)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        <PaginationBar
          page={safePage}
          totalPages={totalPages}
          totalItems={filteredTemplates.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="templates"
        />
      </article>

      {previewTemplate && (
        <PreviewModal template={previewTemplate} onClose={() => setPreviewTemplate(null)} />
      )}

      {importing && (
        <div onClick={() => !importBusy && setImporting(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(20,20,28,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 1000 }}>
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background: '#fff', borderRadius: 16, padding: 24, maxWidth: 520, width: '100%', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>Import "{importing.t.name}"{importing.t.formCode ? ` (${importing.t.formCode})` : ''}</h3>
            <p style={{ margin: '0 0 16px', fontSize: 14, color: '#595966', lineHeight: 1.55 }}>
              {importing.t.fields.length} fields, with its PDF.
              {importing.match
                ? <> This site already has <strong>"{importing.match.name}"</strong>. Updating it replaces its fields and PDF with the file's; the forms already submitted from it are kept, and the fields that are the same keep their values. Its approval roles and location presets stay as they are.</>
                : <> No template here has this form code or name, so it will be added as a new template.</>}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="ghost-btn" disabled={importBusy} onClick={() => setImporting(null)}>Cancel</button>
              {importing.match && (
                <button type="button" className="ghost-btn" disabled={importBusy} onClick={() => runImport('new')}>Add as a new template</button>
              )}
              <button type="button" className="primary-btn" disabled={importBusy} onClick={() => runImport(importing.match ? 'over' : 'new')}>
                {importBusy ? 'Importing…' : importing.match ? `Update "${importing.match.name}"` : 'Add template'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default TemplatesList
