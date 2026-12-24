import React from 'react'

// "Loading…" in place of a list or a page while its data comes (the same as
// Premier ERP's). Styles in assets/loaders.css.
const LoadingState = ({ text = 'Loading…', style }) => (
  <div className="iso-loading" role="status" style={style}>{text}</div>
)

export default LoadingState
