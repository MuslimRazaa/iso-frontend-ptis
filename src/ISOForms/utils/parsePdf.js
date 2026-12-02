// The pdfjs worker is configured once in renderPdfPage.js and shared by both
// the extractor here and the field position editor.
import { pdfjsLib } from './renderPdfPage'
import {
  extractPageGeometry,
  detectTables,
  squareBeforeText,
  squareAfterText,
  tickBoxNearText,
  valueBoxForLabel,
  detectInputRegions,
  detectRatingMatrices,
  detectGlyphMatrices,
  detectRegisterTables,
  detectSectionedTables,
  labelForRegion,
  cellRightOf,
} from './detectPdfGeometry'
import { readAcroFormFields } from './readAcroForm'

// ── Type guesser ─────────────────────────────────────────────────────────────
// A field named "Signature", "Sign" or "Signed by" is the form's signature line,
// filled in by the app (name + date) rather than typed. Whole words only, so
// "Designation" and "Signal" are left alone.
const isSignatureLabel = (label) => /\bsign(ature|atures|ed)?\b/i.test(String(label || ''))

// "Date & Time", "Date and Time", "Date / Time", "Date-Time" or "DateTime" — a
// field that takes both a day and a clock time.
const isDateTimeLabel = (label) => /\bdate\s*(&|and|\/|-)?\s*time\b/i.test(String(label || ''))

