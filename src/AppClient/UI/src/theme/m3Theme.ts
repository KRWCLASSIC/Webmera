import {
  argbFromHex,
  Hct,
  hexFromArgb,
  MaterialDynamicColors,
  SchemeFidelity,
  SchemeMonochrome,
} from '@material/material-color-utilities'
import type { ThemeMode } from '../types'

export interface M3PaletteTokens {
  surface: string
  surfaceContainerLowest: string
  surfaceContainerLow: string
  surfaceContainer: string
  surfaceContainerHigh: string
  surfaceContainerHighest: string
  onSurface: string
  onSurfaceVariant: string
  outline: string
  primary: string
  onPrimary: string
  primaryContainer: string
  onPrimaryContainer: string
  secondaryContainer: string
  onSecondaryContainer: string
}

export interface AccentPreset {
  id: string
  /** Empty string represents Webmera's default hand-tuned blue in tokens.css */
  hex: string
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'blue', hex: '' },
  { id: 'purple', hex: '#9333ea' },
  { id: 'pink', hex: '#db2777' },
  { id: 'red', hex: '#dc1e3c' },
  { id: 'amber', hex: '#d97706' },
  { id: 'emerald', hex: '#16a34a' },
  { id: 'teal', hex: '#0d9488' },
  { id: 'gray', hex: '#808080' },
]

const MAX_VIBRANCE_CHROMA = 92
const CONSTANT_SEED_TONE = 48
// In HCT, 0° is magenta-pink while pure crimson red sits at ~25°.
// Rotating the slider's 0°..360° range by +25° puts true Red cleanly on both ends.
const HCT_RED_OFFSET = 25

const STOCK_DARK: M3PaletteTokens = {
  surface: '#121318',
  surfaceContainerLowest: '#0d0e13',
  surfaceContainerLow: '#191b22',
  surfaceContainer: '#20232c',
  surfaceContainerHigh: '#2a2e39',
  surfaceContainerHighest: '#353a47',
  onSurface: '#e4e7ef',
  onSurfaceVariant: '#a2a9ba',
  outline: '#737b8e',
  primary: '#a8c7fa',
  onPrimary: '#062e6f',
  primaryContainer: '#1f3c6e',
  onPrimaryContainer: '#d3e3fd',
  secondaryContainer: '#2d3548',
  onSecondaryContainer: '#dce6fa',
}

const STOCK_LIGHT: M3PaletteTokens = {
  surface: '#f8f9fc',
  surfaceContainerLowest: '#ffffff',
  surfaceContainerLow: '#f1f4fa',
  surfaceContainer: '#e9eef6',
  surfaceContainerHigh: '#dfe6f2',
  surfaceContainerHighest: '#d4dce9',
  onSurface: '#181c24',
  onSurfaceVariant: '#565f71',
  outline: '#798294',
  primary: '#0b57d0',
  onPrimary: '#ffffff',
  primaryContainer: '#d3e3fd',
  onPrimaryContainer: '#041e49',
  secondaryContainer: '#d6e2f8',
  onSecondaryContainer: '#132544',
}

const TOKEN_CSS_MAP: Array<[keyof M3PaletteTokens, string]> = [
  ['surface', '--md-sys-color-surface'],
  ['surfaceContainerLowest', '--md-sys-color-surface-container-lowest'],
  ['surfaceContainerLow', '--md-sys-color-surface-container-low'],
  ['surfaceContainer', '--md-sys-color-surface-container'],
  ['surfaceContainerHigh', '--md-sys-color-surface-container-high'],
  ['surfaceContainerHighest', '--md-sys-color-surface-container-highest'],
  ['onSurface', '--md-sys-color-on-surface'],
  ['onSurfaceVariant', '--md-sys-color-on-surface-variant'],
  ['outline', '--md-sys-color-outline'],
  ['primary', '--md-sys-color-primary'],
  ['onPrimary', '--md-sys-color-on-primary'],
  ['primaryContainer', '--md-sys-color-primary-container'],
  ['onPrimaryContainer', '--md-sys-color-on-primary-container'],
  ['secondaryContainer', '--md-sys-color-secondary-container'],
  ['onSecondaryContainer', '--md-sys-color-on-secondary-container'],
]

const MDC = new MaterialDynamicColors()

