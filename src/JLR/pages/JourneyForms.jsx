import React, { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Eye, Pencil, Download, Copy, Check } from 'lucide-react'
import { showToast } from '../../components/Toast'
import { copyTable, teamRowsOf, TEAM_HEADERS } from '../journey/copyTable'
import { formatDate } from '../../utils/dateFormat'
import { API_ENDPOINTS, API_BASE_URL } from '../../config/api'
import StyledSelect from '../../components/StyledSelect'
import StyledDatePicker from '../../components/StyledDatePicker'
import ClearFilterButton from '../../components/ClearFilterButton'
import PaginationBar from '../../components/PaginationBar'
import { ActionButton, ActionButtons } from '../../components/ActionButton'
import JourneyFormModal from '../journey/JourneyFormModal'

// Safety Documentation → Journey Management Forms: one per Job Log entry from 1 July 2026 on, newest first. A row opens
// the form; Operations (and full JLR access, and admins) can complete it, everyone else can read it and open the PDF.

const BRAND = '#d7263d'
const INK = '#14141c'
const MUTED = '#7a7a8c'
const SUBTLE = '#9a9aaa'
const BORDER = '#ececf0'
const PAGE_SIZE = 50
const REGIONS = ['All regions', 'South Region', 'North Region']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const nowMonth = () => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1 } }
const pad2 = (n) => String(n).padStart(2, '0')

