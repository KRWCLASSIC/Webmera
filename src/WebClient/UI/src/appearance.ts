import { applyM3ThemeToDocument, normalizeHexColor } from './theme/m3Theme'
import type { ThemeMode } from './types'

export interface Appearance {
  theme: ThemeMode
  /** Empty string = Webmera's stock blue */
  accentColor: string
  uiScale: number
}

export const UI_SCALE_MIN = 0.85
export const UI_SCALE_MAX = 1.3

const APPEARANCE_KEY = 'webmera.web.appearance.v1'
const LEGACY_THEME_KEY = 'webmera.web.theme.v1'

function systemTheme(): ThemeMode {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function loadAppearance(): Appearance {
  const fallback: Appearance = { theme: systemTheme(), accentColor: '', uiScale: 1 }
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Appearance>
      const scale =
        typeof parsed.uiScale === 'number' &&
        parsed.uiScale >= UI_SCALE_MIN &&
        parsed.uiScale <= UI_SCALE_MAX
          ? parsed.uiScale
          : 1
      return {
        theme: parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : fallback.theme,
        accentColor: normalizeHexColor(parsed.accentColor),
        uiScale: scale,
      }
    }
    const legacy = window.localStorage.getItem(LEGACY_THEME_KEY)
    if (legacy === 'light' || legacy === 'dark') return { ...fallback, theme: legacy }
  } catch {
    // Ignore storage / parse errors
  }
  return fallback
}

export function saveAppearance(appearance: Appearance): void {
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance))
  } catch {
    // Ignore storage errors
  }
}

/** Applies Material You tokens, browser theme-color, and UI scale to the document. */
export function applyAppearance(appearance: Appearance): void {
  const tokens = applyM3ThemeToDocument(appearance.accentColor, appearance.theme)
  document.documentElement.style.setProperty('--ui-scale', String(appearance.uiScale))
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', tokens.surface)
}