// A clock time on its own: "Time", "Actual Time", "Target Time" … but not a duration or
// a time-keeping word ("Timeline", "Time taken" stays free text), and not a date.
const isTimeLabel = (label) => {
  const l = String(label || '').toLowerCase()
  // "Time", "Actual Time", "Row 1 — Time", "Time 2" (a numbered repeat); not "Time taken".
  return /(^|[\s—(-])(actual|target|achieved|start|end|arrival|departure|completion)?\s*time\s*(on|off|in|out)?(\s+site)?\s*:?(\s+\d+)?$/.test(l.trim()) && !/\bdate\b/.test(l)
}

const guessType = (label) => {
  const l = label.toLowerCase()
  if (isSignatureLabel(l)) return 'signature'
  if (isDateTimeLabel(l)) return 'datetime'
  if (isTimeLabel(l)) return 'time'
  if (/\bdate\b|tarikh/.test(l)) return 'date'
  // A client's, customer's or company's name is typed, not picked from staff.
  if (/\bdesignation\b/.test(l)) return 'designation'
  if (/\b(client|customer|company|vendor|supplier|contractor|party|candidate|applicant)\b/.test(l)) return 'text'
  if (/\b(name|personnel|by|inspector|assigned|responsible|verified|reported|concerned)\b/.test(l)) return 'employee'
  if (/department|dept\b/.test(l)) return 'text'
  if (/\b(description|detail|reason|remark|comment|note|action|cause|correction|nonconform|non-conform)\b/.test(l)) return 'textarea'
  if (/\b(status|type|category|priority|level|approval|decision|impact)\b/.test(l)) return 'dropdown'
  return 'text'
}

// ── Owner guesser ─────────────────────────────────────────────────────────────
const guessOwner = (label, sectionHint) => {
  const l = label.toLowerCase()
  if (/\b(impact|approval|approved|rejected|root cause|correction|corrective|follow.?up|closing|closed|category|decision|verified)\b/.test(l)) return 'approver'
  if (sectionHint === 'approver') return 'approver'
  return 'requester'
}

// ── Noise filter ──────────────────────────────────────────────────────────────
const isNoise = (text) => {
  const t = text.trim()
  if (!t || t.length < 2) return true
  // Page / form headers
  if (/^(premier|ptis|fm-\d|rev\s*\d|page\s*\d|the strongest link)/i.test(t)) return true
  // The letterhead's own bare "Title"/"Issue"/"Code" cell headers — exact
  // match only, not a prefix: "Title of Account" or "Issue Date" are real
  // field labels that happen to start with the same word, and a prefix
  // match here was silently discarding them along with the actual noise.
  if (/^(issue|code|title)$/i.test(t)) return true
  // A template author's own "Input" placeholder marking where a value goes.
  if (/^input$/i.test(t)) return true
  // Pure numbers, single chars, date strings, short codes
  if (/^\d+$/.test(t) || /^[a-z]$/i.test(t) || /^\d{2}[\/\-]\w+[\/\-]\d{4}$/.test(t) || /^0\d$/.test(t)) return true
  // Section banners
  if (/^section\s*[:\-–]/i.test(t)) return true
  // Instruction text
  if (/^to be (filled|assigned|used)\b/i.test(t) || /\(to be filled/i.test(t) || /^for use of\b/i.test(t)) return true
  // Standalone checkbox option words
  if (/^(urgent|normal|low|scheduled|unscheduled|emergency|hardware|software|network|application|environment|other|approved|rejected|postponed|closed|pending|minor|major|significant|negligible|accepted|na\b)$/i.test(t)) return true
  return false
}

// A word printed under a signature line ("Director" under "Approved By: ____")
// names who signs; it is not a field of its own. Only text with no colon of its
// own qualifies, so the next "Label: ____" line down is never mistaken for one,
// and only when it sits beneath the blank itself rather than the label before it.
const isCaptionUnderRule = (labelItem, allItems) => {
  const t = labelItem.text.trim()
  if (t.includes(':') || t.includes('_')) return false
  return allItems.some(ru => {
    if (ru.page !== labelItem.page || !/_{3,}/.test(ru.text)) return false
    const drop = ru.pdfY - labelItem.pdfY
    if (drop <= 6 || drop > 32) return false
    const start = ru.x + ru.width * (ru.text.indexOf('_') / Math.max(ru.text.length, 1))
    const overlap = Math.min(ru.x + ru.width, labelItem.x + labelItem.width) - Math.max(start, labelItem.x)
    return overlap >= labelItem.width * 0.5
  })
}

// ── Label detector ────────────────────────────────────────────────────────────
const isLabelLike = (text) => {
  const t = text.trim()
  if (!t || t.length < 3) return false
  // A genuine question ("Was there a specific event...?") is exactly the
  // kind of label a Yes/No checkbox hangs off, but used to be invisible
  // here — the sentence-case branch below explicitly excludes anything
  // ending in '?' so random prose wouldn't become a field, and that same
  // exclusion also threw out every real interrogative label in the form.
  // Allowed a longer length than the other branches since questionnaire
  // questions routinely run longer than a short field caption.
  if (t.endsWith('?')) return t.length <= 160
  // A numbered list item ("4. Quantity and quality of training received...")
  // is just as real a question/field label as one ending in '?' — it starts
  // with a digit, which fails every other branch's leading-capital-letter
  // check, and routinely ends in a period or runs past 7 words, which the
  // short Title-Case branch below explicitly excludes. Required to actually
  // end the sentence (not just start with a number) so a long question that
  // wraps onto a second physical line doesn't also match on its own
  // mid-sentence first line — the real label is the line that finishes it.
  if (/^\d{1,2}[.)]\s+\S/.test(t) && /[.?!]$/.test(t)) return t.length <= 160
  if (t.length > 90) return false
  if (t.endsWith(':')) return true
  if (t === t.toUpperCase() && t.length >= 4 && t.length <= 70 && /[A-Z]/.test(t)) return true
  if (/^[A-Z][a-z]/.test(t) && t.split(/\s+/).length <= 7 && !/[.?!]$/.test(t)) return true
  if (/^[A-Z][a-z]/.test(t) && t.split(/\s+/).length <= 4 && /\bNo\.$/.test(t)) return true
  return false
}

/**
 * Builds the value box that sits immediately after a label.
 *
 * The box runs from just past the label to whatever bounds it on the right —
 * the next text item on the same row, or the page edge. Giving the box real
 * extents (rather than the bare anchor point the importer used to emit) is
 * what lets the renderer fit and wrap text instead of blindly truncating, and
 * it gives the position editor a real box to show and resize.
 *
 * Height stays one line: an auto-detected box has a measured width but only a
 * guessed height, so it must not invite wrapping into space we never verified
 * is empty. The admin can grow it in the position editor.
 */
// One line of value text. Kept constant on purpose: the box is rendered
// top-anchored, so if its height tracked the label's font size a value next to
// a large heading would float above the line it belongs to.
const VALUE_BOX_HEIGHT = 14
const VALUE_FONT_SIZE = 9
// Below this a box is too cramped to hold anything useful, so it's better to
// run to the page edge (what the importer did before boxes existed) than to
// emit a 30pt sliver.
const MIN_USABLE_WIDTH = 60
// A box taller than roughly two lines is meant to hold prose.
const LINE_TALL = 30

/**
 * The value box for a label: what the form draws if it draws anything, and
 * otherwise the space after the label. Both placement paths go through here so
 * generic and preset imports position identically.
 */
const valueBoxFor = (labelItem, geom, nextItem) => {
  // A typed-underscore rule right after the label IS the value area, so write
  // on it rather than past it.
  const typedRule = nextItem &&
    nextItem.page === labelItem.page &&
    RULE_RUN.test(nextItem.text) &&
    Math.abs(nextItem.pdfY - labelItem.pdfY) <= 3 &&
    nextItem.x >= labelItem.x + labelItem.width - 2 &&
    nextItem.width >= 20
      ? { x: nextItem.x + 1, y: nextItem.pdfY - 1, width: nextItem.width - 2, height: 12 }
      : null

  const box = typedRule || valueBoxForLabel(labelItem, geom) || boxAfterLabel(labelItem, nextItem)
  return {
    page: labelItem.page,
    pageWidth: labelItem.pageWidth,
    pageHeight: labelItem.pageHeight,
    ...box,
  }
}

const boxAfterLabel = (labelItem, nextItem) => {
  const x = labelItem.x + labelItem.width + 8
  const pageEdge = labelItem.pageWidth - 10

  // Stop before a neighbouring column when there's genuinely room to; if the
  // neighbour sits right next to the label (inline checkbox options, tight
  // two-column rows) fall back to the page edge instead of crushing the box.
  let right = pageEdge
  if (nextItem && nextItem.x > x && nextItem.x - 4 - x >= MIN_USABLE_WIDTH) {
    right = nextItem.x - 4
  }

  return {
    page: labelItem.page,
    x,
    // Positioned so the value's baseline lands just above the label's own
    // baseline — the same place the anchor-only importer used to put it.
    y: labelItem.pdfY + 2 - VALUE_BOX_HEIGHT + VALUE_FONT_SIZE,
    width: Math.max(MIN_USABLE_WIDTH, Math.round(right - x)),
    height: VALUE_BOX_HEIGHT,
    pageWidth: labelItem.pageWidth,
    pageHeight: labelItem.pageHeight,
  }
}

/**
 * Locates a choice field's printed options on the page.
 *
 * Preset fields carry their options as text ("Purchase, Replace, …") but no
 * positions, so without this the overlay writes the chosen option as a string
 * at the field anchor — directly on top of the form's own printed option list.
 * With positions we can tick the real box instead.
 *
 * Matching is on the leading words because forms routinely split an option
 * across text runs ("Urgent" + "(Within same day)") or wrap it onto the next
 * line, so the search window covers a couple of lines below the label.
 */
/**
 * Comparable form of an option, for matching a stored option against the words
 * the form actually prints.
 *
 * A form enumerates its choices ("a) Internal Audit") and spaces its
 * punctuation to taste ("Vendor / Sub contracting"), while the template stores
 * the plain choice ("Internal Audit", "Vendor/Sub Contracting"). Comparing the
 * raw strings therefore missed every enumerated option — which is what left
 * whole checkbox groups with no marks. Stripping the enumerator and reducing
 * both sides to bare alphanumerics makes those the same string.
 */
const optionKey = (text) => String(text || '')
  .toLowerCase()
  .replace(/^\s*\(?\s*[a-z0-9]{1,2}\s*[).]\s*/, '')   // "a)" / "(b)" / "1."
  .replace(/\(.*$/, '')                                 // trailing "(specify…)"
  .replace(/[^a-z0-9]/g, '')

// Options routinely wrap onto further lines under their label, so the search
// reaches a few lines down rather than one. Only text that matches a declared
// option is ever used, which is what keeps the wider window safe.
const OPTION_SEARCH_DEPTH = 72

/**
 * How far into a printed text run the option itself reaches.
 *
 * A form writes its last choice as "g) Others : ______________", so the text
 * item's full width is mostly trailing rule. Marking after that width puts the
 * tick at the far edge of the page instead of beside the word, so the width is
 * scaled to the part the option actually occupies.
 */
const optionWidthWithin = (hit, opt) => {
  const raw = String(hit.text || '')
  const plain = String(opt).replace(/\(.*$/, '').trim()
  if (!raw.length || !plain.length || !hit.width) return hit.width || 0
  const at = raw.toLowerCase().indexOf(plain.slice(0, 12).toLowerCase())
  if (at < 0) return hit.width
  return hit.width * Math.min(1, (at + plain.length) / raw.length)
}

/**
 * A checkbox drawn as a character rather than as a path.
 *
 * Plenty of forms typeset their tick boxes in a symbol font — the follow-up
 * columns here are a Wingdings box followed by the word — so there is no
 * rectangle in the page's geometry to find. Such a glyph is short, carries no
 * letters or digits, and is not ASCII punctuation (which would be the form's
 * own dashes and colons).
 */
const isTickGlyph = (text) => {
  const t = String(text || '').trim()
  if (!t || t.length > 2) return false
  if (/[A-Za-z0-9]/.test(t)) return false
  return !/^[ -~]+$/.test(t)
}

const glyphTickBoxes = (allItems, pageIndex) => allItems
  .filter(it => it.page === pageIndex && (it.width || 0) <= 14 && isTickGlyph(it.text))
  .map(it => ({
    x: it.x,
    y: it.pdfY,
    w: it.width || 8,
    h: Math.max(it.height || 8, 8),
  }))

const findOptionMarks = (optionList, labelItem, allItems, geom, {
  depthBelow = OPTION_SEARCH_DEPTH,
  depthAbove = 6,
  nearest = false,
} = {}) => {
  const opts = String(optionList || '').split(',').map(s => s.trim()).filter(Boolean)
  if (opts.length < 2) return null

  const nearby = allItems.filter(it =>
    it.page === labelItem.page &&
    it.text.trim().length >= 3 &&
    labelItem.pdfY - it.pdfY <= depthBelow &&
    it.pdfY - labelItem.pdfY <= depthAbove)

  // Pair each option with the text the form prints for it. Searching from a
  // placed field rather than from its printed label takes the closest match:
  // a form with three identical follow-up columns prints "closed"/"pending"
  // three times, and taking the first would tick the first column for all of
  // them.
  const distanceTo = (it) => Math.hypot(it.x - labelItem.x, it.pdfY - labelItem.pdfY)
  const hits = []
  for (const opt of opts) {
    const head = optionKey(opt)
    if (head.length < 3) continue
    const matches = nearby.filter(it => {
      const t = optionKey(it.text)
      return t.length >= 3 && (t.startsWith(head) || head.startsWith(t))
    })
    const hit = nearest
      ? matches.reduce((best, it) =>
        !best || distanceTo(it) < distanceTo(best) ? it : best
      , null)
      : matches[0]
    if (hit) hits.push({ opt, hit })
  }
  if (hits.length < 2) return null

  const squares = geom?.squares || []
  // Some forms draw a mark box that is wider than it is tall ("Accepted ▭")
  // rather than a square. Those are only consulted when no square-shaped box
  // was found for the group at all, because a short table cell can look just
  // like one and must not out-rank a real tick box.
  const wideBoxes = (geom?.rects || []).filter(r =>
    r.h >= 5 && r.h <= 18 && r.w >= 5 && r.w <= 40)

  // Which side of its printed choice this form draws the tick box on is a
  // property of the GROUP, not of each option. Deciding per option gets it
  // wrong on a form that boxes on the right: the box "before" option b is
  // really option a's box, so every mark lands one option too early. Scoring
  // both sides across the whole group and taking the better one avoids that.
  const distinct = (boxes) => new Set(boxes.filter(Boolean).map(b => `${b.x},${b.y}`)).size
  const pickSide = (candidates) => {
    const boxesForSide = (side) => hits.map(({ hit }) =>
      (side === 'before' ? squareBeforeText : squareAfterText)(hit, candidates))
    const before = boxesForSide('before')
    const after = boxesForSide('after')
    // Ties keep the historic left-hand reading.
    const side = distinct(after) > distinct(before) ? 'after' : 'before'
    return { side, boxes: side === 'after' ? after : before }
  }

  let { side, boxes } = pickSide(squares)
  if (!distinct(boxes)) {
    // No drawn rectangle: the form may typeset its boxes as glyphs instead.
    const glyphs = glyphTickBoxes(allItems, labelItem.page)
    if (glyphs.length) ({ side, boxes } = pickSide([...squares, ...glyphs]))
  }
  if (!distinct(boxes) && wideBoxes.length) ({ side, boxes } = pickSide([...squares, ...wideBoxes]))

  const used = new Set()
  return hits.map(({ opt, hit }, i) => {
    const box = boxes[i]
    const key = box && `${box.x},${box.y}`
    // One drawn box can only belong to one option; a second claim on it means
    // the match is wrong, so that option falls back to its printed text.
    if (box && !used.has(key)) {
      used.add(key)
      return { label: opt, box: { x: box.x, y: box.y, width: box.w, height: box.h } }
    }
    // No box of its own: remember the side so the tick still lands where this
    // form puts its marks rather than always to the left of the word.
    return {
      label: opt,
      x: hit.x,
      y: hit.pdfY,
      width: optionWidthWithin(hit, opt),
      height: Math.max(hit.height, 8),
      side,
    }
  })
}

/**
 * Places numbered table fields into the cells the form actually draws.
 *
 * A field like "Item 3 — Specification" carries its row in the number and its
 * column in the trailing words; the detected grid supplies the rest. This is
 * what makes an 8-row item table position itself exactly, with no label for
 * any individual cell to match against.
 */
const cellForSeriesField = (label, geometry) => {
  const m = String(label || '').match(/^(.*?)(\d+)\s*[—\-–:]*\s*(.+)$/)
  if (!m) return null
  const rowNo = Number(m[2])
  const colName = m[3].trim().toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!rowNo || !colName) return null

  const words = colName.split(' ').filter(w => w.length > 2)
  if (!words.length) return null

  for (let pageIdx = 0; pageIdx < geometry.length; pageIdx++) {
    for (const table of geometry[pageIdx].tables || []) {
      if (rowNo > table.dataRows.length) continue

      // Score each column's caption against the field's column words.
      let best = null, bestScore = 0
      for (const col of table.columns) {
        const cap = String(col.caption || '').toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
        if (!cap) continue
        const capWords = cap.split(' ').filter(w => w.length > 2)
        if (!capWords.length) continue
        const hits = words.filter(w => capWords.some(c => c.includes(w) || w.includes(c))).length
        const score = hits / words.length
        if (score > bestScore) { bestScore = score; best = col }
      }
      if (!best || bestScore < 0.5) continue

      const row = table.dataRows[rowNo - 1]
      const pad = 2
      return {
        page: pageIdx,
        x: best.x + pad + 1,
        y: row.y + pad,
        width: Math.max(12, best.width - pad * 2 - 2),
        height: Math.max(8, row.height - pad * 2),
      }
    }
  }
  return null
}

/**
 * Joins text runs that are really one printed phrase.
 *
 * PDF producers split a line into arbitrary runs — this form emits
 * "Name" + "of Reporting Personnel:" and even "Reporting D" + "ate:". Matched
 * against raw runs, no item ever equals a full label, so a field would latch
 * onto whatever unrelated phrase happened to be emitted whole (here the
 * "SECTION: A (Reporting Personnel)" heading), dragging every value into the
 * wrong row. Merging first means labels are compared as they actually read.
 *
 * Only genuinely adjacent runs are joined; a real gap still separates a label
 * from its neighbours, so columns and inline options stay distinct.
 */
const MERGE_GAP = 4

// A run of underscores or dots is a fill-in rule typed as text ("PREPARED BY:
// ______"), not part of the label. Keeping it separate preserves its exact
// x-range, so a value can be written ON the rule instead of after it.
const RULE_RUN = /^[_.․‥…\-—–\s]{3,}$/

const mergeTextRuns = (items) => {
  const byLine = [...items].sort((a, b) => b.pdfY - a.pdfY || a.x - b.x)
  const merged = []

  for (const item of byLine) {
    const prev = merged[merged.length - 1]
    const adjacent = prev &&
      prev.page === item.page &&
      !prev.rotated && !item.rotated &&
      !RULE_RUN.test(item.text) &&
      !RULE_RUN.test(prev.text) &&
      Math.abs(prev.pdfY - item.pdfY) <= 2 &&
      item.x - (prev.x + prev.width) <= MERGE_GAP &&
      item.x >= prev.x

    if (!adjacent) { merged.push({ ...item }); continue }

    const needsSpace = !prev.text.endsWith(' ') && !item.text.startsWith(' ') &&
      item.x - (prev.x + prev.width) > 0.8
    prev.text = `${prev.text}${needsSpace ? ' ' : ''}${item.text}`.trim()
    prev.width = item.x + item.width - prev.x
    prev.height = Math.max(prev.height, item.height)
  }

  return merged
}

// ── Group text items into rows by Y coordinate ────────────────────────────────
const groupByRow = (items) => {
  const rows = []
  const used = new Set()
  const sorted = [...items].sort((a, b) => a.y - b.y)

  for (const item of sorted) {
    if (used.has(item)) continue
    const row = [item]
    used.add(item)
    for (const other of sorted) {
      // Same page as well as same line: without the page check, items that
      // merely share a y-coordinate on different pages land in one "row",
      // which mis-bounds value boxes and invents bogus inline options.
      if (!used.has(other) && other.page === item.page && Math.abs(other.y - item.y) < 8) {
        row.push(other)
        used.add(other)
      }
    }
    row.sort((a, b) => a.x - b.x)
    rows.push(row)
  }
  return rows.sort((a, b) => (a[0].page - b[0].page) || (a[0].y - b[0].y))
}

// ── Detect section context (requester vs approver) ────────────────────────────
const detectSectionOwner = (rowText) => {
  const t = rowText.toLowerCase()
  if (/reporting personnel|initiator|section.*\ba\b/.test(t)) return 'requester'
  if (/ismr|change team|hod|functional head|qms|qhse|auditor|section.*\b[bc]\b|approver/.test(t)) return 'approver'
  return null
}

// Known PTIS form codes → matched by text inside the PDF
const KNOWN_FORMS = [
  { code: 'FM-001-04', pattern: /FM-001-04/i },
  { code: 'FM-002-01', pattern: /FM-002-01/i },
  { code: 'FM-014-09', pattern: /FM-014-09/i },
  { code: 'FM-006-03', pattern: /FM-006-03/i },
]

/**
 * Extracts text items from a PDF and builds candidate field definitions.
 * Returns: { pages, fields, detectedFormCode }
 *   pages           — raw text items per page (for pdf-lib overlay later)
 *   fields          — detected field candidates for the import review UI
 *   detectedFormCode — e.g. "FM-002-01" if a known PTIS form was recognised, else null
 */
export async function parsePdf(file) {
  const arrayBuffer = await file.arrayBuffer()
  // pdfjs takes ownership of (and detaches) the buffer it is handed, so the
  // copy for the AcroForm read has to be taken first.
  const acroBytes = arrayBuffer.slice(0)
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise
  const pages = []
  const geometry = []

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum)
    const vp = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()

    // A template author's own "Input" placeholder marks where a value goes; it is
    // not form text. Left in, every cell it sits in counts as printed (so an
    // otherwise empty table is not seen as one) and it merges into the label next
    // to it ("Additional Remarks Input").
    const rawItems = content.items
      .filter(item => item.str.trim() && !/^input$/i.test(item.str.trim()))
      .map(item => {
        const [a, b, , , tx, ty] = item.transform
        // Text set on its side (narrow column headings written bottom-to-top) runs
        // along y, not x. It is kept as the narrow strip it actually covers, its
        // middle as its height, so it lands in the column it heads — and it is never
        // joined to its neighbours, which share its baseline only by accident.
        if (Math.abs(a) < 0.01 && Math.abs(b) > 0.01) {
          const size = Math.abs(b)
          const up = b > 0
          const length = Math.round(item.width)
          const mid = Math.round(ty + (up ? 1 : -1) * length / 2)
          return {
            text: item.str.trim(),
            x: Math.round(up ? tx - size : tx),
            y: Math.round(vp.height - mid),
            pdfY: mid,
            width: Math.max(1, Math.round(size)),
            height: length,
            rotated: true,
            page: pageNum - 1,
            pageWidth: Math.round(vp.width),
            pageHeight: Math.round(vp.height),
          }
        }
        return {
          text: item.str.trim(),
          x: Math.round(tx),
          y: Math.round(vp.height - ty),
          pdfY: Math.round(ty),
          width: Math.round(item.width),
          height: Math.round(item.height || 10),
          page: pageNum - 1,
          pageWidth: Math.round(vp.width),
          pageHeight: Math.round(vp.height),
        }
      })

    // Rejoin runs the producer split mid-phrase, so labels read as printed.
    const items = mergeTextRuns(rawItems)

    pages.push(items)

    // The lines and boxes the form actually draws — the source of truth for
    // where values belong, rather than inferring it from label text.
    const geom = await extractPageGeometry(page, pdfjsLib.OPS)
    geom.tables = detectTables(geom.rects, items)
    geom.textItems = items
    geometry.push(geom)
  }

  const allItems = pages.flat()

  // Rating grids (a "1 2 3 4 5" header over rows of empty cells). Each row
  // becomes one single-choice field whose marks are that row's own cells, and
  // the grid's area is then kept out of the generic passes below so its labels
  // and empty cells don't also turn up as stray text fields.
  // Stacked sections of different shapes (daily / weekly / monthly rows) are read
  // cell by cell first; a plain register inside the same area is then left alone.
  const rawRegisters = geometry.flatMap((geom, pageIdx) =>
    detectRegisterTables(geom.rects || [], pages[pageIdx] || []).map(t => ({ ...t, page: pageIdx })))
  const inRegisterRows = (page, cell) => rawRegisters.some(t => t.page === page && t.rows.some(r => r.cells.some(c =>
    c && Math.abs(c.x - cell.x) <= 3 && Math.abs(c.y - cell.y) <= 3)))
  // Several plain tables side by side (or stacked) can look like one sectioned
  // sheet. When ordinary register tables already account for nearly every cell
  // it found, they are what the page is, and read with their own column names.
  const sectionedTables = geometry.flatMap((geom, pageIdx) =>
    detectSectionedTables(geom.rects || [], pages[pageIdx] || []).map(t => ({ ...t, page: pageIdx })))
    .filter(t => {
      const inside = rawRegisters.filter(r => r.page === t.page && r.bottom >= t.bottom - 2 && r.top <= t.top + 2)
      const sideBySide = inside.some(a => inside.some(b => a !== b && a.bottom < b.top && b.bottom < a.top))
      if (sideBySide && t.entries.filter(e => inRegisterRows(t.page, e.cell)).length >= t.entries.length * 0.8) return false
      // A frame that holds an ordinary table which reads out far more cells than the
      // frame itself did: the table is what is there.
      const cells = inside.reduce((n, r) => n + r.rows.reduce((m, row) => m + row.cells.filter(Boolean).length, 0), 0)
      return !(inside.length && cells > t.entries.length)
    })
  const ratingGrids = geometry.flatMap((geom, pageIdx) => {
    const drawn = detectRatingMatrices(geom.rects || [], pages[pageIdx] || [])
      .map(m => ({ ...m, page: pageIdx }))
    // Grids of box glyphs have no drawn cells. One already read from drawn cells
    // wins where the two overlap.
    const typeset = detectGlyphMatrices(pages[pageIdx] || [])
      .filter(m => !drawn.some(d => m.bottom <= d.top && m.top >= d.bottom))
      .map(m => ({ ...m, page: pageIdx }))
    return [...drawn, ...typeset]
  }).filter(g => !sectionedTables.some(t => t.page === g.page && g.bottom <= t.top && g.top >= t.bottom))
  // The header sits above the digit row (a "Poor → Excellent" banner); the
  // band reaches up far enough to take that in too.
  const HEADER_BAND = 16
  // Register tables (an issue log, a schedule): captions over rows of empty
  // cells, every cell its own entry. Rating and box-glyph grids are read first,
  // and a table that overlaps one is that grid, not a register.
  const sameColumns = (a, b) => a.columns.length === b.columns.length &&
    a.columns.every((c, i) => Math.abs(c.x - b.columns[i].x) <= 3 && Math.abs(c.w - b.columns[i].w) <= 4)
  const registerTables = rawRegisters
    .filter(t => !sectionedTables.some(g => g.page === t.page && t.bottom <= g.top && t.top >= g.bottom))
    .filter(t => !ratingGrids.some(g => g.page === t.page && t.bottom <= g.top + HEADER_BAND && t.top >= g.bottom))
    // A table with no header of its own carries on one from an earlier page (a
    // checklist running onto page 2): it takes that table's column names, and its
    // rows carry on its numbering. One with nothing to carry on is not a table.
    .map((t, i, all) => {
      if (!t.headerless) return t
      const from = all.slice(0, i).reverse().find(o => !o.headerless && o.page < t.page && sameColumns(o, t))
      if (!from) return null
      return { ...t, columns: t.columns.map((c, k) => ({ ...c, caption: from.columns[k].caption, choices: from.columns[k].choices })) }
    })
    .filter(Boolean)
    .filter(t => t.columns.some(c => c.caption && c.fillable) || t.rows.some(r => r.cells.some(Boolean)))
  // Given an x span too, only a table under that span counts: a table on the left
  // half of the page says nothing about a "W.O No" line on the right half.
  const tableSpan = (t) => [t.columns[0].x, t.columns[t.columns.length - 1].x + t.columns[t.columns.length - 1].w]
  const inRegisterTable = (page, y, x, w = 0) => registerTables.some(t =>
    t.page === page && y >= t.bottom - 2 && y <= (t.blockTop ?? t.top) + 2 &&
    (x === undefined || (x < tableSpan(t)[1] + 2 && x + w > tableSpan(t)[0] - 2))) ||
    sectionedTables.some(t => t.page === page && y >= t.bottom - 2 && y <= t.top + 2)
  // A table's printed title in capitals ("POWER TOOLS/GENERAL EQUIPMENTS") just over
  // a table with nothing else drawn on it is a heading, not something to fill in.
  // The PTIS letterhead: a "Title" cell with "Code" on the same line, and an
  // "Issue" / "Issue Date" line under it. Anything between the top of the Title
  // line and the bottom of the Issue line is printed matter.
  const textInsideBox = (b, page) => (pages[page] || []).some(t =>
    t.x + t.width > b.x + 1 && t.x < b.x + b.w - 1 && t.pdfY > b.y - 1 && t.pdfY < b.y + b.h - 1)
  const letterheads = pages.map(items => {
    const title = items.find(t => /^title$/i.test(t.text.trim()) &&
      items.some(c => /^code$/i.test(c.text.trim()) && Math.abs(c.pdfY - t.pdfY) <= 3))
    if (!title) return null
    const issue = items.find(t => /^issue$/i.test(t.text.trim()) && t.pdfY < title.pdfY && title.pdfY - t.pdfY <= 40)
    return { top: title.pdfY + 14, bottom: (issue ? issue.pdfY : title.pdfY) - 8 }
  })
  const inLetterhead = (item) => {
    const lh = letterheads[item.page]
    return Boolean(lh) && item.pdfY <= lh.top && item.pdfY >= lh.bottom
  }
  const isTableTitle = (page, text, x, w, y) => {
    const t0 = String(text || '').trim()
    if (!/[A-Z]{3}/.test(t0) || t0 !== t0.toUpperCase()) return false
    return registerTables.some(t => t.page === page && t.openAbove &&
      y >= (t.blockTop ?? t.top) - 2 && y <= (t.blockTop ?? t.top) + 18 &&
      x < t.columns[t.columns.length - 1].x + t.columns[t.columns.length - 1].w && x + (w || 0) > t.columns[0].x)
  }
  const inRatingGrid = (page, y, x, w) => inRegisterTable(page, y, x, w) || ratingGrids.some(g =>
    g.page === page && y >= g.bottom - 2 && y <= g.top + HEADER_BAND)
  const inRatingCell = (page, r) => inRegisterTable(page, r.y + r.h / 2, r.x, r.w) || ratingGrids.some(g => g.page === page && g.rows.some((row, ri) =>
    [...row.cells, ...(g.extras || []).map(e => e.cells[ri])].some(c => c && r.x + r.w / 2 >= c.x && r.x + r.w / 2 <= c.x + c.w &&
      r.y + r.h / 2 >= c.y && r.y + r.h / 2 <= c.y + c.h)))
  // The rest of a rating grid's frame: the empty label column beside its rows and the full-width rules
  // between them. Only its marks are inputs; these must not turn up as boxes of their own.
  const inRatingFrame = (page, r) => ratingGrids.some(g => {
    if (g.page !== page) return false
    const mid = r.y + r.h / 2
    if (mid < g.bottom - 2 || mid > g.top + 8) return false
    const cells = g.rows.flatMap(row => row.cells.filter(Boolean))
    if (!cells.length) return false
    return r.x + r.w >= Math.min(...cells.map(c => c.x)) - 4 && r.x <= Math.max(...cells.map(c => c.x + c.w)) + 4
  })
  // A heading that ends in ":" over a numbered list ("1. failure to sound alarm …
  // 7. Others") is a choose-any question whose answers are the listed lines. The
  // numbers sit apart from their text and the list may run in two columns.
  const listChoices = pages.flatMap((items, pageIdx) => items
    .filter(h => /:$/.test(h.text.trim()) && !/^\d/.test(h.text.trim()))
    .flatMap(h => {
      // "1." / "2)" … or "a)" / "b." …; a lettered list is a pick-one.
      const nums = items.filter(n => (/^\d{1,2}[.)]$/.test(n.text.trim()) || /^[a-h][.)]$/i.test(n.text.trim())) &&
        n.x >= h.x - 4 && h.pdfY - n.pdfY >= -2 && h.pdfY - n.pdfY <= 120 &&
        !inRegisterTable(pageIdx, n.pdfY) && !inRatingGrid(pageIdx, n.pdfY))
      const options = nums.map(n => {
        const text = items
          .filter(t => t !== n && Math.abs(t.pdfY - n.pdfY) <= 2 && t.x > n.x && t.x - (n.x + n.width) < 14)
          .sort((a, b) => a.x - b.x)[0]
        const letter = /^[a-h]/i.test(n.text.trim())
        return text ? {
          n: letter ? n.text.trim().toLowerCase().charCodeAt(0) - 96 : Number(n.text.replace(/\D/g, '')),
          letter,
          num: n,
          text: text.text.replace(/[_:\s]+$/, '').replace(/:.*$/, '').replace(/[,;]+$/, '').replace(/\s*,\s*/g, ' / ').trim(),
        } : null
      }).filter(Boolean).sort((a, b) => a.n - b.n)
      // Must read 1, 2, 3 … (or a, b, c …) without gaps, and all of one kind.
      if (options.length < 3 || options.some((o, i) => o.n !== i + 1 || o.letter !== options[0].letter)) return []
      return [{ page: pageIdx, heading: h, options, single: options[0].letter }]
    }))
  const listHeadings = new Set(listChoices.map(l => l.heading))
  const listFields = listChoices.map((l, i) => {
    const sample = pages[l.page]?.[0]
    const ys = l.options.map(o => o.num.pdfY)
    const xs = l.options.map(o => o.num.x)
    return {
      id: `f_list_${l.page}_${i}_${Date.now().toString(36)}`,
      label: l.heading.text.replace(/:$/, '').trim(),
      type: l.single ? 'radio' : 'checkbox-group',
      required: false,
      owner: 'requester',
      options: l.options.map(o => o.text).join(', '),
      pdfCoords: {
        page: l.page,
        x: Math.min(...xs),
        y: Math.min(...ys) - 2,
        width: 120,
        height: l.heading.pdfY - Math.min(...ys) + 4,
        pageWidth: sample?.pageWidth,
        pageHeight: sample?.pageHeight,
        // A tick goes just before the printed number.
        optionMarks: l.options.map(o => ({
          label: o.text, x: o.num.x, y: o.num.pdfY, width: o.num.width, height: Math.max(o.num.height, 8), side: 'before',
        })),
      },
    }
  })
  const sectionFields = sectionedTables.flatMap((t, ti) => {
    const sample = pages[t.page]?.[0]
    return t.entries.map((e, ei) => ({
      id: `f_sec_${t.page}_${ti}_${ei}_${Date.now().toString(36)}`,
      label: e.label,
      type: isSignatureLabel(e.label) ? 'signature' : isDateTimeLabel(e.label) ? 'datetime' : isTimeLabel(e.label) ? 'time' : /\bdate\b/i.test(e.label) ? 'date' : 'text',
      required: false,
      owner: 'requester',
      options: '',
      pdfCoords: {
        page: t.page,
        x: e.cell.x + 1.5,
        y: e.cell.y + 1.5,
        width: Math.max(10, e.cell.w - 3),
        height: Math.max(8, e.cell.h - 3),
        pageWidth: sample?.pageWidth,
        pageHeight: sample?.pageHeight,
      },
    }))
  })
  // Headings of a register's columns that are only a generic place word, repeated: see headingInputs below.
  const GENERIC_HEADING = /^(location|area|site|room|zone|unit)$/i
  const registerFields = registerTables.flatMap((t, ti) => {
    const sample = pages[t.page]?.[0]
    // Neighbouring fillable columns under one heading, each with a short name of its
    // own and a tick square in its cells ("Present" over "Yes" | "No"), are one
    // choice: a row is answered by ticking one of them, not by writing in each.
    const choiceGroups = []
    for (let ci = 0; ci < t.columns.length; ci++) {
      const c = t.columns[ci]
      const shortOwn = (x) => x && x.fillable && x.group && x.own && x.own.length <= 14
      if (!shortOwn(c)) continue
      let cj = ci
      while (cj + 1 < t.columns.length && shortOwn(t.columns[cj + 1]) && t.columns[cj + 1].group === c.group) cj++
      const span = t.columns.slice(ci, cj + 1).map(x => x.index)
      if (span.length >= 2 && t.rows.filter(r => span.every(k => r.ticks?.[k])).length >= t.rows.length * 0.8) {
        choiceGroups.push(span)
        ci = cj
      }
    }
    // Neighbouring narrow columns whose headings are printed on their side ("Physical cond." |
    // "Nut & bolt" | …) are a checklist's tick columns: each row is one multi-select group,
    // its options those columns, and any number of them can be ticked.
    const tickColumn = (x) => x && x.fillable && x.sideways && x.w <= 24 && !(x.choices && x.choices.length >= 2)
    const tickGroups = []
    for (let ci = 0; ci < t.columns.length; ci++) {
      if (!tickColumn(t.columns[ci]) || choiceGroups.some(span => span.includes(t.columns[ci].index))) continue
      let cj = ci
      while (cj + 1 < t.columns.length && tickColumn(t.columns[cj + 1])) cj++
      if (cj > ci) tickGroups.push(t.columns.slice(ci, cj + 1).map(x => x.index))
      ci = cj
    }
    const multi = new Set(tickGroups.flat())
    const inGroup = new Map([...choiceGroups, ...tickGroups].flatMap(span => span.map(k => [k, span])))
    // Column headings that are one generic word repeated over Yes | No pairs ("Location" nine times): the
    // person filling the form decides what each column is, so each heading gets a box to write it in.
    // (The printed word can be made invisible in the PDF, which leaves the heading cell empty to write in.)
    const headingInputs = (() => {
      const cols = t.columns.filter(c => c.caption && c.choices && c.choices.length >= 2)
      const word = cols[0] && String(cols[0].own || '').trim()
      if (cols.length < 3 || !GENERIC_HEADING.test(word) || !cols.every(c => String(c.own || '').trim() === word)) return []
      // The printed heading words, in the band at the top of the table.
      const heads = (pages[t.page] || []).filter(i => String(i.text).trim() === word && i.pdfY <= t.top + 2 && i.pdfY >= t.top - 40)
      return cols.flatMap((c) => {
        const h = heads.find(i => i.x + i.width / 2 >= c.x && i.x + i.width / 2 <= c.x + c.w)
        if (!h) return []
        // The heading cell is short, so its two entries sit one above the other in it.
        const x = h.x - 3, width = h.width + 6
        const bottom = h.pdfY - 2, top = h.pdfY + 11
        const half = (top - bottom) / 2
        return [0, 1].map(k => ({
          id: `f_reg_head_${t.page}_${ti}_${c.index}_${k}_${Date.now().toString(36)}`,
          label: k === 0 ? c.caption : `${c.caption} (line 2)`,
          type: 'text',
          required: false,
          owner: 'requester',
          options: '',
          noDash: true,   // an empty heading stays empty in the finished PDF
          // first entry on the upper half of the cell, second under it
          pdfCoords: { page: t.page, x, y: k === 0 ? bottom + half : bottom, width, height: half - 0.5, pageWidth: sample?.pageWidth, pageHeight: sample?.pageHeight },
        }))
      })
    })()
    const rowFields = t.rows.flatMap((row, ri) => t.columns.flatMap((col, ci) => {
      const span = inGroup.get(ci)
      if (span) {
        if (span[0] !== ci) return []
        const isMulti = multi.has(ci)
        const marks = span.map(k => ({ label: isMulti ? t.columns[k].caption.replace(/,/g, ' ') : t.columns[k].own, t: row.ticks?.[k], cell: row.cells[k] })).filter(m => m.cell)
        if (!marks.length) return []
        const first = marks[0].cell, last = marks[marks.length - 1].cell
        return [{
          id: `f_reg_${t.page}_${ti}_${ri}_${ci}_${Date.now().toString(36)}`,
          label: `${row.title || `Row ${row.number}`} — ${col.group || (isMulti ? 'Checks' : '')}`,
          type: isMulti ? 'checkbox-group' : 'radio',
          required: false,
          owner: 'requester',
          options: marks.map(m => m.label).join(', '),
          pdfCoords: {
            page: t.page,
            x: first.x + 2, y: first.y + 2,
            width: Math.max(12, last.x + last.w - first.x - 4), height: Math.max(8, first.h - 4),
            pageWidth: sample?.pageWidth, pageHeight: sample?.pageHeight,
            rowBox: row.box,
            optionMarks: marks.map(m => {
              const b = m.t || { x: m.cell.x + (m.cell.w - 10) / 2, y: m.cell.y + (m.cell.h - 10) / 2, w: 10, h: 10 }
              return { label: m.label, box: { x: b.x, y: b.y, width: b.w, height: b.h } }
            }),
          },
        }]
      }
      const cell = row.cells[ci]
      if (!cell || !col.caption) return []
      // A column split into Yes | No (or similar) sub-headings is a choice, not
      // free text, and a tick goes under the heading that is picked.
      // (In a grid whose column headings are written in by the person filling the form — "Location" nine
      // times — the cells are not Yes / No ticks but short entries, one per cell.)
      const picks = col.choices && col.choices.length >= 2 && !headingInputs.length ? col.choices : null
      const tick = Math.max(6, Math.min(10, cell.h - 4))
      return [{
        id: `f_reg_${t.page}_${ti}_${ri}_${ci}_${Date.now().toString(36)}`,
        // Named after what the row is about when it says so ("ANGLE GRINDER 4" #1",
        // "5. Condition of PPEs?"); a blank row goes by its number.
        label: `${row.title || `Row ${row.number}`} — ${col.caption}`,
        // The heading printed over this column and its neighbours ("Hardware" over seven
        // columns); the filler draws it once above them, as the form does.
        ...(col.group ? { columnGroup: col.group } : null),
        // Same type down a whole column: a row a little taller than its neighbours
        // (it fits two lines of the printed caption) is still a one-line entry.
        type: picks ? 'radio' : isSignatureLabel(col.caption) ? 'signature' : isDateTimeLabel(col.caption) ? 'datetime' : isTimeLabel(col.caption) ? 'time' : /\bdate\b/i.test(col.caption) ? 'date' : cell.h > 60 ? 'textarea' : 'text',
        required: false,
        owner: 'requester',
        options: picks ? picks.map(c => c.label).join(', ') : '',
        pdfCoords: {
          page: t.page,
          x: cell.x + 2,
          y: cell.y + 2,
          width: Math.max(12, cell.w - 4),
          height: Math.max(8, cell.h - 4),
          pageWidth: sample?.pageWidth,
          pageHeight: sample?.pageHeight,
          // Where this field's whole row sits, so an unused row can be hidden.
          rowBox: row.box,
          ...(picks ? {
            optionMarks: picks.map(c => ({
              label: c.label,
              box: { x: c.x + (c.w - tick) / 2, y: cell.y + (cell.h - tick) / 2, width: tick, height: tick },
            })),
          } : null),
        },
      }]
    }))
    return [...headingInputs, ...rowFields]
  })
  const ratingFields = ratingGrids.flatMap(g => {
    const sample = pages[g.page]?.[0]
    const left = Math.min(...g.rows.flatMap(r => r.cells.map(c => c.x)))
    const right = Math.max(...g.rows.flatMap(r => r.cells.map(c => c.x + c.w)))
    // A written column beside the scale ("Comments"), one entry per row, named after
    // the row it is on.
    const extraFields = (row, i) => (g.extras || []).map((e, ei) => {
      const cell = e.cells[i]
      const name = row.label.replace(/^\d{1,2}[.)]\s+/, '')
      return {
        id: `f_rating_x_${g.page}_${Date.now().toString(36)}_${i}_${ei}`,
        label: `${name} — ${e.caption}`,
        type: 'text',
        required: false,
        owner: 'requester',
        options: '',
        pdfCoords: {
          page: g.page,
          x: cell.x + 2, y: cell.y + 2,
          width: Math.max(12, cell.w - 4), height: Math.max(8, cell.h - 4),
          pageWidth: sample?.pageWidth, pageHeight: sample?.pageHeight,
        },
      }
    })
    return g.rows.flatMap((row, i) => {
      const markSize = Math.max(6, Math.min(14, row.h - 4, ...row.cells.map(c => c.w - 4)))
      // Typeset boxes are already the exact square; drawn cells hold a smaller mark.
      const markBox = (cell) => g.exact
        ? { x: cell.x, y: cell.y, width: cell.w, height: cell.h }
        : {
            x: cell.x + (cell.w - markSize) / 2,
            y: row.y + (row.h - markSize) / 2,
            width: markSize,
            height: markSize,
          }
      return [{
        id: `f_rating_${g.page}_${Date.now().toString(36)}_${i}`,
        label: row.label.replace(/^\d{1,2}[.)]\s+/, ''),
        // A rating row is single-select (one box per question); a grid of
        // interval boxes (km marks) can have several ticked. fillOriginalPdf
        // ticks each chosen option's own box for either type.
        type: g.multi ? 'checkbox-group' : 'radio',
        required: !g.multi,
        owner: 'requester',
        options: g.columns.map(c => c.label).join(', '),
        pdfCoords: {
          page: g.page,
          x: left,
          y: row.y,
          width: right - left,
          height: row.h,
          pageWidth: sample?.pageWidth,
          pageHeight: sample?.pageHeight,
          optionMarks: g.columns.map((c, ci) => ({
            label: c.label,
            box: markBox(row.cells[ci]),
          })),
        },
      }, ...extraFields(row, i)]
    })
  })

  // A PDF that already carries interactive form fields states every field's
  // name, type and exact rectangle, so nothing needs to be inferred. When one
  // does, that is authoritative and the text/geometry heuristics are skipped.
  const acroFields = await readAcroFormFields(acroBytes, { guessType, guessOwner })
  const rows = groupByRow(allItems)
  const fields = []
  let currentSectionOwner = 'requester'
  // A row borrowed as the next row's Yes/No (or other short choice list) —
  // see the lookahead below — must not also be walked as its own row of
  // labels afterward, or "Yes"/"No" would each additionally show up as
  // their own one-word phantom fields.
  const consumedRowIdxs = new Set()

  for (let i = 0; i < rows.length; i++) {
    if (consumedRowIdxs.has(i)) continue
    const row = rows[i]
    const rowFullText = row.map(r => r.text).join(' ')

    // Track which section we're in (requester vs approver)
    const sectionOwner = detectSectionOwner(rowFullText)
    if (sectionOwner) currentSectionOwner = sectionOwner

    // A second/third-column label is routinely merged with its own trailing
    // blank into one text run ("Email: ___________________________", or
    // "NTN# _______________________________" — some forms use '#' rather
    // than ':' for the same purpose) — that never ends with the separator
    // itself (it ends with the blank), so it used to be invisible as a
    // column boundary entirely and silently vanished into whatever label
    // came before it on the row instead of becoming its own field. Pulling
    // the part before whichever separator comes first out separately lets
    // it still be recognised.
    const extractEmbeddedLabel = (text) => {
      const t = text.trim()
      const colonIdx = t.indexOf(':')
      const hashIdx = t.indexOf('#')
      const candidates = [colonIdx, hashIdx].filter(n => n >= 0)
      if (!candidates.length) return null
      const sepIdx = Math.min(...candidates)
      if (sepIdx === t.length - 1) return null
      const before = t.slice(0, sepIdx).trim()
      return isLabelLike(`${before}:`) ? before : null
    }

    // Every label in the row is a candidate, not just the leftmost — forms are
    // routinely two- or three-column ("Date of Issue: ___   NCR No: ___"), and
    // taking only row[0] silently dropped every right-hand field.
    // Later items must end with ':' (or embed one, per above) to qualify,
    // which distinguishes a real second-column label from a checkbox option
    // word sitting on the same line.
    // A numbered question's own "4." sometimes lands as its own separate
    // text item rather than merged with the sentence that follows it — too
    // short to be a label itself (fails the length-3 floor), but it means
    // the real question text right after it is effectively starting the
    // row's content, the same as if it were idx 0.
    const isBareNumbering = (t) => /^\d{1,2}[.)]$/.test(t.trim())
    const labelIdxs = row
      .map((item, idx) => ({ item, idx }))
      .filter(({ item, idx }) => {
        if (isNoise(item.text)) return false
        const precededByBareNumber = idx === 1 && isBareNumbering(row[0]?.text || '')
        // Re-attach the "4." when testing whether this reads as a label —
        // isLabelLike's own numbered-list branch only recognises one when
        // the digit is part of the same string, which it isn't here (the
        // two are separate items); tested alone, a long question just fails
        // the short Title-Case branch's 7-word cap instead.
        const testText = precededByBareNumber ? `${row[0].text.trim()} ${item.text.trim()}` : item.text
        if (!isLabelLike(testText) && !extractEmbeddedLabel(item.text)) return false
        return idx === 0 || precededByBareNumber || item.text.trim().endsWith(':') || /\bNo\.$/.test(item.text.trim()) || extractEmbeddedLabel(item.text)
      })

    for (const { item: labelItem, idx } of labelIdxs) {
      if (inRatingGrid(labelItem.page, labelItem.pdfY, labelItem.x, labelItem.width)) continue
      if (isTableTitle(labelItem.page, labelItem.text, labelItem.x, labelItem.width, labelItem.pdfY)) continue
      // A word of the form's own title, wrapped onto a second line inside the
      // letterhead ("Employee's Document / Checklist" beside "Title" … "Code").
      if (inLetterhead(labelItem)) continue
      if (isCaptionUnderRule(labelItem, allItems)) continue
      if (listHeadings.has(allItems.find(a => a.page === labelItem.page && a.x === labelItem.x && a.pdfY === labelItem.pdfY && a.text === labelItem.text))) continue
      // Clean label: an embedded label ("Email: ____") uses the part before
      // its own colon; otherwise the normal strip-trailing-colon cleanup.
      const embedded = extractEmbeddedLabel(labelItem.text)
      const label = (embedded ?? labelItem.text)
        .replace(/^\d{1,2}[.)]\s+/, '')
        .replace(/:$/, '').replace(/\s*\(.*?\)\s*$/, '').trim()
      if (!label || label.length < 3) continue

      // Skip section-level headings that slipped through
      if (/^(document change request details|impact analysis|request approval|closing details|corrective action request|section [a-c])/i.test(label)) continue

      // Items between this label and the next label on the row. These are the
      // form's own printed choices ("Minor  Major  Observation"), so they are
      // NOT run through isNoise here — that filter exists to stop such words
      // becoming fields, and it was also swallowing them as options, which is
      // why choice lists came through with no options at all.
      const nextLabelIdx = labelIdxs.find(l => l.idx > idx)?.idx ?? row.length
      const between = row.slice(idx + 1, nextLabelIdx)
      // A run of underscores/dots/dashes anywhere in the text is always
      // blank-fill, never a printed option word ("Minor"/"Yes"/"Urgent"
      // never contains one) — without this, a label whose own value blank
      // sat in the same row-slice (every other field's blank line too, on a
      // form that packs several "Label: ____" pairs onto one visual row)
      // was being read as a multi-choice list of nonsense options built
      // from underscore runs.
      const isBlankFill = (t) => /^[_.․‥…\-—–\s]+$/.test(t) || /[_.․‥…\-—–]{3,}/.test(t)
      let optionItems = between.filter(r => {
        const t = r.text.trim()
        return t && t.length < 40 && !t.endsWith(':') && !/^\d{1,2}[/-]/.test(t) && !isBlankFill(t)
      })

      // Many forms print a question's choices ("Yes   No") on the line
      // below it rather than beside it — the same-row scan above can never
      // see those. Only borrowed when this label was the last thing on its
      // own row (so a genuinely different field's label on the same row
      // never loses its own options to this) and the next row is short and
      // plain, so a wrapped continuation of this label or the next real
      // field's own label is never mistaken for a choice list.
      let optionsFromNextRow = false
      if (optionItems.length < 2 && idx === row.length - 1 && i + 1 < rows.length && !consumedRowIdxs.has(i + 1) &&
          !rows[i + 1].some(r => inRatingGrid(r.page, r.pdfY))) {
        const nextRow = rows[i + 1]
        const candidates = nextRow.filter(r => {
          const t = r.text.trim()
          // isNoise excludes a bare 1-2 digit number (normally a stray page
          // number) — but a short row of them right under a rating question
          // ("1 2 3 4 5") is exactly the kind of choice list this is meant
          // to find, so a short number is let through here even though it
          // still can't become a label by itself anywhere else.
          const isShortNumber = /^\d{1,2}$/.test(t)
          return t && t.length < 40 && !t.endsWith(':') && !t.endsWith('?') && (isShortNumber || !isNoise(t)) && !isBlankFill(t)
        })
        if (candidates.length === nextRow.length && candidates.length >= 2 && candidates.length <= 6) {
          optionItems = candidates
          optionsFromNextRow = true
          consumedRowIdxs.add(i + 1)
        }
      }

      // A caption printed in its own drawn cell with an empty cell beside it ("Time:" |
      // box) is a label for that box, read from the drawn cells. The next captions along
      // the row ("Location", "No. of Participants") are other cells' captions, not choices.
      if (optionItems.length >= 2) {
        const rects = geometry[labelItem.page]?.rects || []
        // The cell holding the text may be a shaded block drawn a little narrower than
        // its real cell, so every box around the text is tried, with some slack.
        const around = rects.filter(r => labelItem.x >= r.x - 1 && labelItem.x + labelItem.width <= r.x + r.w + 1 &&
          labelItem.pdfY >= r.y - 1 && labelItem.pdfY <= r.y + r.h)
        const beside = around.map(r => cellRightOf(r, rects, { gapTol: 14 })).find(Boolean)
        if (beside && !textInsideBox(beside, labelItem.page)) {
          if (optionsFromNextRow) consumedRowIdxs.delete(i + 1)   // that row is not this label's answers
          continue
        }
      }

      let type = guessType(label)
      // Two or more printed choices next to the label means it's a choice
      // field. guessType's "dropdown" wording wins (single-select labels like
      // Category/Priority/Status); anything else becomes a checkbox group.
      if (optionItems.length >= 2 && type !== 'dropdown') type = 'checkbox-group'
      if (type === 'dropdown' && optionItems.length < 2) type = 'text'

      const owner = guessOwner(label, currentSectionOwner)
      const isChoice = type === 'checkbox-group' || type === 'dropdown'

      const geom = geometry[labelItem.page] || {}
      // valueBoxFor always anchors to the label's own row — correct for a
      // same-row value, but a choice field whose options live on the row
      // below was landing its box (and the field's on-page position in the
      // editor) up on the label's row instead of down where the options
      // actually are. Anchor to the first option's own row position instead
      // whenever that's where this field's options really came from.
      let coords = optionsFromNextRow
        ? {
            page: labelItem.page,
            pageWidth: labelItem.pageWidth,
            pageHeight: labelItem.pageHeight,
            x: optionItems[0].x,
            y: optionItems[0].pdfY - 1,
            width: Math.max(MIN_USABLE_WIDTH, optionItems[optionItems.length - 1].x + optionItems[optionItems.length - 1].width - optionItems[0].x),
            height: VALUE_BOX_HEIGHT,
          }
        : embedded
          ? (() => {
              // valueBoxFor positions the value after the label item's own
              // full width — right for a plain label, but an embedded label
              // ("Email: ___________________________") already spans past
              // its own blank, so "after the label" landed the box off to
              // the right of empty space instead of on the blank itself.
              // Estimate the blank's start from where the colon falls
              // within the merged string (PDF text isn't monospace, so this
              // is approximate — close enough for the admin to nudge in the
              // position editor rather than not finding the field at all).
              const t = labelItem.text.trim()
              // Whichever separator (':' or '#') extractEmbeddedLabel found
              // — reusing its own result keeps this in step with it rather
              // than re-deciding which character it was.
              const sepIdx = embedded.length
              const charWidth = labelItem.width / Math.max(t.length, 1)
              const offsetX = Math.round((sepIdx + 1) * charWidth)
              return {
                page: labelItem.page,
                pageWidth: labelItem.pageWidth,
                pageHeight: labelItem.pageHeight,
                x: labelItem.x + offsetX + 2,
                y: labelItem.pdfY + 2 - VALUE_BOX_HEIGHT + VALUE_FONT_SIZE,
                width: Math.max(MIN_USABLE_WIDTH, labelItem.width - offsetX - 4),
                height: VALUE_BOX_HEIGHT,
              }
            })()
          : valueBoxFor(labelItem, geom, row[nextLabelIdx])

      // A label whose own row has no real value (nothing after it, or just
      // a typed blank) with more blank-only rows directly beneath it is a
      // multi-line answer, not a one-line one — matching the user's own
      // "this blank continues on the next line" marking. Not tried for a
      // choice field (it already has its own meaning for what follows) or
      // when the row had a real same-row value (a short answer next to its
      // own label shouldn't swallow unrelated blank lines further down the
      // page that belong to the next question).
      //
      // isBlankFill itself is deliberately loose ("contains a long run of
      // underscores anywhere") because it only has to rule something OUT as
      // an option word there — "Designation: ____" rightly fails that test
      // too. Here the question is the opposite one, "is this row nothing
      // BUT blank", so it needs the strict, whole-string version — the loose
      // one was swallowing a real neighbouring "Label: ____" row as if it
      // were just another continuation line of blank space.
      // A signature centres on its line, so its box is the line itself — the typed
      // rule right after the label — not the stretch of page to the right of it.
      if (type === 'signature' && !embedded) {
        const rule = allItems
          .filter(r => r.page === labelItem.page && RULE_RUN.test(r.text) &&
            Math.abs(r.pdfY - labelItem.pdfY) <= 3 && r.x >= labelItem.x + labelItem.width - 2 && r.width >= 20)
          .sort((a, b) => a.x - b.x)[0]
        if (rule) coords = { ...coords, x: rule.x + 1, width: rule.width - 2 }
      }

      const isPureBlank = (t) => /^[_.․‥…\-—–\s]*$/.test(t)
      if (!isChoice && !optionsFromNextRow && between.every(r => isPureBlank(r.text.trim()))) {
        let lastRowIdx = i
        let j = i + 1
        while (j < rows.length && !consumedRowIdxs.has(j)) {
          const candidateRow = rows[j]
          const isPureBlankRow = candidateRow.length > 0 && candidateRow.every(r => isPureBlank(r.text.trim()))
          if (!isPureBlankRow) break
          consumedRowIdxs.add(j)
          lastRowIdx = j
          j++
        }
        if (lastRowIdx > i) {
          // Top edge stays where the single-line box already put it; the
          // bottom edge drops to the last absorbed line, same -3 baseline
          // offset valueBoxFor itself uses so the two line up consistently.
          const topY = coords.y + coords.height
          const lastRow = rows[lastRowIdx]
          const bottomY = Math.min(...lastRow.map(r => r.pdfY)) - 3
          coords = { ...coords, y: bottomY, height: Math.max(VALUE_BOX_HEIGHT, topY - bottomY) }
          type = 'textarea'
        }
      }

      // Remember where each printed choice sits so the overlay ticks the
      // selected ones in place instead of writing a comma-separated list on
      // top of the form's own option text. When the form draws a tick box,
      // the mark goes inside it.
      if (isChoice && optionItems.length >= 2) {
        coords.optionMarks = optionItems.map(r => {
          const box = tickBoxNearText(r, geom.squares)
          return box
            ? { label: r.text.trim(), box: { x: box.x, y: box.y, width: box.w, height: box.h } }
            : { label: r.text.trim(), x: r.x, y: r.pdfY, height: Math.max(r.height, 8) }
        })
      }

      fields.push({
        id: `f_imported_${Date.now()}_${fields.length}`,
        label,
        type,
        required: owner === 'requester',
        owner,
        options: isChoice && optionItems.length >= 2
          ? optionItems.map(r => r.text.trim()).join(', ')
          : '',
        pdfCoords: coords,
      })
    }
  }

  // ── Fields from the form's empty drawn areas ───────────────────────────────
  // This is the general pass: whatever the layout, an empty box or an unused
  // rule on a blank form is somewhere a value goes. It names each one from the
  // form's own text, so it works on register logs, labelled forms and mixtures
  // alike without recognising any particular design.
  const regionFields = []

  geometry.forEach((geom, pageIdx) => {
    const items = pages[pageIdx] || []
    const sample = items[0]
    const regions = detectInputRegions(geom.rects || [], geom.hlines || [], items)
      .filter(r => !inRatingCell(pageIdx, r) && !inRatingFrame(pageIdx, r))
    if (!regions.length) return

    // Regions sharing a heading are rows of one column, so they are numbered
    // down the page ("Originator" 1..14) rather than left as duplicates.
    const named = regions.map(region => ({ region, label: labelForRegion(region, items) }))
    const columnCounts = new Map()
    for (const n of named) {
      if (n.label?.from !== 'above') continue
      const key = n.label.text.toLowerCase().trim()
      columnCounts.set(key, (columnCounts.get(key) || 0) + 1)
    }
    const rowSeen = new Map()

    named
      .sort((a, b) => b.region.y - a.region.y || a.region.x - b.region.x)
      .forEach(({ region, label }, idx) => {
        let caption = (label?.text || '').replace(/[:\-\s]+$/, '').replace(/\s+/g, ' ').trim()
        // The line under a list whose answer says "(specify reason)" is where that
        // reason is written: named after that answer, not after the whole list.
        const specify = /\(specify[^)]*\)/i.test(caption) &&
          items.filter(t => /\(specify[^)]*\)/i.test(t.text) && t.pdfY >= region.y && t.pdfY - region.y <= 40)
            .sort((a, b) => a.pdfY - b.pdfY)[0]
        if (specify) caption = specify.text.replace(/^[a-h0-9]{1,2}[.)]\s*/i, '').replace(/[,;:\s]+$/, '').trim()
        // Spare room in a letterhead cell (a form title that wraps onto two lines
        // leaves the rest of its cell empty). Printed, never filled in.
        if (inLetterhead({ page: pageIdx, pdfY: region.y + region.h / 2 })) return
        // The empty cell beside the letterhead's Code / Issue Date value (where the
        // logo sits) takes that value as its caption. It is printed on every form
        // and never filled in.
        if (/^FM-\d{3}-\d{2}$/i.test(caption) || /^\d{1,2}-[A-Za-z]{3}-\d{2,4}$/.test(caption)) return
        // The letterhead read as one run ("Title Code Equipment Checklist FM-015-05",
        // "Issue Date Issue 30-Aug-2019"): printed on every form, never filled in.
        if (/\bFM-\d{3}-\d{2}\b/i.test(caption) || /pre[a-z]{3,4}r tubular/i.test(caption) || /tubular inspection service/i.test(caption) ||
            (/\bissue\b/i.test(caption) && /\b\d{1,2}-[A-Za-z]{3}-\d{2,4}\b/.test(caption))) return
        // A table's printed title in capitals ("POWER TOOLS/GENERAL EQUIPMENTS") over a
        // table with nothing else drawn on it is a heading, not something to fill in.
        if (isTableTitle(pageIdx, caption, region.x, region.w, region.y)) return

        // A box named only by a sign ("PERCENTAGE OF CERTIFICATION [ ] = [ ]" leaves the "=" beside it) that
        // sits on a field the label scan already read is that field, not a second one.
        if (caption && !/[A-Za-z0-9]/.test(caption) && fields.some(f => {
          const c = f.pdfCoords
          return c && c.page === pageIdx && c.x < region.x + region.w && c.x + c.width > region.x &&
            c.y < region.y + region.h && c.y + c.height > region.y
        })) return

        let name = caption || `Field ${idx + 1}`

        if (label?.from === 'above') {
          const key = label.text.toLowerCase().trim()
          if ((columnCounts.get(key) || 0) > 1) {
            const n = (rowSeen.get(key) || 0) + 1
            rowSeen.set(key, n)
            name = `Row ${n} — ${caption}`
          }
        }

        regionFields.push({
          id: `f_area_${pageIdx}_${idx}_${Date.now().toString(36)}`,
          label: name,
          // Headings are not sentences, so the label heuristics misread them
          // ("Document Name" as a person). Only shape and dates read reliably.
          type: isSignatureLabel(caption) ? 'signature' : isDateTimeLabel(caption) ? 'datetime' : isTimeLabel(caption) ? 'time' : /\bdate\b/i.test(caption) ? 'date'
            : region.h > LINE_TALL ? 'textarea'
            : 'text',
          required: false,
          owner: 'requester',
          options: '',
          pdfCoords: {
            page: pageIdx,
            x: region.x + 3,
            y: region.y + 2,
            width: Math.max(12, region.w - 6),
            height: Math.max(8, region.h - 4),
            pageWidth: sample?.pageWidth,
            pageHeight: sample?.pageHeight,
          },
        })
      })
  })

  // Both passes' results are kept — the drawn-area pass used to unconditionally
  // replace the label scan's entire result the moment it found anything at
  // all, on forms with no stroked geometry in the body (typed underscore
  // blanks, glyph checkboxes — a Word-exported form, not a drawn one) the only
  // thing with real vector geometry is often the letterhead's bordered table,
  // so that one unrelated hit would wipe out every field the label scan had
  // already found correctly. Label-scan fields are pushed first so the dedup
  // step below keeps that version whenever both passes land on the same box
  // (same label text) — the prior "merging produced two fields" problem it
  // was replaced to avoid — while a region the label scan never saw at all
  // still comes through.
  // Rating rows go where they fall on the page, not after everything else.
  // fields are in reading order here, so the first one that starts lower than
  // the grid is where it belongs.
  for (const g of ratingGrids) {
    const mine = ratingFields.filter(f => f.pdfCoords.page === g.page &&
      f.pdfCoords.y >= g.bottom - 2 && f.pdfCoords.y <= g.top)
    const at = fields.findIndex(f => {
      const c = f.pdfCoords || {}
      return c.page > g.page || (c.page === g.page && (c.y + (c.height || 0)) < g.bottom)
    })
    fields.splice(at < 0 ? fields.length : at, 0, ...mine)
  }
  for (const lf of listFields) {
    const at = fields.findIndex(f => {
      const c = f.pdfCoords || {}
      return c.page > lf.pdfCoords.page || (c.page === lf.pdfCoords.page && c.y + (c.height || 0) < lf.pdfCoords.y)
    })
    fields.splice(at < 0 ? fields.length : at, 0, lf)
  }
  for (const t of sectionedTables) {
    const mine = sectionFields.filter(f => f.pdfCoords.page === t.page &&
      f.pdfCoords.y >= t.bottom - 2 && f.pdfCoords.y <= t.top)
    const at = fields.findIndex(f => {
      const c = f.pdfCoords || {}
      return c.page > t.page || (c.page === t.page && (c.y + (c.height || 0)) < t.bottom)
    })
    fields.splice(at < 0 ? fields.length : at, 0, ...mine)
  }
  for (const t of registerTables) {
    const mine = registerFields.filter(f => f.pdfCoords.page === t.page &&
      f.pdfCoords.y >= t.bottom - 2 && f.pdfCoords.y <= t.top)
    const at = fields.findIndex(f => {
      const c = f.pdfCoords || {}
      return c.page > t.page || (c.page === t.page && (c.y + (c.height || 0)) < t.bottom)
    })
    fields.splice(at < 0 ? fields.length : at, 0, ...mine)
  }
  // A YES cell and a NO cell on the same line are one Yes / No choice ("Was the drill
  // successful?  YES [ ]  NO [ ]"): ticked in the box of the one picked.
  for (let i = regionFields.length - 1; i >= 0; i--) {
    const yes = regionFields[i]
    if (!/^yes$/i.test(yes.label)) continue
    const noAt = regionFields.findIndex(r => /^no$/i.test(r.label) && r.pdfCoords.page === yes.pdfCoords.page &&
      Math.abs(r.pdfCoords.y - yes.pdfCoords.y) <= 6)
    if (noAt < 0) continue
    const no = regionFields[noAt]
    const page = yes.pdfCoords.page
    const line = (pages[page] || []).filter(t => Math.abs(t.pdfY - (yes.pdfCoords.y + yes.pdfCoords.height / 2)) <= 8 &&
      t.x + t.width <= Math.min(yes.pdfCoords.x, no.pdfCoords.x) && !/^(yes|no)$/i.test(t.text.trim()))
      .sort((a, b) => a.x - b.x).map(t => t.text.trim()).join(' ').replace(/\s+/g, ' ').trim()
    const mark = (r, text) => {
      const c = r.pdfCoords, size = Math.max(6, Math.min(12, c.height - 4, c.width - 4))
      return { label: text, box: { x: c.x + (c.width - size) / 2, y: c.y + (c.height - size) / 2, width: size, height: size } }
    }
    const first = yes.pdfCoords.x < no.pdfCoords.x ? yes : no, second = first === yes ? no : yes
    regionFields[Math.min(i, noAt)] = {
      ...first,
      label: line.replace(/[:?\s]+$/, '') || 'Yes / No',
      type: 'radio',
      options: 'Yes, No',
      pdfCoords: {
        ...first.pdfCoords,
        x: first.pdfCoords.x, width: second.pdfCoords.x + second.pdfCoords.width - first.pdfCoords.x,
        optionMarks: first === yes ? [mark(yes, 'Yes'), mark(no, 'No')] : [mark(no, 'Yes'), mark(yes, 'No')],
      },
    }
    regionFields.splice(Math.max(i, noAt), 1)
    // The label scan read the same question as a checkbox group of the words YES / NO;
    // the drawn boxes are the better reading.
    const merged = regionFields[Math.min(i, noAt)]
    const same = fields.findIndex(x => x.type === 'checkbox-group' && x.pdfCoords?.page === page &&
      x.label.toLowerCase().replace(/[:?\s]+$/, '') === merged.label.toLowerCase())
    if (same >= 0) fields.splice(same, 1)
  }
  // A footer of captions side by side in boxes of their own ("Risk Assessment conducted
  // by | Reviewed by | Approved by"): nothing is drawn to write in, so each caption is a
  // name to be entered in the space just under its box.
  // A "label" that is really several columns' headings run together (over 110 characters,
  // read from the label scan) is the table's header, not a field.
  for (let i = fields.length - 1; i >= 0; i--) {
    if (/^f_(imported|area)_/.test(String(fields[i].id)) && String(fields[i].label).length > 110) fields.splice(i, 1)
    // The company name printed over the form (spelled however the form spells it) is its heading, not a box.
    else if (/^f_(imported|area)_/.test(String(fields[i].id)) && /tubular inspection service/i.test(String(fields[i].label))) fields.splice(i, 1)
  }
  const signoffFields = []
  geometry.forEach((geom, pageIdx) => {
    const cells = (geom.rects || []).filter(r => r.w >= 40 && r.h >= 14 && r.h <= 60)
    const caps = []
    for (const r of cells) {
      const inside = (pages[pageIdx] || []).filter(t => t.x + t.width > r.x + 1 && t.x < r.x + r.w - 1 && t.pdfY > r.y - 1 && t.pdfY < r.y + r.h - 1)
      const text = inside.map(t => t.text.trim()).join(' ').replace(/\s+/g, ' ').trim()
      if (!text || !/\bby$/i.test(text) || text.length > 40) continue
      if (caps.some(c => Math.abs(c.r.x - r.x) <= 2 && Math.abs(c.r.y - r.y) <= 2)) continue
      caps.push({ r, text })
    }
    for (const c of caps) {
      const row = caps.filter(o => Math.abs(o.r.y - c.r.y) <= 3)
      if (row.length < 2) continue
      if (signoffFields.some(f => f.label === c.text && f.pdfCoords.page === pageIdx)) continue
      // Only when no box of this form lies just under it to write in.
      const sample = pages[pageIdx]?.[0]
      signoffFields.push({
        id: `f_signoff_${pageIdx}_${signoffFields.length}_${Date.now().toString(36)}`,
        label: c.text,
        type: 'employee',
        required: false,
        owner: 'requester',
        options: '',
        pdfCoords: {
          page: pageIdx, x: c.r.x + 2, y: Math.max(4, c.r.y - 18), width: Math.max(12, c.r.w - 4), height: 14,
          pageWidth: sample?.pageWidth, pageHeight: sample?.pageHeight,
        },
      })
    }
  })
  if (signoffFields.length) {
    const names = new Set(signoffFields.map(f => f.label.toLowerCase()))
    for (let i = fields.length - 1; i >= 0; i--) if (names.has(String(fields[i].label).toLowerCase().replace(/[:\s]+$/, ''))) fields.splice(i, 1)
    fields.push(...signoffFields)
  }
  for (let i = regionFields.length - 1; i >= 0; i--) if (String(regionFields[i].label).length > 110) regionFields.splice(i, 1)
  // Cells of a captioned table's own heading block, up to the letterhead above it: column
  // captions drawn as cells, a "Site -" bar, a band of group headings. They carry no
  // answer — the table's columns already name them — so a box whose name is a piece of
  // those captions (or that never got a name) is not a field.
  for (let i = regionFields.length - 1; i >= 0; i--) {
    const f = regionFields[i], c = f.pdfCoords
    const base = String(f.label).replace(/\s+\d+$/, '').trim().toLowerCase()
    registerTables.forEach(t => {
      if (t.page !== c.page || t.headerless) return
      const left = t.columns[0].x, right = t.columns[t.columns.length - 1].x + t.columns[t.columns.length - 1].w
      if (!(c.y >= t.bottom - 60 && c.y <= t.top + 90 && c.x < right && c.x + c.width > left)) return
      const captions = t.columns.map(k => String(k.caption || '').toLowerCase()).join(' ')
      const lh = letterheads[c.page]
      const inLetter = lh && c.y >= lh.bottom - 6 && c.y <= lh.top + 14 && String(f.id).startsWith('f_area_') && f.type === 'text'
      if (/^field \d+$/i.test(f.label) || (base.length > 2 && captions.includes(base)) || inLetter) regionFields.splice(i, 1)
    })
  }
  fields.push(...regionFields)

  // An "OK" cell and a "Not OK" cell of the same heading on the same row ("Cleaning" over
  // OK | Not OK) are one choice, not two boxes to type in: one field, the mark going in
  // the box of the one picked.
  for (let i = fields.length - 1; i >= 0; i--) {
    const ok = fields[i]
    const m = /^(.*?)\s*OK$/.exec(String(ok.label))
    if (!m || /\bnot\s*$/i.test(m[1]) || !ok.pdfCoords || /^(radio|checkbox-group)$/.test(ok.type)) continue
    const stem = m[1]
    const notAt = fields.findIndex(r => r !== ok && r.pdfCoords && r.pdfCoords.page === ok.pdfCoords.page &&
      !/^(radio|checkbox-group)$/.test(r.type) &&
      String(r.label).toLowerCase() === `${stem} Not OK`.trim().toLowerCase() &&
      Math.abs(r.pdfCoords.y - ok.pdfCoords.y) <= 6)
    if (notAt < 0) continue
    const no = fields[notAt]
    const mark = (r, text) => {
      const c = r.pdfCoords, size = Math.max(6, Math.min(12, c.height - 4, c.width - 4))
      return { label: text, box: { x: c.x + (c.width - size) / 2, y: c.y + (c.height - size) / 2, width: size, height: size } }
    }
    const first = ok.pdfCoords.x < no.pdfCoords.x ? ok : no, second = first === ok ? no : ok
    const keep = Math.min(i, notAt)
    fields[keep] = {
      ...first,
      label: stem || 'OK / Not OK',
      type: 'radio',
      options: 'OK, Not OK',
      pdfCoords: {
        ...first.pdfCoords,
        x: first.pdfCoords.x, width: second.pdfCoords.x + second.pdfCoords.width - first.pdfCoords.x,
        optionMarks: first === ok ? [mark(ok, 'OK'), mark(no, 'Not OK')] : [mark(no, 'OK'), mark(ok, 'Not OK')],
      },
    }
    fields.splice(Math.max(i, notAt), 1)
  }

  // Deduplicate by label (table structures repeat the same label text, and a
  // box both passes independently found carries the same label from each).
  // Two fields with one name but standing in different places are two inputs (a
  // "Designation" under "Prepared by" and another under "Reviewed"), so a repeat
  // is dropped only when it sits on the first one; otherwise it is kept and
  // numbered.
  const seen = new Map()
  const deduped = fields.filter(f => {
    const key = f.label.toLowerCase()
    const c = f.pdfCoords || {}
    const placed = seen.get(key)
    if (!placed) { seen.set(key, [{ ...c, n: 1, field: f }]); return true }
    const same = placed.find(o => o.page === c.page &&
      Math.abs((o.x || 0) - (c.x || 0)) <= 80 && Math.abs((o.y || 0) - (c.y || 0)) <= 12)
    if (same) {
      // The label scan can land on a sliver beside its caption (27pt of a 190pt cell).
      // The drawn cell is the real input, so it takes over the earlier field's place.
      const area = (k) => (k.width || 0) * (k.height || 0)
      if (String(f.id).startsWith('f_area_') && same.field && same.field.type === f.type && area(c) > area(same) * 2.5) {
        same.field.pdfCoords = f.pdfCoords
        Object.assign(same, c)
      }
      return false
    }
    placed.push({ ...c, n: placed.length + 1 })
    f.label = `${f.label} ${placed.length}`
    return true
  })

  // Check if this is a known PTIS form (has hand-built fields + print layout)
  const fullText = allItems.map(i => i.text).join(' ')
  const matched = KNOWN_FORMS.find(f => f.pattern.test(fullText))
  const detectedFormCode = matched ? matched.code : null

  // Even for forms we don't have bespoke handling for, PTIS's own form
  // codes all follow "FM-###-##" — capture that generically so the generic
  // print layout can still show a proper Title/Code header instead of
  // leaving the Code blank.
  const anyCodeMatch = fullText.match(/FM-\d{3}-\d{2}/i)
  const detectedAnyCode = anyCodeMatch ? anyCodeMatch[0].toUpperCase() : null

  return {
    pages,
    // A real form definition beats anything inferred, so it wins outright.
    // A signature is centred on its line by default.
    fields: (acroFields.length ? acroFields : deduped).map(f =>
      (f.type === 'signature' && f.pdfCoords && !f.pdfCoords.align
        ? { ...f, pdfCoords: { ...f.pdfCoords, align: 'center' } }
        : f)),
    fieldSource: acroFields.length ? 'acroform' : 'detected',
    detectedFormCode,
    detectedAnyCode,
    allItems,
    geometry,
    hasAcroForm: acroFields.length > 0,
  }
}