// May this person complete the forms? Admin pages: yes. Employee pages: Operations or full JLR access.
function useCanFill(isUserSide) {
  const [can, setCan] = useState(!isUserSide)
  useEffect(() => {
    if (!isUserSide) { setCan(true); return }
    const employeeId = localStorage.getItem('userEmployeeId')
    if (!employeeId) { setCan(false); return }
    fetch(`${API_BASE_URL}/api/employees/permissions/employee-id/${encodeURIComponent(employeeId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(p => setCan(!!(p && p.jlr && (p.jlr.full || p.jlr.operations))))
      .catch(() => setCan(false))
  }, [isUserSide])
  return can
}

export default function JourneyForms() {
  const location = useLocation()
  const isUserSide = location.pathname.startsWith('/user')
  const base = isUserSide ? '/user/job-log' : '/job-log'
  const canFill = useCanFill(isUserSide)

  const [region, setRegion] = useState(REGIONS[0])
  // The period, as the Safety Documentation reports choose it: this month to start with, or a whole year, or two dates
  // (it stays on the month until both dates are picked).
  const [{ y, m }, setYm] = useState(nowMonth)
  const [mode, setMode] = useState('month')   // 'month' | 'year' | 'dates'
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const rangeOk = mode === 'dates' && !!from && !!to
  const lastDay = new Date(y, m, 0).getDate()
  const period = mode === 'year' ? { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) }
    : rangeOk ? { from, to, label: `${formatDate(from)} – ${formatDate(to)}` }
      : { from: `${y}-${pad2(m)}-01`, to: `${y}-${pad2(m)}-${pad2(lastDay)}`, label: `${MONTHS[m - 1]} ${y}` }
  const years = useMemo(() => { const c = nowMonth().y; return [c - 3, c - 2, c - 1, c, c + 1].map(String) }, [])
  const [searchText, setSearchText] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState(null)
  const [reload, setReload] = useState(0)

  // Typing settles for a moment before the list is asked again.
  useEffect(() => { const t = setTimeout(() => { setSearch(searchText.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [searchText])

  useEffect(() => {
    let stale = false
    const q = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (region !== REGIONS[0]) q.set('region', region)
    q.set('from', period.from)
    q.set('to', period.to)
    if (search) q.set('search', search)
    setError('')
    fetch(`${API_ENDPOINTS.JOB_LOG}/journey?${q}`)
      .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Server error ${r.status}`); return j })
      .then(j => { if (!stale) setData(j) })
      .catch(e => { if (!stale) { setData({ rows: [], total: 0, pages: 1, page: 1 }); setError(e.message) } })
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, period.from, period.to, search, page, reload])
  // Another period or region starts the list on its first page.
  useEffect(() => { setPage(1) }, [region, period.from, period.to])

  // The Team Detail of a form, as saved, copied as a table with its headers (without opening the form). The clipboard is
  // asked in the click and filled once the form has come (copyTable).
  const [copiedId, setCopiedId] = useState(null)
  const copyTeam = async (r) => {
    const rows = fetch(`${API_ENDPOINTS.JOB_LOG}/journey/${r.entryId}`)
      .then(async res => {
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.error || `Server error ${res.status}`)
        const team = teamRowsOf(j.data || {})
        if (!team.length) throw new Error('this form has no team members yet')
        return team
      })
    try {
      await copyTable(TEAM_HEADERS, rows)
      setCopiedId(r.entryId)
      setTimeout(() => setCopiedId(c => (c === r.entryId ? null : c)), 2500)
      showToast(`Team table${r.workOrder ? ` of ${r.workOrder}` : ''} copied. Paste it into Word, Excel or an email.`, 'success')
    } catch (e) {
      showToast(`Could not copy the team table: ${e.message}`, 'error')
    }
  }

  const thisMonth = nowMonth()
  // Anything but the starting view (this month, every region, no search) can be cleared back to it.
  const hasFilters = region !== REGIONS[0] || mode !== 'month' || !!from || !!to || !!searchText || y !== thisMonth.y || m !== thisMonth.m
  const clearFilters = () => { setRegion(REGIONS[0]); setMode('month'); setYm(nowMonth()); setFrom(''); setTo(''); setSearchText(''); setPage(1) }
  // The same filter boxes, panel, figures and table as the Safety Documentation reports (SafetyReportViewer).
  const field = { minWidth: 140, padding: '9px 12px', border: `1px solid ${BORDER}`, borderRadius: 12, background: '#fff', fontSize: 13.5, cursor: 'pointer' }
  const th = { padding: '10px 12px', textAlign: 'left', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: BRAND, whiteSpace: 'nowrap' }
  const td = { padding: '9px 12px', color: INK, verticalAlign: 'top' }
  const loading = !data
  const scope = `${period.label} · ${region}`
  const tiles = [
    { label: 'Journey Forms', value: data?.total, unit: 'forms' },
    { label: 'South Region', value: data?.regions?.['South Region'] ?? 0, unit: 'forms' },
    { label: 'North Region', value: data?.regions?.['North Region'] ?? 0, unit: 'forms' },
    { label: 'Empty boxes on this page', value: data ? data.rows.filter(r => r.empty).length : null, unit: `of ${data ? data.rows.length : 0}` },
  ]

  return (
    <div style={{ padding: 'clamp(24px, 4vw, 52px) clamp(24px, 5vw, 60px)', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div>
        <Link to={`${base}/safety-documentation`} className="back-link" style={{ display: 'inline-block', fontSize: 13, textDecoration: 'none' }}>← Safety Documentation</Link>
        <p style={{ margin: '14px 0 0', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.15em', color: SUBTLE }}>Form · FM-017-06</p>
        <h1 style={{ margin: '2px 0 6px', fontSize: 'clamp(22px, 2.6vw, 30px)', fontWeight: 800, color: INK }}>Journey Management Form</h1>
        <p style={{ margin: 0, fontSize: 14, color: MUTED, maxWidth: 640, lineHeight: 1.6 }}>
          One for every Job Log entry with a JMPs of 1 to 5, filled from the entry and the employee records. Open a form to complete the rest, or open its PDF.
        </p>
      </div>

      <div style={{ background: '#fff', border: `1px solid ${BORDER}`, borderRadius: 20, padding: 'clamp(18px, 2.4vw, 28px)', boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 22 }}>
          {/* Search first, then the filters */}
          <input type="search" value={searchText} onChange={e => setSearchText(e.target.value)} placeholder="Search work order, client, location, people…"
            style={{ ...field, cursor: 'text', flex: '1 1 260px', minWidth: 220, fontFamily: 'inherit', outline: 'none' }} />
          <StyledSelect style={field} value={region} onChange={setRegion} options={REGIONS} />
          <div role="group" aria-label="Period" style={{ display: 'inline-flex', padding: 3, border: `1px solid ${BORDER}`, borderRadius: 12, background: '#faf9fb' }}>
            {[['Month', 'month'], ['Year', 'year'], ['Dates', 'dates']].map(([label, key]) => {
              const on = mode === key
              return (
                <button key={key} type="button" onClick={() => setMode(key)} aria-pressed={on}
                  style={{ border: 'none', borderRadius: 9, padding: '7px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer', background: on ? BRAND : 'transparent', color: on ? '#fff' : MUTED, transition: 'background .15s, color .15s' }}
                >{label}</button>
              )
            })}
          </div>
          {mode !== 'dates' && (
            <>
              {mode === 'month' && <StyledSelect style={field} value={MONTHS[m - 1]} onChange={(v) => setYm(p => ({ ...p, m: MONTHS.indexOf(v) + 1 }))} options={MONTHS} />}
              <StyledSelect style={{ ...field, minWidth: 96 }} value={String(y)} onChange={(v) => setYm(p => ({ ...p, y: Number(v) }))} options={years} />
            </>
          )}
          {mode === 'dates' && (
            <>
              <StyledDatePicker value={from} max={to || undefined} onChange={setFrom} placeholder="From date" style={{ ...field, minWidth: 138 }} />
              <StyledDatePicker value={to} min={from || undefined} onChange={setTo} placeholder="To date" style={{ ...field, minWidth: 138 }} />
            </>
          )}
          <ClearFilterButton visible={!!hasFilters} onClick={clearFilters} />
        </div>

        {error && <p style={{ color: BRAND, fontSize: 14, margin: '0 0 16px' }}>Could not load the forms: {error}</p>}

        <section className="lms-stat-grid" style={{ marginBottom: 24 }}>
          {tiles.map(t => (
            <div key={t.label} className="stat-card" style={{ cursor: 'default' }}>
              <p>{t.label}</p>
              <h3>{loading || t.value == null ? '' : Number(t.value).toLocaleString()} <small style={{ fontSize: 13, color: SUBTLE, fontWeight: 500 }}>{t.unit}</small></h3>
              <span>{scope}</span>
            </div>
          ))}
        </section>

        {/* One box: the rows scroll inside it with their heading held, the page numbers sit at its foot */}
        <div style={{ border: `1px solid ${BORDER}`, borderRadius: 14, overflow: 'hidden' }}>
          <div style={{ overflow: 'auto', maxHeight: 520 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#fdf2f3', position: 'sticky', top: 0, zIndex: 1 }}>
                  {['#', 'Entry Date', 'Work Order', 'Client', 'Location', 'Region', 'Driver', 'Originator', 'Team Detail', 'Status'].map((h, i) => <th key={i} style={th}>{h}</th>)}
                  <th style={th}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && <tr><td colSpan={11} style={{ padding: 28, textAlign: 'center', color: SUBTLE }}>Loading…</td></tr>}
                {!loading && !data.rows.length && <tr><td colSpan={11} style={{ padding: 28, textAlign: 'center', color: SUBTLE }}>No forms for this selection.</td></tr>}
                {!loading && data.rows.map((r, i) => (
                  <tr key={r.entryId} className="jlr-nf-row" style={{ borderTop: `1px solid ${BORDER}`, cursor: 'pointer' }} title="Open this form"
                    tabIndex={0} role="link" onClick={() => setOpenId(r.entryId)} onKeyDown={e => { if (e.key === 'Enter') setOpenId(r.entryId) }}>
                    <td style={{ ...td, color: BRAND }}>{(data.page - 1) * PAGE_SIZE + i + 1}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.entryDate}</td>
                    <td style={{ ...td, fontWeight: 700, maxWidth: 220 }}>{r.workOrder || '—'}</td>
                    <td style={{ ...td, maxWidth: 240 }}>{r.client || '—'}</td>
                    <td style={{ ...td, maxWidth: 220 }}>{r.location || '—'}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.region || '—'}</td>
                    <td style={td}>{r.driver || <span style={{ color: SUBTLE }}>—</span>}</td>
                    <td style={td}>{r.originator || <span style={{ color: SUBTLE }}>—</span>}</td>
                    {/* Copy the Team Detail as a table, headers and all (the click does not open the form) */}
                    <td style={{ ...td, whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                      <ActionButton icon={copiedId === r.entryId ? Check : Copy}
                        label={copiedId === r.entryId ? 'Copied' : 'Copy the team table (with headers), to paste into Word, Excel or an email'}
                        onClick={() => copyTeam(r)} />
                    </td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                        background: r.empty ? 'rgba(215,38,61,0.08)' : 'rgba(29,129,76,0.1)', color: r.empty ? BRAND : '#1d814c' }}>
                        {r.empty ? `${r.empty} empty` : 'Complete'}
                      </span>
                    </td>
                    {/* The ISO Forms buttons: View (the PDF), Edit (the form, for those who fill it), Download (the PDF) */}
                    <td style={{ ...td, whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                      <ActionButtons>
                        <ActionButton icon={Eye} label="View the form (PDF)" href={`${API_ENDPOINTS.JOB_LOG}/journey/${r.entryId}/pdf`} target="_blank" rel="noreferrer" />
                        {canFill && <ActionButton icon={Pencil} label="Edit form" onClick={() => setOpenId(r.entryId)} />}
                        <ActionButton icon={Download} label="Download PDF" href={`${API_ENDPOINTS.JOB_LOG}/journey/${r.entryId}/pdf?download=1`} />
                      </ActionButtons>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data && data.total > 0 && (
            <PaginationBar page={data.page} totalPages={data.pages} totalItems={data.total} pageSize={PAGE_SIZE} onPageChange={setPage} itemLabel="forms" />
          )}
        </div>
        <p style={{ margin: '12px 2px 0', fontSize: 12, color: SUBTLE }}>Click a row to open its form. "Empty" counts the boxes still blank; the system fills what it can from the Job Log and the employee records.</p>
      </div>

      <style>{`.jlr-nf-row:hover, .jlr-nf-row:focus-visible { background: #fdf2f3; outline: none; } .jlr-nf-row:hover td:nth-child(3), .jlr-nf-row:focus-visible td:nth-child(3) { color: ${BRAND}; text-decoration: underline; }`}</style>

      {openId && (
        <JourneyFormModal entryId={openId} canEdit={canFill} onClose={() => setOpenId(null)} onSaved={() => setReload(n => n + 1)} />
      )}
    </div>
  )
}
