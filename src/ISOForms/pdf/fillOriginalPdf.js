import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { normalizePdfCoords, optionMarkBox, DEFAULT_FONT_SIZE } from '../utils/pdfCoords'
import { signatureText } from '../utils/signature'
import { hasContent, selfStampedBlanks, formatDateTimeValue, formatTimeValue } from '../utils/fieldHelpers'
import { base64ToBytes } from '../utils/base64'
import { formatDate } from '../../utils/dateFormat'
import { pageCountOf, valuesForPage } from '../utils/formPages'
import { contentBottoms } from '../utils/pageContentBounds'

// ─────────────────────────────────────────────────────────────────────────────
// Overlay renderer.
//
// The contract for this module is: Original PDF + field values = completed PDF.
// It loads the uploaded template's own bytes and only ADDS drawing operations
// to the existing pages. It never rasterises a page and never touches page size.
// The one exception to "never rebuilds a layout" is a Long Text field set to grow
// (see "Boxes that grow" below): its page is redrawn from slices of the original,
// still vector and byte-for-byte the original artwork, with the box made taller
// and what lies under it moved down; text that cannot fit even so carries on to
// an extra page. Everything the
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

// ─────────────────────────────────────────────────────────────────────────────
// Boxes that grow.
//
// A Long Text field set to "grow" (field.grow) keeps its normal text size however long its text is. When the
// text needs more room than the box has, the box is made taller on the PDF and everything below it on the page
// moves down by as much, into the free space at the page's foot. The page is rebuilt from slices of the
// original: the part above the box's bottom edge where it was, the box stretched (a 1pt band just above its
// bottom edge — which holds only the table's upright lines — drawn as tall as the extra room), and the rest of
// the page below, lowered. When even the free space is not enough, the box shows what fits and ends with
// "(continued on the next page)", and the rest of the text goes on an extra page after this one, under the
// form's own header.
//
// Better than that, when the page can hold the whole box once it has grown: the box keeps ALL its text on its own
// page, and what lay under it (the tables further down the form) moves to a new page of its own, under the form's
// own header. That is a "split": the box is never cut, only the content below it changes page.
// ─────────────────────────────────────────────────────────────────────────────

// Kept clear at the foot of every page: the controlled-document notice is printed there.
const GROW_FOOT = 30
const CONTINUED = '(continued on the next page)'
// A split is made this far under the grown box's bottom edge (its border lies just above that).
const SPLIT_BELOW = 4
// A gap this tall between two runs of fields is the space between two sections of the form.
const SECTION_GAP = 14
// What lies under the split starts this far under the repeated header on the new page.
const SPLIT_GAP = 8

