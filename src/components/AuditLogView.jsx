import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, Calendar, Download } from 'lucide-react'
import { loadPtisLogoDataUrl, drawPdfLetterhead, drawPdfWatermark } from '../utils/pdfBranding'
import { API_ENDPOINTS } from '../config/api'
import { showToast } from './Toast'
import ClearFilterButton from './ClearFilterButton'
import PaginationBar from './PaginationBar'
import StyledSelect from './StyledSelect'
import SearchableSelect from './SearchableSelect'
import StyledDatePicker from './StyledDatePicker'
import { formatDate, formatDateTime } from '../utils/dateFormat'

// One viewer, reused by JLR and ISO Forms: an audit row is the same shape
// (who, did what, to what, when) regardless of which module it came from, and
// an admin comparing activity across modules is a real use case a single
// shared table answers directly rather than two pages that might drift apart.

const ACTION_COLORS = {
  create:  { bg: '#e7f6ec', color: '#1a7f4e' },
  update:  { bg: '#fff7e6', color: '#b54708' },
  delete:  { bg: '#fdecea', color: '#b42318' },
  approve: { bg: '#e7f6ec', color: '#1a7f4e' },
  reject:  { bg: '#fdecea', color: '#b42318' },
}

const ActionBadge = ({ action }) => {
  const c = ACTION_COLORS[action] || { bg: '#f0f0f4', color: '#595966' }
  return (
    <span style={{
      display: 'inline-block', padding: '4px 12px', borderRadius: 999,
      fontSize: 12, fontWeight: 700, textTransform: 'capitalize',
      background: c.bg, color: c.color,
    }}>{action}</span>
  )
}

const inputStyle = {
  background: '#fff', border: '1px solid #e0e0e6', color: '#14141c',
  borderRadius: 16, padding: '12px 16px', fontSize: 14, outline: 'none',
  fontFamily: 'inherit', transition: 'all 0.2s ease',
}

// What happened to one field, in the words a person uses: a value put into an empty field was
// ADDED, a value that replaced another was CHANGED, and a value taken out was REMOVED.
const KIND_STYLE = {
  added:   { label: 'Added',   bg: '#e7f6ec', color: '#1a7f4e' },
  changed: { label: 'Changed', bg: '#fff7e6', color: '#b54708' },
  removed: { label: 'Removed', bg: '#fdecea', color: '#b42318' },
}
const showValue = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? formatDate(v, v) : String(v ?? ''))
const isBlank = (v) => { const t = String(v ?? '').trim(); return !t || t === '—' }

// A row's field lines as { label, kind, from, to }. Newer rows store them that way; older ones stored
// "Label: old → new" text, which is read back here so they also say Added / Removed instead of
// calling the first filling of an empty field a change. (Those older values were cut at 60
// characters when they were saved, so only the part that was kept can be shown.)
function fieldLines(row) {
  const d = row.details
  if (!d || typeof d !== 'object') return null
  if (Array.isArray(d.fields) && d.fields.length) return d.fields
  if (row.action === 'update' && Array.isArray(d.changedFields) && d.changedFields.length) {
    const lines = d.changedFields.map(line => {
      const m = /^([^:]+): ([\s\S]*) → ([\s\S]*)$/.exec(String(line))
      if (!m) return { text: String(line) }
      const [, label, from, to] = m
      const kind = isBlank(from) ? 'added' : (isBlank(to) ? 'removed' : 'changed')
      return { label, kind, from: isBlank(from) ? '' : from, to: isBlank(to) ? '' : to }
    })
    // JLR's status is worked out by the system and cannot be emptied by anyone. Older saves compared it
    // with a blank sent by the form and recorded a false "Status: Completed → —" on almost every edit;
    // those lines are left out rather than shown as the status being removed.
    const real = row.module === 'jlr' ? lines.filter(f => !(f.label === 'Status' && f.kind === 'removed')) : lines
    return real.length ? real : [{ text: 'Saved with no field changes' }]
  }
  return null
}

const lineText = (f) => {
  if (f.text) return f.text
  if (f.note) return `${f.label}: ${f.note}`
  if (f.kind === 'added') return `${f.label}: added "${showValue(f.to)}"`
  if (f.kind === 'removed') return `${f.label}: removed (was "${showValue(f.from)}")`
  return `${f.label}: changed from "${showValue(f.from)}" to "${showValue(f.to)}"`
}

