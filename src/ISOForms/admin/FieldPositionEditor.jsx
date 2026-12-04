import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X, Move, Trash2, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { loadPdfDocument, renderPageToCanvas, pdfjsLib } from '../utils/renderPdfPage'
import { extractPageGeometry } from '../utils/detectPdfGeometry'
import { rulesFromGeometry, rulesFromText, snapToRows, rowAt, rowFromRules } from '../utils/rowRules'
import {
  normalizePdfCoords,
  optionMarkBox,
  pdfToScreen,
  screenToPdf,
  DEFAULT_BOX_WIDTH,
  DEFAULT_BOX_HEIGHT,
} from '../utils/pdfCoords'
import { FIELD_TYPES, blankField, hasOptions, ownerOptionsFor } from '../utils/fieldTypes'
import { detectOptionMarksOnPage } from '../utils/parsePdf'
import FieldExtraSettings from '../components/FieldExtraSettings'
import StyledSelect from '../../components/StyledSelect'

// ─────────────────────────────────────────────────────────────────────────────
// Field position editor.
//
// Auto-detection can only place a field where it finds a matching label in the
// PDF text, which is why grid cells (the Requisition Form's 8x6 item table has
// no per-cell labels) could never be placed automatically. Here the admin sees
// the real rendered PDF and puts each field box exactly where it belongs.
//
// The canvas is display-only — it exists so the admin can aim. The generated
// PDF is always drawn onto the original bytes, never onto this raster.
// ─────────────────────────────────────────────────────────────────────────────

// The page is rendered at this scale when it fits, and shrunk to the pane when
// it does not — a landscape form at a fixed 1.5x is wider than the window.
const RENDER_SCALE = 1.5
// Below this the form is too small to aim at, so the pane scrolls instead.
const MIN_RENDER_SCALE = 0.55
// Matches S.canvasScroll's padding; the fit has to allow for it.
const CANVAS_PADDING = 20

// Side of a hand-placed tick box, in PDF points — about the size of the tick
// boxes forms actually draw.
const OPTION_MARK_SIZE = 12

// Repeated table rows are named by number ("Item 3 — Description"), so a field
// belongs to a "series" identified by its label with the number blanked out.
// Placing two rows of a column is then enough to derive the row pitch and fill
// the rest — which is what makes an 8-row grid practical to position by hand.
const parseSeries = (label) => {
  const m = String(label || '').match(/^(.*?)(\d+)(.*)$/)
  if (!m) return null
  return { key: `${m[1]}#${m[3]}`, num: Number(m[2]) }
}

const round2 = (n) => Math.round(n * 100) / 100

// A number input that keeps its own text while focused. Binding straight to the
// stored value makes the box unclearable — an empty string parses to 0 and is
// written back the moment the admin deletes the last digit — so typed edits are
// committed as they parse and the field re-syncs on blur.
function NumInput({ value, onCommit, min, step = 1 }) {
  const [text, setText] = useState(value == null ? '' : String(value))
  const [focused, setFocused] = useState(false)
  const [synced, setSynced] = useState(value)

  // Re-sync from the stored value only while the box is idle: dragging the field
  // must update these numbers, but not overwrite a half-typed one.
  if (!focused && value !== synced) {
    setSynced(value)
    setText(value == null ? '' : String(value))
  }

  return (
    <input
      type="number"
      min={min}
      step={step}
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => { setFocused(false); setText(value == null ? '' : String(value)) }}
      onChange={(e) => {
        const raw = e.target.value
        setText(raw)
        const n = Number(raw)
        if (raw !== '' && Number.isFinite(n)) onCommit(n)
      }}
      style={S.input}
    />
  )
}

