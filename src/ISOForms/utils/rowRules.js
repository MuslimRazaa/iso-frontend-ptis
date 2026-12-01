// Ruled rows: a "Ruled Lines" field writes one line of text per printed table row, so its
// box has to start and end ON the form's own row lines. The lines are read from the PDF
// (the same drawing the importer reads), never guessed from a spacing.

const SAME = 1.5   // two rules this close are one rule

/** Horizontal rules of a page: [{ y, x0, x1 }], y being the middle of the (thin) line. */
export function rulesFromGeometry(hlines) {
  return (hlines || [])
    .filter(l => l.w >= 20)
    .map(l => ({ y: l.y + l.h / 2, x0: l.x, x1: l.x + l.w }))
}

// The distinct rule heights under a given x, highest first.
const heightsAt = (rules, x) => {
  const ys = rules.filter(r => r.x0 - 1 <= x && x <= r.x1 + 1).map(r => r.y).sort((a, b) => b - a)
  const out = []
  for (const y of ys) if (!out.length || out[out.length - 1] - y > SAME) out.push(y)
  return out
}

const nearest = (list, v) => list.reduce((best, y) => (Math.abs(y - v) < Math.abs(best - v) ? y : best), list[0])

/**
 * Moves a box so its top and bottom sit on row lines. Returns { y, height, rowEdges } (rowEdges:
 * every line from the top one down to the bottom one, so rows = rowEdges.length - 1), or null when
 * the page has no row lines under this box.
 */
export function snapToRows(coords, rules) {
  const x = Number(coords?.x), y = Number(coords?.y), w = Number(coords?.width), h = Number(coords?.height)
  if (![x, y, w, h].every(Number.isFinite) || !rules?.length) return null
  const ys = heightsAt(rules, x + w / 2)
  if (ys.length < 2) return null
  const top = nearest(ys, y + h)
  let bottom = nearest(ys, y)
  if (bottom >= top - SAME) {
    const below = ys.filter(v => v < top - SAME)
    if (!below.length) return null
    bottom = below[0]               // at least one row
  }
  const rowEdges = ys.filter(v => v <= top + 0.5 && v >= bottom - 0.5)
  return { y: round(bottom), height: round(top - bottom), rowEdges: rowEdges.map(round) }
}

/**
 * The row under a click: the cell (from the page's detected cells) holding the point, so a click on
 * the first spare row gives that row's box exactly. Returns { x, y, width, height } or null.
 */
export function rowAt(px, py, cells) {
  const hit = (cells || [])
    .filter(c => px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h && c.h <= 90 && c.w >= 15)
    .sort((a, b) => a.w * a.h - b.w * b.h)[0]
  return hit ? { x: round(hit.x), y: round(hit.y), width: round(hit.w), height: round(hit.h) } : null
}

const round = (n) => Math.round(n * 100) / 100

/**
 * Lines that are typed, not drawn: a form made in Word often writes "______________" for a line to write
 * on. Each such text run is a rule at its underline. The row above the first underline has no rule of its
 * own, so one is added a row-height above every block of underlines, which lets the first line be written on.
 */
export function rulesFromText(items) {
  const found = []
  for (const it of items || []) {
    const str = String(it.str || '')
    const bars = (str.match(/_/g) || []).length
    const other = str.replace(/[_\s]/g, '').length
    if (bars < 10 || other > bars * 0.15 || !Array.isArray(it.transform)) continue
    const size = Math.abs(it.transform[3]) || Number(it.height) || 10
    found.push({ y: it.transform[5] - size * 0.15, x0: it.transform[4], x1: it.transform[4] + Number(it.width || 0) })
  }
  found.sort((a, b) => b.y - a.y)
  // Blocks: underlines one under another, close together, over the same stretch of page.
  const blocks = []
  for (const r of found) {
    const block = blocks.find(b => {
      const last = b[b.length - 1]
      return last.y - r.y <= 22 && last.y - r.y > SAME && r.x0 < last.x1 && r.x1 > last.x0
    })
    if (block) block.push(r); else blocks.push([r])
  }
  const out = [...found]
  for (const b of blocks) {
    const gaps = b.slice(1).map((r, i) => b[i].y - r.y).sort((p, q) => p - q)
    const pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 14
    out.push({ y: b[0].y + pitch, x0: b[0].x0, x1: b[0].x1, virtual: true })
  }
  return out
}

/**
 * The row a click lands on when the page's lines are rules (drawn or typed): the underline just below the
 * click and the rule above it. Returns { x, y, width, height } or null.
 */
export function rowFromRules(px, py, rules) {
  const under = (rules || []).filter(r => r.x0 - 1 <= px && px <= r.x1 + 1)
  const below = under.filter(r => r.y <= py + SAME && py - r.y <= 30).sort((a, b) => b.y - a.y)[0]
  if (!below) return null
  const above = under.filter(r => r.y > below.y + SAME).sort((a, b) => a.y - b.y)[0]
  if (!above || above.y - below.y > 40) return null
  return { x: round(below.x0), y: round(below.y), width: round(below.x1 - below.x0), height: round(above.y - below.y) }
}
