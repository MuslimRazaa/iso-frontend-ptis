import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { X, Plus, Trash2, FileText, Save, Lock, Pencil, Info, Copy, Check } from 'lucide-react'
import { BsTruck } from 'react-icons/bs'
import { API_ENDPOINTS } from '../../config/api'
import { getActorId, getActorName } from '../../utils/actorIdentity'
import StyledSelect from '../../components/StyledSelect'
import { copyTable, TEAM_HEADERS } from './copyTable'

// The Journey Management Form (FM-017-06) of one Job Log entry, laid out like the paper form.
//
// Grey boxes are filled by the system (the Job Log entry, the employee records) and change with them; white boxes are
// typed. A box the system fills but has nothing for yet is white until it does. Team Detail and Rest Break Points show
// at least 1 row, and "Add row" adds more. The PDF is the saved form (backend services/journeyFormPdf.js).

const MIN_ROWS = 1
// Vehicle Owned By: our own employee driving → PTIS, filled by the system. No driver, or a driver from outside (Others) →
// these choices, or "Others" with the owner typed in (a driver from outside never drives a PTIS vehicle: Rental only).
const OWNED_BY = ['PTIS', 'Rental']
const OWNED_BY_OUTSIDE_DRIVER = ['Rental']
const INK = '#14141c'
const MUTED = '#7a7a8c'
const BORDER = '#dcdce3'
const AUTO_BG = '#f1f2f5'
const BRAND = '#d7263d'

const blankTeam = () => ({ name: '', designation: '', cnic: '', contact: '' })
const blankStop = () => ({ place: '', arrival: '', departure: '', duration: '', informed: '' })
const pad = (rows, make, min) => { const out = rows.map(r => ({ ...r })); while (out.length < min) out.push(make()); return out }
const filled = (r) => Object.values(r).some(v => String(v || '').trim())

