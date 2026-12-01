import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { normalizePdfCoords, optionMarkBox, DEFAULT_FONT_SIZE } from '../utils/pdfCoords'
import { signatureText } from '../utils/signature'
import { hasContent, selfStampedBlanks, formatDateTimeValue, formatTimeValue } from '../utils/fieldHelpers'
import { base64ToBytes } from '../utils/base64'
import { formatDate } from '../../utils/dateFormat'
import { pageCountOf, valuesForPage } from '../utils/formPages'

// ─────────────────────────────────────────────────────────────────────────────
// Overlay renderer.
//
// The contract for this module is: Original PDF + field values = completed PDF.
// It loads the uploaded template's own bytes and only ADDS drawing operations
// to the existing pages. It never rebuilds a layout, never rasterises a page,
// never adds or removes pages, and never touches page size. Everything the
// original PDF contains — tables, borders, logos, fonts, colours, headers,
// footers — survives byte-for-byte because it is simply never rewritten.
// ─────────────────────────────────────────────────────────────────────────────

const TEXT_COLOR = rgb(0, 0, 0)
// Grey, so the notice reads as a footer rather than as part of the form.
const NOTICE_COLOR = rgb(0.35, 0.35, 0.4)
const MIN_FONT_SIZE = 5
const PAD_X = 2

/**
 * pdf-lib's standard fonts encode WinAnsi only, and `drawText` THROWS on any
 * character outside it. That is not a cosmetic problem: a single stray glyph
 * would abort the whole download. (This is exactly what the old '✓' prefix on
 * checkbox groups did — it threw, and the caller quietly fell back to a
 * rasterised HTML recreation, which is the behaviour this work removes.)
 *
 * So every string is folded to WinAnsi-safe text before it reaches drawText.
 */
const sanitize = (str) => {
  if (str == null) return ''
  return String(str)
    .replace(/[‘’‚‹›]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/[•·]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')   // nbsp / thin spaces
    .replace(/[✓✔☑]/g, 'X')   // ticks → plain X if they reach text
    .replace(/\t/g, '    ')
    // Anything still outside Latin-1 gets dropped rather than exploding.
    .replace(/[^\x20-\x7E\xA0-\xFF\r\n]/g, '')
}

/** Maps a field value to the string that should appear on the PDF. */
const displayValue = (field, value) => {
  // Who signed on the first line, when on the second — the electronic
  // equivalent of a signature over a dated line.
  if (field.type === 'signature') return signatureText(value)
  if (field.type === 'checkbox') return value ? 'Yes' : ''
  if (field.type === 'checkbox-group') {
    if (!Array.isArray(value) || !value.length) return ''
    return value.join(', ')
  }
  if (field.type === 'datetime') return formatDateTimeValue(value)
  if (field.type === 'time') return formatTimeValue(value)
  if (field.type === 'date') {
    if (!value) return ''
    try {
      return formatDate(value) || String(value)
    } catch { return String(value) }
  }
  return value != null && value !== '' ? String(value) : ''
}

/** Greedy word wrap; falls back to hard character breaks for unbroken runs. */
const wrapLines = (text, font, size, maxWidth) => {
  const lines = []
  for (const paragraph of text.split(/\r?\n/)) {
    if (!paragraph.trim()) { lines.push(''); continue }
    let line = ''
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) { line = candidate; continue }
      if (line) lines.push(line)
      // A single word wider than the box gets split across lines.
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = ''
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth && chunk) { lines.push(chunk); chunk = ch }
          else chunk += ch
        }
        line = chunk
      } else {
        line = word
      }
    }
    lines.push(line)
  }
  return lines
}

const truncateToWidth = (text, font, size, maxWidth) => {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text
  let out = text
  while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > maxWidth) out = out.slice(0, -1)
  return `${out}...`
}

const alignedX = (boxX, boxWidth, textWidth, align) => {
  if (align === 'center') return boxX + (boxWidth - textWidth) / 2
  if (align === 'right') return boxX + boxWidth - textWidth - PAD_X
  return boxX + PAD_X
}

/**
 * Draws a tick as two vector strokes rather than a glyph.
 *
 * A drawn line has no character encoding, so unlike a '✓' it cannot fail on a
 * font that lacks the glyph — which makes checkbox rendering structurally
 * incapable of breaking the download.
 */