// ── Coordinate enrichment for pre-defined seed fields ─────────────────────────
// When a recognized PTIS form is uploaded, seed fields don't have pdfCoords.
// This function matches each seed field label to the closest extracted text
// item and assigns coordinates so pdf-lib can overlay values on the original PDF.
// How closely a preset field's label must match printed text before its
// position is trusted. Exposed so it can be measured against real forms
// rather than picked by feel.
export const DEFAULT_MATCH_THRESHOLD = 0.5

export function enrichSeedFieldsWithCoords(
  seedFields, allItems, geometry = [], matchThreshold = DEFAULT_MATCH_THRESHOLD,
) {
  const norm = (s) => String(s)
    .toLowerCase()
    // Parenthetical text on a form is an instruction to the person filling it
    // in ("(to be filled in by the concerned functional head)"), not part of
    // the label. Left in, it dilutes the label so badly that a page heading
    // can out-match the label it actually belongs to.
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const toWords = (s) => norm(s).split(' ').filter(w => w.length > 2)

  // Digits carry the distinguishing information in repeated-row labels
  // ("Item 3 — Description"), so they are compared separately from words.
  const numbersIn = (s) => (String(s).match(/\d+/g) || [])

  const NO_MATCH = { score: 0, coverage: 0 }
  const scoreMatch = (fieldLabel, itemText) => {
    const fw = toWords(fieldLabel)
    const iw = toWords(itemText)
    if (!fw.length || !iw.length) return NO_MATCH

    // A row-numbered field must only ever match text carrying the same number.
    // Without this, all eight "Item N — Description" fields score a perfect
    // match against the single "Item Description" column header and stack on
    // top of each other, and "Item 1 — Date Issued" happily matches the
    // "Issue Date" in the page header.
    const fieldNums = numbersIn(fieldLabel)
    if (fieldNums.length) {
      const itemNums = numbersIn(itemText)
      if (!fieldNums.every(n => itemNums.includes(n))) return NO_MATCH
    }

    const overlap = fw.filter(w => iw.some(iw2 => iw2.includes(w) || w.includes(iw2))).length
    return {
      // How much of the field's label the printed text accounts for.
      score: overlap / fw.length,
      // How much of the printed text the field accounts for. Without this,
      // "Corrective Action" matches the page title "Corrective Action Request
      // Form" just as strongly as the real "Corrective Action:" label, and the
      // value can end up printed across the header.
      coverage: overlap / iw.length,
    }
  }

  const pageWidth = allItems[0]?.pageWidth || 595

  // ── Pass 1: numbered table cells ────────────────────────────────────────────
  // Their labels ("Item 3 — Description") have nothing to match in the page
  // text, so the drawn grid is the only thing that can place them — and it
  // needs no guessing at all.
  const out = seedFields.map(field => {
    if (field.pdfCoords) return { ...field }
    const cell = cellForSeriesField(field.label, geometry)
    if (!cell) return { ...field }
    const pg = allItems.find(it => it.page === cell.page)
    return {
      ...field,
      pdfCoords: { ...cell, pageWidth: pg?.pageWidth, pageHeight: pg?.pageHeight },
    }
  })

  // ── Pass 2: match remaining fields to printed labels ────────────────────────
  // Scored globally and assigned best-first, NOT field-by-field. Assigning in
  // field order lets an early field take a label that suits a later one far
  // better ("Target Date" grabbing "Reporting Date:"), and because each label
  // can only be used once that mistake then cascades down the whole form,
  // shifting every following value into the wrong row.
  const xRangeFor = (fieldId = '') => {
    // Section C of the CAR form is three side-by-side follow-up columns whose
    // printed labels are identical, so only x position tells them apart.
    if (/_fu1_/.test(fieldId)) return [0, pageWidth * 0.38]
    if (/_fu2_/.test(fieldId)) return [pageWidth * 0.38, pageWidth * 0.68]
    if (/_fu3_/.test(fieldId)) return [pageWidth * 0.68, pageWidth]
    return [0, pageWidth]
  }

  // Printed labels are short. Prose that merely mentions the same words — a
  // note like "Priority of Change Implementation ... can be interpreted as
  // follows:" on a later page — would otherwise score a full match and pull
  // the value onto the wrong page entirely.
  const MAX_LABEL_CHARS = 80

  const pairs = []
  for (const field of out) {
    if (field.pdfCoords) continue
    const [xMin, xMax] = xRangeFor(field.id)
    const fieldNorm = norm(field.label)
    for (const item of allItems) {
      if (item.x < xMin || item.x > xMax) continue
      if (item.text.length > MAX_LABEL_CHARS) continue
      const { score, coverage } = scoreMatch(field.label, item.text)
      // A weak match is worse than none: a value dropped somewhere plausible
      // but wrong is easy to miss, whereas an unplaced field is reported and
      // can be positioned in the editor.
      if (score >= matchThreshold) {
        pairs.push({ field, item, score, coverage, exact: norm(item.text) === fieldNorm })
      }
    }
  }
  // Best label match first; ties go to the printed text that the field
  // explains most fully, which is what keeps a heading from beating the
  // actual label it happens to contain.
  pairs.sort((a, b) =>
    b.score - a.score ||
    // An exact reading of the label beats a phrase that merely contains it:
    // "Change Requested By" must take "CHANGE REQUESTED BY:", not the equally
    // well-scoring "CHANGE REQUEST #:" heading a row above it.
    (b.exact ? 1 : 0) - (a.exact ? 1 : 0) ||
    b.coverage - a.coverage ||
    b.field.label.length - a.field.label.length)

  const takenFields = new Set()
  const takenItems = new Set()

  for (const { field, item } of pairs) {
    if (takenFields.has(field.id) || takenItems.has(item)) continue
    takenFields.add(field.id)
    takenItems.add(item)

    // Bound the box by the next text item to the right on the same line, so it
    // stops before the neighbouring column instead of running across it.
    const neighbour = allItems
      .filter(it =>
        it.page === item.page &&
        Math.abs(it.pdfY - item.pdfY) < 4 &&
        it.x > item.x + item.width)
      .sort((a, b) => a.x - b.x)[0]

    const geom = geometry[item.page] || {}
    const coords = valueBoxFor(item, geom, neighbour)

    // Choice fields get their printed tick boxes located so the overlay marks
    // them in place rather than writing the chosen text over the form.
    if (field.type === 'checkbox-group' || field.type === 'dropdown' || field.type === 'radio') {
      const marks = findOptionMarks(field.options, item, allItems, geom)
      if (marks) coords.optionMarks = marks
    }

    field.pdfCoords = coords
  }

  return out
}