const SHOWN_AT_FIRST = 4

// The Details cell: one line per field, each with what happened to it and the full text.
function DetailsCell({ row }) {
  const [open, setOpen] = useState(false)
  const lines = fieldLines(row)
  if (!lines) return summariseDetails(row)
  const shown = open ? lines : lines.slice(0, SHOWN_AT_FIRST)
  const valueStyle = { color: '#14141c', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }
  return (
    <div style={{ display: 'grid', gap: 6, minWidth: 260 }}>
      {shown.map((f, i) => {
        if (f.text) return <div key={i} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{f.text}</div>
        const k = KIND_STYLE[f.kind] || KIND_STYLE.changed
        return (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <span style={{ flexShrink: 0, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: k.bg, color: k.color, marginTop: 1 }}>{k.label}</span>
            <div style={{ minWidth: 0 }}>
              <span style={{ fontWeight: 700, color: '#44444f' }}>{f.label}: </span>
              {f.note && <span style={valueStyle}>{f.note}</span>}
              {!f.note && f.kind === 'added' &&<span style={valueStyle}>{showValue(f.to)}</span>}
              {!f.note && f.kind === 'removed' && <span style={{ ...valueStyle, color: '#9a9aaa', textDecoration: 'line-through' }}>{showValue(f.from)}</span>}
              {!f.note && f.kind === 'changed' && (
                <>
                  <span style={{ ...valueStyle, color: '#9a9aaa', textDecoration: 'line-through' }}>{showValue(f.from)}</span>
                  <span style={{ color: '#9a9aaa', margin: '0 6px' }}>→</span>
                  <span style={valueStyle}>{showValue(f.to)}</span>
                </>
              )}
            </div>
          </div>
        )
      })}
      {lines.length > SHOWN_AT_FIRST && (
        <button type="button" onClick={() => setOpen(o => !o)}
          style={{ justifySelf: 'start', background: 'none', border: 'none', padding: 0, color: '#d7263d', fontWeight: 600, fontSize: 12.5, cursor: 'pointer' }}>
          {open ? 'Show less' : `Show all ${lines.length} fields`}
        </button>
      )}
    </div>
  )
}

// Turns a row's `details` JSON into readable text (the exports), without the viewer
// needing to know the shape every different action produces it in.
function summariseDetails(row) {
  const d = row.details
  if (!d || typeof d !== 'object') return ''
  const lines = fieldLines(row)
  if (lines) return lines.map(lineText).join('\n')
  // The field is still named `changedFields` in the data a create action logs
  // (same shape as an update, just describing the new record instead of a
  // diff) — "Changed: Score 90%, Status Pass" reads as if something was
  // edited when the row had just been created, so the label itself needs to
  // say which one actually happened.
  if (Array.isArray(d.changedFields) && d.changedFields.length) {
    const verb = row.action === 'create' ? 'Details' : 'Changed'
    return `${verb}: ${d.changedFields.join(', ')}`
  }
  if (d.note) return d.note
  if (d.remarks) return `Remarks: ${d.remarks}`
  if (d.mode && d.inserted != null) return `${d.inserted} row(s), mode: ${d.mode}`
  if (d.count != null) return `${d.count} row(s)`
  return ''
}

const ENTITY_LABEL = {
  entry: 'Form', template: 'Template', job_log_entry: 'Job Log Entry',
  standard: 'Standard', question: 'Question', result: 'Test Result',
  certificate: 'Certificate', employee: 'Employee',
}

