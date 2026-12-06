import { TRANSLATIONS } from '../i18n'
import { getM3Tokens } from '../theme/m3Theme'
import type { LanguageCode, ThemeMode } from '../types'

export type StatusCardKind = 'disconnected' | 'paused'

const CARD_WIDTH = 1280
const CARD_HEIGHT = 720

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildBrandLogoSvg(size: number, bg: string, fg: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" fill="none">
    <rect width="40" height="40" rx="8" fill="${bg}" />
    <path fill="${fg}" d="M20 2c.33 0 .66.01.99.03V37.97c-.33.02-.66.03-.99.03-9.94 0-18-8.06-18-18S10.06 2 20 2Zm-7.8 28c1.64 3.26 4.05 5.48 6.8 5.92V30h-6.8Zm-4.68 0c1.4 1.74 3.14 3.17 5.12 4.2-1.01-1.18-1.9-2.59-2.62-4.2h-2.5ZM4.05 21c.15 2.47.87 4.86 2.11 7h3.1c-.7-2.13-1.13-4.49-1.23-7H4.05Zm5.98 0c.1 2.54.56 4.92 1.32 7H19v-7h-8.97ZM6.16 12c-1.24 2.14-1.96 4.53-2.11 7h3.98c.1-2.5.53-4.87 1.23-7h-3.1Zm5.19 0c-.76 2.08-1.22 4.46-1.32 7H19v-7h-7.65Zm1.29-6.2c-1.98 1.03-3.72 2.46-5.12 4.2h2.5c.72-1.6 1.61-3.02 2.62-4.2ZM19 4.08c-2.75.44-5.16 2.66-6.8 5.92H19V4.08Z" />
    <path fill="${fg}" d="M20 11h.99a1 1 0 0 0 1 1h13.57S38 12 38 14.46v11.08S38 28 35.56 28H21.99a1 1 0 0 0-1 1H20V11Zm1.5.29s0-.61.56-.61h3.33s.55 0 .55.61v1.21H21.5v-1.21Z" />
    <ellipse cx="28.83" cy="20" rx="6.11" ry="6.15" fill="${bg}" />
    <ellipse cx="28.83" cy="20" rx="4.89" ry="4.92" fill="${fg}" />
    <ellipse cx="28.83" cy="20" rx="3.06" ry="3.08" fill="${bg}" />
    <circle cx="35.86" cy="14.15" r="0.92" fill="${bg}" />
    <path fill="${bg}" d="M18.5 13.23h3.92a.92.92 0 1 1 0 1.85H18.5v-1.85Z" />
  </svg>`
}

function buildPausedCameraIconSvg(size: number, color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${color}">
    <path d="m18 10.5l3.15-3.15q.25-.25.55-.125t.3.475v8.6q0 .35-.3.475t-.55-.125L18 13.5q0 .425-.288.713T17 14.5t-.712-.288T16 13.5V6H9q-.5 0-.75-.312T8 5t.25-.687T9 4h7q.825 0 1.413.588T18 6zm1.85 12.15L1.35 4.15q-.275-.275-.275-.7t.275-.7t.7-.275t.7.275l18.5 18.5q.275.275.275.7t-.275.7t-.7.275t-.7-.275M4 4l2 2H4v12h12v-2l2 2q0 .825-.587 1.413T16 20H4q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4" />
  </svg>`
}

function buildStatusCardSvgDocument(
  kind: StatusCardKind,
  theme: ThemeMode,
  lang: LanguageCode,
  accentColor = '',
): string {
  const t = TRANSLATIONS[lang] ?? TRANSLATIONS.en
  const isPaused = kind === 'paused'

  const title = escapeXml(isPaused ? t.cardPausedTitle : t.cardDisconnectedTitle)
  const hint = escapeXml(isPaused ? t.cardPausedHint : t.cardDisconnectedHint)

  // Live Material Design 3 tokens matching AppClient/UI (including custom Material You accents)
  const tokens = getM3Tokens(accentColor, theme)
  const bg = tokens.surface
  const tonalContainer = tokens.surfaceContainer
  const textPrimary = tokens.onSurface
  const textSecondary = tokens.onSurfaceVariant
  const primary = tokens.primary
  const onPrimary = tokens.onPrimary

  const emblemMarkup = isPaused
    ? `<div class="emblem emblem--tonal">${buildPausedCameraIconSvg(40, primary)}</div>`
    : `<div class="emblem">${buildBrandLogoSvg(84, primary, onPrimary)}</div>`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
  <foreignObject width="${CARD_WIDTH}" height="${CARD_HEIGHT}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="canvas">
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        .canvas {
          width: ${CARD_WIDTH}px;
          height: ${CARD_HEIGHT}px;
          background-color: ${bg};
          display: flex;
          align-items: center;
          justify-content: center;
          font-family: "Segoe UI Variable Display", "Segoe UI Variable", "Segoe UI", "Meiryo", system-ui, sans-serif;
          -webkit-font-smoothing: antialiased;
        }
        .content {
          max-width: 580px;
          padding: 0 24px;
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
        }
        .emblem {
          width: 84px;
          height: 84px;
          border-radius: 22px;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 26px;
        }
        .emblem--tonal {
          background: ${tonalContainer};
        }
        .title {
          font-size: 38px;
          font-weight: 600;
          line-height: 1.2;
          letter-spacing: -0.02em;
          color: ${textPrimary};
          margin-bottom: 12px;
        }
        .hint {
          font-size: 18px;
          font-weight: 400;
          line-height: 1.45;
          color: ${textSecondary};
          max-width: 480px;
        }
      </style>
      <div class="content">
        ${emblemMarkup}
        <h1 class="title">${title}</h1>
        <p class="hint">${hint}</p>
      </div>
    </div>
  </foreignObject>
</svg>`
}

export async function renderStatusCardPngBase64(
  kind: StatusCardKind,
  theme: ThemeMode,
  lang: LanguageCode,
  accentColor = '',
): Promise<string> {
  const svgDoc = buildStatusCardSvgDocument(kind, theme, lang, accentColor)
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgDoc)}`

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.decoding = 'async'
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error(`Failed to render ${kind} HTML status card`))
    el.src = dataUrl
  })

  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Could not obtain 2D canvas context for status card render')
  }

  ctx.drawImage(img, 0, 0, CARD_WIDTH, CARD_HEIGHT)
  const pngUrl = canvas.toDataURL('image/png')
  const prefix = 'data:image/png;base64,'
  if (!pngUrl.startsWith(prefix)) {
    throw new Error('Unexpected canvas PNG data URL format')
  }
  return pngUrl.slice(prefix.length)
}

export async function renderAppIconPngBase64(
  theme: ThemeMode,
  accentColor = '',
  size = 128,
): Promise<string> {
  const tokens = getM3Tokens(accentColor, theme)
  const svgDoc = buildBrandLogoSvg(size, tokens.primary, tokens.onPrimary)
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgDoc)}`

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.decoding = 'async'
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Failed to render themed app icon'))
    el.src = dataUrl
  })

  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Could not obtain 2D canvas context for app icon render')
  }

  ctx.drawImage(img, 0, 0, size, size)
  const pngUrl = canvas.toDataURL('image/png')
  const prefix = 'data:image/png;base64,'
  if (!pngUrl.startsWith(prefix)) {
    throw new Error('Unexpected canvas PNG data URL format')
  }
  return pngUrl.slice(prefix.length)
}