const drawCheckMark = (page, box) => {
  const size = Math.min(box.width, box.height)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const s = size * 0.34
  const thickness = Math.max(0.9, size * 0.09)
  const opts = { thickness, color: TEXT_COLOR }
  page.drawLine({ start: { x: cx - s, y: cy + s * 0.1 }, end: { x: cx - s * 0.25, y: cy - s * 0.75 }, ...opts })
  page.drawLine({ start: { x: cx - s * 0.25, y: cy - s * 0.75 }, end: { x: cx + s, y: cy + s * 0.8 }, ...opts })
}

// Text is never cut off: it keeps its normal size when it fits, and otherwise shrinks (never below
// SMALLEST) until all of it fits its box, wrapping onto as many lines as the box is tall enough for.
const SMALLEST_FONT_SIZE = 3.5
const LINE = 1.15

/**
 * Chooses the size and the lines for `text` so that all of it fits a box of the given width and height:
 * the largest size that holds it (not under COMFORT if a comfortable one does), wrapping onto more lines
 * when the box is tall enough. `startSize` is the size the field would normally use (the admin's pinned
 * size, or the default) and is never exceeded. A word is kept whole while a size exists that holds it.
 * Only text far longer than any real value is cut off, at the smallest size, with the last line shortened.
 */
const layoutText = (text, font, startSize, maxWidth, boxHeight) => {
  const wordFits = (s) => text.split(/\s+/).every(w => font.widthOfTextAtSize(w, s) <= maxWidth)
  const sizes = []
  for (let s = startSize; s >= SMALLEST_FONT_SIZE - 1e-9; s -= 0.5) sizes.push(s)
  if (!sizes.length) sizes.push(startSize)

  for (const s of sizes) {
    if (!wordFits(s)) continue
    const lines = wrapLines(text, font, s, maxWidth)
    if (lines.length * s * LINE <= boxHeight + 0.01) return { size: s, lines }
  }

  // Last resort: the smallest size, as many lines as the box holds.
  const size = sizes[sizes.length - 1]
  let lines = wrapLines(text, font, size, maxWidth)
  const maxLines = Math.max(1, Math.floor(boxHeight / (size * LINE)))
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines)
    // Said outright rather than dropped quietly: the last line ends in "...".
    lines[maxLines - 1] = truncateToWidth(`${lines[maxLines - 1]} ...`, font, size, maxWidth)
  }
  return { size, lines }
}

/**
 * A Ruled Lines field: one line of text per printed row, the first line on the first row, the rest
 * down the following rows. The row lines were read from the form, so each line sits between two of
 * them; a text longer than the rows shrinks (and only at the very smallest size is it cut off).
 */
const drawRuledValue = (page, coords, text, font) => {
  const edges = coords.rowEdges
  const rows = edges.length - 1
  const maxWidth = Math.max(4, coords.width - PAD_X * 2)
  const rowHeight = (i) => edges[i] - edges[i + 1]
  const tightest = Math.min(...Array.from({ length: rows }, (_, i) => rowHeight(i)))
  const startSize = Math.min(coords.fontSize || DEFAULT_FONT_SIZE, Math.max(SMALLEST_FONT_SIZE, tightest - 3))
  let size = startSize
  let lines = wrapLines(text, font, size, maxWidth)
  while (lines.length > rows && size > SMALLEST_FONT_SIZE) {
    size = Math.max(SMALLEST_FONT_SIZE, size - 0.5)
    lines = wrapLines(text, font, size, maxWidth)
  }
  if (lines.length > rows) {
    lines = lines.slice(0, rows)
    lines[rows - 1] = truncateToWidth(`${lines[rows - 1]} ...`, font, size, maxWidth)
  }
  lines.forEach((line, i) => {
    if (!line) return
    const bottom = edges[i + 1]
    page.drawText(line, {
      x: alignedX(coords.x, coords.width, font.widthOfTextAtSize(line, size), coords.align),
      // Centred between the two row lines.
      y: bottom + (rowHeight(i) - size * 0.7) / 2,
      size, font, color: TEXT_COLOR,
    })
  })
}

