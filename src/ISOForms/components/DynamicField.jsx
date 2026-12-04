import React from 'react'
import { signatureLines } from '../utils/signature'
import { formatDateTimeValue, formatTimeValue } from '../utils/fieldHelpers'
import { formatDate } from '../../utils/dateFormat'
import StyledSelect from '../../components/StyledSelect'
import SearchableSelect from '../../components/SearchableSelect'
import StyledDatePicker from '../../components/StyledDatePicker'
import StyledTimePicker from '../../components/StyledTimePicker'
import SpellField from './SpellField'

const BASE_INPUT = {
  width: '100%', padding: '12px 15px', border: '2px solid #e0e0e6',
  borderRadius: 12, fontSize: 14, boxSizing: 'border-box',
}


// Renders one template field, either as an editable input (readOnly=false)
// or as a plain value display (readOnly=true) for already-submitted forms.
// `employees` is only needed for the 'employee' field type (picker sourced
// from Employee Management), to resolve a stored employee id to a name.
// `signerName` is who a signature field signs as when its name is left blank —
// the logged-in user, resolved by the page that owns the form.
function DynamicField({ field, value, onChange, readOnly, employees = [], signerName = '', compact = false, reviseSigned = false }) {
  // Inside a table cell the boxes are drawn small, like the cells of the printed form.
  const inputStyle = compact
    ? { ...BASE_INPUT, padding: '5px 7px', border: '1px solid #d6d6de', borderRadius: 6, fontSize: 13 }
    : BASE_INPUT
  // An employee picker can be limited, in the template, to some departments and/or some
  // named people. Whoever is already chosen stays in the list so their name still shows.
  const allPeople = employees
  const depts = new Set((field.allowedDepartments || []).map(d => String(d).trim().toLowerCase()))
  const ids = new Set((field.allowedEmployeeIds || []).map(String))
  const chosen = new Set((Array.isArray(value) ? value : [value]).filter(Boolean).map(String))
  employees = (depts.size || ids.size)
    ? allPeople.filter(e => ids.has(String(e.id)) || chosen.has(String(e.id))
      || depts.has(String(e.department_name || e.department || '').trim().toLowerCase()))
    : allPeople
  const options = (field.options || '').split(',').map(o => o.trim()).filter(Boolean)

  if (field.type === 'signature') {
    // A field that used to be plain text still holds a string on forms filled back then.
    // (A string has an .at() method, so `value?.at` alone would call it "sealed".) The old
    // text is the name to sign as, until the form is next submitted.
    if (typeof value === 'string') value = value.trim() ? { name: value.trim() } : undefined
    const sealed = Boolean(value && typeof value === 'object' && value.at)
    const lines = signatureLines(value)

    // Already sealed — on a submitted form, or on one being revised. It reads
    // as the signature it is, and cannot be edited: revising a form corrects
    // what it says, it does not re-sign it.
    // While revising (`reviseSigned`) the name of a sealed signature can be corrected; its date stays.
    if (sealed && reviseSigned && !readOnly) {
      return (
        <div>
          <input
            type="text"
            value={value?.name ?? ''}
            placeholder="Name of the person signing"
            onChange={(e) => onChange({ ...value, name: e.target.value })}
            style={inputStyle}
          />
          <p style={{ margin: '6px 0 0', fontSize: 12, color: '#7a7a8c' }}>
            {signatureLines(value)[1] ? `Signed ${signatureLines(value)[1]}. ` : ''}The name can be corrected; the date stays as it was.
          </p>
        </div>
      )
    }
    if (readOnly || sealed) {
      return (
        <div style={{ fontSize: 14, color: '#14141c', lineHeight: 1.35 }}>
          {lines.length ? (
            <>
              <div style={{ fontWeight: 600 }}>{lines[0]}</div>
              {lines[1] && <div style={{ fontSize: 12.5, color: '#7a7a8c' }}>{lines[1]}</div>}
            </>
          ) : '—'}
        </div>
      )
    }

    // Not signed yet. The name can be typed, because forms are routinely filled
    // for people who are not in the employee list; left alone it signs as
    // whoever is logged in. The date is not offered — it is stamped on submit,
    // which is the part that has to stay trustworthy.
    return (
      <div>
        <input
          type="text"
          value={value?.name ?? ''}
          placeholder={signerName || 'Name of the person signing'}
          onChange={(e) => onChange({ ...(value || {}), name: e.target.value })}
          style={inputStyle}
        />
        <p style={{ margin: '6px 0 0', fontSize: 12, color: '#7a7a8c' }}>
          {signerName ? `Leave blank to sign as ${signerName}. ` : ''}
          The date is added automatically
          {field.owner === 'approver' ? ' when the form is approved.' : ' when the form is submitted.'}
        </p>
      </div>
    )
  }

  if (readOnly) {
    let display = '—'
    if (field.type === 'checkbox') display = value ? 'Yes' : 'No'
    else if (field.type === 'checkbox-group') display = Array.isArray(value) && value.length ? value.join(', ') : '—'
    else if (field.type === 'employee') {
      const emp = employees.find(e => String(e.id) === String(value))
      display = emp ? (emp.full_name || emp.name) : (value ? String(value) : '—')
    }
    else if (field.type === 'employee-multi') {
      const names = (Array.isArray(value) ? value : []).map(id => {
        const emp = employees.find(e => String(e.id) === String(id))
        return emp ? (emp.full_name || emp.name) : String(id)
      })
      display = names.length ? names.join(', ') : '—'
    }
    else if (field.type === 'date') display = formatDate(value) || (value ? String(value) : '—')
    else if (field.type === 'datetime') display = formatDateTimeValue(value) || '—'
    else if (field.type === 'time') display = formatTimeValue(value) || '—'
    else if (value !== undefined && value !== null && value !== '') display = String(value)
    return <div style={{ fontSize: 14, color: '#14141c' }}>{display}</div>
  }

  // An empty field shows a dash rather than a blank box, like the printed register — and
  // like the completed PDF, which dashes every field nobody filled in.
  const dash = '—'
  const common = { value: value ?? '', onChange: (e) => onChange(e.target.value), style: inputStyle, placeholder: dash }

  switch (field.type) {
    case 'ruled': {
      // As many lines as the form has rows for this box.
      const rows = Math.max(3, Math.min(10, (field.pdfCoords?.rowEdges?.length || 5) - 1))
      return <SpellField as="textarea" rows={rows} spellCheck lang="en" {...common} onChange={onChange} style={{ ...inputStyle, resize: 'vertical' }} />
    }
    case 'textarea': {
      // A box set to grow on the PDF grows here too: as many lines as its text needs (about 70 characters a line).
      const rows = field.grow
        ? Math.max(4, Math.min(40, String(value ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 70)), 0) + 1))
        : 4
      return <SpellField as="textarea" rows={rows} spellCheck lang="en" {...common} onChange={onChange} style={{ ...inputStyle, resize: 'vertical' }} />
    }
    case 'number':
      return <input type="number" {...common} />
    case 'date':
      return (
        <StyledDatePicker
          value={value ?? ''}
          onChange={onChange}
          placeholder={dash}
          style={{ ...inputStyle, cursor: 'pointer' }}
        />
      )
    case 'score':
      // Worked out from the ticked rating rows; nobody types it.
      return <input type="text" readOnly value={value ?? ''} placeholder="Auto" tabIndex={-1} style={{ ...inputStyle, background: '#f4f4f7', cursor: 'not-allowed', fontWeight: 700 }} />
    case 'autonumber':
      // Given by the server when the form is first saved; nobody types it.
      return <input type="text" readOnly value={value ?? ''} placeholder="Given when the form is saved" tabIndex={-1} style={{ ...inputStyle, background: '#f4f4f7', cursor: 'not-allowed', fontWeight: 700 }} />
    case 'serial':
      // Numbered by the form itself once something is entered on the row; nobody types it.
      return <input type="text" readOnly value={value ?? ''} placeholder="Auto" tabIndex={-1} style={{ ...inputStyle, background: '#f4f4f7', cursor: 'not-allowed', fontWeight: 700 }} />
    case 'designation':
      // Follows the person picked in the form's Employee Picker; typed over only when
      // that person has no designation on record.
      return <input type="text" value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="Filled from the employee" style={inputStyle} />
    case 'time':
      // A clock time on its own, stored as "HH:mm" (24-hour).
      return <StyledTimePicker value={String(value || '').slice(0, 5)} onChange={onChange} placeholder={dash} style={{ ...inputStyle, cursor: 'pointer' }} />
    case 'datetime': {
      // Stored as "YYYY-MM-DDTHH:mm" (just the date until a time is picked).
      const [datePart = '', timePart = ''] = String(value || '').split('T')
      const join = (d, t) => (d ? (t ? `${d}T${t}` : d) : '')
      return (
        <div style={{ display: 'flex', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <StyledDatePicker
              value={datePart}
              onChange={(d) => onChange(join(d, timePart))}
              placeholder={dash}
              style={{ ...inputStyle, cursor: 'pointer' }}
            />
          </div>
          <div style={{ width: 150, flexShrink: 0 }} title={datePart ? 'Time' : 'Pick the date first'}>
            <StyledTimePicker
              value={timePart.slice(0, 5)}
              disabled={!datePart}
              placeholder={dash}
              onChange={(t) => onChange(join(datePart, t))}
              style={{ ...inputStyle, cursor: datePart ? 'pointer' : 'not-allowed' }}
            />
          </div>
        </div>
      )
    }
    case 'dropdown':
      return (
        <StyledSelect
          value={value ?? ''}
          onChange={onChange}
          options={options}
          emptyOptionLabel="Select…"
          style={{ ...inputStyle, cursor: 'pointer' }}
        />
      )
    case 'checkbox':
      return (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
          <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
          Yes
        </label>
      )
    case 'checkbox-group': {
      const selected = Array.isArray(value) ? value : []
      const toggle = (opt) => {
        onChange(selected.includes(opt) ? selected.filter(o => o !== opt) : [...selected, opt])
      }
      // In a table cell the options stay on one line, as the form prints them; the
      // table scrolls sideways instead of growing taller.
      return (
        <div style={{ display: 'flex', flexWrap: compact ? 'nowrap' : 'wrap', gap: compact ? 12 : 16 }}>
          {options.map(o => (
            <label key={o} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: compact ? 13 : 14, whiteSpace: compact ? 'nowrap' : undefined }}>
              <input type="checkbox" checked={selected.includes(o)} onChange={() => toggle(o)} />
              {o}
            </label>
          ))}
        </div>
      )
    }
    case 'radio':
      // Checkboxes that behave as one choice: ticking an option replaces the
      // current one, and ticking the chosen option again clears it, so an
      // optional field can still be left unanswered.
      return (
        <div style={{ display: 'flex', flexWrap: compact ? 'nowrap' : 'wrap', gap: compact ? 12 : 16 }}>
          {options.map(o => (
            <label key={o} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: compact ? 13 : 14, cursor: 'pointer', whiteSpace: compact ? 'nowrap' : undefined }}>
              <input
                type="checkbox"
                checked={value === o}
                onChange={() => onChange(value === o ? '' : o)}
              />
              {o}
            </label>
          ))}
        </div>
      )
    case 'employee':
      return (
        <SearchableSelect
          value={value ?? ''}
          onChange={onChange}
          options={employees.map(emp => ({
            value: String(emp.id),
            label: `${emp.full_name || emp.name}${(emp.department_name || emp.department) ? ` — ${emp.department_name || emp.department}` : ''}`,
            sub: emp.employee_id,
          }))}
          emptyOptionLabel="Select employee…"
          placeholder="Type to search…"
          style={{ ...inputStyle, cursor: 'text' }}
        />
      )
    case 'employee-multi': {
      const picked = Array.isArray(value) ? value.map(String) : []
      const nameOf = (id) => {
        const emp = employees.find(e => String(e.id) === id)
        return emp ? (emp.full_name || emp.name) : id
      }
      return (
        <div>
          {picked.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {picked.map(id => (
                <span key={id} style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fdf2f3', color: '#d7263d',
                  border: '1px solid #ffd1d8', borderRadius: 6, padding: '3px 8px', fontSize: 12.5, fontWeight: 600,
                }}>
                  {nameOf(id)}
                  <span onClick={() => onChange(picked.filter(p => p !== id))} title="Remove" style={{ cursor: 'pointer', fontWeight: 700, lineHeight: 1 }}>×</span>
                </span>
              ))}
            </div>
          )}
          <SearchableSelect
            value=""
            onChange={(id) => { if (id && !picked.includes(String(id))) onChange([...picked, String(id)]) }}
            options={employees.filter(emp => !picked.includes(String(emp.id))).map(emp => ({
              value: String(emp.id),
              label: `${emp.full_name || emp.name}${(emp.department_name || emp.department) ? ` — ${emp.department_name || emp.department}` : ''}`,
              sub: emp.employee_id,
            }))}
            emptyOptionLabel={picked.length ? 'Add another employee…' : 'Select employees…'}
            placeholder="Type to search…"
            style={{ ...inputStyle, cursor: 'text' }}
          />
        </div>
      )
    }
    default:
      return <SpellField type="text" spellCheck lang="en" {...common} onChange={onChange} />
  }
}

export default DynamicField
