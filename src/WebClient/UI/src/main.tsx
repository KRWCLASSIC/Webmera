import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyAppearance, loadAppearance } from './appearance'
import './styles/index.css'

// Apply saved theme/accent/scale before first paint to avoid a stock-blue flash.
applyAppearance(loadAppearance())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