/**
 * Locates one choice field's tick boxes on an already-open pdfjs page.
 *
 * Import-time detection only ever runs when a template is (re-)imported, so a
 * template saved before this could be improved had no way to pick up the fix
 * short of re-importing and losing every hand-made edit. This runs the same
 * detection against the template's own PDF for a single field, which is what
 * the "find ticks" action in the position editor calls.
 *
 * Returns the marks, or null when fewer than two options could be located.
 */
export async function detectOptionMarksOnPage(page, field, pageIndex = 0) {
  const geom = await extractPageGeometry(page, pdfjsLib.OPS)
  const content = await page.getTextContent()
  const items = content.items
    .filter(i => i.str && i.str.trim())
    .map(i => ({
      text: i.str,
      x: i.transform[4],
      pdfY: i.transform[5],
      width: i.width,
      height: i.height,
      page: pageIndex,
    }))

  const coords = field?.pdfCoords || {}
  const y = Number(coords.y ?? coords.pdfY)
  if (!Number.isFinite(y)) {
    // Nothing to search around: scan the page and take the first match of each
    // option, which is all an unplaced field can be given.
    const top = page.getViewport({ scale: 1 }).height
    return findOptionMarks(field?.options, { page: pageIndex, x: 0, pdfY: top }, items, geom,
      { depthBelow: Infinity })
  }

  // A field's box sits ON one of the option rows as often as above them (the
  // box for this form's "Type of non-conformance" is on the second row), so the
  // search reaches both ways around it and the closest match wins.
  const anchor = { page: pageIndex, x: Number(coords.x) || 0, pdfY: y }
  return findOptionMarks(field?.options, anchor, items, geom,
    { depthBelow: 90, depthAbove: 60, nearest: true })
}

/**
 * Converts a PDF File to a base64 string for storage alongside the template.
 */
export async function pdfToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