function FieldPositionEditor({ pdfBase64, fields, approvalRoles, onSave, onClose }) {
  const canvasRef = useRef(null)
  const canvasScrollRef = useRef(null)
  const surfaceRef = useRef(null)
  const dragRef = useRef(null)

  const [pdfDoc, setPdfDoc] = useState(null)
  const [numPages, setNumPages] = useState(0)
  const [pageIndex, setPageIndex] = useState(0)      // 0-indexed, matches pdfCoords.page
  const [view, setView] = useState(null)             // { viewport, pageSize }
  const [localFields, setLocalFields] = useState(() => fields.map(f => ({ ...f })))
  const [selectedId, setSelectedId] = useState(null)
  // Every selected box. `selectedId` stays the one the side panel edits (the last
  // one picked); this is the whole group that moves and nudges together.
  const [groupIds, setSelectedIds] = useState([])
  // A selection made anywhere else (list click, a new field, changing page) is a
  // single selection; one made here as a group keeps its members.
  const selectedIds = useMemo(
    () => (selectedId ? (groupIds.includes(selectedId) ? groupIds : [selectedId]) : []),
    [selectedId, groupIds])
  const [marquee, setMarquee] = useState(null)    // { x0, y0, x1, y1 } in surface px
  const marqueeRef = useRef(null)
  const [bulkFind, setBulkFind] = useState('')
  const [bulkReplace, setBulkReplace] = useState('')
  const [bulkNote, setBulkNote] = useState('')
  // Type / Filled by / Options to give every selected box at once ('' = leave that one as it is).
  const [bulkType, setBulkType] = useState('')
  const [bulkOwner, setBulkOwner] = useState('')
  const [bulkOptions, setBulkOptions] = useState('')
  const [typeNote, setTypeNote] = useState('')
  const [placingId, setPlacingId] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [draft, setDraft] = useState(null)          // new-field form, null = closed
  const [placingOption, setPlacingOption] = useState(null)   // { fieldId, label }
  // Which row is being dragged, and the row it is currently over. The order of
  // the fields IS the order they are filled in on the form, so being able to
  // rearrange them here saves leaving the page to nudge one field up a step at
  // a time.
  const [draggingId, setDraggingId] = useState(null)
  const [dropTargetId, setDropTargetId] = useState(null)
  const [markNote, setMarkNote] = useState('')
  const [autoNote, setAutoNote] = useState('')
  const autoDetectedRef = useRef(false)
  // Fields born in this editor: only those may be deleted outright here, since
  // removing one that came from the template would be a silent template edit.

  // ── Load the PDF once ──────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    let doc = null
    ;(async () => {
      try {
        doc = await loadPdfDocument(pdfBase64)
        if (cancelled) { doc.destroy(); return }
        setPdfDoc(doc)
        setNumPages(doc.numPages)
      } catch (err) {
        console.error('Could not open the template PDF:', err)
        if (!cancelled) setLoadError('Could not open the attached PDF. Try re-importing it on the template.')
      }
    })()
    return () => { cancelled = true; if (doc) doc.destroy() }
  }, [pdfBase64])

  // ── Render the current page ────────────────────────────────────────────────
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return
    let cancelled = false
    ;(async () => {
      try {
        // Fit the page to the pane rather than always rendering at 1.5x. A
        // landscape form is 842pt wide, which at a fixed 1.5x comes out wider
        // than the pane and left the page cut off at the sides.
        const page = await pdfDoc.getPage(pageIndex + 1)
        const pageWidth = page.getViewport({ scale: 1 }).width
        const available = (canvasScrollRef.current?.clientWidth || 0) - CANVAS_PADDING * 2
        const scale = available > 0 && pageWidth > 0
          ? Math.min(RENDER_SCALE, Math.max(MIN_RENDER_SCALE, available / pageWidth))
          : RENDER_SCALE

        const result = await renderPageToCanvas(pdfDoc, pageIndex + 1, canvasRef.current, scale)
        if (!cancelled) setView(result)
      } catch (err) {
        console.error('Page render failed:', err)
      }
    })()
    return () => { cancelled = true }
  }, [pdfDoc, pageIndex])

  // The row lines and cells the page draws (for Ruled Lines fields, which sit on whole rows).
  const geoRef = useRef({ rules: [], cells: [] })
  const [geoReady, setGeoReady] = useState(0)
  useEffect(() => {
    if (!pdfDoc) return
    let cancelled = false
    ;(async () => {
      try {
        const page = await pdfDoc.getPage(pageIndex + 1)
        const g = await extractPageGeometry(page, pdfjsLib.OPS)
        // Lines typed as "_______" count as rows too (many forms are made that way).
        let typed = []
        try { typed = rulesFromText((await page.getTextContent()).items) } catch { /* drawn lines only */ }
        if (cancelled) return
        geoRef.current = { rules: [...rulesFromGeometry(g.hlines), ...typed], cells: g.rects || [] }
      } catch { geoRef.current = { rules: [], cells: [] } }
      if (!cancelled) setGeoReady(n => n + 1)
    })()
    return () => { cancelled = true }
  }, [pdfDoc, pageIndex])

  const patchCoords = useCallback((fieldId, patch) => {
    setLocalFields(prev => prev.map(f => {
      if (f.id !== fieldId) return f
      let coords = { ...(f.pdfCoords || {}), ...patch }
      // A Ruled Lines box always starts and ends on the form's own row lines.
      if (f.type === 'ruled') {
        const snap = snapToRows(coords, geoRef.current.rules)
        if (snap) coords = { ...coords, ...snap }
      } else if (coords.rowEdges) {
        const { rowEdges, ...rest } = coords
        coords = rest
      }
      return { ...f, pdfCoords: coords }
    }))
  }, [])

  // A field turned into Ruled Lines after it was placed gets its rows as soon as the page's lines are known.
  useEffect(() => {
    for (const f of localFields) {
      if (f.type !== 'ruled' || !f.pdfCoords || f.pdfCoords.rowEdges || f.pdfCoords.page !== pageIndex) continue
      if (snapToRows(f.pdfCoords, geoRef.current.rules)) patchCoords(f.id, {})
    }
  }, [localFields, geoReady, pageIndex, patchCoords])

  // Several boxes at once: `patches` maps a field id to the coords to merge in.
  const patchMany = useCallback((patches) => {
    setLocalFields(prev => prev.map(f =>
      patches[f.id] ? { ...f, pdfCoords: { ...(f.pdfCoords || {}), ...patches[f.id] } } : f))
  }, [])

  // ── Drag / resize ──────────────────────────────────────────────────────────
  useEffect(() => {
    let raf = 0

    // Puts the dragged box (or group) where the pointer is NOW. How far it has
    // moved counts the page's own scrolling since the drag began, because the page
    // scrolls under a held pointer; counting only the pointer's travel would leave
    // the box behind.
    const apply = () => {
      const drag = dragRef.current
      if (!drag || !view) return
      const area = canvasScrollRef.current
      const dx = drag.cx - drag.startX + (area ? area.scrollLeft - drag.scrollLeft : 0)
      const dy = drag.cy - drag.startY + (area ? area.scrollTop - drag.scrollTop : 0)

      if (drag.group) {
        const patches = {}
        for (const g of drag.group) {
          patches[g.fieldId] = {
            page: pageIndex,
            ...screenToPdf({ ...g.box, left: g.box.left + dx, top: g.box.top + dy }, view.viewport, view.pageSize),
          }
        }
        patchMany(patches)
        return
      }

      let box
      if (drag.mode === 'move') {
        box = { ...drag.box, left: drag.box.left + dx, top: drag.box.top + dy }
      } else {
        box = {
          ...drag.box,
          width: Math.max(12, drag.box.width + dx),
          height: Math.max(8, drag.box.height + dy),
        }
      }
      patchCoords(drag.fieldId, { page: pageIndex, ...screenToPdf(box, view.viewport, view.pageSize) })
    }

    // Holding a box near the top, bottom or side of the page area scrolls that
    // area — faster the closer to the edge — so it can be carried to a spot that
    // is off screen without letting go.
    const EDGE = 56
    const MAX_SPEED = 24
    const speed = (into) => Math.round(Math.min(1, into / EDGE) * MAX_SPEED)
    const tick = () => {
      const drag = dragRef.current
      const area = canvasScrollRef.current
      if (!drag) { raf = 0; return }
      if (area) {
        const r = area.getBoundingClientRect()
        let dx = 0, dy = 0
        if (drag.cy < r.top + EDGE) dy = -speed(r.top + EDGE - drag.cy)
        else if (drag.cy > r.bottom - EDGE) dy = speed(drag.cy - (r.bottom - EDGE))
        if (drag.cx < r.left + EDGE) dx = -speed(r.left + EDGE - drag.cx)
        else if (drag.cx > r.right - EDGE) dx = speed(drag.cx - (r.right - EDGE))
        if (dx || dy) {
          area.scrollLeft += dx
          area.scrollTop += dy
          apply()
        }
      }
      raf = requestAnimationFrame(tick)
    }

    const onMove = (e) => {
      const drag = dragRef.current
      if (!drag || !view) return
      drag.cx = e.clientX
      drag.cy = e.clientY
      apply()
      if (!raf) raf = requestAnimationFrame(tick)
    }
    // The wheel or the scrollbar moves the page without moving the pointer.
    const onScroll = () => { if (dragRef.current) apply() }
    const onUp = () => {
      dragRef.current = null
      if (raf) { cancelAnimationFrame(raf); raf = 0 }
    }

    const area = canvasScrollRef.current
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    area?.addEventListener('scroll', onScroll)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      area?.removeEventListener('scroll', onScroll)
    }
  }, [view, pageIndex, patchCoords, patchMany])

  // ── Option ticks (choice fields) ───────────────────────────────────────────
  // A selected choice is ticked on the form's own printed option rather than
  // written out, so a choice field needs a position per option. Import-time
  // detection finds most of them, but a template imported before that worked —
  // or a form whose options it cannot see — needs fixing without re-importing
  // and losing every hand-made position, which is what these controls are for.
  const optionsOf = (field) =>
    String(field?.options || '').split(',').map(o => o.trim()).filter(Boolean)
  const marksOf = (field) =>
    Array.isArray(field?.pdfCoords?.optionMarks) ? field.pdfCoords.optionMarks : []
  const markFor = (field, label) =>
    marksOf(field).find(m => String(m.label).trim().toLowerCase() === label.trim().toLowerCase())

  const detectMarks = async (field) => {
    if (!pdfDoc) return
    const page = Number.isFinite(field.pdfCoords?.page) ? field.pdfCoords.page : pageIndex
    setMarkNote('Looking for this form’s tick boxes…')
    try {
      const found = await detectOptionMarksOnPage(await pdfDoc.getPage(page + 1), field, page)
      if (!found?.length) {
        setMarkNote('No tick boxes found for these options on this page. Place them by hand below.')
        return
      }
      patchCoords(field.id, { page, optionMarks: found })
      setMarkNote(`Found ${found.length} of ${optionsOf(field).length} option(s).`)
    } catch (err) {
      console.error('Option tick detection failed:', err)
      setMarkNote('Could not read the PDF to find tick boxes.')
    }
  }

  // Opening the editor brings every choice field's tick positions up to date.
  //
  // Detection only ever ran at import, so a template imported earlier keeps
  // whatever that version of it produced — including marks that are simply
  // wrong: a form that boxes on the right had every mark attributed to the
  // previous option, so ticks landed on the wrong choice. Re-importing would
  // fix it only by discarding every position already set.
  //
  // A field is only rewritten when detection does strictly better (more options
  // matched to a box the form actually draws), and never when a mark was placed
  // by hand. Nothing is written to the template until the admin saves.
  const boxCount = (marks) => marks.filter(m => m?.box).length

  useEffect(() => {
    if (!pdfDoc || autoDetectedRef.current) return
    autoDetectedRef.current = true
    let cancelled = false
    ;(async () => {
      const targets = localFields.filter(f =>
        hasOptions(f.type) && optionsOf(f).length >= 2 && !marksOf(f).some(m => m?.manual))
      let added = 0
      let corrected = 0
      for (const field of targets) {
        const page = Number.isFinite(field.pdfCoords?.page) ? field.pdfCoords.page : 0
        try {
          const marks = await detectOptionMarksOnPage(await pdfDoc.getPage(page + 1), field, page)
          if (cancelled) return
          if (!marks?.length) continue
          const existing = marksOf(field)
          if (!existing.length) {
            patchCoords(field.id, { page, optionMarks: marks })
            added++
          } else if (boxCount(marks) > boxCount(existing)) {
            patchCoords(field.id, { page, optionMarks: marks })
            corrected++
          }
        } catch { /* leave this one to be placed by hand */ }
      }
      if (cancelled || !(added + corrected)) return
      const parts = []
      if (added) parts.push(`found tick positions for ${added} choice field(s)`)
      if (corrected) parts.push(`corrected ${corrected}`)
      setAutoNote(`${parts.join(', ')}. Save to keep them.`)
    })()
    return () => { cancelled = true }
    // Runs once per opened PDF; the ref keeps a field patch from re-triggering it.
  }, [pdfDoc])   // eslint-disable-line react-hooks/exhaustive-deps

  // Two fields sitting on the same spot mean one printed row carries the
  // entries of two. Blank-table forms used to import that way: a cell and the
  // border stroke around it both became a field. Import no longer does that,
  // but a template saved before the fix still holds the extra fields, and this
  // clears them without a re-import that would renumber every row.
  const DUPLICATE_OVERLAP = 0.7

  const duplicateIds = useMemo(() => {
    const placedFields = localFields
      .map(f => ({ f, c: normalizePdfCoords(f.pdfCoords) }))
      .filter(x => x.c)
    const area = (c) => Math.max(1, c.width * c.height)
    const covered = (a, b) => {
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      return ox <= 0 || oy <= 0 ? 0 : (ox * oy) / area(a)
    }
    const drop = new Set()
    placedFields.forEach((x, i) => {
      if (drop.has(x.f.id)) return
      placedFields.forEach((y, j) => {
        if (i === j || drop.has(y.f.id) || x.c.page !== y.c.page) return
        if (covered(y.c, x.c) < DUPLICATE_OVERLAP) return
        // Keep the larger box, and the earlier field when they match.
        if (area(y.c) > area(x.c) || (area(y.c) === area(x.c) && j < i)) return
        drop.add(y.f.id)
      })
    })
    return drop
    // Recomputed only when the fields change — it also runs during a drag.
  }, [localFields])

  // Row labels are renumbered after the removal, top to bottom within each
  // column. Dropping "Row 5" out of a column otherwise leaves "Row 6 — S. No"
  // printed on the same line as "Row 3 — Auditor Name", which is a puzzle for
  // whoever fills the form. Values are keyed by field id, so the labels can be
  // rewritten without touching anything already submitted.
  const ROW_LABEL = /^Row (d+) — (.+)$/

  const renumberRows = (fields) => {
    const byColumn = new Map()
    fields.forEach((f, index) => {
      const m = String(f.label).match(ROW_LABEL)
      const coords = normalizePdfCoords(f.pdfCoords)
      if (!m || !coords) return
      const key = m[2]
      if (!byColumn.has(key)) byColumn.set(key, [])
      byColumn.get(key).push({ index, coords })
    })
    const renamed = new Map()
    for (const [caption, entries] of byColumn) {
      entries
        .sort((a, b) => a.coords.page - b.coords.page || b.coords.y - a.coords.y)
        .forEach((entry, i) => renamed.set(entry.index, `Row ${i + 1} — ${caption}`))
    }
    return fields.map((f, index) => (renamed.has(index) ? { ...f, label: renamed.get(index) } : f))
  }

  const removeDuplicates = () => {
    const removed = duplicateIds.size
    setLocalFields(prev => renumberRows(prev.filter(f => !duplicateIds.has(f.id))))
    setSelectedId(null)
    setAutoNote(`Removed ${removed} overlapping field(s) and renumbered the rows. Save to keep this.`)
  }

  const placeOptionMark = (field, label, clicked) => {
    let box = clicked
    const layout = field.pdfCoords?.markLayout || {}
    const rest = marksOf(field).filter(m => String(m.label).trim().toLowerCase() !== label.trim().toLowerCase())
    // A box added by hand takes after the ones already there: the same width and
    // height (kept centred where it was clicked), and the same row / column when
    // the others all share one — so a missed tick lines up with the rest.
    const others = rest.map(m => m.box).filter(Boolean)
    if (others.length) {
      const { width, height } = others[0]
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      box = { x: round2(cx - width / 2), y: round2(cy - height / 2), width, height }
      const same = (key) => others.length > 1 && others.every(o => Math.abs(o[key] - others[0][key]) <= 1.5)
      if (same('y')) box.y = others[0].y
      if (same('x')) box.x = others[0].x
    }
    // Values typed into the "all boxes" inputs win over what was clicked, so a box
    // placed anywhere lands on the typed row / column and at the typed size.
    if (layout.width || layout.height) {
      const w = layout.width || box.width
      const h = layout.height || box.height
      box = { x: round2(box.x + box.width / 2 - w / 2), y: round2(box.y + box.height / 2 - h / 2), width: w, height: h }
    }
    if (Number.isFinite(layout.y)) box = { ...box, y: layout.y }
    if (Number.isFinite(layout.x)) box = { ...box, x: layout.x }
    patchCoords(field.id, {
      page: Number.isFinite(field.pdfCoords?.page) ? field.pdfCoords.page : pageIndex,
      // Tagged as hand-placed so the automatic pass never overwrites it.
      optionMarks: [...rest, { label, box, manual: true }],
    })
  }

  // One size for every tick box of a field, set from a single input. Each box keeps
  // its own centre, so they grow/shrink in place rather than drifting.
  // Moves every tick box of a field together by the same amount, so the gaps
  // between them stay exactly as they are. dx right, dy up (PDF y runs upward).
  const [markStep, setMarkStep] = useState(1)
  const shiftMarks = (field, dx, dy) => {
    patchCoords(field.id, {
      optionMarks: marksOf(field).map(m => (m.box
        ? { ...m, box: { ...m.box, x: round2(m.box.x + dx), y: round2(m.box.y + dy) }, manual: true }
        : m)),
    })
  }

  // What the "all boxes" inputs show: the value typed for this field, else the first
  // placed box's, else blank.
  const markVal = (field, key) => {
    const typed = field?.pdfCoords?.markLayout?.[key]
    if (Number.isFinite(typed)) return typed
    const first = marksOf(field).find(m => m.box)
    return first ? round2(first.box[key]) : ''
  }

  const resizeMarks = (field, dim, value) => {
    const n = dim === 'x' || dim === 'y' ? (Number(value) || 0) : Math.max(1, Number(value) || 1)
    const layout = { ...(field.pdfCoords?.markLayout || {}) }
    if (dim === 'both') { layout.width = round2(n); layout.height = round2(n) } else layout[dim] = round2(n)
    patchCoords(field.id, {
      markLayout: layout,
      optionMarks: marksOf(field).map(m => {
        if (!m.box) return m
        const b = m.box
        // 'x' / 'y' put every box on the same line (a column / a row); 'both' makes
        // each a square of that size; width / height change one side only.
        let next = b
        if (dim === 'height' || dim === 'both') next = { ...next, height: round2(n), y: round2(b.y + b.height / 2 - n / 2) }
        if (dim === 'width' || dim === 'both') next = { ...next, width: round2(n), x: round2(b.x + b.width / 2 - n / 2) }
        if (dim === 'x') next = { ...b, x: round2(n) }
        if (dim === 'y') next = { ...b, y: round2(n) }
        return { ...m, box: next, manual: true }
      }),
    })
  }

  const startDrag = (e, field, mode) => {
    e.preventDefault()
    e.stopPropagation()
    const box = pdfToScreen(field.pdfCoords, view.viewport)
    if (!box) return

    // Ctrl / Cmd / Shift + click adds a box to the selection or takes it out.
    if (mode === 'move' && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      const has = selectedIds.includes(field.id)
      const next = has ? selectedIds.filter(id => id !== field.id) : [...selectedIds, field.id]
      setSelectedIds(next)
      setSelectedId(has ? (next[next.length - 1] || null) : field.id)
      return
    }

    // Dragging a box that is part of a group drags the whole group.
    if (mode === 'move' && selectedIds.length > 1 && selectedIds.includes(field.id)) {
      const group = localFields
        .filter(f => selectedIds.includes(f.id) && normalizePdfCoords(f.pdfCoords))
        .map(f => ({ fieldId: f.id, box: pdfToScreen(f.pdfCoords, view.viewport) }))
        .filter(g => g.box)
      setSelectedId(field.id)
      dragRef.current = { fieldId: field.id, mode, startX: e.clientX, startY: e.clientY, cx: e.clientX, cy: e.clientY, scrollLeft: canvasScrollRef.current?.scrollLeft || 0, scrollTop: canvasScrollRef.current?.scrollTop || 0, box, group }
      return
    }

    setSelectedIds([field.id])
    setSelectedId(field.id)
    dragRef.current = { fieldId: field.id, mode, startX: e.clientX, startY: e.clientY, cx: e.clientX, cy: e.clientY, scrollLeft: canvasScrollRef.current?.scrollLeft || 0, scrollTop: canvasScrollRef.current?.scrollTop || 0, box }
  }

  // ── Renaming many fields at once ───────────────────────────────────────────
  // Imported fields from one table share most of their name ("Daily — a. Cleaning
  // of floor — Day 1", "… Day 2") and only the last words say which input it is.
  // These work on the selected boxes' names so the shared part goes in one step.
  const wordsOf = (label) => String(label || '').trim().split(/\s+/).filter(Boolean)
  // Longest run of whole words every name starts with (or ends with). At least one
  // word is always left, so no name can be emptied.
  const commonWords = (labels, fromEnd) => {
    const lists = labels.map(wordsOf).map(w => (fromEnd ? [...w].reverse() : w))
    if (lists.length < 2) return ''
    const max = Math.min(...lists.map(w => w.length)) - 1
    let n = 0
    while (n < max && lists.every(w => w[n].toLowerCase() === lists[0][n].toLowerCase())) n++
    const run = lists[0].slice(0, n)
    return (fromEnd ? run.reverse() : run).join(' ')
  }
  const SEPARATORS = /^[\s—–\-:|,.]+|[\s—–\-:|,.]+$/g
  const tidy = (label) => label.replace(SEPARATORS, '').replace(/\s+/g, ' ')

  // Names made from a table read "Row 3 — <heading>". The row number differs on
  // every row, which would stop the shared text at the very first word, so that
  // part is set aside while the rest is compared and put back afterwards.
  const ROW_PREFIX = /^(Row\s+\d+\s*[—–-]\s*)/i
  const selectedLabels = localFields.filter(f => selectedIds.includes(f.id)).map(f => f.label)
  const allRowNames = selectedLabels.length > 1 && selectedLabels.every(l => ROW_PREFIX.test(l))
  const bodyOf = (l) => (allRowNames ? l.replace(ROW_PREFIX, '') : l)
  const sharedStart = commonWords(selectedLabels.map(bodyOf), false)
  const sharedEnd = commonWords(selectedLabels.map(bodyOf), true)

  const applyTypeToSelected = () => {
    if (!bulkType && !bulkOwner) return
    const ids = new Set(selectedIds)
    setLocalFields(prev => prev.map(f => {
      if (!ids.has(f.id)) return f
      const next = { ...f }
      if (bulkType) {
        next.type = bulkType
        // Choosing Signature centres it, unless an alignment was already set.
        if (bulkType === 'signature' && f.pdfCoords && !f.pdfCoords.align) next.pdfCoords = { ...f.pdfCoords, align: 'center' }
        if (hasOptions(bulkType) && bulkOptions.trim()) next.options = bulkOptions.trim()
      }
      if (bulkOwner) next.owner = bulkOwner
      return next
    }))
    setTypeNote(`Changed ${ids.size} field(s).`)
  }
  const renameSelected = (transform, doneNote) => {
    let changed = 0, skipped = 0
    setLocalFields(prev => prev.map(f => {
      if (!selectedIds.includes(f.id)) return f
      const prefix = allRowNames ? (f.label.match(ROW_PREFIX)?.[1] || '') : ''
      const body = tidy(transform(prefix ? f.label.slice(prefix.length) : f.label))
      if (!body) { skipped++; return f }
      const next = prefix + body
      if (next !== f.label) changed++
      return { ...f, label: next }
    }))
    setBulkNote(`${doneNote(changed)}${skipped ? ` ${skipped} left alone (the result would be empty).` : ''} Save to keep this.`)
  }
  const stripAt = (words, label, fromEnd) => {
    const parts = wordsOf(label)
    const n = wordsOf(words).length
    return (fromEnd ? parts.slice(0, parts.length - n) : parts.slice(n)).join(' ')
  }
  const removeShared = (words, fromEnd) =>
    renameSelected(l => stripAt(words, l, fromEnd), n => `Removed the shared words from ${n} name(s).`)
  const replaceInSelected = () => {
    if (!bulkFind) return
    // The text is searched for literally, not as a pattern.
    const re = new RegExp(bulkFind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
    renameSelected(l => l.replace(re, bulkReplace), n => `Changed ${n} name(s).`)
  }
  // Picks every field (on any page, placed or not) whose name begins with the same
  // words as the selected ones, so the whole family can be renamed together.
  const selectSameStart = () => {
    const prefix = sharedStart.toLowerCase()
    if (!prefix) return
    const ids = localFields
      .filter(f => (allRowNames && ROW_PREFIX.test(f.label) ? f.label.replace(ROW_PREFIX, '') : f.label).toLowerCase().startsWith(prefix))
      .map(f => f.id)
    setSelectedIds(ids)
    setSelectedId(ids[ids.length - 1] || null)
    setBulkNote(`Selected ${ids.length} field(s) that start with the same words.`)
  }

  // ── Rubber-band selection ──────────────────────────────────────────────────
  // Dragging on an empty part of the page draws a rectangle and selects every
  // box it touches (with Ctrl / Cmd / Shift held it adds to the selection).
  const startMarquee = (e) => {
    if (!view || placingId || placingOption || e.button !== 0) return
    const rect = surfaceRef.current.getBoundingClientRect()
    const x = e.clientX - rect.left, y = e.clientY - rect.top
    marqueeRef.current = {
      x0: x, y0: y, x1: x, y1: y, cx: e.clientX, cy: e.clientY,
      moved: false, add: e.ctrlKey || e.metaKey || e.shiftKey,
    }
  }

  useEffect(() => {
    let raf = 0

    // Where the rectangle's moving corner is, in page coordinates, from where the
    // pointer is NOW. The page scrolls under a held pointer, so a corner worked
    // out once at pointer-move time would drift away from the cursor.
    const syncEnd = (m) => {
      const rect = surfaceRef.current?.getBoundingClientRect()
      if (!rect) return
      m.x1 = m.cx - rect.left
      m.y1 = m.cy - rect.top
      if (!m.moved && Math.hypot(m.x1 - m.x0, m.y1 - m.y0) < 4) return
      m.moved = true
      setMarquee({ x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1 })
    }

    // While the button is held and the pointer sits near the top, bottom or sides
    // of the page area, that area scrolls the way a file list does — faster the
    // closer to the edge — so a box beyond the screen can still be reached
    // without letting go.
    const EDGE = 56
    const MAX_SPEED = 24
    const speed = (into) => Math.round(Math.min(1, into / EDGE) * MAX_SPEED)
    const tick = () => {
      const m = marqueeRef.current
      const area = canvasScrollRef.current
      if (!m) { raf = 0; return }
      if (m.moved && area) {
        const r = area.getBoundingClientRect()
        let dx = 0, dy = 0
        if (m.cy < r.top + EDGE) dy = -speed(r.top + EDGE - m.cy)
        else if (m.cy > r.bottom - EDGE) dy = speed(m.cy - (r.bottom - EDGE))
        if (m.cx < r.left + EDGE) dx = -speed(r.left + EDGE - m.cx)
        else if (m.cx > r.right - EDGE) dx = speed(m.cx - (r.right - EDGE))
        if (dx || dy) {
          area.scrollLeft += dx
          area.scrollTop += dy
          syncEnd(m)
        }
      }
      raf = requestAnimationFrame(tick)
    }

    const onMove = (e) => {
      const m = marqueeRef.current
      if (!m) return
      m.cx = e.clientX
      m.cy = e.clientY
      syncEnd(m)
      if (m.moved && !raf) raf = requestAnimationFrame(tick)
    }
    // The wheel (or the scrollbar) moves the page without moving the pointer.
    const onScroll = () => {
      const m = marqueeRef.current
      if (m && m.moved) syncEnd(m)
    }
    const onUp = () => {
      const m = marqueeRef.current
      marqueeRef.current = null
      if (raf) { cancelAnimationFrame(raf); raf = 0 }
      if (!m) return
      setMarquee(null)
      if (!m.moved) {
        // A plain click on the page clears the selection.
        if (!m.add) { setSelectedIds([]); setSelectedId(null) }
        return
      }
      if (!view) return
      const l = Math.min(m.x0, m.x1), r = Math.max(m.x0, m.x1)
      const t = Math.min(m.y0, m.y1), b = Math.max(m.y0, m.y1)
      const hit = localFields.filter(f => {
        const c = normalizePdfCoords(f.pdfCoords)
        if (!c || c.page !== pageIndex) return false
        const box = pdfToScreen(f.pdfCoords, view.viewport)
        return box && box.left < r && box.left + box.width > l && box.top < b && box.top + box.height > t
      }).map(f => f.id)
      const next = m.add ? [...new Set([...selectedIds, ...hit])] : hit
      setSelectedIds(next)
      setSelectedId(next[next.length - 1] || null)
    }
    const area = canvasScrollRef.current
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    area?.addEventListener('scroll', onScroll)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      area?.removeEventListener('scroll', onScroll)
    }
  }, [view, pageIndex, localFields, selectedIds])

  // ── Keyboard ───────────────────────────────────────────────────────────────
  // Arrow keys nudge every selected box by 1pt (Shift: 10pt); Alt + arrows resize
  // them instead. Ctrl/Cmd + A selects every box on the page, Esc clears. Ignored
  // while typing in a field, so the side panel's inputs keep their own arrows.
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        const ids = localFields
          .filter(f => { const c = normalizePdfCoords(f.pdfCoords); return c && c.page === pageIndex })
          .map(f => f.id)
        setSelectedIds(ids)
        setSelectedId(ids[ids.length - 1] || null)
        return
      }
      if (e.key === 'Escape' && selectedIds.length) {
        setSelectedIds([]); setSelectedId(null)
        return
      }

      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
      if (!dir || !selectedIds.length) return
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      const patches = {}
      for (const f of localFields) {
        if (!selectedIds.includes(f.id)) continue
        const c = normalizePdfCoords(f.pdfCoords)
        if (!c) continue
        patches[f.id] = e.altKey
          // Right / up grow the box, left / down shrink it. The top edge stays put,
          // so a box that gets taller grows downward like the drag handle does.
          ? {
              width: round2(Math.max(1, c.width + dir[0] * step)),
              ...(dir[1] ? { height: round2(Math.max(1, c.height + dir[1] * step)), y: round2(c.y - dir[1] * step) } : {}),
            }
          : { x: round2(c.x + dir[0] * step), y: round2(c.y + dir[1] * step) }
      }
      patchMany(patches)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [localFields, selectedIds, pageIndex, patchMany])

  // Click on the page while a field is armed → drop its box there.
  const handleSurfaceClick = (e) => {
    if (!view) return
    const rect = surfaceRef.current.getBoundingClientRect()

    // An armed option tick lands as a small box centred on the click, so the
    // admin aims at the form's own checkbox rather than at a corner.
    if (placingOption) {
      const field = localFields.find(f => f.id === placingOption.fieldId)
      if (field) {
        const size = OPTION_MARK_SIZE * view.viewport.scale
        const box = screenToPdf({
          left: e.clientX - rect.left - size / 2,
          top: e.clientY - rect.top - size / 2,
          width: size,
          height: size,
        }, view.viewport, view.pageSize)
        placeOptionMark(field, placingOption.label, {
          x: box.x, y: box.y, width: box.width, height: box.height,
        })
      }
      setPlacingOption(null)
      setMarkNote('')
      return
    }

    if (!placingId) return
    const box = {
      left: e.clientX - rect.left,
      top: e.clientY - rect.top,
      width: DEFAULT_BOX_WIDTH * view.viewport.scale,
      height: DEFAULT_BOX_HEIGHT * view.viewport.scale,
    }
    // Ruled Lines: the click picks the row the text starts on; the box takes that row's cell.
    if (localFields.find(f => f.id === placingId)?.type === 'ruled') {
      const at = screenToPdf({ left: box.left, top: box.top, width: 0, height: 0 }, view.viewport, view.pageSize)
      const row = rowFromRules(at.x, at.y, geoRef.current.rules) || rowAt(at.x, at.y, geoRef.current.cells)
      if (row) {
        patchCoords(placingId, { page: pageIndex, ...row, pageWidth: at.pageWidth, pageHeight: at.pageHeight })
        setSelectedId(placingId)
        setPlacingId(null)
        return
      }
    }
    patchCoords(placingId, { page: pageIndex, ...screenToPdf(box, view.viewport, view.pageSize) })
    setSelectedId(placingId)
    setPlacingId(null)
  }

  // Fills the rest of a numbered series from two already-placed rows: the two
  // give the exact row pitch, so the remaining rows land on the real grid
  // lines rather than on a guessed spacing.
  const seriesInfoFor = (field) => {
    const s = field && parseSeries(field.label)
    if (!s) return null
    const siblings = localFields
      .map(f => ({ f, s: parseSeries(f.label) }))
      .filter(x => x.s && x.s.key === s.key)
    const placedSibs = siblings
      .filter(x => normalizePdfCoords(x.f.pdfCoords))
      .sort((a, b) => a.s.num - b.s.num)
    const missing = siblings.filter(x => !normalizePdfCoords(x.f.pdfCoords))
    return { placedSibs, missing }
  }

  const fillSeries = (field) => {
    const info = seriesInfoFor(field)
    if (!info || info.placedSibs.length < 2 || !info.missing.length) return

    const a = info.placedSibs[0]
    const b = info.placedSibs[1]
    const ca = normalizePdfCoords(a.f.pdfCoords)
    const cb = normalizePdfCoords(b.f.pdfCoords)
    const step = (ca.y - cb.y) / (b.s.num - a.s.num)

    setLocalFields(prev => prev.map(f => {
      const target = info.missing.find(m => m.f.id === f.id)
      if (!target) return f
      return {
        ...f,
        pdfCoords: {
          page: ca.page,
          x: ca.x,
          y: ca.y - (target.s.num - a.s.num) * step,
          width: ca.width,
          height: ca.height,
          fontSize: ca.fontSize ?? undefined,
          align: ca.align,
          valign: ca.valign,
          pageWidth: ca.pageWidth,
          pageHeight: ca.pageHeight,
        },
      }
    }))
  }

  // ── New fields ─────────────────────────────────────────────────────────────
  const addDraftField = () => {
    const label = draft.label.trim()
    if (!label) return
    const field = { ...blankField(), ...draft, label }
    setLocalFields(prev => [...prev, field])
    setDraft(null)
    setSelectedId(field.id)
    setPlacingId(field.id)          // arm it: next click on the page drops its box
  }

  // Moves the dragged field to where it was dropped. Both sidebar lists are
  // views of one array, so a drop anywhere lands the field next to the row it
  // was dropped on, whichever list that row is in.
  const moveFieldTo = (dragId, targetId) => {
    if (!dragId || !targetId || dragId === targetId) return
    setLocalFields(prev => {
      const from = prev.findIndex(f => f.id === dragId)
      const to = prev.findIndex(f => f.id === targetId)
      if (from === -1 || to === -1) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  const dragHandlers = (field) => ({
    draggable: true,
    onDragStart: (e) => {
      setDraggingId(field.id)
      e.dataTransfer.effectAllowed = 'move'
      // Firefox ignores a drag that carries nothing.
      e.dataTransfer.setData('text/plain', field.id)
    },
    onDragOver: (e) => {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dropTargetId !== field.id) setDropTargetId(field.id)
    },
    onDrop: (e) => {
      e.preventDefault()
      moveFieldTo(draggingId || e.dataTransfer.getData('text/plain'), field.id)
      setDraggingId(null)
      setDropTargetId(null)
    },
    onDragEnd: () => { setDraggingId(null); setDropTargetId(null) },
    style: {
      opacity: draggingId === field.id ? 0.45 : 1,
      borderTop: dropTargetId === field.id && draggingId !== field.id ? '2px solid #1a73e8' : '2px solid transparent',
    },
  })

  const deleteField = (fieldId) => {
    setLocalFields(prev => prev.filter(f => f.id !== fieldId))
    if (selectedId === fieldId) setSelectedId(null)
    if (placingId === fieldId) setPlacingId(null)
  }

  // ── Typed geometry ─────────────────────────────────────────────────────────
  // Legacy anchor records carry no box extents, and normalizePdfCoords rebuilds
  // those defaults whenever either extent is missing — so a typed edit always
  // writes the whole box, or the value would be recomputed away on next read.
  const setGeometry = (field, coords, patch) => {
    patchCoords(field.id, {
      page: coords.page,
      x: coords.x, y: coords.y,
      width: coords.width, height: coords.height,
      ...patch,
    })
  }

  // Growing a box moves its PDF-space y, because y is the BOTTOM edge while the
  // resize handle (and the admin's eye) holds the top edge still.
  const heightPatch = (coords, height) => ({
    height: round2(height),
    y: round2(coords.y + coords.height - height),
  })

  // Equalising by hand is the whole reason typed sizes exist, so the size of the
  // selected box can be pushed onto every other placed field in one go.
  const applySizeToAllPlaced = (withWidth) => {
    if (!selectedCoords) return
    const { width, height } = selectedCoords
    setLocalFields(prev => prev.map(f => {
      const c = normalizePdfCoords(f.pdfCoords)
      if (!c) return f
      return {
        ...f,
        pdfCoords: {
          ...f.pdfCoords,
          page: c.page,
          x: c.x,
          width: withWidth ? width : c.width,
          ...heightPatch(c, height),
        },
      }
    }))
  }

  const clearPosition = (fieldId) => {
    setLocalFields(prev => prev.map(f => {
      if (f.id !== fieldId) return f
      const { pdfCoords, ...rest } = f    // eslint-disable-line no-unused-vars
      return rest
    }))
    if (selectedId === fieldId) setSelectedId(null)
  }

  // The whole selected group at once. Nothing is written until the editor is saved.
  const clearSelectedPositions = () => {
    const ids = new Set(selectedIds)
    setLocalFields(prev => prev.map(f => {
      if (!ids.has(f.id)) return f
      const { pdfCoords, ...rest } = f    // eslint-disable-line no-unused-vars
      return rest
    }))
    setSelectedId(null); setSelectedIds([])
  }
  // Lines the selected boxes up with each other. Sizes follow the box last clicked
  // (the one highlighted), the edges and centres follow the group as a whole, and
  // "spread" keeps the outermost two where they are and evens out the gaps between.
  // Every patch writes the whole box, so a box with no stored size gains one.
  const alignSelected = (mode) => {
    const items = localFields
      .filter(fl => selectedIds.includes(fl.id))
      .map(fl => ({ id: fl.id, c: normalizePdfCoords(fl.pdfCoords) }))
      .filter(i => i.c)
    if (items.length < 2) return
    const lead = (items.find(i => i.id === selectedId) || items[0]).c
    const left = Math.min(...items.map(i => i.c.x))
    const right = Math.max(...items.map(i => i.c.x + i.c.width))
    const bottom = Math.min(...items.map(i => i.c.y))
    const top = Math.max(...items.map(i => i.c.y + i.c.height))
    const patches = {}
    const put = (i, next) => {
      patches[i.id] = {
        page: i.c.page, x: i.c.x, y: i.c.y, width: i.c.width, height: i.c.height,
        ...Object.fromEntries(Object.entries(next).map(([k, v]) => [k, round2(v)])),
      }
    }
    if (mode === 'spreadH' || mode === 'spreadV') {
      const horizontal = mode === 'spreadH'
      const sorted = [...items].sort((a, b) => horizontal ? a.c.x - b.c.x : b.c.y - a.c.y)
      const size = (i) => horizontal ? i.c.width : i.c.height
      const span = horizontal ? right - left : top - bottom
      const gap = (span - sorted.reduce((sum, i) => sum + size(i), 0)) / (sorted.length - 1)
      let cursor = horizontal ? left : top
      for (const i of sorted) {
        if (horizontal) { put(i, { x: cursor }); cursor += i.c.width + gap }
        else { put(i, { y: cursor - i.c.height }); cursor -= i.c.height + gap }
      }
    } else {
      for (const i of items) {
        const { c } = i
        if (mode === 'left') put(i, { x: left })
        else if (mode === 'right') put(i, { x: right - c.width })
        else if (mode === 'centerH') put(i, { x: (left + right) / 2 - c.width / 2 })
        else if (mode === 'top') put(i, { y: top - c.height })
        else if (mode === 'bottom') put(i, { y: bottom })
        else if (mode === 'middleV') put(i, { y: (bottom + top) / 2 - c.height / 2 })
        else if (mode === 'sameWidth') put(i, { width: lead.width })
        else if (mode === 'sameHeight') put(i, { height: lead.height, y: c.y + c.height - lead.height })   // top edge stays put
      }
    }
    patchMany(patches)
  }

  const deleteSelectedFields = () => {
    if (!window.confirm(`Delete ${selectedIds.length} selected fields? They go from the template when you save.`)) return
    const ids = new Set(selectedIds)
    setLocalFields(prev => prev.filter(f => !ids.has(f.id)))
    if (placingId && ids.has(placingId)) setPlacingId(null)
    setSelectedId(null); setSelectedIds([])
  }

  const placed = localFields.filter(f => normalizePdfCoords(f.pdfCoords))
  const unplaced = localFields.filter(f => !normalizePdfCoords(f.pdfCoords))
  const onThisPage = placed.filter(f => normalizePdfCoords(f.pdfCoords).page === pageIndex)
  const selected = localFields.find(f => f.id === selectedId)
  const selectedCoords = selected ? normalizePdfCoords(selected.pdfCoords) : null

  return (
    <div style={S.backdrop}>
      <div style={S.modal}>
        {/* Header */}
        <div style={S.header}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17, color: '#14141c' }}>Field Positions</div>
            <div style={{ fontSize: 13, color: '#7a7a8c', marginTop: 2 }}>
              Place each field where its value should print on the original PDF.
              {' '}{placed.length} placed · {unplaced.length} unplaced
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="primary-btn" onClick={() => onSave(localFields)}>Done</button>
            <button type="button" onClick={onClose} style={S.iconBtn}><X size={20} /></button>
          </div>
        </div>

        {loadError && <div style={S.error}>{loadError}</div>}

        <div style={S.body}>
          {/* ── Sidebar ───────────────────────────────────────────────────── */}
          <div style={S.sidebar}>
            {draft ? (
              <div style={S.panel}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>New field</div>

                <label style={S.label}>Label</label>
                <input
                  type="text"
                  autoFocus
                  value={draft.label}
                  placeholder="e.g. Department"
                  onChange={(e) => setDraft(d => ({ ...d, label: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') addDraftField() }}
                  style={S.input}
                />

                <label style={S.label}>Type</label>
                <StyledSelect
                  value={draft.type}
                  onChange={(v) => setDraft(d => ({ ...d, type: v }))}
                  options={[]}
                  extraOptions={FIELD_TYPES}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />

                {hasOptions(draft.type) && (
                  <>
                    <label style={S.label}>Options</label>
                    <input
                      type="text"
                      value={draft.options}
                      placeholder="Hardware, Software, Network"
                      onChange={(e) => setDraft(d => ({ ...d, options: e.target.value }))}
                      style={S.input}
                    />
                  </>
                )}

                <label style={S.label}>Filled by</label>
                <StyledSelect
                  value={draft.owner}
                  onChange={(v) => setDraft(d => ({ ...d, owner: v }))}
                  options={[]}
                  extraOptions={ownerOptionsFor(approvalRoles)}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />

                <label style={{ ...S.label, display: 'flex', alignItems: 'center', gap: 6, textTransform: 'none' }}>
                  <input
                    type="checkbox"
                    checked={draft.required}
                    onChange={(e) => setDraft(d => ({ ...d, required: e.target.checked }))}
                  />
                  Required
                </label>

                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    onClick={addDraftField}
                    disabled={!draft.label.trim()}
                    style={{ ...S.seriesBtn, opacity: draft.label.trim() ? 1 : 0.5 }}
                  >
                    Add &amp; place
                  </button>
                  <button type="button" onClick={() => setDraft(null)} style={S.smallGhostBtn}>Cancel</button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setDraft(blankField())} style={S.addBtn}>
                <Plus size={14} /> Add Field
              </button>
            )}

            {duplicateIds.size > 0 && (
              <div style={S.hint}>
                {duplicateIds.size} field(s) sit on top of another field, so one row
                would print two entries.
                <button type="button" onClick={removeDuplicates} style={S.linkBtn}>
                  remove them
                </button>
              </div>
            )}

            {autoNote && (
              <div style={S.hint}>
                {autoNote}
                <button type="button" onClick={() => setAutoNote('')} style={S.linkBtn}>dismiss</button>
              </div>
            )}

            {placingId && (
              <div style={S.hint}>
                {localFields.find(f => f.id === placingId)?.type === 'ruled'
                  ? <>Click on the row where <strong>{localFields.find(f => f.id === placingId)?.label}</strong> should start writing.</>
                  : <>Click on the page to place <strong>{localFields.find(f => f.id === placingId)?.label}</strong>.</>}
                <button type="button" onClick={() => setPlacingId(null)} style={S.linkBtn}>cancel</button>
              </div>
            )}

            {selected && selected.type === 'ruled' && (
              <div style={{ ...S.panel, background: '#eef4ff', borderColor: '#c9dafc', color: '#274690', fontSize: 12, lineHeight: 1.5 }}>
                {Array.isArray(selected.pdfCoords?.rowEdges)
                  ? <>Writes down <strong>{selected.pdfCoords.rowEdges.length - 1} rows</strong>, starting on the first. Drag the bottom-right corner down to the last row it may use — the box snaps to the form&rsquo;s own row lines.</>
                  : <>Click the row where the text should start. If this page has no row lines to find, the box works like Long Text.</>}
              </div>
            )}

            {selected && hasOptions(selected.type) && (
              <div style={S.panel}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>
                  Tick positions — {selected.label}
                </div>
                <div style={S.muted}>
                  A chosen option is ticked on the form's own printed choice, so each
                  option needs its own spot.
                </div>
                <div style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
                  <button type="button" onClick={() => detectMarks(selected)} style={S.smallGhostBtn}>
                    Find on the form
                  </button>
                  {marksOf(selected).length > 0 && (
                    <button
                      type="button"
                      onClick={() => { patchCoords(selected.id, { optionMarks: [] }); setMarkNote('') }}
                      style={S.smallGhostBtn}
                    >
                      Clear all
                    </button>
                  )}
                </div>
                {(
                  <div style={{ margin: '0 0 8px' }}>
                    <div style={S.muted}>Set once for every box of this field, even before any is placed: boxes you place later follow these values. Size grows each box in place; X / Y line them all up.</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 6 }}>
                    <div>
                      <span style={S.geomTag}>Width</span>
                      <NumInput value={markVal(selected, 'width')} step={1} onCommit={(n) => resizeMarks(selected, 'width', n)} />
                    </div>
                    <div>
                      <span style={S.geomTag}>Height</span>
                      <NumInput value={markVal(selected, 'height')} step={1} onCommit={(n) => resizeMarks(selected, 'height', n)} />
                    </div>
                    <div>
                      <span style={S.geomTag}>Width + Height (square)</span>
                      <NumInput value={markVal(selected, 'height')} step={1} onCommit={(n) => resizeMarks(selected, 'both', n)} />
                    </div>
                    <div>
                      <span style={S.geomTag}>X (same column)</span>
                      <NumInput value={markVal(selected, 'x')} step={1} onCommit={(n) => resizeMarks(selected, 'x', n)} />
                    </div>
                    <div>
                      <span style={S.geomTag}>Y (same row, from bottom)</span>
                      <NumInput value={markVal(selected, 'y')} step={1} onCommit={(n) => resizeMarks(selected, 'y', n)} />
                    </div>
                    </div>
                    <div style={{ marginTop: 10 }}>
                      <span style={S.geomTag}>Move all together (keeps the gaps)</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button type="button" title="Left" style={S.smallGhostBtn} onClick={() => shiftMarks(selected, -markStep, 0)}>←</button>
                        <button type="button" title="Right" style={S.smallGhostBtn} onClick={() => shiftMarks(selected, markStep, 0)}>→</button>
                        <button type="button" title="Up" style={S.smallGhostBtn} onClick={() => shiftMarks(selected, 0, markStep)}>↑</button>
                        <button type="button" title="Down" style={S.smallGhostBtn} onClick={() => shiftMarks(selected, 0, -markStep)}>↓</button>
                        <span style={{ fontSize: 11, color: '#7a7a8c' }}>by</span>
                        <div style={{ width: 64 }}><NumInput value={markStep} min={0.1} step={0.5} onCommit={(n) => setMarkStep(Math.max(0.1, n))} /></div>
                        <span style={{ fontSize: 11, color: '#7a7a8c' }}>pt</span>
                      </div>
                    </div>
                  </div>
                )}
                {markNote && <div style={{ ...S.muted, marginBottom: 6 }}>{markNote}</div>}
                {optionsOf(selected).map(opt => {
                  const mark = markFor(selected, opt)
                  const arming = placingOption?.fieldId === selected.id && placingOption?.label === opt
                  return (
                    <button
                      key={opt}
                      type="button"
                      title={mark ? 'Click to re-place this tick' : 'Click, then click the form'}
                      onClick={() => {
                        setPlacingOption(arming ? null : { fieldId: selected.id, label: opt })
                        setMarkNote(arming ? '' : `Click where "${opt}" is ticked on the form.`)
                      }}
                      style={{ ...S.fieldRow, ...(arming ? S.fieldRowActive : null) }}
                    >
                      <span style={{ width: 14, color: mark ? '#1a7f37' : '#9a9aa8' }}>
                        {mark ? '✓' : '•'}
                      </span>
                      <span style={S.ellipsis}>{opt}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {selectedIds.length > 1 && (
              <div style={{ ...S.panel, background: '#eef4ff', borderColor: '#c9dafc', color: '#274690', fontSize: 12, lineHeight: 1.5 }}>
                <strong>{selectedIds.length} boxes selected.</strong> Drag any of them to move the group, or use the
                arrow keys (Shift = 10pt, Alt + arrows = resize). Esc clears.
                <div style={{ marginTop: 10 }}>
                  {/* Where the written value sits inside each box — the same setting as a
                      single field's "Alignment", given to all the selected ones at once. */}
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Text alignment inside the boxes</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                    {[['left', 'Left'], ['center', 'Center'], ['right', 'Right']].map(([value, label]) => {
                      const on = localFields.filter(f => selectedIds.includes(f.id)).every(f => (f.pdfCoords?.align || 'left') === value)
                      return (
                        <button key={value} type="button"
                          onClick={() => patchMany(Object.fromEntries(selectedIds.map(id => [id, { align: value }])))}
                          style={{ ...S.smallGhostBtn, ...(on ? { background: '#274690', color: '#fff', borderColor: '#274690' } : null) }}>
                          {label}
                        </button>
                      )
                    })}
                  </div>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Text position up / down</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                    {[['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']].map(([value, label]) => {
                      const on = localFields.filter(f => selectedIds.includes(f.id)).every(f => (f.pdfCoords?.valign || 'top') === value)
                      return (
                        <button key={value} type="button"
                          onClick={() => patchMany(Object.fromEntries(selectedIds.map(id => [id, { valign: value }])))}
                          style={{ ...S.smallGhostBtn, ...(on ? { background: '#274690', color: '#fff', borderColor: '#274690' } : null) }}>
                          {label}
                        </button>
                      )
                    })}
                  </div>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Line up the boxes</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {[
                      ['left', 'Left edges'], ['centerH', 'Centre (horizontal)'], ['right', 'Right edges'],
                      ['top', 'Top edges'], ['middleV', 'Middle (vertical)'], ['bottom', 'Bottom edges'],
                    ].map(([mode, label]) => (
                      <button key={mode} type="button" onClick={() => alignSelected(mode)} style={S.smallGhostBtn}>{label}</button>
                    ))}
                  </div>
                  <div style={{ fontWeight: 700, margin: '10px 0 6px' }}>Same size / spacing</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {[
                      ['sameWidth', 'Same width'], ['sameHeight', 'Same height'],
                      ['spreadH', 'Even gaps →'], ['spreadV', 'Even gaps ↓'],
                    ].map(([mode, label]) => (
                      <button key={mode} type="button" onClick={() => alignSelected(mode)} style={S.smallGhostBtn}>{label}</button>
                    ))}
                  </div>
                  <div style={{ marginTop: 6, color: '#5a6fa8' }}>Same width / height copies the box you clicked last.</div>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button type="button" onClick={clearSelectedPositions} style={S.removeBtn}>
                    <Trash2 size={13} /> Remove {selectedIds.length} positions
                  </button>
                  <button type="button" onClick={deleteSelectedFields} style={S.removeBtn}>
                    <Trash2 size={13} /> Delete {selectedIds.length} fields
                  </button>
                </div>
              </div>
            )}

            {selectedIds.length > 1 && (
              <div style={S.panel}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Change the type of the selected {selectedIds.length}</div>
                <label style={S.label}>Type</label>
                <StyledSelect
                  value={bulkType}
                  onChange={(v) => { setBulkType(v); setTypeNote('') }}
                  options={[]}
                  extraOptions={[{ value: '', label: 'Keep their own types' }, ...FIELD_TYPES]}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />
                {hasOptions(bulkType) && (
                  <>
                    <label style={S.label}>Options (the same for all)</label>
                    <input type="text" value={bulkOptions} placeholder="Yes, No, N/A" onChange={(e) => setBulkOptions(e.target.value)} style={S.input} />
                  </>
                )}
                <label style={S.label}>Filled by</label>
                <StyledSelect
                  value={bulkOwner}
                  onChange={(v) => { setBulkOwner(v); setTypeNote('') }}
                  options={[]}
                  extraOptions={[{ value: '', label: 'Keep their own' }, ...ownerOptionsFor(approvalRoles)]}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />
                <button type="button" style={{ ...S.smallGhostBtn, marginTop: 8, width: '100%' }} onClick={applyTypeToSelected} disabled={!bulkType && !bulkOwner}>
                  Apply to all {selectedIds.length}
                </button>
                {typeNote && <div style={{ fontSize: 12, color: '#1a7f37', marginTop: 8 }}>{typeNote}</div>}
              </div>
            )}

            {selectedIds.length > 1 && (
              <div style={S.panel}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Rename the selected names</div>
                {sharedStart ? (
                  <>
                    <label style={S.label}>They all start with</label>
                    <div style={{ fontSize: 12, color: '#33333f', background: '#f4f4f8', borderRadius: 6, padding: '6px 8px', wordBreak: 'break-word' }}>{sharedStart}</div>
                    <button type="button" style={{ ...S.smallGhostBtn, marginTop: 6, width: '100%' }} onClick={() => removeShared(sharedStart, false)}>
                      Remove it from all {selectedIds.length}
                    </button>
                    <button type="button" style={{ ...S.smallGhostBtn, marginTop: 6, width: '100%' }} onClick={selectSameStart}>
                      Select every field that starts like this
                    </button>
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: '#7a7a8c' }}>These names do not start with the same words.</div>
                )}
                {sharedEnd && (
                  <>
                    <label style={S.label}>They all end with</label>
                    <div style={{ fontSize: 12, color: '#33333f', background: '#f4f4f8', borderRadius: 6, padding: '6px 8px', wordBreak: 'break-word' }}>{sharedEnd}</div>
                    <button type="button" style={{ ...S.smallGhostBtn, marginTop: 6, width: '100%' }} onClick={() => removeShared(sharedEnd, true)}>
                      Remove it from all {selectedIds.length}
                    </button>
                  </>
                )}
                <label style={S.label}>Or find and replace in these names</label>
                <input style={S.input} value={bulkFind} onChange={(e) => setBulkFind(e.target.value)} placeholder="Find (leave replace empty to delete it)" />
                <input style={{ ...S.input, marginTop: 6 }} value={bulkReplace} onChange={(e) => setBulkReplace(e.target.value)} placeholder="Replace with" />
                <button type="button" style={{ ...S.smallGhostBtn, marginTop: 6, width: '100%' }} onClick={replaceInSelected} disabled={!bulkFind}>
                  Replace in all {selectedIds.length}
                </button>
                {bulkNote && <div style={{ fontSize: 12, color: '#1a7f37', marginTop: 8 }}>{bulkNote}</div>}
              </div>
            )}

            {selected && selectedCoords && (
              <div style={S.panel}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>{selected.label}</div>
                <label style={S.label}>Type</label>
                <StyledSelect
                  value={selected.type}
                  onChange={(v) => setLocalFields(prev => prev.map(f => {
                    if (f.id !== selected.id) return f
                    // Choosing Signature centres it, unless an alignment was already set.
                    const centre = v === 'signature' && f.pdfCoords && !f.pdfCoords.align
                    return { ...f, type: v, ...(centre ? { pdfCoords: { ...f.pdfCoords, align: 'center' } } : null) }
                  }))}
                  options={[]}
                  extraOptions={FIELD_TYPES}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />
                {hasOptions(selected.type) && (
                  <>
                    <label style={S.label}>Options</label>
                    <input
                      type="text"
                      value={selected.options || ''}
                      placeholder="Hardware, Software, Network"
                      onChange={(e) => {
                        const v = e.target.value
                        setLocalFields(prev => prev.map(f => (f.id === selected.id ? { ...f, options: v } : f)))
                      }}
                      style={S.input}
                    />
                  </>
                )}
                <div style={{ margin: '10px 0 4px' }}>
                  <FieldExtraSettings compact field={selected} onPatch={patch => setLocalFields(prev => prev.map(f => (f.id === selected.id ? { ...f, ...patch } : f)))} />
                </div>
                <label style={S.label}>Filled by</label>
                <StyledSelect
                  value={selected.owner}
                  onChange={(v) => setLocalFields(prev => prev.map(f => (f.id === selected.id ? { ...f, owner: v } : f)))}
                  options={[]}
                  extraOptions={ownerOptionsFor(approvalRoles)}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />
                <label style={S.label}>Font size</label>
                <input
                  type="number" min="5" max="24" step="0.5"
                  value={selectedCoords.fontSize ?? ''}
                  placeholder="Auto"
                  onChange={(e) => {
                    const v = e.target.value
                    patchCoords(selected.id, { fontSize: v === '' ? undefined : Number(v) })
                  }}
                  style={S.input}
                />
                <label style={S.label}>Alignment</label>
                <StyledSelect
                  value={selectedCoords.align}
                  onChange={(v) => patchCoords(selected.id, { align: v })}
                  options={[]}
                  extraOptions={[
                    { value: 'left', label: 'Left' },
                    { value: 'center', label: 'Center' },
                    { value: 'right', label: 'Right' },
                  ]}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />
                <label style={S.label}>Text position (up / down)</label>
                <StyledSelect
                  value={selectedCoords.valign || 'top'}
                  onChange={(v) => patchCoords(selected.id, { valign: v })}
                  options={[]}
                  extraOptions={[
                    { value: 'top', label: 'Top of the box' },
                    { value: 'middle', label: 'Middle of the box' },
                    { value: 'bottom', label: 'Bottom of the box' },
                  ]}
                  style={{ ...S.input, maxWidth: '100%', boxSizing: 'border-box' }}
                />

                <label style={S.label}>Box size &amp; position (pt)</label>
                <div style={S.geomGrid}>
                  <div>
                    <span style={S.geomTag}>Width</span>
                    <NumInput
                      value={round2(selectedCoords.width)}
                      min={1} step={1}
                      onCommit={(n) => setGeometry(selected, selectedCoords, { width: round2(Math.max(1, n)) })}
                    />
                  </div>
                  <div>
                    <span style={S.geomTag}>Height</span>
                    <NumInput
                      value={round2(selectedCoords.height)}
                      min={1} step={1}
                      onCommit={(n) => setGeometry(selected, selectedCoords, heightPatch(selectedCoords, Math.max(1, n)))}
                    />
                  </div>
                  <div>
                    <span style={S.geomTag}>X</span>
                    <NumInput
                      value={round2(selectedCoords.x)}
                      step={1}
                      onCommit={(n) => setGeometry(selected, selectedCoords, { x: round2(n) })}
                    />
                  </div>
                  <div>
                    <span style={S.geomTag}>Y (from bottom)</span>
                    <NumInput
                      value={round2(selectedCoords.y)}
                      step={1}
                      onCommit={(n) => setGeometry(selected, selectedCoords, { y: round2(n) })}
                    />
                  </div>
                </div>

                {placed.length > 1 && (
                  <div style={S.applyBox}>
                    <div style={{ marginBottom: 6 }}>Apply this box to all {placed.length} placed fields:</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" onClick={() => applySizeToAllPlaced(false)} style={S.smallGhostBtn}>
                        Height only
                      </button>
                      <button type="button" onClick={() => applySizeToAllPlaced(true)} style={S.smallGhostBtn}>
                        Height + width
                      </button>
                    </div>
                  </div>
                )}
                {(() => {
                  const info = seriesInfoFor(selected)
                  if (!info || !info.missing.length) return null
                  const ready = info.placedSibs.length >= 2
                  return (
                    <div style={S.seriesBox}>
                      {ready ? (
                        <button type="button" onClick={() => fillSeries(selected)} style={S.seriesBtn}>
                          ⇊ Fill remaining {info.missing.length} row(s)
                        </button>
                      ) : (
                        <span>
                          Place this column in <strong>two</strong> rows, then a button appears
                          here to fill the other {info.missing.length} automatically.
                        </span>
                      )}
                    </div>
                  )
                })()}

                <button type="button" onClick={() => clearPosition(selected.id)} style={S.removeBtn}>
                  <Trash2 size={13} /> Remove position
                </button>
                {/* Deleting was limited to fields added here, so an entry the
                    importer invented could only be dropped back on the template
                    form — with no page to check it against. Any field can go
                    from here now; nothing is written until the editor is saved. */}
                <button type="button" onClick={() => deleteField(selected.id)} style={S.removeBtn}>
                  <Trash2 size={13} /> Delete field
                </button>
              </div>
            )}

            <div style={S.sectionTitle}>Fields</div>
            <div style={{ ...S.muted, marginBottom: 10 }}>
              Drag a field up or down to change the order it is filled in on the form.
            </div>

            <div style={S.sectionTitle}>Unplaced ({unplaced.length})</div>
            {unplaced.length === 0 && <div style={S.muted}>All fields are placed.</div>}
            {unplaced.map(f => {
              const drag = dragHandlers(f)
              return (
              <div
                key={f.id}
                {...drag}
                title="Drag to change where this field comes on the form"
                style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'grab', ...drag.style }}
              >
                <button
                  type="button"
                  onClick={() => { setSelectedId(f.id); setPlacingId(f.id) }}
                  style={{ ...S.fieldRow, minWidth: 0, ...(placingId === f.id ? S.fieldRowActive : null) }}
                >
                  <Move size={13} /> <span style={S.ellipsis}>{f.label}</span>
                </button>
                <button
                  type="button"
                  title="Delete field"
                  onClick={() => deleteField(f.id)}
                  style={S.rowDeleteBtn}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              )
            })}

            <div style={S.sectionTitle}>Placed ({placed.length})</div>
            {placed.map(f => {
              const c = normalizePdfCoords(f.pdfCoords)
              const drag = dragHandlers(f)
              return (
                <div
                  key={f.id}
                  {...drag}
                  title="Drag to change where this field comes on the form"
                  style={{ cursor: 'grab', ...drag.style }}
                >
                  <button
                    type="button"
                    onClick={() => { setPageIndex(c.page); setSelectedId(f.id) }}
                    style={{ ...S.fieldRow, ...(selectedId === f.id ? S.fieldRowActive : null) }}
                  >
                    <span style={S.pageTag}>p{c.page + 1}</span>
                    <span style={S.ellipsis}>{f.label}</span>
                  </button>
                </div>
              )
            })}
          </div>

          {/* ── Page canvas + overlay boxes ───────────────────────────────── */}
          <div style={S.canvasPane}>
            <div style={S.pager}>
              <button
                type="button" style={S.pagerBtn}
                disabled={pageIndex === 0}
                onClick={() => { setPageIndex(p => Math.max(0, p - 1)); setSelectedId(null) }}
              ><ChevronLeft size={16} /></button>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                Page {pageIndex + 1} of {numPages || '—'}
              </span>
              <button
                type="button" style={S.pagerBtn}
                disabled={pageIndex >= numPages - 1}
                onClick={() => { setPageIndex(p => Math.min(numPages - 1, p + 1)); setSelectedId(null) }}
              ><ChevronRight size={16} /></button>
            </div>

            <div style={S.canvasScroll} ref={canvasScrollRef}>
              {/* The page is centred by this inner block, not by the scroller.
                  Centring the scroller's own content pushes half the overflow
                  past its start edge, where scrolling cannot reach it — which is
                  what cut the left of a wide form off. */}
              <div style={S.canvasCenter}>
              <div
                ref={surfaceRef}
                onClick={handleSurfaceClick}
                onPointerDown={startMarquee}
                style={{ ...S.surface, cursor: (placingId || placingOption) ? 'crosshair' : 'default', touchAction: 'none', userSelect: 'none' }}
              >
                <canvas ref={canvasRef} style={{ display: 'block' }} />

                {marquee && (
                  <div style={{
                    position: 'absolute', zIndex: 6, pointerEvents: 'none',
                    left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1),
                    width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0),
                    border: '1px dashed #1a73e8', background: 'rgba(26,115,232,0.10)',
                  }} />
                )}

                {/* Where each selected option's tick will land. Marks with no box
                    of their own are shown too — dashed, since their spot is
                    derived from the printed word rather than from a box the form
                    draws — because showing nothing reads as "detection failed"
                    when in fact the tick is placed correctly. */}
                {view && selected && hasOptions(selected.type) && marksOf(selected).map((m, i) => {
                  const box = pdfToScreen(optionMarkBox(m), view.viewport)
                  if (!box) return null
                  return (
                    <div
                      key={`${m.label}-${i}`}
                      title={m.box ? m.label : `${m.label} (no tick box on the form — placed beside the word)`}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        position: 'absolute',
                        left: box.left, top: box.top, width: box.width, height: box.height,
                        border: m.box ? '2px solid #1a7f37' : '2px dashed #1a7f37',
                        background: 'rgba(26,127,55,0.18)',
                        borderRadius: 3,
                        zIndex: 4,
                      }}
                    />
                  )
                })}

                {view && onThisPage.map(f => {
                  const box = pdfToScreen(f.pdfCoords, view.viewport)
                  if (!box) return null
                  const isSel = selectedIds.includes(f.id) || selectedId === f.id
                  return (
                    <div
                      key={f.id}
                      onPointerDown={(e) => startDrag(e, f, 'move')}
                      onClick={(e) => e.stopPropagation()}
                      title={f.label}
                      style={{
                        ...S.box,
                        left: box.left, top: box.top, width: box.width, height: box.height,
                        borderColor: isSel ? '#d7263d' : '#1a73e8',
                        background: isSel ? 'rgba(215,38,61,0.12)' : 'rgba(26,115,232,0.10)',
                        zIndex: isSel ? 3 : 2,
                      }}
                    >
                      {f.type === 'ruled' && Array.isArray(f.pdfCoords?.rowEdges) && f.pdfCoords.rowEdges.slice(1, -1).map(edge => (
                        <span key={edge} style={{ position: 'absolute', left: 0, right: 0, top: (f.pdfCoords.rowEdges[0] - edge) * view.viewport.scale, borderTop: '1px dashed rgba(215,38,61,0.55)', pointerEvents: 'none' }} />
                      ))}
                      <span style={S.boxLabel}>{f.label}</span>
                      <span
                        onPointerDown={(e) => startDrag(e, f, 'resize')}
                        style={{ ...S.handle, background: isSel ? '#d7263d' : '#1a73e8' }}
                      />
                    </div>
                  )
                })}
              </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const S = {
  backdrop: {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 20,
  },
  modal: {
    // Wide enough for a landscape form at full render scale: 1180 left one
    // squeezed into a pane narrower than the page, and the fit-to-pane scale
    // would then shrink it to about two thirds the size of a portrait one.
    background: '#fff', borderRadius: 18, width: '100%', maxWidth: 1600,
    height: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  },
  header: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '16px 22px', borderBottom: '1px solid #ececf0', flexShrink: 0,
  },
  iconBtn: { background: 'none', border: 'none', cursor: 'pointer', color: '#7a7a8c', display: 'flex' },
  error: { background: '#fdecea', color: '#b42318', padding: '10px 22px', fontSize: 14 },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  sidebar: {
    width: 260, flexShrink: 0, borderRight: '1px solid #ececf0',
    overflowY: 'auto', padding: 14, background: '#fafafb',
  },
  sectionTitle: {
    fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em',
    color: '#8a8a95', margin: '16px 0 8px',
  },
  fieldRow: {
    display: 'flex', alignItems: 'center', gap: 7, width: '100%', textAlign: 'left',
    padding: '7px 9px', marginBottom: 4, borderRadius: 8, cursor: 'pointer',
    border: '1px solid #e4e4ea', background: '#fff', fontSize: 12.5, color: '#33333f',
  },
  fieldRowActive: { borderColor: '#d7263d', background: '#fdecee', color: '#b42318', fontWeight: 600 },
  ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  pageTag: {
    fontSize: 10, fontWeight: 700, background: '#eef2f8', color: '#4a6da7',
    borderRadius: 5, padding: '1px 5px', flexShrink: 0,
  },
  muted: { fontSize: 12, color: '#9a9aa6', padding: '2px 4px' },
  hint: {
    background: '#fff6e5', border: '1px solid #f2d9a0', color: '#8a6100',
    borderRadius: 8, padding: '9px 11px', fontSize: 12.5, marginBottom: 12,
  },
  linkBtn: {
    background: 'none', border: 'none', color: '#8a6100', textDecoration: 'underline',
    cursor: 'pointer', padding: 0, marginLeft: 6, fontSize: 12.5,
  },
  panel: { background: '#fff', border: '1px solid #e4e4ea', borderRadius: 10, padding: 12, marginBottom: 12 },
  label: { display: 'block', fontSize: 11, fontWeight: 700, color: '#7a7a8c', margin: '8px 0 4px' },
  input: {
    width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid #d8d8e0',
    fontSize: 13, boxSizing: 'border-box',
  },
  seriesBox: {
    marginTop: 12, padding: '9px 10px', borderRadius: 8, fontSize: 11.5,
    background: '#eef4ff', border: '1px solid #c5d8f5', color: '#2c4f86', lineHeight: 1.45,
  },
  seriesBtn: {
    width: '100%', padding: '7px 10px', borderRadius: 7, cursor: 'pointer',
    border: '1px solid #1a73e8', background: '#1a73e8', color: '#fff',
    fontSize: 12, fontWeight: 700,
  },
  removeBtn: {
    display: 'flex', alignItems: 'center', gap: 5, marginTop: 12, padding: '6px 10px',
    borderRadius: 7, border: '1px solid #f5c2c0', background: '#fff', color: '#b42318',
    cursor: 'pointer', fontSize: 12, fontWeight: 600,
  },
  addBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
    width: '100%', padding: '8px 10px', marginBottom: 12, borderRadius: 8,
    border: '1px dashed #b8c6dd', background: '#fff', color: '#2c4f86',
    cursor: 'pointer', fontSize: 12.5, fontWeight: 700,
  },
  smallGhostBtn: {
    padding: '7px 10px', borderRadius: 7, border: '1px solid #d8d8e0',
    background: '#fff', color: '#4a4a58', cursor: 'pointer', fontSize: 12, fontWeight: 600,
  },
  rowDeleteBtn: {
    display: 'flex', alignItems: 'center', flexShrink: 0, marginBottom: 4,
    padding: '6px 7px', borderRadius: 7, border: '1px solid #f5c2c0',
    background: '#fff', color: '#b42318', cursor: 'pointer',
  },
  geomGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 },
  geomTag: { display: 'block', fontSize: 10, color: '#9a9aa6', marginBottom: 2 },
  applyBox: {
    marginTop: 12, padding: '9px 10px', borderRadius: 8, fontSize: 11.5,
    background: '#f5f6f9', border: '1px solid #e0e2e8', color: '#4a4a58', lineHeight: 1.45,
  },
  canvasPane: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, background: '#eceef2' },
  pager: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14,
    padding: '9px 0', borderBottom: '1px solid #e0e2e8', background: '#fff', flexShrink: 0,
  },
  pagerBtn: {
    display: 'flex', alignItems: 'center', border: '1px solid #d8d8e0', background: '#fff',
    borderRadius: 7, padding: '4px 7px', cursor: 'pointer',
  },
  canvasScroll: { flex: 1, overflow: 'auto', padding: 20 },
  // fit-content keeps this block at least as wide as the page, so the page is
  // centred when it fits and fully scrollable when it does not.
  canvasCenter: { minWidth: 'fit-content', display: 'flex', justifyContent: 'center' },
  surface: {
    position: 'relative', alignSelf: 'flex-start',
    boxShadow: '0 3px 16px rgba(0,0,0,0.18)', background: '#fff',
  },
  box: {
    position: 'absolute', border: '1.5px solid', borderRadius: 2,
    cursor: 'move', boxSizing: 'border-box', overflow: 'visible',
  },
  boxLabel: {
    position: 'absolute', top: -15, left: -1, fontSize: 9, fontWeight: 700,
    color: '#fff', background: 'rgba(20,20,28,0.78)', padding: '1px 4px',
    borderRadius: 3, whiteSpace: 'nowrap', pointerEvents: 'none',
  },
  handle: {
    position: 'absolute', right: -4, bottom: -4, width: 9, height: 9,
    borderRadius: 2, cursor: 'nwse-resize', border: '1px solid #fff',
  },
}

export default FieldPositionEditor
