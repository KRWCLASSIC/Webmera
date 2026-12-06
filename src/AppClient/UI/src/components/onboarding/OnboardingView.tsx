import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Translations } from '../../i18n'
import {
  ACCENT_PRESETS,
  getM3Tokens,
  HCT_HUE_GRADIENT,
  hctControlsToHex,
  hexToHctControls,
  normalizeHexColor,
} from '../../theme/m3Theme'
import type {
  AppSettings,
  ThemeMode,
  WindowButtonStyle,
  WindowControlsSide,
  WindowGlyphStyle,
} from '../../types'
import {
  BrandCameraIcon,
  CheckIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  SunIcon,
} from '../icons'
import { SegmentedControl } from '../settings/SegmentedControl'

const COLOR_PORTAL_WIDTH = 286

interface OnboardingViewProps {
  t: Translations
  settings: AppSettings
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onCommitScale: (scale: number) => void
  onComplete: () => void
}

export function OnboardingView({
  t,
  settings,
  onUpdateSettings,
  onCommitScale,
  onComplete,
}: OnboardingViewProps) {
  const lastEmittedHexRef = useRef<string | null>(null)
  const customBtnRef = useRef<HTMLButtonElement | null>(null)
  const colorPortalRef = useRef<HTMLDivElement | null>(null)
  const [scaleDraftPct, setScaleDraftPct] = useState(() => Math.round(settings.uiScale * 100))
  const [customPortalOpen, setCustomPortalOpen] = useState(false)
  const [portalPos, setPortalPos] = useState<{ top: number; left: number }>({ top: 180, left: 16 })

  const activeHex = normalizeHexColor(settings.accentColor)
  const activeTokens = useMemo(
    () => getM3Tokens(activeHex, settings.theme),
    [activeHex, settings.theme],
  )

  const inlinePresets = useMemo(
    () =>
      ACCENT_PRESETS.slice(0, 7).map((preset) => {
        const tokens = getM3Tokens(preset.hex, settings.theme)
        return { ...preset, primary: tokens.primary, onPrimary: tokens.onPrimary }
      }),
    [settings.theme],
  )

  const isInlinePreset = useMemo(
    () => inlinePresets.some((p) => p.hex === activeHex),
    [inlinePresets, activeHex],
  )
  const isCustomActive = Boolean(activeHex) && !isInlinePreset

  const initialHct = useMemo(() => hexToHctControls(activeHex || '#9333ea'), [activeHex])
  const [hue, setHue] = useState(initialHct.hue)
  const [vibrance, setVibrance] = useState(initialHct.vibrance)
  const [hexDraft, setHexDraft] = useState(activeHex || '#9333ea')

  useEffect(() => {
    setScaleDraftPct(Math.round(settings.uiScale * 100))
  }, [settings.uiScale])

  useEffect(() => {
    if (!activeHex) {
      lastEmittedHexRef.current = null
      setHexDraft('#9333ea')
      return
    }
    if (lastEmittedHexRef.current === activeHex) return
    const next = hexToHctControls(activeHex)
    if (next.vibrance > 2) setHue(next.hue)
    setVibrance(next.vibrance)
    setHexDraft(activeHex)
  }, [activeHex])

  const applyHct = (nextHue: number, nextVibrance: number) => {
    setHue(nextHue)
    setVibrance(nextVibrance)
    const nextHex = hctControlsToHex(nextHue, nextVibrance)
    lastEmittedHexRef.current = nextHex
    setHexDraft(nextHex)
    onUpdateSettings({ accentColor: nextHex })
  }

  const handleHexInputChange = (raw: string) => {
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`
    setHexDraft(cleaned.slice(0, 7))
    const valid = normalizeHexColor(cleaned)
    if (valid) {
      lastEmittedHexRef.current = valid
      const next = hexToHctControls(valid)
      if (next.vibrance > 2) setHue(next.hue)
      setVibrance(next.vibrance)
      onUpdateSettings({ accentColor: valid })
    }
  }

  const updatePortalPos = useCallback(() => {
    const btn = customBtnRef.current
    if (!btn) return
    const zoom = Number.parseFloat(document.documentElement.style.zoom || '1') || 1
    const btnRect = btn.getBoundingClientRect()
    const viewW = window.innerWidth / zoom
    const viewH = window.innerHeight / zoom
    const preferredLeft = btnRect.right / zoom - COLOR_PORTAL_WIDTH + 8
    const left = Math.max(12, Math.min(viewW - COLOR_PORTAL_WIDTH - 12, preferredLeft))
    const belowTop = btnRect.bottom / zoom + 10
    const portalHeightEst = 205
    const top =
      belowTop + portalHeightEst <= viewH - 12
        ? belowTop
        : Math.max(12, btnRect.top / zoom - portalHeightEst - 10)
    setPortalPos({ top, left })
  }, [])

  useLayoutEffect(() => {
    if (!customPortalOpen) return
    updatePortalPos()
  }, [customPortalOpen, settings.uiScale, updatePortalPos])

  useEffect(() => {
    if (!customPortalOpen) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (colorPortalRef.current?.contains(target)) return
      if (customBtnRef.current?.contains(target)) return
      setCustomPortalOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCustomPortalOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', updatePortalPos)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', updatePortalPos)
    }
  }, [customPortalOpen, updatePortalPos])

  const commitDraftScale = () => {
    const next = scaleDraftPct / 100
    if (Math.abs(next - settings.uiScale) >= 0.005) {
      onCommitScale(next)
    }
  }

  return (
    <section className="onboarding-shell" aria-label={t.onboardingTitle}>
      <div className="onboarding-inner">
        <header className="onboarding-hero">
          <span className="onboarding-brand-mark" aria-hidden="true">
            <BrandCameraIcon size={40} />
          </span>
          <h1 className="onboarding-title">{t.onboardingTitle}</h1>
          <p className="onboarding-subtitle">{t.onboardingSubtitle}</p>
        </header>

        <div className="onboarding-grid">
          {/* Appearance card */}
          <div className="onboarding-card">
            <div className="onboarding-card-head">
              <span className="onboarding-card-icon" aria-hidden="true">
                <PaletteIcon size={18} />
              </span>
              <h2 className="onboarding-card-title">{t.appearance}</h2>
            </div>

            <div className="onboarding-field">
              <span className="onboarding-label">{t.theme}</span>
              <SegmentedControl<ThemeMode>
                value={settings.theme}
                ariaLabel={t.theme}
                options={[
                  { value: 'light', label: t.light, icon: <SunIcon size={15} /> },
                  { value: 'dark', label: t.dark, icon: <MoonIcon size={15} /> },
                ]}
                onChange={(theme) => onUpdateSettings({ theme })}
              />
            </div>

            <div className="onboarding-field">
              <div className="popover-label-row">
                <span className="onboarding-label">{t.accentColor}</span>
                {activeHex && (
                  <button
                    type="button"
                    tabIndex={-1}
                    className="scale-reset-btn"
                    onClick={() => {
                      setCustomPortalOpen(false)
                      onUpdateSettings({ accentColor: '' })
                    }}
                  >
                    {t.reset}
                  </button>
                )}
              </div>
              <div className="accent-swatch-row onboarding-swatch-row" role="radiogroup" aria-label={t.accentColor}>
                {inlinePresets.map((preset) => {
                  const selected = activeHex === preset.hex
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      tabIndex={-1}
                      role="radio"
                      aria-checked={selected}
                      aria-label={preset.id}
                      className={`accent-swatch ${selected ? 'is-selected' : ''}`}
                      style={
                        {
                          '--swatch-bg': preset.primary,
                          '--swatch-fg': preset.onPrimary,
                        } as React.CSSProperties
                      }
                      onClick={() => {
                        setCustomPortalOpen(false)
                        onUpdateSettings({ accentColor: preset.hex })
                      }}
                    >
                      {selected && <CheckIcon size={13} />}
                    </button>
                  )
                })}

                <button
                  ref={customBtnRef}
                  type="button"
                  tabIndex={-1}
                  className={`accent-swatch accent-swatch--custom ${isCustomActive || customPortalOpen ? 'is-selected' : ''}`}
                  style={
                    isCustomActive
                      ? ({
                          '--core-bg': activeTokens.primary,
                          color: activeTokens.onPrimary,
                        } as React.CSSProperties)
                      : undefined
                  }
                  aria-label={t.customColor}
                  aria-expanded={customPortalOpen}
                  title={t.customColor}
                  onClick={() => setCustomPortalOpen((prev) => !prev)}
                >
                  {isCustomActive && <CheckIcon size={11} />}
                </button>
              </div>
            </div>

            <div className="onboarding-field">
              <div className="popover-label-row">
                <label className="onboarding-label" htmlFor="onboarding-scale-slider">
                  {t.uiScale}
                </label>
                <div className="scale-value-wrap">
                  {scaleDraftPct !== 100 && (
                    <button
                      type="button"
                      className="scale-reset-btn"
                      onClick={() => {
                        setScaleDraftPct(100)
                        onCommitScale(1)
                      }}
                    >
                      {t.reset}
                    </button>
                  )}
                  <span className="scale-value tabular">{scaleDraftPct}%</span>
                </div>
              </div>
              <div className="slider-wrap">
                <input
                  id="onboarding-scale-slider"
                  className="m3-slider"
                  type="range"
                  min={80}
                  max={150}
                  step={5}
                  value={scaleDraftPct}
                  style={
                    { '--slider-pct': `${((scaleDraftPct - 80) / 70) * 100}%` } as React.CSSProperties
                  }
                  onChange={(e) => setScaleDraftPct(Number(e.target.value))}
                  onPointerUp={commitDraftScale}
                  onMouseUp={commitDraftScale}
                  onTouchEnd={commitDraftScale}
                  onKeyUp={commitDraftScale}
                  onBlur={commitDraftScale}
                />
              </div>
            </div>
          </div>

          {/* Window controls card */}
          <div className="onboarding-card">
            <div className="onboarding-card-head">
              <span className="onboarding-card-icon" aria-hidden="true">
                <MonitorIcon size={18} />
              </span>
              <h2 className="onboarding-card-title">{t.windowControls}</h2>
            </div>

            <div className="onboarding-field">
              <span className="onboarding-label">{t.styleMac} / {t.styleWinLike}</span>
              <SegmentedControl<WindowButtonStyle>
                value={settings.windowButtonStyle}
                ariaLabel={t.windowControls}
                options={[
                  { value: 'mac', label: t.styleMac },
                  { value: 'windows', label: t.styleWinLike },
                ]}
                onChange={(windowButtonStyle) => onUpdateSettings({ windowButtonStyle })}
              />
            </div>

            <div className="onboarding-field">
              <span className="onboarding-label">{t.macGlyphs} / {t.windowsGlyphs}</span>
              <SegmentedControl<WindowGlyphStyle>
                value={settings.windowGlyphStyle}
                ariaLabel={t.windowControls}
                options={[
                  { value: 'mac', label: t.macGlyphs },
                  { value: 'windows', label: t.windowsGlyphs },
                ]}
                onChange={(windowGlyphStyle) => onUpdateSettings({ windowGlyphStyle })}
              />
            </div>

            <div className="onboarding-field">
              <span className="onboarding-label">{t.left} / {t.right}</span>
              <SegmentedControl<WindowControlsSide>
                value={settings.windowControlsSide}
                ariaLabel={t.windowControls}
                options={[
                  { value: 'left', label: t.left },
                  { value: 'right', label: t.right },
                ]}
                onChange={(windowControlsSide) => onUpdateSettings({ windowControlsSide })}
              />
            </div>
          </div>
        </div>

        <div className="onboarding-footer">
          <button
            type="button"
            className="md-btn md-btn--filled onboarding-cta"
            onClick={() => {
              setCustomPortalOpen(false)
              onComplete()
            }}
          >
            <span>{t.onboardingGetStarted}</span>
          </button>
        </div>
      </div>

      {customPortalOpen &&
        createPortal(
          <div
            ref={colorPortalRef}
            data-settings-portal="true"
            className="accent-portal"
            style={{ top: `${portalPos.top}px`, left: `${portalPos.left}px` }}
            role="dialog"
            aria-label={t.customColor}
          >
            <span className="popover-label">{t.customColor}</span>

            <div className="accent-slider-group">
              <div className="popover-slider-head">
                <span>{t.hue}</span>
                <span className="tabular">{hue}°</span>
              </div>
              <input
                className="m3-slider m3-slider--hue"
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

            <div className="accent-slider-group">
              <div className="popover-slider-head">
                <span>{t.saturation}</span>
                <span className="tabular">{vibrance}%</span>
              </div>
              <input
                className="m3-slider m3-slider--sat"
                type="range"
                min={0}
                max={100}
                step={1}
                value={vibrance}
                aria-label={t.saturation}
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

            <div className="accent-hex-row">
              <span className="accent-hex-label">{t.hexCode}</span>
              <div className="accent-hex-field">
                <span
                  className="accent-hex-dot"
                  aria-hidden="true"
                  style={{ background: activeTokens.primary }}
                />
                <input
                  className="accent-hex-input tabular"
                  type="text"
                  maxLength={7}
                  spellCheck={false}
                  value={hexDraft}
                  aria-label={t.hexCode}
                  onChange={(e) => handleHexInputChange(e.target.value)}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </section>
  )
}