export const HCT_HUE_GRADIENT: string = (() => {
  const stops: string[] = []
  for (let deg = 0; deg <= 360; deg += 15) {
    const pct = ((deg / 360) * 100).toFixed(1)
    const hex = hexFromArgb(Hct.from((deg + HCT_RED_OFFSET) % 360, 84, 52).toInt())
    stops.push(`${hex} ${pct}%`)
  }
  return `linear-gradient(to right, ${stops.join(', ')})`
})()

export function normalizeHexColor(raw: string | undefined | null): string {
  if (!raw) return ''
  const trimmed = raw.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed
  if (/^[0-9a-f]{6}$/.test(trimmed)) return `#${trimmed}`
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed
    return `#${r}${r}${g}${g}${b}${b}`
  }
  return ''
}

export function getM3Tokens(accentHex: string, mode: ThemeMode): M3PaletteTokens {
  const norm = normalizeHexColor(accentHex)
  const isDark = mode === 'dark'
  if (!norm) {
    return isDark ? STOCK_DARK : STOCK_LIGHT
  }

  const rawHct = Hct.fromInt(argbFromHex(norm))
  // Keep seed tone perceptually constant across all 360° of hue so green/yellow
  // never spike container brightness or flip container text to black.
  const balancedHct = Hct.from(
    rawHct.hue,
    Math.min(rawHct.chroma, MAX_VIBRANCE_CHROMA),
    CONSTANT_SEED_TONE,
  )
  const scheme =
    rawHct.chroma < 4
      ? new SchemeMonochrome(balancedHct, isDark, 0.0)
      : new SchemeFidelity(balancedHct, isDark, 0.0)

  return {
    surface: hexFromArgb(MDC.surface().getArgb(scheme)),
    surfaceContainerLowest: hexFromArgb(MDC.surfaceContainerLowest().getArgb(scheme)),
    surfaceContainerLow: hexFromArgb(MDC.surfaceContainerLow().getArgb(scheme)),
    surfaceContainer: hexFromArgb(MDC.surfaceContainer().getArgb(scheme)),
    surfaceContainerHigh: hexFromArgb(MDC.surfaceContainerHigh().getArgb(scheme)),
    surfaceContainerHighest: hexFromArgb(MDC.surfaceContainerHighest().getArgb(scheme)),
    onSurface: hexFromArgb(MDC.onSurface().getArgb(scheme)),
    onSurfaceVariant: hexFromArgb(MDC.onSurfaceVariant().getArgb(scheme)),
    outline: hexFromArgb(MDC.outline().getArgb(scheme)),
    primary: hexFromArgb(MDC.primary().getArgb(scheme)),
    onPrimary: hexFromArgb(MDC.onPrimary().getArgb(scheme)),
    primaryContainer: hexFromArgb(MDC.primaryContainer().getArgb(scheme)),
    onPrimaryContainer: hexFromArgb(MDC.onPrimaryContainer().getArgb(scheme)),
    secondaryContainer: hexFromArgb(MDC.secondaryContainer().getArgb(scheme)),
    onSecondaryContainer: hexFromArgb(MDC.onSecondaryContainer().getArgb(scheme)),
  }
}

export function applyM3ThemeToDocument(accentHex: string, mode: ThemeMode): M3PaletteTokens {
  const root = document.documentElement
  root.dataset.theme = mode
  const norm = normalizeHexColor(accentHex)

  if (!norm) {
    for (const [, cssVar] of TOKEN_CSS_MAP) {
      root.style.removeProperty(cssVar)
    }
    return mode === 'dark' ? STOCK_DARK : STOCK_LIGHT
  }

  const tokens = getM3Tokens(norm, mode)
  for (const [key, cssVar] of TOKEN_CSS_MAP) {
    root.style.setProperty(cssVar, tokens[key])
  }
  return tokens
}

export function hexToHctControls(hex: string): { hue: number; vibrance: number } {
  const norm = normalizeHexColor(hex) || '#9333ea'
  const hct = Hct.fromInt(argbFromHex(norm))
  return {
    hue: Math.round((((hct.hue - HCT_RED_OFFSET) % 360) + 360) % 360) % 360,
    vibrance: Math.round(Math.max(0, Math.min(100, (hct.chroma / MAX_VIBRANCE_CHROMA) * 100))),
  }
}

export function hctControlsToHex(hue: number, vibrance: number): string {
  const h = (((hue + HCT_RED_OFFSET) % 360) + 360) % 360
  const c = (Math.max(0, Math.min(100, vibrance)) / 100) * MAX_VIBRANCE_CHROMA
  return hexFromArgb(Hct.from(h, c, CONSTANT_SEED_TONE).toInt())
}
