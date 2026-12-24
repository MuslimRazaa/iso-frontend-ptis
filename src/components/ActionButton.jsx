import React from 'react'
import { Link } from 'react-router-dom'

// The one action button of the whole site: the row and card buttons (view,
// edit, delete, download…) everywhere look and behave the same - the ISO Forms
// Templates look: a white pill with just an icon, grey border, red border and
// icon under the cursor with a small lift. Its name shows on hover (title) and
// is read out by screen readers (aria-label).
//
//   <ActionButtons>
//     <ActionButton icon={Eye} label="View form" to={`/iso-forms/entries/${id}`} />
//     <ActionButton icon={Pencil} label="Edit" onClick={() => edit(row)} />
//     <ActionButton icon={Trash2} label="Delete" onClick={() => remove(row.id)} />
//   </ActionButtons>
//
// `to` makes it a link inside the app, `href` a plain link (a file to download),
// otherwise it is a button. `text` adds a word after the icon, for the rare
// button an icon alone cannot explain. Styles: .iso-action-btn in assets/style.css.

export function ActionButton({ icon: Icon, label, onClick, to, href, text, disabled = false, className = '', style, ...rest }) {
  const cls = `ghost-btn small iso-action-btn${className ? ' ' + className : ''}`
  const body = <>{Icon && <Icon size={15} aria-hidden="true" />}{text ? <span>{text}</span> : null}</>
  const common = { className: cls, title: label, 'aria-label': label, style, ...rest }

  if (to && !disabled) return <Link to={to} onClick={onClick} {...common}>{body}</Link>
  if (href && !disabled) return <a href={href} onClick={onClick} {...common}>{body}</a>
  return (
    <button type="button" onClick={onClick} disabled={disabled} {...common}>
      {body}
    </button>
  )
}

// The row of them in a table cell or on a card.
export function ActionButtons({ children, style }) {
  return <div className="iso-action-btns" style={style}>{children}</div>
}

export default ActionButton
