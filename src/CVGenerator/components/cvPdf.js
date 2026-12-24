import { jsPDF } from 'jspdf'
import montserratUrl from '../../assets/Montserrat/static/Montserrat-Medium.ttf?url'

// The CV's PDF, made from the pages as they are laid out on screen — as real text, not a picture of the page.
//
// Every word is written into the PDF where the browser put it, in Montserrat at its size and colour, so the PDF can be
// searched, copied and zoomed and looks exactly like the preview. Backgrounds and borders become PDF rectangles and
// lines; the logo and the photo are the only pictures. The layout itself stays in one place (the page's HTML): nothing
// here knows what a CV section is.
//
// The site has only Montserrat Medium; its bold is the browser's own thickening of it, so bold here is the same
// Medium drawn with an outline of the same width (a real Bold is wider and would not fit where the browser put it).

const FONT = 'Montserrat'
// Montserrat's ascender and descender (968 and 251 per 1000): where the baseline is in the box the browser gives a word.
const BASELINE = 968 / (968 + 251)

let fontData = null
async function loadFont() {
  if (!fontData) {
    const buf = await (await fetch(montserratUrl)).arrayBuffer()
    let bin = ''
    const bytes = new Uint8Array(buf)
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    fontData = btoa(bin)
  }
  return fontData
}

// "rgb(1, 2, 3)" / "rgba(1, 2, 3, 0.5)" → [r, g, b] blended over white, or null when it is see-through.
function colorOf(css) {
  const m = /rgba?\(([^)]+)\)/.exec(css || '')
  if (!m) return null
  const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  if (!(a > 0.01)) return null
  const mix = (c) => Math.round(c * a + 255 * (1 - a))
  return [mix(r), mix(g), mix(b)]
}

// The browser's thickening of a bold it does not have: an outline 1/24 of the size at 9 px, down to 1/32 at 36 px.
const boldStroke = (px) => {
  const t = Math.min(1, Math.max(0, (px - 9) / 27))
  return px * (1 / 24 + t * (1 / 32 - 1 / 24))
}

// The image of an <img> as a PNG data URL (drawn at its natural size), and the box it fills inside its element.
function imageOf(img, box) {
  const c = document.createElement('canvas')
  c.width = img.naturalWidth; c.height = img.naturalHeight
  c.getContext('2d').drawImage(img, 0, 0)
  const ratio = img.naturalWidth / img.naturalHeight
  let w = box.w, h = box.h
  if (getComputedStyle(img).objectFit === 'contain') { if (w / h > ratio) w = h * ratio; else h = w / ratio }
  return { data: c.toDataURL('image/png'), x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }
}

/** What is drawn on one page element, in px from its top left: rectangles, lines, words and images, in paint order. */
function opsOf(pageEl) {
  const origin = pageEl.getBoundingClientRect()
  const at = (r) => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height })
  const ops = []
  const range = document.createRange()

  const visit = (el) => {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') return
    const box = at(el.getBoundingClientRect())

    const bg = colorOf(cs.backgroundColor)
    if (bg && box.w > 0 && box.h > 0) ops.push({ t: 'rect', ...box, color: bg })
    for (const [side, horizontal] of [['Top', true], ['Bottom', true], ['Left', false], ['Right', false]]) {
      const width = parseFloat(cs[`border${side}Width`]) || 0
      const style = cs[`border${side}Style`]
      const color = colorOf(cs[`border${side}Color`])
      if (!width || !color || style === 'none' || style === 'hidden') continue
      const x = side === 'Right' ? box.x + box.w - width : box.x
      const y = side === 'Bottom' ? box.y + box.h - width : box.y
      ops.push({ t: 'rect', x, y, w: horizontal ? box.w : width, h: horizontal ? width : box.h, color, dashed: style === 'dashed' })
    }

    if (el.tagName === 'IMG') {
      if (el.complete && el.naturalWidth) ops.push({ t: 'img', ...imageOf(el, box) })
      return
    }

    for (const node of el.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) { visit(node); continue }
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue
      const color = colorOf(cs.color)
      if (!color) continue
      const px = parseFloat(cs.fontSize)
      const bold = Number(cs.fontWeight) >= 600
      const spacing = parseFloat(cs.letterSpacing) || 0
      const upper = cs.textTransform === 'uppercase'
      const text = node.textContent
      // Word by word, each where the browser put it (a word broken over two lines: letter by letter).
      for (const m of text.matchAll(/\S+/g)) {
        range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length)
        const rects = [...range.getClientRects()].filter(r => r.width > 0)
        const pieces = rects.length <= 1
          ? [[m[0], rects[0]]]
          : [...m[0]].map((ch, i) => { range.setStart(node, m.index + i); range.setEnd(node, m.index + i + 1); return [ch, range.getClientRects()[0]] })
        for (const [word, r] of pieces) {
          if (!r) continue
          const b = at(r)
          ops.push({ t: 'text', text: upper ? word.toUpperCase() : word, x: b.x, y: b.y + b.h * BASELINE, top: b.y, h: b.h, px, bold, spacing, color })
        }
      }
    }
  }
  visit(pageEl)
  return { ops, width: origin.width, height: origin.height }
}

