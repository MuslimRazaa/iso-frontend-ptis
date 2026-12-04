import { lowestContentY } from './detectPdfGeometry'

/**
 * The lowest drawn point of each of the given pages (0-based) of a template PDF: { pageIndex: y }.
 * pdf.js is only loaded when this is called, so filling a form that has nothing to grow never pays for it.
 */
export async function contentBottoms(base64, pageIndexes) {
  const { loadPdfDocument, pdfjsLib } = await import('./renderPdfPage')
  const doc = await loadPdfDocument(base64)
  try {
    const out = {}
    for (const i of pageIndexes) {
      const page = await doc.getPage(i + 1)
      out[i] = await lowestContentY(page, pdfjsLib.OPS)
    }
    return out
  } finally {
    try { doc.destroy() } catch { /* already gone */ }
  }
}