// `exportRef` and `onExportingChange` let a caller that renders its own page
// header (Testing module — it draws its own "Audit Log" title bar outside
// this component) put the Export PDF/Excel buttons in THAT header's action
// row instead of the extra standalone row this component would otherwise
// render above the filters. Pass `hideOwnExportButtons` in that case so the
// buttons aren't shown twice.
const AuditLogView = forwardRef(function AuditLogView(
  { module, title, subtitle, actions, backTo, padded = true, showHeader = true, hideOwnExportButtons = false, onExportingChange },
  exportRef
) {
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const limit = 100

  const [action, setAction] = useState('')
  const [actorName, setActorName] = useState('')
  const [actorOptions, setActorOptions] = useState([])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [search, setSearch] = useState('')

  // Changing any filter that affects the server fetch goes back to page 1 —
  // set right in the handler that changes the filter (an event handler, not
  // an effect), so there is nothing to synchronize after the fact.
  const setFilterAndResetPage = (setter) => (value) => { setter(value); setPage(1) }
  const onActionChange = setFilterAndResetPage(setAction)
  const onActorNameChange = setFilterAndResetPage(setActorName)
  const onDateFromChange = setFilterAndResetPage(setDateFrom)
  const onDateToChange = setFilterAndResetPage(setDateTo)
  const onSearchChange = setFilterAndResetPage(setSearch)

  // Every name that has ever appeared in this module's Who column — the full
  // list the Filter by Who dropdown offers, not just whatever page of rows
  // happens to be on screen right now.
  useEffect(() => {
    fetch(`${API_ENDPOINTS.AUDIT_LOG}/actors?module=${encodeURIComponent(module)}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => setActorOptions(Array.isArray(json.actors) ? json.actors : []))
      .catch(() => setActorOptions([]))
  }, [module])

  useEffect(() => {
    const params = new URLSearchParams({ module, page: String(page), limit: String(limit) })
    if (action) params.set('action', action)
    if (actorName) params.set('actorName', actorName)
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (search.trim()) params.set('search', search.trim())

    fetch(`${API_ENDPOINTS.AUDIT_LOG}?${params.toString()}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(json => {
        if (json?.success === false) throw new Error(json.error || 'Failed to load')
        setRows(Array.isArray(json.rows) ? json.rows : [])
        setTotal(json.total || 0)
        setError('')
      })
      .catch(() => setError('Could not load the audit log. The backend may not have this feature deployed yet.'))
      .finally(() => setLoading(false))
  }, [module, action, actorName, dateFrom, dateTo, search, page])

  const totalPages = Math.max(1, Math.ceil(total / limit))
  const hasActiveFilters = Boolean(action || actorName || dateFrom || dateTo || search)
  const clearFilters = () => { setAction(''); setActorName(''); setDateFrom(''); setDateTo(''); setSearch(''); setPage(1) }

  const [exporting, setExporting] = useState('')

  useEffect(() => { onExportingChange?.(exporting) }, [exporting]) // eslint-disable-line react-hooks/exhaustive-deps

  // Export downloads every row matching the current filters, not just the
  // page on screen — a report is only useful if it's complete. The list
  // endpoint caps a single request at 200 rows, so this pages through it.
  const fetchAllFilteredRows = async () => {
    const exportLimit = 200
    const params = new URLSearchParams({ module, limit: String(exportLimit) })
    if (action) params.set('action', action)
    if (actorName) params.set('actorName', actorName)
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (search.trim()) params.set('search', search.trim())

    let all = []
    let fetchPage = 1
    while (true) {
      params.set('page', String(fetchPage))
      const res = await fetch(`${API_ENDPOINTS.AUDIT_LOG}?${params.toString()}`)
      if (!res.ok) throw new Error('Failed to load')
      const json = await res.json()
      const pageRows = Array.isArray(json.rows) ? json.rows : []
      all = all.concat(pageRows)
      if (pageRows.length < exportLimit || all.length >= (json.total || 0)) break
      fetchPage += 1
    }
    return all
  }

  const exportRowsToTable = (allRows) => allRows.map(row => [
    row.created_at ? formatDateTime(row.created_at) : '—',
    row.action || '',
    row.entity_label || `${ENTITY_LABEL[row.entity_type] || row.entity_type} #${row.entity_id}`,
    row.actor_name || row.actor_id || '—',
    summariseDetails(row),
  ])

  const handleExportPdf = async () => {
    setExporting('pdf')
    try {
      // jsPDF + autotable (~230KB) only ever get used if someone actually
      // clicks Export — loading them here instead of at module import time
      // keeps every page that embeds this table (JLR, ISO Forms, Testing)
      // from paying that weight just to view the log.
      const [{ default: jsPDF }, { default: autoTable }, [allRows, logoDataUrl]] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        Promise.all([fetchAllFilteredRows(), loadPtisLogoDataUrl()]),
      ])
      const doc = new jsPDF({ orientation: 'landscape' })
      const generatedAt = formatDateTime()
      // Reserve the same top margin on every page (autoTable applies one
      // margin.top uniformly) and redraw the letterhead in willDrawPage,
      // which fires before that page's rows render so the table starts
      // below it. The watermark can't go there too: autoTable paints an
      // OPAQUE background on every cell, so anything drawn before the table
      // is completely hidden underneath it — only the header/margin area
      // was ever visible. Drawing it in didDrawPage instead, after the
      // table's content for that page, layers it on top (still faint enough
      // to read as a background) so it actually shows through the rows.
      const marginTop = subtitle ? 48 : 42
      autoTable(doc, {
        margin: { top: marginTop },
        head: [['When', 'Action', 'What', 'Who', 'Details']],
        body: exportRowsToTable(allRows),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [20, 20, 28] },
        willDrawPage: () => {
          drawPdfLetterhead(doc, { logoDataUrl, title: title || 'Audit Log', subtitle: subtitle || undefined, generatedAt })
        },
        didDrawPage: () => {
          drawPdfWatermark(doc, logoDataUrl)
        },
      })
      doc.save(`${module}-audit-log.pdf`)
      showToast(`Exported ${allRows.length} record${allRows.length === 1 ? '' : 's'} to PDF.`, 'success')
    } catch {
      showToast('Could not export the audit log.', 'error')
    } finally {
      setExporting('')
    }
  }

  const handleExportExcel = async () => {
    setExporting('excel')
    try {
      const [XLSX, allRows] = await Promise.all([import('xlsx'), fetchAllFilteredRows()])
      const sheetRows = allRows.map(row => ({
        When: row.created_at ? formatDateTime(row.created_at) : '—',
        Action: row.action || '',
        What: row.entity_label || `${ENTITY_LABEL[row.entity_type] || row.entity_type} #${row.entity_id}`,
        Who: row.actor_name || row.actor_id || '—',
        Details: summariseDetails(row),
      }))
      const worksheet = XLSX.utils.json_to_sheet(sheetRows)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Audit Log')
      XLSX.writeFile(workbook, `${module}-audit-log.xlsx`)
      showToast(`Exported ${allRows.length} record${allRows.length === 1 ? '' : 's'} to Excel.`, 'success')
    } catch {
      showToast('Could not export the audit log.', 'error')
    } finally {
      setExporting('')
    }
  }

  // Exposed so a caller with `hideOwnExportButtons` can trigger these from
  // buttons it renders in its own header instead.
  useImperativeHandle(exportRef, () => ({ exportPdf: handleExportPdf, exportExcel: handleExportExcel }))

  const exportButtons = hideOwnExportButtons ? null : (
    <div style={{ display: 'flex', gap: 10, flexShrink: 0 }}>
      <button
        type="button"
        className="ghost-btn"
        onClick={handleExportPdf}
        disabled={Boolean(exporting)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: exporting ? 0.6 : 1 }}
      >
        <Download size={14} /> {exporting === 'pdf' ? 'Exporting…' : 'Export PDF'}
      </button>
      <button
        type="button"
        className="ghost-btn"
        onClick={handleExportExcel}
        disabled={Boolean(exporting)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: exporting ? 0.6 : 1 }}
      >
        <Download size={14} /> {exporting === 'excel' ? 'Exporting…' : 'Export Excel'}
      </button>
    </div>
  )

  return (
    <div style={padded ? { padding: 'clamp(24px, 4vw, 48px)' } : undefined}>
      {backTo && (
        <Link to={backTo} className="back-link" style={{ fontSize: 13, textDecoration: 'none' }}>← Back</Link>
      )}
      {showHeader ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
            <div>
              <p className="eyebrow" style={{ margin: '12px 0 0' }}>Admin</p>
              <h1 style={{ margin: '4px 0 8px', fontSize: 26, fontWeight: 800, color: '#14141c' }}>{title}</h1>
              {subtitle && <p style={{ margin: 0, color: '#7a7a8c' }}>{subtitle}</p>}
            </div>
            <div style={{ marginTop: 12 }}>{exportButtons}</div>
          </div>
          <div style={{ marginBottom: 24 }} />
        </>
      ) : (
        exportButtons && <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>{exportButtons}</div>
      )}

      <div className="panel" style={{ padding: 20, marginBottom: 20, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '1 1 140px', minWidth: 140 }}>
          <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#9a9aaa' }} />
          <input
            type="text" placeholder="Search what happened…" value={search}
            onChange={e => onSearchChange(e.target.value)}
            style={{ ...inputStyle, width: '100%', paddingLeft: 40, boxSizing: 'border-box' }}
          />
        </div>
        <StyledSelect
          value={action}
          onChange={onActionChange}
          options={[]}
          extraOptions={actions.map(a => ({ value: a, label: a.charAt(0).toUpperCase() + a.slice(1) }))}
          emptyOptionLabel="All actions"
          placeholder="All actions"
          style={{ ...inputStyle, cursor: 'pointer', minWidth: 130 }}
        />
        <SearchableSelect
          value={actorName}
          onChange={onActorNameChange}
          options={actorOptions}
          emptyOptionLabel="All people"
          placeholder="Filter by who…"
          style={{ ...inputStyle, minWidth: 140 }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <Calendar size={16} style={{ color: '#9a9aaa' }} />
          <StyledDatePicker value={dateFrom} onChange={onDateFromChange} max={dateTo || undefined} style={{ ...inputStyle, padding: '10px 10px' }} />
          <span style={{ color: '#9a9aaa' }}>to</span>
          <StyledDatePicker value={dateTo} onChange={onDateToChange} min={dateFrom || undefined} style={{ ...inputStyle, padding: '10px 10px' }} />
        </div>
        <ClearFilterButton visible={hasActiveFilters} onClick={clearFilters} />
      </div>

      {error && (
        <div style={{ background: '#fdecea', border: '1px solid #f5c2c0', color: '#b42318', borderRadius: 12, padding: '12px 16px', marginBottom: 20, fontSize: 14 }}>
          {error}
        </div>
      )}

      <article className="panel" style={{ padding: 0, overflow: 'hidden' }}>
        <header style={{ padding: '20px 24px', borderBottom: '1px solid #ececf0' }}>
          <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>
            {loading ? 'Loading…' : `${total} record${total === 1 ? '' : 's'}`}
          </p>
        </header>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#7a7a8c', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '12px 20px' }}>When</th>
                <th style={{ padding: '12px 20px' }}>Action</th>
                <th style={{ padding: '12px 20px' }}>What</th>
                <th style={{ padding: '12px 20px' }}>Who</th>
                <th style={{ padding: '12px 20px' }}>Details</th>
              </tr>
            </thead>
            <tbody>
              {!loading && rows.length === 0 && (
                <tr><td colSpan={5} style={{ padding: '40px 20px', textAlign: 'center', color: '#9a9aaa' }}>No activity recorded yet.</td></tr>
              )}
              {rows.map(row => (
                <tr key={row.id} style={{ borderTop: '1px solid #ececf0' }}>
                  <td style={{ padding: '14px 20px', color: '#595966', whiteSpace: 'nowrap' }}>
                    {row.created_at ? formatDateTime(row.created_at) : '—'}
                  </td>
                  <td style={{ padding: '14px 20px' }}><ActionBadge action={row.action} /></td>
                  <td style={{ padding: '14px 20px', color: '#14141c' }}>
                    <div style={{ fontWeight: 600 }}>{row.entity_label || `${ENTITY_LABEL[row.entity_type] || row.entity_type} #${row.entity_id}`}</div>
                    <div style={{ fontSize: 12, color: '#9a9aaa' }}>{ENTITY_LABEL[row.entity_type] || row.entity_type}</div>
                  </td>
                  <td style={{ padding: '14px 20px', color: '#595966' }}>{row.actor_name || row.actor_id || '—'}</td>
                  <td style={{ padding: '14px 20px', color: '#7a7a8c', fontSize: 13 }}><DetailsCell row={row} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={total}
            pageSize={limit}
            onPageChange={setPage}
            itemLabel="records"
          />
        </div>
      </article>
    </div>
  )
})

export default AuditLogView
