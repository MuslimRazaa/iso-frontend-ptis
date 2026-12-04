import React from 'react'

// The settings a field has only for some types, shown in both the template builder and the position editor:
//   Running Number — the next number it will give (a floor: numbers already given are never given again);
//   Long Text      — whether its box grows with its text, moving the rest of the form down on the PDF.
//
// `nextGiven` is the number the server will actually give next (from GET /templates/:id/counters), when known.
export default function FieldExtraSettings({ field, onPatch, nextGiven, compact = false }) {
  const note = { fontSize: 12, color: '#7a7a8c', lineHeight: 1.45 }
  const input = compact
    ? { width: '100%', boxSizing: 'border-box', padding: '7px 10px', border: '1px solid #d9d9e0', borderRadius: 8, fontSize: 13 }
    : { width: 160, padding: '8px 12px', border: '2px solid #e0e0e6', borderRadius: 10, fontSize: 14 }

  if (field.type === 'autonumber') {
    return (
      <div style={{ display: 'grid', gap: 6 }}>
        <label style={{ fontSize: 12.5, fontWeight: 700, color: '#595966' }}>Next number</label>
        <input
          type="number" min="1" step="1"
          value={field.nextNumber ?? ''}
          placeholder="1"
          onChange={(e) => {
            const v = e.target.value
            onPatch({ nextNumber: v === '' ? undefined : Math.max(1, Math.floor(Number(v))) })
          }}
          style={input}
        />
        <span style={note}>
          The number the next form gets when it is first saved; each form takes the next one. A number once given is
          never given again, even when its form is deleted, so this can move the count forward but not back.
          {nextGiven != null && <> The next form will get <strong style={{ color: '#14141c' }}>{nextGiven}</strong>.</>}
        </span>
      </div>
    )
  }

  if (field.type === 'textarea') {
    return (
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, color: '#595966', cursor: 'pointer' }}>
        <input type="checkbox" checked={!!field.grow} onChange={(e) => onPatch({ grow: e.target.checked || undefined })} style={{ marginTop: 3 }} />
        <span>
          Box grows with its text
          <span style={{ ...note, display: 'block' }}>
            A long text is not shrunk: the box gets taller on the PDF and the rest of the page moves down into the free
            space at its foot; what does not fit carries on to an extra page.
          </span>
        </span>
      </label>
    )
  }

  return null
}
