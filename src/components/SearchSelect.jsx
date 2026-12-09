import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/* Single-select, searchable dropdown (the Job Log's Client & Location).
   Pass onAdd to allow admins to add a new value inline ("+ Add …").
   badges (optional): { [option]: { text, tone: 'red' | 'amber', title } } — a
   small signal shown beside that option in the list and on the field when it
   is the chosen value (e.g. a driver whose licence has expired). */
const BADGE_TONES = {
  red:   { dot: '#dc2626', bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' },
  amber: { dot: '#d97706', bg: '#fffbeb', fg: '#b45309', border: '#fde68a' },
}
function Badge({ badge }) {
  const t = BADGE_TONES[badge.tone] || BADGE_TONES.red
  return (
    <span title={badge.title || badge.text} style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, marginLeft: 8,
      padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, lineHeight: 1.5,
      background: t.bg, color: t.fg, border: `1px solid ${t.border}`, whiteSpace: 'nowrap',
    }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: t.dot, boxShadow: `0 0 0 3px ${t.bg}` }} />
      {badge.text}
    </span>
  )
}
function SearchSelect({ value, onChange, options, placeholder = 'Select…', searchPlaceholder = 'Search…', disabled, onAdd, badges }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rect, setRect] = useState(null)
  const wrapperRef = useRef(null)
  const panelRef = useRef(null)

  const close = () => { setOpen(false); setQuery('') }

  // The list is drawn in the page (a portal), not inside the form, so a modal's edge cannot cut it off, and it
  // is placed as every dropdown on the site is: below the field when it fits; otherwise upward, its bottom edge
  // held at the field; and when there is room on neither side it is cut to the room there is — shortened from
  // its far end (the top when it opens upward) and scrolling inside.
  const updateRect = useCallback(() => {
    if (!wrapperRef.current) return
    const r = wrapperRef.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom - 4 - 12
    const above = r.top - 4 - 12
    const natural = Math.min(240, panelRef.current ? panelRef.current.scrollHeight : 240)
    if (below < natural && above > below) {
      setRect({ bottom: window.innerHeight - r.top + 4, left: r.left, width: r.width, maxHeight: Math.min(240, Math.max(above, 60)) })
    } else {
      setRect({ top: r.bottom + 4, left: r.left, width: r.width, maxHeight: Math.min(240, Math.max(below, 60)) })
    }
  }, [])

  useLayoutEffect(() => { if (open) updateRect() }, [open, updateRect])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (wrapperRef.current && wrapperRef.current.contains(e.target)) return
      if (panelRef.current && panelRef.current.contains(e.target)) return
      close()
    }
    const follow = () => updateRect()
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
    }
  }, [open, updateRect])

  const q = query.trim()
  const filtered = options.filter(o => o.toLowerCase().includes(q.toLowerCase()))
  const canAdd = !!onAdd && q.length > 0 && !options.some(o => o.toLowerCase() === q.toLowerCase())

  const pick = (name) => { onChange(name); close() }
  const badgeOf = (name) => (badges && name ? badges[name] : null)
  const valueBadge = badgeOf(value)
  const valueTone = valueBadge ? (BADGE_TONES[valueBadge.tone] || BADGE_TONES.red) : null
  const doAdd = async () => {
    const added = (onAdd && await onAdd(q)) || q
    if (added) pick(added)
  }

  return (
    <div ref={wrapperRef} style={{ position: 'relative' }}>
      <div
        onClick={() => { if (!disabled) setOpen(o => !o) }}
        style={{
          minHeight: 42, width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center',
          padding: '0 36px 0 12px', border: `1px solid ${valueTone ? valueTone.dot : '#e0e0e6'}`, borderRadius: 8,
          background: disabled ? '#f4f4f7' : (valueTone ? valueTone.bg : '#ffffff'),
          color: disabled ? '#aaa' : (value ? '#1f1f27' : '#9a9aaa'),
          cursor: disabled ? 'not-allowed' : 'pointer', position: 'relative', fontSize: 14,
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 1 auto', minWidth: 0 }}>
          {value || placeholder}
        </span>
        {valueBadge && <Badge badge={valueBadge} />}
        <span style={{
          position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
          color: '#9a9aaa', fontSize: 11, pointerEvents: 'none',
        }}>▼</span>
      </div>

      {open && !disabled && rect && createPortal(
        <div ref={panelRef} style={{
          position: 'fixed', top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width, zIndex: 10500,
          background: '#fff', border: '1px solid #e0e0e6', borderRadius: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)', maxHeight: rect.maxHeight, overflowY: 'auto',
        }}>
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
              + Add “{q}”
            </div>
          )}
          {filtered.length === 0 && !canAdd && (
            <div style={{ padding: '12px 14px', color: '#9a9aaa', fontSize: 13 }}>No matches</div>
          )}
          {filtered.map(name => {
            const isSel = name === value
            const b = badgeOf(name)
            return (
              <div key={name} onClick={() => pick(name)}
                style={{
                  padding: '9px 14px', cursor: 'pointer', fontSize: 13.5,
                  background: isSel ? '#fdf2f3' : '#fff', color: '#1f1f27',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                }}
                onMouseEnter={e => { if (!isSel) e.currentTarget.style.background = '#f7f7f9' }}
                onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = '#fff' }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
                {b && <Badge badge={b} />}
              </div>
            )
          })}
        </div>,
        document.body
      )}
    </div>
  )
}

export default SearchSelect
