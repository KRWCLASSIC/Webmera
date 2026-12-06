import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { postRaw } from './bridge/hostBridge'
import { applyM3ThemeToDocument } from './theme/m3Theme'
import './styles/index.css'

const boot = window.__WEBMERA_SETTINGS__
if (boot) {
  applyM3ThemeToDocument(boot.accentColor ?? '', boot.theme === 'light' ? 'light' : 'dark')
}

window.addEventListener('error', (e) => {
  postRaw(`jserror:${e.message} (${e.filename}:${e.lineno}:${e.colno})`)
})
window.addEventListener('unhandledrejection', (e) => {
  postRaw(`jserror:unhandledrejection: ${String(e.reason)}`)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
