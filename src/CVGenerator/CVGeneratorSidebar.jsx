import React, { useState } from 'react'
import { NavLink } from 'react-router-dom'
import SidebarBrand from '../components/SidebarBrand'

const iconPaths = {
  home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
}

const SidebarIcon = ({ id }) => (
  <span className="menu-icon" aria-hidden="true">
    <svg viewBox="0 0 24 24" focusable="false">
      <path d={iconPaths[id] || iconPaths.home} />
    </svg>
  </span>
)

// Only the Overview for now; the CV pages get their own entries here as they are built.
function CVGeneratorSidebar() {
  const [isExpanded, setIsExpanded] = useState(false)

  return (
    <aside
      className={`lms-sidebar ${isExpanded ? 'expanded' : 'collapsed'}`}
      onMouseEnter={() => setIsExpanded(true)}
      onMouseMove={() => { if (!isExpanded) setIsExpanded(true) }}
      onMouseLeave={() => setIsExpanded(false)}
    >
      <SidebarBrand to="/dashboard" label="Bid CV" caption="Library" />

      <nav className="sidebar-menu">
        <div className="sidebar-fade-text" style={{ padding: '16px 18px 6px', overflow: 'hidden', whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '1.6px', textTransform: 'uppercase', color: '#b0b0c0' }}>Navigation</span>
        </div>

        <div className="menu-group">
          <NavLink
            to="/cv-generator"
            end
            className={({ isActive }) => `menu-trigger link${isActive ? ' active' : ''}`}
          >
            <SidebarIcon id="home" />
            <span className="menu-label">Overview</span>
            <i aria-hidden="true" />
          </NavLink>
        </div>
      </nav>
    </aside>
  )
}

export default CVGeneratorSidebar
