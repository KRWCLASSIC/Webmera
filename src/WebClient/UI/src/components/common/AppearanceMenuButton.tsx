import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type Appearance, UI_SCALE_MAX, UI_SCALE_MIN } from '../../appearance'
import type { WebTranslations } from '../../i18n'
import {
  ACCENT_PRESETS,
  getM3Tokens,
  HCT_HUE_GRADIENT,
  hctControlsToHex,
  hexToHctControls,
  normalizeHexColor,
} from '../../theme/m3Theme'
import { CheckIcon, MoonIcon, PaletteIcon, SunIcon } from './Icons'

const FALLBACK_CUSTOM_HEX = '#9333ea'
const EDGE = 12

interface AppearanceMenuButtonProps {
  t: WebTranslations
  appearance: Appearance
  onChange: (patch: Partial<Appearance>) => void
}

export function AppearanceMenuButton({ t, appearance, onChange }: AppearanceMenuButtonProps) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLButtonElement | null>(null)

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={`m3-icon-btn ${open ? 'is-active' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        title={t.appearance}
        aria-label={t.appearance}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <PaletteIcon size={20} />
      </button>

      {open &&
        createPortal(
          <AppearancePopover
            t={t}
            appearance={appearance}
            anchorRef={anchorRef}
            onChange={onChange}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  )
}

interface AppearancePopoverProps extends AppearanceMenuButtonProps {
  anchorRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
}

function AppearancePopover({ t, appearance, anchorRef, onChange, onClose }: AppearancePopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const customBtnRef = useRef<HTMLButtonElement | null>(null)
  const colorPortalRef = useRef<HTMLDivElement | null>(null)
  const lastEmittedHexRef = useRef<string | null>(null)

  const [popTop, setPopTop] = useState(64)
  const [popLeft, setPopLeft] = useState(EDGE)
  const [customPortalOpen, setCustomPortalOpen] = useState(false)
  const [portalPos, setPortalPos] = useState({ top: 140, left: EDGE })

  const activeHex = normalizeHexColor(appearance.accentColor)
  const initialHct = useMemo(() => hexToHctControls(activeHex || FALLBACK_CUSTOM_HEX), [activeHex])
  const [hue, setHue] = useState(initialHct.hue)
  const [vibrance, setVibrance] = useState(initialHct.vibrance)
  const [hexDraft, setHexDraft] = useState(activeHex || FALLBACK_CUSTOM_HEX)

  const activeTokens = useMemo(
    () => getM3Tokens(activeHex, appearance.theme),
    [activeHex, appearance.theme],
  )
  const presets = useMemo(
    () =>
      ACCENT_PRESETS.slice(0, 7).map((preset) => {
        const tokens = getM3Tokens(preset.hex, appearance.theme)
        return { ...preset, primary: tokens.primary, onPrimary: tokens.onPrimary }
      }),
    [appearance.theme],
  )
  const isCustomActive = Boolean(activeHex) && !presets.some((p) => p.hex === activeHex)

  useEffect(() => {
    if (!activeHex) {
      lastEmittedHexRef.current = null
      setHexDraft(FALLBACK_CUSTOM_HEX)
      return
    }
    // Keep slider positions while dragging instead of snapping to the gamut-clamped round-trip.
    if (lastEmittedHexRef.current === activeHex) return
    const next = hexToHctControls(activeHex)
    if (next.vibrance > 2) setHue(next.hue)
    setVibrance(next.vibrance)
    setHexDraft(activeHex)
  }, [activeHex])

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const width = Math.min(324, window.innerWidth - EDGE * 2)
    // Right edge of the popover lines up with the palette button, clamped inside the viewport.
    const left = Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, rect.right - width))
    setPopTop(Math.round(rect.bottom + 6))
    setPopLeft(Math.round(left))
  }, [anchorRef])

  const updatePortalPos = useCallback(() => {
    const btn = customBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const width = Math.min(286, window.innerWidth - EDGE * 2)
    const left = Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, rect.right - width + 19))
    setPortalPos({ top: Math.round(rect.bottom + 10), left })
  }, [])

  useLayoutEffect(() => {
    updatePosition()
  }, [updatePosition])

  useLayoutEffect(() => {
    if (customPortalOpen) updatePortalPos()
  }, [customPortalOpen, updatePortalPos, popTop])

  useEffect(() => {
    const onResize = () => {
      updatePosition()
      if (customPortalOpen) updatePortalPos()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [customPortalOpen, updatePosition, updatePortalPos])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (colorPortalRef.current?.contains(target)) return
      if (customBtnRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) {
        if (customPortalOpen) setCustomPortalOpen(false)
        return
      }
      if (anchorRef.current?.contains(target)) return
      setCustomPortalOpen(false)
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (customPortalOpen) setCustomPortalOpen(false)
      else onClose()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [customPortalOpen, anchorRef, onClose])

  const applyHct = (nextHue: number, nextVibrance: number) => {
    setHue(nextHue)
    setVibrance(nextVibrance)
    const nextHex = hctControlsToHex(nextHue, nextVibrance)
    lastEmittedHexRef.current = nextHex
    setHexDraft(nextHex)
    onChange({ accentColor: nextHex })
  }

  const handleHexInput = (raw: string) => {
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`
    setHexDraft(cleaned.slice(0, 7))
    const valid = normalizeHexColor(cleaned)
    if (valid) {
      lastEmittedHexRef.current = valid
      const next = hexToHctControls(valid)
      if (next.vibrance > 2) setHue(next.hue)
      setVibrance(next.vibrance)
      onChange({ accentColor: valid })
    }
  }

  const scalePct = Math.round(appearance.uiScale * 100)
  const minPct = Math.round(UI_SCALE_MIN * 100)
  const maxPct = Math.round(UI_SCALE_MAX * 100)

  return (
    <>
      <div
        ref={popoverRef}
        className="ap-popover"
        style={{ top: `${popTop}px`, left: `${popLeft}px` }}
        role="dialog"
        aria-label={t.appearance}
      >
        <div className="ap-scroll">
          <div className="ap-section">
            <span className="ap-label">{t.theme}</span>
            <div className="ap-segmented" role="radiogroup" aria-label={t.theme}>
              <div
                className="ap-segment-thumb"
                aria-hidden="true"
                style={{ left: appearance.theme === 'dark' ? '50%' : '0%' }}
              />
              {(['light', 'dark'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={appearance.theme === mode}
                  className={`ap-segment-btn ${appearance.theme === mode ? 'is-selected' : ''}`}
                  onClick={() => onChange({ theme: mode })}
                >
                  {mode === 'light' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
                  <span>{mode === 'light' ? t.light : t.dark}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="ap-section">
            <div className="ap-label-row">
              <span className="ap-label">{t.accentColor}</span>
              {activeHex && (
                <button
                  type="button"
                  className="ap-reset-btn"
                  onClick={() => {
                    setCustomPortalOpen(false)
                    onChange({ accentColor: '' })
                  }}
                >
                  {t.reset}
                </button>
              )}
            </div>

            <div className="ap-swatch-row" role="radiogroup" aria-label={t.accentColor}>
              {presets.map((preset) => {
                const selected = activeHex === preset.hex
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={preset.id}
                    className={`ap-swatch ${selected ? 'is-selected' : ''}`}
                    style={
                      {
                        '--swatch-bg': preset.primary,
                        '--swatch-fg': preset.onPrimary,
                      } as React.CSSProperties
                    }
                    onClick={() => onChange({ accentColor: preset.hex })}
                  >
                    {selected && <CheckIcon size={13} />}
                  </button>
                )
              })}

              <button
                ref={customBtnRef}
                type="button"
                aria-label={t.customColor}
                aria-expanded={customPortalOpen}
                title={t.customColor}
                className={`ap-swatch ap-swatch--custom ${isCustomActive || customPortalOpen ? 'is-selected' : ''}`}
                onClick={() => setCustomPortalOpen((prev) => !prev)}
              >
                <span
                  className="ap-swatch-core"
                  style={{
                    background: isCustomActive ? activeTokens.primary : undefined,
                    color: isCustomActive ? activeTokens.onPrimary : undefined,
                  }}
                >
                  {isCustomActive && <CheckIcon size={11} />}
                </span>
              </button>
            </div>
          </div>

          <div className="ap-section">
            <div className="ap-label-row">
              <label className="ap-label" htmlFor="web-ui-scale">
                {t.uiScale}
              </label>
              <div className="ap-scale-wrap">
                {scalePct !== 100 && (
                  <button type="button" className="ap-reset-btn" onClick={() => onChange({ uiScale: 1 })}>
                    {t.reset}
                  </button>
                )}
                <span className="ap-scale-value tabular">{scalePct}%</span>
              </div>
            </div>
            <input
              id="web-ui-scale"
              className="ap-slider"
              type="range"
              min={minPct}
              max={maxPct}
              step={5}
              value={scalePct}
              style={
                {
                  '--slider-pct': `${((scalePct - minPct) / (maxPct - minPct)) * 100}%`,
                } as React.CSSProperties
              }
              onChange={(e) => onChange({ uiScale: Number(e.target.value) / 100 })}
            />
          </div>
        </div>
      </div>

      {customPortalOpen && (
        <div
          ref={colorPortalRef}
          className="ap-portal"
          style={{ top: `${portalPos.top}px`, left: `${portalPos.left}px` }}
          role="dialog"
          aria-label={t.customColor}
        >
          <span className="ap-label">{t.customColor}</span>

          <div className="ap-slider-group">
            <div className="ap-slider-head">
              <span>{t.hue}</span>
              <span className="tabular">{hue}°</span>
            </div>
            <input
              className="ap-slider ap-slider--hue"
              type="range"
              min={0}
              max={359}
              step={1}
              value={hue}
              aria-label={t.hue}
              style={
                {
                  background: HCT_HUE_GRADIENT,
                  '--thumb-color': hctControlsToHex(hue, 88),
                } as React.CSSProperties
              }
              onChange={(e) => applyHct(Number(e.target.value), vibrance)}
            />
          </div>

          <div className="ap-slider-group">
            <div className="ap-slider-head">
              <span>{t.vibrance}</span>
              <span className="tabular">{vibrance}%</span>
            </div>
            <input
              className="ap-slider ap-slider--sat"
              type="range"
              min={0}
              max={100}
              step={1}
              value={vibrance}
              aria-label={t.vibrance}
              style={
                {
                  '--sat-start': hctControlsToHex(hue, 0),
                  '--sat-end': hctControlsToHex(hue, 100),
                  '--thumb-color': hctControlsToHex(hue, vibrance),
                } as React.CSSProperties
              }
              onChange={(e) => applyHct(hue, Number(e.target.value))}
            />
          </div>

          <div className="ap-hex-row">
            <span className="ap-hex-label">{t.hexCode}</span>
            <div className="ap-hex-field">
              <span className="ap-hex-dot" aria-hidden="true" style={{ background: activeTokens.primary }} />
              <input
                className="ap-hex-input tabular"
                type="text"
                autoCapitalize="off"
                autoCorrect="off"
                maxLength={7}
                spellCheck={false}
                value={hexDraft}
                aria-label={t.hexCode}
                onChange={(e) => handleHexInput(e.target.value)}
                onBlur={() => {
                  if (!normalizeHexColor(hexDraft)) {
                    setHexDraft(activeHex || hctControlsToHex(hue, vibrance))
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  )
}
