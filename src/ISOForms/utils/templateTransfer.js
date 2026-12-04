import { API_ENDPOINTS } from '../../config/api'
import { getActorId, getActorName } from '../../utils/actorIdentity'
import { base64ToBytes } from './base64'

// Moving a template from one ISO Forms (say, a local copy where it was set up and checked) to another (the live
// site): Export writes the whole template — its fields with their places on the PDF, its settings and its PDF —
// into one .json file; Import reads that file back in, either as a new template or over an existing one.
//
// Over an existing one, that template's submitted forms must still read right: their values are stored under the
// field ids, so a field of the file that is the same field as one already there (same id, else same name) takes
// the existing id. The existing template's name, form code, approval roles, approval setting and location
// presets stay as they are (they belong to that site); its fields and PDF become the file's.

const KIND = 'ptis-iso-form-template'
const safeName = (s) => String(s || 'template').replace(/[\\/:*?"<>|]+/g, '_').trim()

/** Downloads the template as a .json file. */
export async function exportTemplateFile(templateId) {
  const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${templateId}`)
  if (!res.ok) throw new Error(`Server error ${res.status}`)
  const t = await res.json()
  const file = {
    kind: KIND,
    version: 1,
    exportedAt: new Date().toISOString(),
    template: {
      name: t.name, description: t.description || '', formCode: t.formCode || '',
      requiresApproval: t.requiresApproval !== false,
      approvalRoles: t.approvalRoles || [], locationPresets: t.locationPresets || [],
      fields: t.fields || [], originalPdfName: t.originalPdfName || 'template.pdf', originalPdf: t.originalPdf || '',
    },
  }
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${safeName(t.name)}${t.formCode ? ` (${safeName(t.formCode)})` : ''}.iso-template.json`
  a.click()
  URL.revokeObjectURL(url)
}

/** Reads an exported file; throws with a readable message when it is not one. */
export async function readTemplateFile(file) {
  let data
  try { data = JSON.parse(await file.text()) } catch { throw new Error('This file could not be read as a template export.') }
  const t = data && data.kind === KIND ? data.template : null
  if (!t || !t.name || !Array.isArray(t.fields)) throw new Error('This is not an ISO Forms template export.')
  if (!t.originalPdf) throw new Error('The file has no PDF in it, so it cannot be imported.')
  return t
}

const key = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * The file's fields with the ids of the same fields already on `existing` (same id first, else same name), so
 * forms already submitted from that template keep their values. Returns { fields, kept, added, dropped }.
 */
export function matchFieldIds(fileFields, existingFields) {
  const existing = Array.isArray(existingFields) ? existingFields : []
  const byId = new Map(existing.map(f => [String(f.id), f]))
  const byName = new Map()
  for (const f of existing) if (!byName.has(key(f.label))) byName.set(key(f.label), f)
  const used = new Set()
  let kept = 0
  const fields = fileFields.map(f => {
    const same = (byId.has(String(f.id)) && !used.has(String(f.id)) && byId.get(String(f.id)))
      || ((() => { const m = byName.get(key(f.label)); return m && !used.has(String(m.id)) ? m : null })())
    if (!same) return f
    used.add(String(same.id))
    kept++
    return { ...f, id: same.id }
  })
  const dropped = existing.filter(f => !used.has(String(f.id))).length
  return { fields, kept, added: fields.length - kept, dropped }
}

/** Saves a template the way the builder does (details and PDF as file parts, past the host's size cap). */
export async function saveTemplate({ id, template }) {
  const body = new FormData()
  const meta = {
    name: template.name, description: template.description || '', fields: template.fields,
    approvalRoles: template.approvalRoles || [], requiresApproval: template.requiresApproval !== false,
    locationPresets: template.locationPresets || [], originalPdfName: template.originalPdfName || 'template.pdf',
    formCode: template.formCode || undefined,
  }
  body.append('meta', new Blob([JSON.stringify(meta)], { type: 'application/json' }), 'meta.json')
  body.append('pdf', new Blob([base64ToBytes(template.originalPdf)], { type: 'application/pdf' }), template.originalPdfName || 'template.pdf')
  const actorId = getActorId()
  if (actorId) body.append('actorId', actorId)
  body.append('actorName', getActorName())
  const res = await fetch(id ? `${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${id}` : API_ENDPOINTS.ISO_FORMS_TEMPLATES, { method: id ? 'PUT' : 'POST', body })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
  return json
}

/**
 * Imports the file over the existing template `existingId`: its fields and PDF (ids matched), the existing
 * template's roles, approval setting and presets kept. A field's "filled by" that names a role the template does
 * not have falls back to what that field had, or to the requester.
 */
export async function importOver(existingId, fileTemplate) {
  const res = await fetch(`${API_ENDPOINTS.ISO_FORMS_TEMPLATES}/${existingId}`)
  if (!res.ok) throw new Error(`Server error ${res.status}`)
  const current = await res.json()
  const { fields, kept, added, dropped } = matchFieldIds(fileTemplate.fields, current.fields)
  const roleKeys = new Set(['requester', 'approver', ...(current.approvalRoles || []).map(r => r.key)])
  const before = new Map((current.fields || []).map(f => [String(f.id), f]))
  const owned = fields.map(f => (roleKeys.has(f.owner || 'requester') ? f : { ...f, owner: before.get(String(f.id))?.owner || 'requester' }))
  await saveTemplate({
    id: existingId,
    template: {
      ...fileTemplate,
      // What it is called here stays; only what it holds comes from the file.
      name: current.name,
      description: current.description || fileTemplate.description || '',
      formCode: current.formCode || fileTemplate.formCode || '',
      fields: owned,
      approvalRoles: current.approvalRoles || [],
      requiresApproval: current.requiresApproval !== false,
      locationPresets: current.locationPresets || [],
    },
  })
  return { kept, added, dropped }
}