/**
 * The PDF of the CV: one A4 page per page element (a page that has grown past A4 goes on over the next).
 * `photo`: { data (a JPEG data URL, already cut to the frame), el (the frame) } — drawn over its page at full sharpness.
 */
export async function cvPdf(pageEls, photo) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true })
  pdf.addFileToVFS('Montserrat-Medium.ttf', await loadFont())
  pdf.addFont('Montserrat-Medium.ttf', FONT, 'normal')
  pdf.setFont(FONT, 'normal')
  const W = pdf.internal.pageSize.getWidth()
  const H = pdf.internal.pageSize.getHeight()
  let first = true

  for (const el of pageEls) {
    const { ops, width, height } = opsOf(el)
    if (photo && photo.data && photo.el && el.contains(photo.el)) {
      const o = el.getBoundingClientRect(), b = photo.el.getBoundingClientRect()
      ops.push({ t: 'img', data: photo.data, x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height, jpeg: true })
    }
    const k = W / width                  // pt per px
    const sheet = H / k                   // px of the page on one A4 sheet
    const sheets = Math.max(1, Math.ceil((height - 2) / sheet))
    for (let s = 0; s < sheets; s++) {
      if (!first) pdf.addPage()
      first = false
      const top = s * sheet
      for (const op of ops) {
        const y0 = op.t === 'text' ? op.top : op.y
        const h = op.h
        if (y0 + h < top || y0 > top + sheet) continue   // not on this sheet
        if (op.t === 'rect') {
          pdf.setFillColor(...op.color)
          if (op.dashed) {
            pdf.setDrawColor(...op.color); pdf.setLineWidth(Math.min(op.w, op.h) * k); pdf.setLineDashPattern([3 * k, 3 * k], 0)
            const horizontal = op.w >= op.h
            const cx = (op.x + (horizontal ? 0 : op.w / 2)) * k, cy = (op.y - top + (horizontal ? op.h / 2 : 0)) * k
            pdf.line(cx, cy, cx + (horizontal ? op.w * k : 0), cy + (horizontal ? 0 : op.h * k))
            pdf.setLineDashPattern([], 0)
          } else {
            pdf.rect(op.x * k, (op.y - top) * k, op.w * k, op.h * k, 'F')
          }
        } else if (op.t === 'img') {
          pdf.addImage(op.data, op.jpeg ? 'JPEG' : 'PNG', op.x * k, (op.y - top) * k, op.w * k, op.h * k, undefined, 'FAST')
        } else {
          pdf.setFontSize(op.px * k)
          pdf.setTextColor(...op.color)
          const opts = { baseline: 'alphabetic', charSpace: op.spacing * k, renderingMode: 'fill' }
          if (op.bold) {
            pdf.setDrawColor(...op.color)
            pdf.setLineWidth(boldStroke(op.px) * k)
            opts.renderingMode = 'fillThenStroke'
          }
          pdf.text(op.text, op.x * k, (op.y - top) * k, opts)
        }
      }
    }
  }
  return pdf
}
