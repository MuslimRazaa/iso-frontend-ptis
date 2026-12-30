// Copying a table so that it pastes as a table: put on the clipboard as HTML (Word, Excel, Outlook, Gmail and Google
// Docs paste it with its rows, columns and borders) and as plain text with tabs between the columns (anywhere that
// takes text only). Used by the Journey Management Form (its Team Detail) and the list of the forms.

export const TEAM_HEADERS = ['Name', 'Designation', 'Contact Number', 'CNIC No:']

// The Team Detail of a saved form, as the server gives it (GET /api/job-log/journey/:entryId): the people of the Job
// Log entry, then the rows typed in.
export function teamRowsOf(view) {
  const filled = (r) => Object.values(r).some(v => String(v || '').trim())
  return [
    ...(view.team || []).map(t => [t.name, t.designation, t.contact, t.cnic]),
    ...(view.extraTeam || []).filter(filled).map(r => [r.name, r.designation, r.contact, r.cnic]),
  ].map(r => r.map(c => String(c ?? '')))
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>')
const CELL = 'border:1px solid #000000;padding:4px 8px;font-family:Calibri,Arial,sans-serif;font-size:11pt;vertical-align:top'
function tableHtml(headers, rows) {
  return '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;border:1px solid #000000">' +
    `<thead><tr>${headers.map(h => `<th style="${CELL};background:#f2f2f2;font-weight:bold;text-align:center">${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map(r => `<tr>${r.map(c => `<td style="${CELL}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
const tableText = (headers, rows) => [headers, ...rows].map(r => r.map(c => String(c ?? '').replace(/\s*\r?\n\s*/g, ' ').trim()).join('\t')).join('\r\n')

/**
 * Copy a table. `rows` may be the rows, or a promise of them (rows still to be fetched): the clipboard is asked at once,
 * in the click, and filled when they come, so the browser still counts it as the person's own copy.
 * Throws when it could not copy (or when the promise fails: its error is passed on).
 */
export async function copyTable(headers, rows) {
  const ready = Promise.resolve(rows)
  try {
    if (!navigator.clipboard || typeof window.ClipboardItem === 'undefined') throw new Error('no clipboard API')
    await navigator.clipboard.write([new window.ClipboardItem({
      'text/html': ready.then(r => new Blob([tableHtml(headers, r)], { type: 'text/html' })),
      'text/plain': ready.then(r => new Blob([tableText(headers, r)], { type: 'text/plain' })),
    })])
  } catch {
    const r = await ready   // rows that could not be had: that error is the one reported
    // An older browser, or the page not allowed to write the clipboard: the browser's own Copy, with both kinds set.
    const html = tableHtml(headers, r), text = tableText(headers, r)
    const onCopy = (e) => { e.clipboardData.setData('text/html', html); e.clipboardData.setData('text/plain', text); e.preventDefault() }
    document.addEventListener('copy', onCopy)
    const ok = document.execCommand('copy')
    document.removeEventListener('copy', onCopy)
    if (!ok) throw new Error('The browser did not allow copying')
  }
}