/** Draws one field's value inside its box. */
const drawFieldValue = (page, coords, text, font) => {
  if (coords.rowEdges) { drawRuledValue(page, coords, text, font); return }
  const { x, y, width, height, align, legacyAnchor } = coords
  // A very narrow cell (one day of a monthly sheet) has no room for side padding.
  const maxWidth = Math.max(4, width - (width < 20 ? 1 : PAD_X * 2))

  // Legacy anchor points carry no measured height, so they stay on one line: wrapping downward into
  // space we never measured would print over the form's own artwork. The text shrinks to fit the
  // width instead, and is only cut off when it is longer than even the smallest size can hold.
  if (legacyAnchor) {
    let size = coords.fontSize || DEFAULT_FONT_SIZE
    while (size > SMALLEST_FONT_SIZE && font.widthOfTextAtSize(text, size) > maxWidth) size -= 0.5
    const display = truncateToWidth(text, font, size, maxWidth)
    page.drawText(display, { x: x + PAD_X, y: y + 2, size, font, color: TEXT_COLOR })
    return
  }

  // Boxed field: the size and lines that show all of it.
  const startSize = coords.fontSize || Math.min(DEFAULT_FONT_SIZE, Math.max(MIN_FONT_SIZE, height - 4))
  const { size, lines } = layoutText(text, font, startSize, maxWidth, height)
  const lineHeight = size * LINE

  // Vertical position: from the top of the box downward (the default); "Middle" puts the lines as one block
  // in the middle of the box (a capital letter is about 0.7 of the size tall, so its middle is 0.35 above
  // the baseline); "Bottom" sits the last line on the bottom of the box.
  const blockH = lines.length * lineHeight
  const blockTop = coords.valign === 'middle' ? y + (height + blockH) / 2
    : coords.valign === 'bottom' ? y + blockH + 1.5
    : y + height
  let baseline = coords.valign === 'middle' ? blockTop - lineHeight / 2 - size * 0.35
    : coords.valign === 'bottom' ? y + 1.5 + (lines.length - 1) * lineHeight
    : y + height - size
  for (const line of lines) {
    if (line) {
      const textWidth = font.widthOfTextAtSize(line, size)
      page.drawText(line, {
        x: alignedX(x, width, textWidth, align),
        y: baseline,
        size,
        font,
        color: TEXT_COLOR,
      })
    }
    baseline -= lineHeight
  }
}

// Every completed form carries this: the record is the electronic one, and a
// printout of it is not waiting on anybody's pen.
const CONTROLLED_DOCUMENT_NOTICE =
  'This is an electronically controlled document; therefore, it does not require a signature.'
const NOTICE_FONT_SIZE = 9
const NOTICE_MARGIN_BOTTOM = 14

/**
 * Prints the controlled-document notice along the foot of every page.
 *
 * Italic, in its own font: it is a statement ABOUT the document rather than
 * part of what the form says, and setting it apart is what keeps it from
 * reading as another filled-in value.
 */
const drawControlledDocumentNotice = (pages, font) => {
  const text = sanitize(CONTROLLED_DOCUMENT_NOTICE)
  for (const page of pages) {
    const { width } = page.getSize()
    const textWidth = font.widthOfTextAtSize(text, NOTICE_FONT_SIZE)
    page.drawText(text, {
      x: Math.max(4, (width - textWidth) / 2),
      y: NOTICE_MARGIN_BOTTOM,
      size: NOTICE_FONT_SIZE,
      font,
      color: NOTICE_COLOR,
    })
  }
}

/**
 * Marks every field left empty with a dash.
 *
 * The form keeps all its rows and blanks, as printed, and each one nobody filled in
 * gets a dash, so it reads as "nothing here" rather than as something forgotten —
 * in a register table or anywhere else on the page. A table's tick column gets a
 * dash in each of its tick cells. Left alone: a single checkbox (unticked is its
 * answer), a choice ticked beside its printed words outside a table (a dash there
 * would sit on the words), a field the PDF's own form fills, and the entries a column heading is
 * written in (a "Location" heading left empty stays an empty heading, not a dash).
 */