/** What each growing field needs, and how much it gets. Null when nothing on the form has to grow. */
async function planGrowth(base64, fields, allValues, font) {
  const wanting = []
  for (const f of fields || []) {
    if (!f.grow || f.type !== 'textarea' || f.acroName) continue
    const c = normalizePdfCoords(f.pdfCoords)
    if (!c || c.legacyAnchor) continue
    const text = sanitize(displayValue(f, allValues[f.id]))
    if (!text) continue
    const size = c.fontSize || DEFAULT_FONT_SIZE
    const lineH = size * LINE
    const lines = wrapLines(text, font, size, Math.max(4, c.width - PAD_X * 2))
    const need = lines.length * lineH + 3
    if (need <= c.height + 0.01) continue
    // The page is cut a little above the box's bottom edge, so every line of the table's border under it (a thin
    // one often sits just over the thick one) goes down with the rest; the band just above the cut holds only the
    // table's upright lines and is what gets stretched.
    const cut = c.y + Math.min(2, c.height * 0.25)
    wanting.push({ f, c, cut, size, lineH, lines, extra: need - c.height, give: 0, shown: lines })
  }
  if (!wanting.length) return null

  const pageIndexes = [...new Set(wanting.map(g => g.c.page))]
  let bottoms = {}
  try { bottoms = await contentBottoms(base64, pageIndexes) } catch { bottoms = {} }

  const plan = { pages: {}, overflow: [] }
  for (const page of pageIndexes) {
    // Top to bottom: the first box on the page gets the free space first.
    const items = wanting.filter(g => g.c.page === page).sort((a, b) => b.c.y - a.c.y)
    // Without a reading of the page, its lowest field (less a little for the table's edge) stands for its foot.
    const placed = (fields || []).map(f => normalizePdfCoords(f.pdfCoords)).filter(c => c && c.page === page)
    const lowest = Number.isFinite(bottoms[page]) ? bottoms[page] : Math.min(...placed.map(c => c.y)) - 8
    const room = Math.max(0, lowest - GROW_FOOT)
    // The page's own header ends a little above its topmost field.
    const headerBottom = Math.max(...placed.map(c => c.y + c.height)) + 12
    // Not enough room for every box: the first one that outgrows it keeps its whole text, and what lies under it goes
    // to a page of its own. (Only when that box, grown, still fits on its page; otherwise the old way, below.)
    let left = room
    let used = 0
    let splitItem = null
    let splitY = 0
    for (const g of items) {
      if (g.extra <= left) { left -= g.extra; used += g.extra; continue }
      // Where the page may be cut: straight under the box, or lower down in a gap between two of the form's
      // sections (a run of fields with a clear gap under it). The lowest cut whose sections still fit on the grown
      // page wins, so as much of the form as possible stays on the first page.
      const cutsUnder = [g.c.y - SPLIT_BELOW]
      let bottom = g.c.y
      for (const c of placed.filter(c => c.y + c.height <= g.c.y + 1).sort((a, b) => (b.y + b.height) - (a.y + a.height))) {
        if (bottom - (c.y + c.height) > SECTION_GAP && bottom - SPLIT_BELOW < cutsUnder[cutsUnder.length - 1]) cutsUnder.push(bottom - SPLIT_BELOW)
        bottom = Math.min(bottom, c.y)
      }
      const fitting = cutsUnder.filter(y => y - used - g.extra >= GROW_FOOT + 10 && (headerBottom - SPLIT_GAP) - y >= GROW_FOOT)
      if (fitting.length) { splitItem = g; splitY = fitting[fitting.length - 1] }
      break
    }
    if (splitItem) {
      const kept = []
      let above = true
      for (const g of items) {
        if (g === splitItem) { g.give = g.extra; above = false; kept.push(g); continue }
        // A box under the split is not grown; it is drawn as an ordinary box on the new page.
        if (above) { g.give = g.extra; kept.push(g) }
      }
      plan.pages[page] = { items: kept, headerBottom, split: { y: splitY, dy: 0 } }
      continue
    }
    // Enough room for all: each box gets what it needs. Not enough: the room is shared in proportion to what
    // each needs, so a second box on the page still shows the start of its text rather than nothing.
    const wanted = items.reduce((sum, g) => sum + g.extra, 0)
    const share = wanted <= room ? 1 : room / wanted
    for (const g of items) {
      g.give = g.extra * share
      const fits = Math.max(1, Math.floor((g.c.height + g.give - 3) / g.lineH + 1e-6))
      if (fits < g.lines.length) {
        const keep = Math.max(0, fits - 1)
        g.shown = [...g.lines.slice(0, keep), CONTINUED]
        plan.overflow.push({ page, label: g.f.label, lines: g.lines.slice(keep), size: g.size, lineH: g.lineH, width: g.c.width })
      }
    }
    plan.pages[page] = { items, headerBottom }
  }
  return plan
}

/**
 * Redraws a page with its growing boxes made taller and what lies below them lowered. With a split, what lies under
 * the split goes to a new page after it (under the form's header). Returns how many pages that added (0 or 1).
 */
