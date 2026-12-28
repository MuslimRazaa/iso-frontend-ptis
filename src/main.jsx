// First, before anything else can call fetch: the "in progress" screen for every save.
import './utils/apiSession' // before pageBusy, which wraps fetch around it
import './utils/pageBusy'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
