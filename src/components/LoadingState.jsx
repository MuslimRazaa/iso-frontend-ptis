import React from 'react'

// The boot screen of index.html, shown again while a page's code is on its way,
// so the two read as one loader. Its styles (.iso-boot) are in index.html.
// Under the intro video (9999), which plays while the first page loads.
const LoadingState = () => (
  <div className="iso-boot" role="status" style={{ zIndex: 9990 }}>
    <div className="bl-in">
      <div className="bl-mark"><img src="/ptisLogo.png" alt="" /></div>
      <b>PREMIER TUBULAR SERVICES</b>
      <small>Loading…</small>
    </div>
  </div>
)

// The same ring, small, in place of a figure that is still being fetched
export const LoadingRing = () => <span className="iso-ring" role="status" aria-label="Loading" />

export default LoadingState