async function reflowPage(doc, pageIndex, info) {
  const split = info.split
  const cuts = info.items.filter(g => g.give > 0.01).sort((a, b) => b.cut - a.cut)
  if (!cuts.length) return 0
  const src = doc.getPage(pageIndex)
  const mb = src.getMediaBox()
  const fresh = doc.insertPage(pageIndex, [mb.width, mb.height])
  fresh.setMediaBox(mb.x, mb.y, mb.width, mb.height)
  const piece = async (bottom, top, atY, height) => {
    if (top - bottom <= 0.01) return
    const part = await doc.embedPage(src, { left: mb.x, bottom, right: mb.x + mb.width, top })
    fresh.drawPage(part, { x: mb.x, y: atY, width: mb.width, height: height ?? (top - bottom) })
  }
  let prev = mb.y + mb.height
  let shift = 0
  for (const g of cuts) {
    const cut = g.cut
    await piece(cut, prev, cut - shift)                          // as it was, lowered by the boxes above
    await piece(cut, cut + 1, cut - shift - g.give, g.give)      // the box, stretched
    shift += g.give
    prev = cut
  }
  if (!split) {
    await piece(mb.y, prev, mb.y - shift)                        // the rest of the page, lowered
    doc.removePage(pageIndex + 1)
    return 0
  }
  await piece(split.y, prev, split.y - shift)                    // the box's lower edge, lowered, and the page ends there
  // The new page: the form's header again, then everything that lay under the split, as it was.
  const headerBottom = Math.min(mb.y + mb.height, info.headerBottom)
  const header = await doc.embedPage(src, { left: mb.x, bottom: headerBottom, right: mb.x + mb.width, top: mb.y + mb.height })
  const rest = await doc.embedPage(src, { left: mb.x, bottom: mb.y, right: mb.x + mb.width, top: split.y })
  const next = doc.insertPage(pageIndex + 1, [mb.width, mb.height])
  next.setMediaBox(mb.x, mb.y, mb.width, mb.height)
  next.drawPage(header, { x: mb.x, y: headerBottom, width: mb.width, height: mb.y + mb.height - headerBottom })
  const top = headerBottom - SPLIT_GAP
  next.drawPage(rest, { x: mb.x, y: top - (split.y - mb.y), width: mb.width, height: split.y - mb.y })
  split.dy = top - split.y
  doc.removePage(pageIndex + 2)
  return 1
}

/** The fields as they sit on the rebuilt pages: moved down, the growing ones taller with the lines they show. */
function fieldsAfterGrowth(fields, plan) {
  // Pages that were split push every page after them one further on.
  const splitPages = Object.keys(plan.pages).map(Number).filter(p => plan.pages[p].split)
  const pagesBefore = (p) => splitPages.filter(sp => sp < p).length
  return (fields || []).map(f => {
    const c = normalizePdfCoords(f.pdfCoords)
    if (!c) return f
    const pageInfo = plan.pages[c.page]
    const pc = { ...f.pdfCoords, page: c.page + pagesBefore(c.page) }
    if (!pageInfo) return pc.page === c.page && Number.isFinite(f.pdfCoords?.page) ? f : { ...f, pdfCoords: pc }
    // A box wholly under the split is on the new page, moved up to just under its header.
    const split = pageInfo.split
    const isOwn = pageInfo.items.some(g => g.f.id === f.id)
    if (split && !isOwn && c.y + (c.legacyAnchor ? 0 : c.height) <= split.y + 0.5) {
      pc.page += 1
      pc.y = c.y + split.dy
      if (pc.pdfY !== undefined) pc.pdfY = pc.y
      if (Array.isArray(pc.optionMarks)) {
        pc.optionMarks = pc.optionMarks.map(m => {
          const b = optionMarkBox(m)
          if (!b) return m
          return m.box ? { ...m, box: { ...m.box, y: m.box.y + split.dy } } : { ...m, y: Number(m.y) + split.dy }
        })
      }
      return { ...f, pdfCoords: pc }
    }
    const cuts = pageInfo.items.filter(g => g.give > 0.01)
    const own = pageInfo.items.find(g => g.f.id === f.id)
    // A box wholly below a cut moves down by that cut's room.
    const lowerBy = (y, h) => cuts.reduce((sum, g) => (y + h <= g.cut + 0.5 ? sum + g.give : sum), 0)
    if (own) {
      const above = cuts.filter(g => g !== own && g.cut > own.cut).reduce((sum, g) => sum + g.give, 0)
      pc.y = c.y - above - own.give
      pc.height = c.height + own.give
    } else {
      pc.y = c.y - lowerBy(c.y, c.legacyAnchor ? 0 : c.height)
      if (pc.pdfY !== undefined && pc.y !== undefined) pc.pdfY = pc.y
    }
    if (Array.isArray(pc.optionMarks)) {
      pc.optionMarks = pc.optionMarks.map(m => {
        const b = optionMarkBox(m)
        if (!b) return m
        const dy = lowerBy(b.y, b.height)
        if (!dy) return m
        return m.box ? { ...m, box: { ...m.box, y: m.box.y - dy } } : { ...m, y: Number(m.y) - dy }
      })
    }
    return own ? { ...f, pdfCoords: pc, __growLines: own.shown, __growSize: own.size } : { ...f, pdfCoords: pc }
  })
}