// "08-12-2026, 02:32 PM", as ISO Forms shows when a form was signed.
const signedOn = (at) => {
  if (!at) return ''
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n) => String(n).padStart(2, '0')
  const h = d.getHours()
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}, ${p(h % 12 === 0 ? 12 : h % 12)}:${p(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`
}

// A box that grows with its text instead of scrolling.
function GrowText({ value, onChange, disabled, placeholder, style }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      disabled={disabled}
      placeholder={disabled ? '' : placeholder}
      onChange={e => onChange(e.target.value)}
      style={{
        width: '100%', boxSizing: 'border-box', resize: 'none', overflow: 'hidden', minHeight: 34,
        border: `1px solid ${BORDER}`, borderRadius: 8, padding: '7px 10px', fontSize: 13.5, lineHeight: 1.4,
        fontFamily: 'inherit', color: INK, background: disabled ? '#fafafb' : '#fff', ...style,
      }}
    />
  )
}

// The system's value, read-only.
const AutoValue = ({ value }) => (
  <div title="Filled from the Job Log / employee records" style={{
    minHeight: 34, boxSizing: 'border-box', padding: '7px 10px', borderRadius: 8, background: AUTO_BG,
    border: '1px solid #e6e7eb', fontSize: 13.5, lineHeight: 1.4, color: INK, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
  }}>{value}</div>
)

const Section = ({ title, children, action }) => (
  <div style={{ marginTop: 20 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: INK, textDecoration: 'underline', textUnderlineOffset: 3 }}>{title}</h3>
      {action}
    </div>
    {children}
  </div>
)

const cellStyle = { border: `1px solid ${BORDER}`, padding: 6, verticalAlign: 'top' }
const headStyle = { ...cellStyle, background: '#f4f4f7', fontSize: 12, fontWeight: 700, color: '#45454f', textAlign: 'center', padding: '8px 6px' }

export default function JourneyFormModal({ entryId, canEdit, onClose, onSaved }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState(null)
  const [initial, setInitial] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  // "Others" picked for Vehicle Owned By before anything is typed (the choice is otherwise read off the value).
  const [ownedOther, setOwnedOther] = useState(false)

  const api = `${API_ENDPOINTS.JOB_LOG}/journey/${entryId}`
  const actorQuery = () => {
    const q = new URLSearchParams({ actorName: getActorName() })
    const id = getActorId()
    if (id) q.set('actorId', id)
    return q.toString()
  }

  // What the form holds that a person can type, from the server's view.
  const draftOf = (v) => ({
    fields: Object.fromEntries(Object.entries(v.fields).filter(([, f]) => !f.auto).map(([k, f]) => [k, f.value])),
    team: v.team.map(t => ({ name: t.name, designation: t.auto.designation ? '' : t.designation, cnic: t.auto.cnic ? '' : (t.cnic || ''), contact: t.auto.contact ? '' : t.contact })),
    extraTeam: pad(v.extraTeam.map(r => ({ ...r, cnic: r.cnic || '' })), blankTeam, Math.max(0, MIN_ROWS - v.team.length)),
    restBreaks: pad(v.restBreaks, blankStop, MIN_ROWS),
  })
  const payloadOf = (d) => ({
    fields: d.fields,
    team: d.team,
    extraTeam: d.extraTeam.filter(filled),
    restBreaks: d.restBreaks.filter(filled),
  })
  const take = (v) => { const d = draftOf(v); setView(v); setDraft(d); setInitial(JSON.stringify(payloadOf(d))) }

  useEffect(() => {
    let stale = false
    setView(null); setError('')
    fetch(api)
      .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Server error ${r.status}`); return j })
      .then(j => { if (!stale) take(j.data) })
      .catch(e => { if (!stale) setError(e.message) })
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const dirty = useMemo(() => !!draft && JSON.stringify(payloadOf(draft)) !== initial, [draft, initial])

  const setField = (k, v) => setDraft(d => ({ ...d, fields: { ...d.fields, [k]: v } }))
  const setRow = (list, i, k, v) => setDraft(d => ({ ...d, [list]: d[list].map((r, j) => (j === i ? { ...r, [k]: v } : r)) }))
  const addRow = (list, make) => setDraft(d => ({ ...d, [list]: [...d[list], make()] }))
  const removeRow = (list, i) => setDraft(d => ({ ...d, [list]: d[list].filter((_, j) => j !== i) }))

  const save = async () => {
    setSaving(true); setNotice('')
    try {
      const r = await fetch(`${api}?${actorQuery()}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payloadOf(draft)) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || `Server error ${r.status}`)
      take(j.data)
      setNotice('Saved.')
      if (onSaved) onSaved(j.data)
      return true
    } catch (e) {
      setNotice(`Could not save: ${e.message}`)
      return false
    } finally {
      setSaving(false)
    }
  }

  // The PDF is the saved form, so unsaved changes are saved first (the tab is opened at once so no pop-up blocker stops it).
  const openPdf = async () => {
    const tab = window.open('', '_blank')
    if (dirty && canEdit) {
      const ok = await save()
      if (!ok) { if (tab) tab.close(); return }
    }
    const url = `${api}/pdf?t=${Date.now()}`
    if (tab) tab.location.href = url
    else window.open(url, '_blank')
  }

  // Team Detail as it shows (what the system fills, and what is typed, saved or not), as a table to paste anywhere.
  const [copied, setCopied] = useState(false)
  const teamRows = () => [
    ...view.team.map((t, i) => [
      t.name,
      t.auto.designation ? t.designation : draft.team[i].designation,
      t.auto.contact ? t.contact : draft.team[i].contact,
      t.auto.cnic ? t.cnic : draft.team[i].cnic,
    ]),
    ...draft.extraTeam.filter(filled).map(r => [r.name, r.designation, r.contact, r.cnic]),
  ]
  const copyTeam = async () => {
    try {
      await copyTable(TEAM_HEADERS, teamRows())
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch (e) {
      setNotice(`Could not copy the table: ${e.message}`)
    }
  }

  const close = () => {
    if (dirty && canEdit && !window.confirm('You have changes that are not saved. Close without saving?')) return
    onClose()
  }

  // One labelled box: the system's value, or a box to type in. (Plain functions, not components: a component made
  // inside render would be a new one each time, and the box being typed in would lose its cursor.)
  const box = (name, label) => {
    const f = view.fields[name]
    // Vehicle Owned By is chosen: PTIS, Rental, or Others with the owner typed in.
    if (name === 'vehicleOwnedBy' && !f.auto) {
      const v = draft.fields[name] || ''
      const owned = view.driverType === 'other' ? OWNED_BY_OUTSIDE_DRIVER : OWNED_BY
      const choice = owned.includes(v) ? v : ((v || ownedOther) ? 'Others' : '')
      return (
        <div key={name} style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#45454f' }}>{label}</span>
          <StyledSelect
            value={choice}
            disabled={!canEdit}
            options={owned}
            extraOptions={[{ value: 'Others', label: 'Others (enter manually)' }]}
            emptyOptionLabel="— Select —"
            style={{ padding: '7px 10px', border: `1px solid ${BORDER}`, borderRadius: 8, fontSize: 13.5, background: canEdit ? '#fff' : '#fafafb', minHeight: 34 }}
            onChange={c => {
              if (c === 'Others') { setOwnedOther(true); if (owned.includes(v)) setField(name, '') } else { setOwnedOther(false); setField(name, c) }
            }} />
          {choice === 'Others' && (
            <GrowText value={v} disabled={!canEdit} placeholder="Type the owner…" onChange={t => setField(name, t)} />
          )}
        </div>
      )
    }
    return (
      <div key={name} style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: '#45454f' }}>{label}</span>
        {f.auto
          ? <AutoValue value={f.value} />
          : <GrowText value={draft.fields[name] || ''} disabled={!canEdit} placeholder="Type here…" onChange={v => setField(name, v)} />}
      </div>
    )
  }
  const pairs = (rows) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px 18px' }}>
      {rows.map(([name, label]) => box(name, label))}
    </div>
  )

  const signature = (label, sig, nameLabel) => (
    <div key={label} style={{ border: `1px solid ${BORDER}`, borderRadius: 10, padding: '10px 12px', background: '#fff' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44 }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: '#45454f', whiteSpace: 'nowrap' }}>{label}</span>
        <div style={{ flex: 1, textAlign: 'center', fontSize: 13.5, color: INK, lineHeight: 1.4 }}>
          {sig.name && sig.at
            // The name stays on one line: a long one is set smaller (as on the PDF).
            ? <><div title={sig.name} style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: Math.max(9.5, Math.min(13.5, (13.5 * 26) / Math.max(26, sig.name.length))) }}>{sig.name}</div><div style={{ color: MUTED, fontSize: 12.5, whiteSpace: 'nowrap' }}>{signedOn(sig.at)}</div></>
            : <span style={{ color: '#b0b0bc', fontSize: 12.5 }}>Not signed yet: the name above is still empty</span>}
        </div>
      </div>
      <div style={{ borderTop: '1px solid #eeeef2', marginTop: 8, paddingTop: 8, fontSize: 12.5 }}>
        <span style={{ fontWeight: 700, color: '#45454f' }}>{nameLabel}</span> <span style={{ color: INK }}>{sig.name || '—'}</span>
      </div>
    </div>
  )

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: 980 }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, background: '#fdf2f3', border: '1px solid #ffd1d8', color: BRAND, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 19 }}>
              <BsTruck />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 22 }}>Journey Management Form</h2>
              <p style={{ margin: 0, fontSize: 13, color: MUTED }}>
                FM-017-06{view ? ` · WO ${view.entry.workOrder || '—'} · ${view.entry.client || '—'} · ${view.entry.entryDate || ''}` : ''}
              </p>
            </div>
          </div>
          <button type="button" className="close-modal-btn" onClick={close} style={{ display: 'inline-flex', alignItems: 'center' }}><X size={18} /></button>
        </div>

        <div style={{ overflowY: 'auto', flex: '1 1 auto', minHeight: 0, padding: '4px 2px 8px' }}>
          {error && <p style={{ color: BRAND, fontSize: 14 }}>{error}</p>}
          {!error && !view && <p style={{ color: MUTED, fontSize: 14 }}>Loading the form…</p>}
          {view && draft && (
            <>
              {/* How to read the boxes: a small copy of each kind of box with a plain word on what it means. */}
              <div style={{ background: '#fafafb', border: '1px solid #eeeef2', borderRadius: 12, padding: '12px 14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: '#45454f', marginBottom: 10 }}>
                  <Info size={14} /> How to fill this form
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                  {[
                    { bg: AUTO_BG, border: '#dcdde2', icon: <Lock size={13} />, sample: 'Filled by the system', title: 'Grey box: nothing to do',
                      text: 'The system fills it from the Job Log and employee records, and updates it by itself.' },
                    { bg: '#fff', border: BORDER, icon: <Pencil size={13} />, sample: 'Type here…', title: 'White box: you fill it',
                      text: canEdit ? 'Type the details yourself, then press Save.' : 'Operations types these details.' },
                  ].map(k => (
                    <div key={k.title} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ flex: '0 0 132px', display: 'flex', alignItems: 'center', gap: 6, height: 32, padding: '0 10px', boxSizing: 'border-box',
                        borderRadius: 8, background: k.bg, border: `1px solid ${k.border}`, color: '#9a9aaa', fontSize: 12 }}>
                        {k.icon}<span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{k.sample}</span>
                      </div>
                      <div style={{ minWidth: 0, lineHeight: 1.35 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: INK }}>{k.title}</div>
                        <div style={{ fontSize: 12, color: MUTED }}>{k.text}</div>
                      </div>
                    </div>
                  ))}
                </div>
                {!canEdit && <div style={{ marginTop: 10, fontSize: 12, color: BRAND, fontWeight: 600 }}>View only: Operations fills this form.</div>}
              </div>

              <Section title="Client Detail:">
                {pairs([['client', 'Client:'], ['location', 'Location:'], ['clientRepName', 'Client Representative Name:'], ['clientRepContact', 'Client Representative Contact #']])}
              </Section>

              <Section title="Journey Detail:">
                {pairs([
                  ['departureDate', 'Estimated Departure Date:'], ['retainUntil', 'Retain Until:'],
                  ['originator', 'Originator:'], ['department', 'Department:'],
                  ['clientLocation', 'Client & Location:'], ['workOrder', 'Work Order No:'],
                  ['journeyFrom', 'Journey From:'], ['journeyTo', 'Journey To:'],
                  ['vehicleNo', 'Vehicle No:'], ['vehicleOwnedBy', 'Vehicle Owned By:'],
                  ['driverName', 'Driver Name:'], ['driverContact', 'Driver Contact #'],
                  ['drivingLicense', 'Driving License #'], ['licenseExpiry', 'License Expiry Date:'],
                  ['supervisorName', 'Journey Supervisor Name:'], ['supervisorContact', 'Journey Supervisor Contact #'],
                ])}
              </Section>

              <Section title="Team Detail:" action={(
                <button type="button" className="ghost-btn small" onClick={copyTeam} disabled={teamRows().length === 0}
                  title="Copy the team as a table, to paste into Word, Excel or an email"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy table</>}
                </button>
              )}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                    <thead><tr>
                      <th style={{ ...headStyle, width: '28%' }}>Name</th><th style={{ ...headStyle, width: '24%' }}>Designation</th><th style={{ ...headStyle, width: '22%' }}>Contact Number</th><th style={headStyle}>CNIC No:</th>
                      {canEdit && <th style={{ ...headStyle, width: 40 }} />}
                    </tr></thead>
                    <tbody>
                      {view.team.map((t, i) => (
                        <tr key={`p-${t.name}`}>
                          <td style={cellStyle}><AutoValue value={t.name} /></td>
                          <td style={cellStyle}>{t.auto.designation ? <AutoValue value={t.designation} /> : <GrowText value={draft.team[i].designation} disabled={!canEdit} placeholder="Designation" onChange={v => setRow('team', i, 'designation', v)} />}</td>
                          <td style={cellStyle}>{t.auto.contact ? <AutoValue value={t.contact} /> : <GrowText value={draft.team[i].contact} disabled={!canEdit} placeholder="Contact number" onChange={v => setRow('team', i, 'contact', v)} />}</td>
                          <td style={cellStyle}>{t.auto.cnic ? <AutoValue value={t.cnic} /> : <GrowText value={draft.team[i].cnic} disabled={!canEdit} placeholder="CNIC No" onChange={v => setRow('team', i, 'cnic', v)} />}</td>
                          {canEdit && <td style={cellStyle} />}
                        </tr>
                      ))}
                      {draft.extraTeam.map((r, i) => (
                        <tr key={`x-${i}`}>
                          {['name', 'designation', 'contact', 'cnic'].map(k => (
                            <td key={k} style={cellStyle}><GrowText value={r[k]} disabled={!canEdit} placeholder={{ name: 'Name', designation: 'Designation', cnic: 'CNIC No', contact: 'Contact number' }[k]} onChange={v => setRow('extraTeam', i, k, v)} /></td>
                          ))}
                          {canEdit && (
                            <td style={{ ...cellStyle, textAlign: 'center' }}>
                              {view.team.length + i >= MIN_ROWS && (
                                <button type="button" title="Remove this row" onClick={() => removeRow('extraTeam', i)} style={{ border: 'none', background: 'none', color: '#9a9aaa', cursor: 'pointer', padding: 6 }}><Trash2 size={15} /></button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {canEdit && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                    <button type="button" className="ghost-btn small" onClick={() => addRow('extraTeam', blankTeam)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Plus size={14} /> Add row</button>
                  </div>
                )}
              </Section>

              <Section title="Rest Break Points during Journey:">
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, minWidth: 640 }}>
                    <thead><tr>
                      {['Route Place Name', 'Arrival Time', 'Departure Time', 'Duration of Rest', 'Inform to HOD/Supervisor'].map(h => <th key={h} style={headStyle}>{h}</th>)}
                      {canEdit && <th style={{ ...headStyle, width: 40 }} />}
                    </tr></thead>
                    <tbody>
                      {draft.restBreaks.map((r, i) => (
                        <tr key={`r-${i}`}>
                          {['place', 'arrival', 'departure', 'duration', 'informed'].map(k => (
                            <td key={k} style={cellStyle}><GrowText value={r[k]} disabled={!canEdit} placeholder="" onChange={v => setRow('restBreaks', i, k, v)} /></td>
                          ))}
                          {canEdit && (
                            <td style={{ ...cellStyle, textAlign: 'center' }}>
                              {i >= MIN_ROWS && (
                                <button type="button" title="Remove this row" onClick={() => removeRow('restBreaks', i)} style={{ border: 'none', background: 'none', color: '#9a9aaa', cursor: 'pointer', padding: 6 }}><Trash2 size={15} /></button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {canEdit && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                    <button type="button" className="ghost-btn small" onClick={() => addRow('restBreaks', blankStop)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Plus size={14} /> Add row</button>
                  </div>
                )}
              </Section>

              <Section title="Signatures:">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
                  {signature('Originator Signature:', view.signatures.originator, 'Originator Name:')}
                  {signature('Manager/ Supervisor Signature:', view.signatures.supervisor, 'Manager/ Supervisor Name:')}
                </div>
                <p style={{ margin: '8px 2px 0', fontSize: 12, color: MUTED }}>Signed by the system with the name and the time, the first time the form has that name. The Safety Instructions print on the PDF as on the paper form.</p>
              </Section>
            </>
          )}
        </div>

        <div className="modal-actions" style={{ alignItems: 'center' }}>
          {notice && <span style={{ marginRight: 'auto', fontSize: 13, color: notice.startsWith('Could not') ? BRAND : '#1d814c', fontWeight: 600 }}>{notice}</span>}
          <button type="button" className="ghost-btn" onClick={close} disabled={saving}>Close</button>
          <button type="button" className="ghost-btn" onClick={openPdf} disabled={!view || saving} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FileText size={15} /> {dirty && canEdit ? 'Save & Open PDF' : 'Open PDF'}
          </button>
          {canEdit && (
            <button type="button" className="primary-btn" onClick={save} disabled={!view || saving || !dirty} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Save size={15} /> {saving ? 'Saving…' : 'Save'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
