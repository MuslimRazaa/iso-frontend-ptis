import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';

// Searchable multi-select (select2-style) — value is a comma-separated
// string. Originally built for JLR's Inspector Name / Inspection Team
// pickers; shared here so any filter that wants "keep adding picks, each one
// a removable tag" gets the exact same component instead of a copy that can
// drift from it.
//
// The dropdown panel is portaled to document.body (position: fixed, tracked
// against the trigger's own bounding rect) rather than absolutely positioned
// inside this component's own DOM position — a plain absolute panel gets
// clipped the moment it sits inside any ancestor with overflow:hidden (a
// filter card, a scrollable panel, …), which cut the last option off inside
// Testing & Certification's filter card. Same technique StyledDatePicker
// already uses for exactly this reason.
// `exclusive` (optional) names one option that stands alone — e.g. "NA" for "no team": picking it clears
// every other pick, and picking anyone else drops it again.
function MultiSelect({ value, onChange, options, placeholder = 'Select…', searchPlaceholder = 'Search…', disabled, onAdd, exclusive }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rect, setRect] = useState(null)
  const wrapperRef = useRef(null)
  const panelRef = useRef(null)

  const selected = (value || '').split(',').map(s => s.trim()).filter(Boolean)
  // Accepts either plain name strings or { name, label } objects — `label`
  // is what the dropdown ROW shows (e.g. "Mr Ali — IT", letting two people
  // who share a name be told apart while picking one); `name` is what
  // actually gets stored/toggled (e.g. JLR's Inspector Name/Team, where it
  // must stay the exact employee name the ERP's attendance matching depends
  // on). Selected chips always show the plain name, never the label.
  // An option may carry `sub` (e.g. an employee id), shown small and light under its row.
  const normalized = options.map(o => (typeof o === 'string' ? { name: o, label: o } : o))

  const computeRect = useCallback(() => {
    if (!wrapperRef.current) return null
    const r = wrapperRef.current.getBoundingClientRect()
    const margin = 12
    const maxPanelHeight = 260
    // Below the field when the list fits there; otherwise upward when there is more room above; and when it
    // fits on neither side it is cut to the room there is (never taller than that, never below 60px).
    const below = window.innerHeight - r.bottom - 4 - margin
    const above = r.top - 4 - margin
    const natural = Math.min(maxPanelHeight, panelRef.current ? panelRef.current.scrollHeight : maxPanelHeight)
    const openUpward = below < natural && above > below
    const left = Math.min(Math.max(margin, r.left), window.innerWidth - margin - r.width)
    // Opening upward anchors the panel's BOTTOM to the trigger's top instead
    // of giving it a fixed `top` sized for the full maxHeight — a `top`
    // computed for the tallest possible panel left a gap under a shorter,
    // search-narrowed one, since the panel's actual height then shrinks from
    // its bottom edge while `top` stayed put. Anchoring `bottom` lets the
    // panel grow/shrink from its top edge, so its bottom always sits flush
    // against the trigger no matter how few options are showing.
    if (openUpward) {
      return {
        openUpward,
        bottom: window.innerHeight - r.top + 4,
        left, width: r.width,
        maxHeight: Math.max(60, Math.min(maxPanelHeight, above)),
      }
    }
    const top = r.bottom + 4
    return { openUpward, top, left, width: r.width, maxHeight: Math.max(60, Math.min(maxPanelHeight, below)) }
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    const r = computeRect()
    if (r) setRect(r)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!open) return
    const handler = (e) => {
      if (wrapperRef.current?.contains(e.target)) return
      if (panelRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const onScroll = (e) => {
      if (panelRef.current?.contains(e.target)) return
      const r = computeRect()
      if (!r) return
      if (panelRef.current) {
        if (r.openUpward) {
          panelRef.current.style.top = ''
          panelRef.current.style.bottom = `${r.bottom}px`
        } else {
          panelRef.current.style.bottom = ''
          panelRef.current.style.top = `${r.top}px`
        }
        panelRef.current.style.left = `${r.left}px`
        panelRef.current.style.width = `${r.width}px`
      }
      setRect(r)
    }
    const onResize = () => { const r = computeRect(); if (r) setRect(r) }
    document.addEventListener('mousedown', handler)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', handler)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, computeRect])

  const commit = (arr) => onChange(arr.join(', '))
  const toggle = (name) => {
    if (selected.includes(name)) return commit(selected.filter(s => s !== name))
    if (exclusive && name === exclusive) return commit([name])
    commit([...selected.filter(s => s !== exclusive), name])
  }
  const remove = (name) => commit(selected.filter(s => s !== name))

  const q = query.trim()
  const canAdd = !!onAdd && q.length > 0 && !normalized.some(o => o.name.toLowerCase() === q.toLowerCase())
  const doAdd = async () => {
    const added = (onAdd && await onAdd(q)) || q
    if (added && !selected.includes(added)) commit([...selected.filter(s => s !== exclusive), added])
    setQuery('')
  }

  const filtered = normalized.filter(
    o => o.label.toLowerCase().includes(query.toLowerCase()) || (o.sub != null && String(o.sub).toLowerCase().includes(query.toLowerCase())) || selected.includes(o.name)
  )

  return (
    <div ref={wrapperRef} style={{ position: 'relative' }}>
      <div
        onClick={() => { if (!disabled) setOpen(o => !o) }}
        style={{
          minHeight: 42, width: '100%', boxSizing: 'border-box',
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6,
          padding: selected.length ? '6px 36px 6px 8px' : '0 36px 0 12px',
          border: '1px solid #e0e0e6', borderRadius: 8,
          background: disabled ? '#f4f4f7' : '#ffffff',
          color: disabled ? '#aaa' : '#1f1f27',
          cursor: disabled ? 'not-allowed' : 'pointer',
          position: 'relative', fontSize: 14,
        }}
      >
        {selected.length === 0 && (
          <span style={{ color: '#9a9aaa' }}>{placeholder}</span>
        )}
        {selected.map(name => (
          <span key={name} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            background: '#fdf2f3', color: '#d7263d', border: '1px solid #ffd1d8',
            borderRadius: 6, padding: '3px 8px', fontSize: 12.5, fontWeight: 600,
          }}>
            {name}
            {!disabled && (
              <span
                onClick={(e) => { e.stopPropagation(); remove(name) }}
                style={{ cursor: 'pointer', fontWeight: 700, lineHeight: 1 }}
              >×</span>
            )}
          </span>
        ))}
        <span style={{
          position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
          color: '#9a9aaa', fontSize: 11, pointerEvents: 'none',
        }}>▼</span>
      </div>

      {open && !disabled && rect && createPortal(
        <div
          ref={panelRef}
          style={{
            position: 'fixed',
            ...(rect.openUpward ? { bottom: rect.bottom } : { top: rect.top }),
            left: rect.left, width: rect.width, zIndex: 10500,
            background: '#fff', border: '1px solid #e0e0e6', borderRadius: 8,
            boxShadow: '0 8px 24px rgba(0,0,0,0.12)', maxHeight: rect.maxHeight, overflowY: 'auto',
          }}
        >
          <div style={{ padding: 8, borderBottom: '1px solid #efeff2', position: 'sticky', top: 0, background: '#fff' }}>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              style={{
                width: '100%', boxSizing: 'border-box', padding: '8px 10px',
                border: '1px solid #e0e0e6', borderRadius: 6, fontSize: 13, outline: 'none',
              }}
            />
          </div>
          {canAdd && (
            <div onClick={doAdd}
              style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13.5, color: '#d7263d', fontWeight: 600, borderBottom: '1px solid #efeff2' }}>
              + Add "{q}"
            </div>
          )}
          {filtered.length === 0 && !canAdd && (
            <div style={{ padding: '12px 14px', color: '#9a9aaa', fontSize: 13 }}>No matches</div>
          )}
          {filtered.map(({ name, label, sub }) => {
            const isSel = selected.includes(name)
            return (
              <div key={name} onClick={() => toggle(name)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '9px 14px', cursor: 'pointer', fontSize: 13.5,
                  background: isSel ? '#fdf2f3' : '#fff', color: '#1f1f27',
                }}
                onMouseEnter={e => { if (!isSel) e.currentTarget.style.background = '#f7f7f9' }}
                onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = '#fff' }}
              >
                <input type="checkbox" readOnly checked={isSel} style={{ accentColor: '#d7263d' }} />
                <div>{label}{sub ? <div style={{ fontSize: 11, color: '#9a9aaa', fontWeight: 400, marginTop: 1 }}>{sub}</div> : null}</div>
              </div>
            )
          })}
        </div>,
        document.body
      )}
    </div>
  )
}

export default MultiSelect