/** A growing box's lines, from its top down, at its own size. */
const drawGrowLines = (page, coords, lines, size, font) => {
  const lineHeight = size * LINE
  let baseline = coords.y + coords.height - size
  for (const line of lines) {
    if (line) {
      const textWidth = font.widthOfTextAtSize(line, size)
      page.drawText(line, { x: alignedX(coords.x, coords.width, textWidth, coords.align), y: baseline, size, font, color: TEXT_COLOR })
    }
    baseline -= lineHeight
  }
}

/** The text that did not fit, on extra pages after its own, under the form's header. */
async function addContinuationPages(doc, plan, font, boldFont) {
  const byPage = new Map()
  for (const o of plan.overflow) {
    if (!byPage.has(o.page)) byPage.set(o.page, [])
    byPage.get(o.page).push(o)
  }
  let added = 0
  for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
    // Pages split earlier in the form sit before this one.
    const at = page + added + Object.keys(plan.pages).map(Number).filter(p => p < page && plan.pages[p].split).length
    const src = doc.getPage(at)
    const mb = src.getMediaBox()
    const headerBottom = Math.min(mb.y + mb.height, plan.pages[page].headerBottom)
    const header = await doc.embedPage(src, { left: mb.x, bottom: headerBottom, right: mb.x + mb.width, top: mb.y + mb.height })
    let insertAt = at + 1
    let cur = null
    let y = 0
    const newPage = () => {
      cur = doc.insertPage(insertAt++, [mb.width, mb.height])
      cur.setMediaBox(mb.x, mb.y, mb.width, mb.height)
      cur.drawPage(header, { x: mb.x, y: headerBottom, width: mb.width, height: mb.y + mb.height - headerBottom })
      added++
      y = headerBottom - 26
    }
    newPage()
    for (const o of byPage.get(page)) {
      const left = mb.x + 40
      if (y < GROW_FOOT + 40) newPage()
      cur.drawText(sanitize(`${o.label} (continued)`), { x: left, y, size: 10, font: boldFont, color: TEXT_COLOR })
      y -= 16
      for (const line of o.lines) {
        if (y < GROW_FOOT + o.lineH) { newPage(); cur.drawText(sanitize(`${o.label} (continued)`), { x: left, y, size: 10, font: boldFont, color: TEXT_COLOR }); y -= 16 }
        if (line) cur.drawText(line, { x: left + PAD_X, y, size: o.size, font, color: TEXT_COLOR })
        y -= o.lineH
      }
      y -= 14
    }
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
  let pages = doc.getPages()

  const resolveEmployeeName = (id) => {
    const emp = employees.find(e => String(e.id) === String(id))
    return emp ? (emp.full_name || emp.name) : (id || '')
  }

  const allValues = { ...formValues, ...approverValues }
  for (const id of selfStampedBlanks(fields, allValues)) delete allValues[id]
  const skipped = []

  // Long Text boxes set to grow: rebuild their pages first, then everything below is drawn where it has moved to.
  const growth = await planGrowth(base64, fields, allValues, font)
  if (growth) {
    let added = 0
    for (const page of Object.keys(growth.pages).map(Number).sort((a, b) => a - b)) added += await reflowPage(doc, page + added, growth.pages[page])
    fields = fieldsAfterGrowth(fields, growth)
    pages = doc.getPages()
  }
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

    // A box that grew: its own lines at its own size, from the top of the taller box.
    if (field.__growLines) { drawGrowLines(page, coords, field.__growLines, field.__growSize, font); continue }

    const text = sanitize(displayValue(field, rawVal))
    if (!text) continue

    drawFieldValue(page, coords, text, font)
  }

  if (growth && growth.overflow.length) {
    await addContinuationPages(doc, growth, font, await doc.embedFont(StandardFonts.HelveticaBold))
    pages = doc.getPages()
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
