// A Job Log entry can have several work orders, each with a Reference of its own. They are kept as a map
// { workOrder: reference } (the backend's work_order_refs) so a reference always stays with its work order, whatever
// is added, removed or reordered. The entry's `reference` text is the same references on one line (for search and the
// export). An entry with no map has one Reference, which is the reference of each of its work orders.

/** The work orders of a work-order text, in order. */
export const tagsOf = (workOrder) => String(workOrder || '').split(',').map(s => s.trim()).filter(Boolean)

/** The stored work_order_refs (JSON text or object) as a plain { workOrder: reference } map; {} when there is none. */
export const parseRefs = (raw) => {
  let obj = raw
  if (typeof obj === 'string') { try { obj = JSON.parse(obj) } catch { return {} } }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out = {}
  for (const [k, v] of Object.entries(obj)) if (v !== null && v !== undefined && String(v).trim()) out[k] = String(v)
  return out
}

/** The references on one line, as the backend keeps them in `reference`. */
export const joinRefs = (tags, map) => {
  const values = tags.map(t => (map && map[t]) || '').filter(Boolean)
  if (!values.length) return ''
  return values.every(v => v === values[0]) ? values[0] : values.join(' | ')
}

/** The reference of one work order of a table entry. */
export const refOf = (entry, tag) => (
  entry && entry.workOrderRefs && Object.keys(entry.workOrderRefs).length ? (entry.workOrderRefs[tag] || '') : ((entry && entry.reference) || '')
)

/**
 * The form's state after its work orders change to `next`: a reference follows its work order. Going from one work
 * order to several, the reference already chosen stays with the first; going back to one, the remaining work
 * order's reference becomes the entry's reference.
 */
export function syncWorkOrderRefs(state, next) {
  const tags = tagsOf(next)
  const before = tagsOf(state.workOrder)
  const refs = { ...(state.workOrderRefs || {}) }
  if (tags.length < 2) {
    const has = Object.keys(refs).length > 0
    return { ...state, workOrder: next, workOrderRefs: {}, reference: has ? (refs[tags[0]] || '') : state.reference }
  }
  if (before.length < 2 && !Object.keys(refs).length && state.reference) refs[tags[0]] = state.reference
  const kept = {}
  for (const t of tags) if (refs[t] !== undefined) kept[t] = refs[t]
  return { ...state, workOrder: next, workOrderRefs: kept, reference: joinRefs(tags, kept) }
}
