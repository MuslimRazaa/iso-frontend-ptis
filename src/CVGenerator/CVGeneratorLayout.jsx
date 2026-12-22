import React from 'react'
import { Outlet } from 'react-router-dom'
import CVGeneratorSidebar from './CVGeneratorSidebar'

// The CV Generator's shell: the same page frame as LMS / JLR / ISO Forms, with its own sidebar.
function CVGeneratorLayout() {
  return (
    <div className="lms-shell">
      <div className="lms-shell__pattern" aria-hidden="true" />

      <div className="lms-shell__grid">
        <CVGeneratorSidebar />

        {/* Content area: pages handle their own spacing */}
        <div style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          overflowX: 'clip',
          position: 'relative',
        }}>
          <Outlet />
        </div>
      </div>
    </div>
  )
}

export default CVGeneratorLayout
