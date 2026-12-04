// The field vocabulary shared by the template builder and the position editor.
//
// Both screens can now create fields, so the type/owner lists and the blank
// record live here — a type added in one place must never be missing from the
// other, which is exactly what two private copies would drift into.

export const FIELD_TYPES = [
  { value: 'text',           label: 'Short Text' },
  { value: 'textarea',       label: 'Long Text' },
  // One box over several ruled table rows: the text starts on the first row and carries on down the
  // rows, one line to a row (the rows are the form's own lines, found when the box is placed).
  { value: 'ruled',          label: 'Ruled Lines (text runs down the table rows)' },
  { value: 'number',         label: 'Number' },
  { value: 'date',           label: 'Date' },
  { value: 'datetime',       label: 'Date & Time' },
  { value: 'time',           label: 'Time' },
  { value: 'dropdown',       label: 'Dropdown (single choice)' },
  { value: 'checkbox-group', label: 'Checkbox Group (multi-select)' },
  // Same look as the group above, but ticking one option clears the others.
  { value: 'radio',          label: 'Checkbox (select one only)' },
  { value: 'employee',       label: 'Employee Picker (from Employee Management)' },
  // Same list, but any number of people can be picked; stored as a list of ids.
  // Filled in by itself with the designation of the person picked in the form's Employee
  // Picker (or of whoever is logged in, when the form has none).
  { value: 'designation',    label: 'Designation (filled from the Employee Picker)' },
  { value: 'employee-multi', label: 'Employee Picker (multiple employees)' },
  // The S.No of a register row: nobody types it. It shows the row's number as soon as anything is
  // filled in on that row, and stays blank while the row is empty.
  { value: 'serial',         label: 'S.No (numbers the row automatically)' },
  // A form's own running number (a Change Request #): given by the server when the form is first saved, the
  // next one each time, never given twice (a deleted form's number is not reused). Nobody types it.
  { value: 'autonumber',     label: 'Running Number (given when the form is saved, never reused)' },
  // A rating form's "percentage": adds up the ticked rows (Excellent 5, Good 4, Satisfactory 3,
  // Unsatisfactory 0) as they are ticked, out of 5 for every rating row. Nobody types it.
  { value: 'score',          label: 'Score % (adds up the ticked rating rows automatically)' },
  // Placed where the form asks for a signature. Nobody types it: the app stamps
  // the name of whoever completed that part of the form and the time they did,
  // which is what a controlled document needs in place of a written signature.
  { value: 'signature',      label: 'Signature (name + date, filled automatically)' },
]

// Legacy two-role fallback — still the default `owner` on a blank field, and
// still what ownerOptionsFor() returns for a template that hasn't defined any
// named approval roles yet.
export const OWNERS = [
  { value: 'requester', label: 'Requester — filled when submitting' },
  { value: 'approver',  label: 'Approver — filled at approve/reject time' },
]

/** Types whose comma-separated `options` string is meaningful. */
export const hasOptions = (type) => type === 'dropdown' || type === 'checkbox-group' || type === 'radio'

export const blankField = () => ({
  id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  label: '',
  type: 'text',
  required: false,
  options: '',
  owner: 'requester',
})

// A named approver role a template can require sign-off from (e.g. "HOD QA").
// `key` is what a field's `owner` and an entry's approvals are matched by;
// `label` is what people see.
export const blankApprovalRole = () => ({
  key: `role_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  label: '',
})

// The "Filled by" choices for a template's fields: the requester, plus one
// entry per named approval role — or the single legacy "Approver" role when
// the template hasn't defined any, so old templates keep working unmodified.
export const ownerOptionsFor = (approvalRoles) => {
  const roles = Array.isArray(approvalRoles) && approvalRoles.length
    ? approvalRoles
    : [{ key: 'approver', label: 'Approver' }]
  return [
    OWNERS[0],
    ...roles.map(r => ({ value: r.key, label: `${r.label || r.key} — filled at approve/reject time` })),
  ]
}