const markEmptyFields = (pages, fields, allValues, font) => {
  for (const f of fields || []) {
    if (f.type === 'checkbox' || f.acroName || f.noDash || /^f_reg_head_/.test(String(f.id))) continue
    const value = allValues[f.id]
    if (f.type === 'signature' ? signatureText(value) : hasContent(value)) continue
    const c = normalizePdfCoords(f.pdfCoords)
    const page = pages[Number.isFinite(f.pdfCoords?.page) ? f.pdfCoords.page : (c?.page ?? 0)]
    if (!page) continue
    const dash = (b, left) => {
      if (![b.x, b.y, b.width, b.height].every(Number.isFinite)) return
      const size = Math.min(DEFAULT_FONT_SIZE, Math.max(6, b.height - 2))
      const w = font.widthOfTextAtSize('-', size)
      // A box that is only an old anchor point runs to the page edge, so its dash
      // goes where the value would start, not halfway across the page.
      const x = left ? b.x + PAD_X : b.x + (b.width - w) / 2
      page.drawText('-', { x, y: b.y + (b.height - size) / 2 + size * 0.2, size, font, color: TEXT_COLOR })
    }
    const marks = Array.isArray(f.pdfCoords?.optionMarks) ? f.pdfCoords.optionMarks : null
    if (marks?.length) {
      if (f.pdfCoords.rowBox) marks.map(optionMarkBox).filter(Boolean).forEach(b => dash(b))
      continue
    }
    if (c) dash(c, c.legacyAnchor)
  }
}

/**
 * Overlays submitted values onto the original uploaded PDF.
 *
 * Returns { bytes, skipped } — `skipped` lists fields that hold a value but
 * have no position on the PDF yet. Those are deliberately NOT drawn: printing
 * them in a corner would deface the template. The caller surfaces them so an
 * admin can place them in the field position editor.
 */
async function fillOnePage(base64, fields, formValues, approverValues, employees = []) {
  const doc = await PDFDocument.load(base64ToBytes(base64))
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const acroFont = font
  const italicFont = await doc.embedFont(StandardFonts.HelveticaOblique)
  const pages = doc.getPages()

  const resolveEmployeeName = (id) => {
    const emp = employees.find(e => String(e.id) === String(id))
    return emp ? (emp.full_name || emp.name) : (id || '')
  }

  const allValues = { ...formValues, ...approverValues }
  for (const id of selfStampedBlanks(fields, allValues)) delete allValues[id]
  const skipped = []
  markEmptyFields(pages, fields, allValues, font)

  // If the template PDF is itself a fillable form, values go into its own
  // fields and the form is then flattened. That uses the appearance the form's
  // author defined — exact box, font and alignment — instead of us painting
  // over it, and flattening leaves a fixed record rather than a document whose
  // values can still be edited after approval.
  const form = (() => { try { return doc.getForm() } catch { return null } })()
  let usedAcroFields = 0

  // An admin-pinned size wins; otherwise fall back to the shared default.
  const coordFontSize = (field) => {
    const n = Number(field?.pdfCoords?.fontSize)
    return Number.isFinite(n) && n > 0 ? n : null
  }

  const setAcroValue = (field, rawVal) => {
    if (!form || !field.acroName) return false
    try {
      if (field.type === 'checkbox') {
        const box = form.getCheckBox(field.acroName)
        rawVal ? box.check() : box.uncheck()
        return true
      }
      if (field.type === 'checkbox-group' || field.type === 'dropdown' || field.type === 'radio') {
        const selected = Array.isArray(rawVal) ? rawVal : (rawVal ? [rawVal] : [])
        if (!selected.length) return true
        try {
          form.getRadioGroup(field.acroName).select(String(selected[0]))
          return true
        } catch {
          try {
            form.getDropdown(field.acroName).select(String(selected[0]))
            return true
          } catch {
            return false
          }
        }
      }
      const text = sanitize(displayValue(field, rawVal))
      const tf = form.getTextField(field.acroName)
      // Text fields default to auto-sizing, which on a multi-line box can pick
      // an enormous size and clip the value. Pin it to the same size the
      // overlay uses so filled forms read consistently either way.
      // A long value shrinks, and goes on to more lines when the field is tall enough, so none of it is clipped.
      try {
        const rect = tf.acroField.getWidgets()[0]?.getRectangle()
        const start = coordFontSize(field) || DEFAULT_FONT_SIZE
        if (rect && text) {
          const fit = layoutText(text, acroFont, start, Math.max(4, rect.width - 4), rect.height)
          if (fit.lines.length > 1) tf.enableMultiline()
          tf.setFontSize(fit.size)
        } else {
          tf.setFontSize(start)
        }
      } catch { try { tf.setFontSize(coordFontSize(field) || DEFAULT_FONT_SIZE) } catch { /* keep the PDF's own size */ } }
      tf.setText(text)
      return true
    } catch {
      return false   // fall through to drawing
    }
  }

  for (const field of fields || []) {
    let rawVal = allValues[field.id]
    if (field.type === 'employee') rawVal = resolveEmployeeName(rawVal)
    else if (field.type === 'employee-multi') rawVal = (Array.isArray(rawVal) ? rawVal : []).map(resolveEmployeeName).join(', ')

    // The PDF's own field, when it has one, is always the better target.
    if (setAcroValue(field, rawVal)) { usedAcroFields++; continue }

    const coords = normalizePdfCoords(field.pdfCoords)
    // A signature reads best centred on its line, so that is the default unless
    // an admin chose an alignment for this field.
    if (coords && field.type === 'signature' && !field.pdfCoords?.align) coords.align = 'center'
    // Only a Ruled Lines field writes along the form's rows.
    if (coords && field.type !== 'ruled') coords.rowEdges = null

    // Choice fields whose printed options have been located get a tick next to
    // each selected option — the form already prints the option text, so
    // writing it again would just overlap it. These marks carry their own
    // positions, so they work even for a field with no value box of its own.
    const optionMarks = Array.isArray(field.pdfCoords?.optionMarks) ? field.pdfCoords.optionMarks : null
    if (optionMarks?.length && (field.type === 'checkbox-group' || field.type === 'dropdown' || field.type === 'radio')) {
      const markPage = pages[Number.isFinite(field.pdfCoords?.page) ? field.pdfCoords.page : (coords?.page ?? 0)]
      const selected = Array.isArray(rawVal) ? rawVal : (rawVal ? [rawVal] : [])
      if (!markPage || !selected.length) continue
      const wanted = new Set(selected.map(v => String(v).trim().toLowerCase()))
      for (const mark of optionMarks) {
        if (!wanted.has(String(mark.label).trim().toLowerCase())) continue
        const box = optionMarkBox(mark)
        if (box) drawCheckMark(markPage, box)
      }
      continue
    }

    if (!coords) {
      if (displayValue(field, rawVal)) skipped.push(field.label || field.id)
      continue
    }

    const page = pages[coords.page]
    if (!page) continue

    // A ticked checkbox becomes a drawn mark inside its box, so it lands in
    // the form's own checkbox cell instead of writing the word "Yes" over it.
    if (field.type === 'checkbox') {
      if (rawVal) drawCheckMark(page, coords)
      continue
    }

    const text = sanitize(displayValue(field, rawVal))
    if (!text) continue

    drawFieldValue(page, coords, text, font)
  }

  drawControlledDocumentNotice(pages, italicFont)

  // Bake filled fields into the page so the download is a fixed record, not an
  // editable form. If flattening isn't possible the values still render — the
  // document just stays interactive, which is better than failing the download.
  if (usedAcroFields > 0 && form) {
    try { form.flatten() } catch (err) {
      console.warn('Could not flatten the PDF form; leaving fields interactive:', err?.message)
    }
  }

  return { bytes: await doc.save(), skipped }
}

/**
 * The completed PDF for an entry. An entry with extra pages (see utils/formPages) gets the template's page once
 * for every page it has, each filled from its own values and joined into one document. Approver fields belong to
 * the form as a whole and are written on the first page only.
 */
export async function fillOriginalPdf(base64, fields, formValues, approverValues, employees = []) {
  const count = pageCountOf(formValues)
  if (count <= 1) return fillOnePage(base64, fields, formValues, approverValues, employees)

  const merged = await PDFDocument.create()
  const skipped = []
  for (let page = 1; page <= count; page++) {
    const res = await fillOnePage(
      base64, fields, valuesForPage(formValues, fields, page), page === 1 ? approverValues : {}, employees,
    )
    skipped.push(...res.skipped)
    const part = await PDFDocument.load(res.bytes)
    const copied = await merged.copyPages(part, part.getPageIndices())
    copied.forEach(p => merged.addPage(p))
  }
  return { bytes: await merged.save(), skipped: [...new Set(skipped)] }
}

/** Fills the original PDF and hands it to the browser as a download. */
export async function downloadFilledPdf(base64, fields, formValues, approverValues, employees, filename) {
  const { bytes, skipped } = await fillOriginalPdf(base64, fields, formValues, approverValues, employees)
  const blob = new Blob([bytes], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
  return { skipped }
}
