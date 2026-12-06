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
import { CheckIcon, ChevronDownIcon, MoonIcon, SunIcon } from '../icons'
import { SegmentedControl } from './SegmentedControl'

const POPOVER_WIDTH = 324
const COLOR_PORTAL_WIDTH = 286

function computeAnchorRight(anchor: HTMLElement | null): number {
  if (!anchor) return 12
  const zoom = Number.parseFloat(document.documentElement.style.zoom || '1') || 1
  const viewW = window.innerWidth / zoom
  // Measure from the transform-invariant center + layout width: the anchor icon button scales to
  // 0.95 while pressed, which would otherwise shift getBoundingClientRect().right by ~1px.
  const rect = anchor.getBoundingClientRect()
  const anchorRight = (rect.left + rect.width / 2 + anchor.offsetWidth / 2) / zoom
  const rawRight = viewW - anchorRight
  return Math.max(12, Math.min(Math.max(12, viewW - POPOVER_WIDTH - 12), rawRight))
}

interface AppearancePopoverProps {
  t: Translations
  open: boolean
  settings: AppSettings
  anchorRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onCommitScale: (scale: number) => void
}

export function AppearancePopover({
  t,
  open,
  settings,
  anchorRef,
  onClose,
  onUpdateSettings,
  onCommitScale,
}: AppearancePopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const customBtnRef = useRef<HTMLButtonElement | null>(null)
  const colorPortalRef = useRef<HTMLDivElement | null>(null)
  const lastEmittedHexRef = useRef<string | null>(null)

  const [scaleDraftPct, setScaleDraftPct] = useState(() => Math.round(settings.uiScale * 100))
  const [rightPx, setRightPx] = useState(12)
  const [canScrollUp, setCanScrollUp] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)
  const [customPortalOpen, setCustomPortalOpen] = useState(false)
  const [portalPos, setPortalPos] = useState<{ top: number; left: number }>({ top: 140, left: 12 })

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
    if (!activeHex) {
      lastEmittedHexRef.current = null
      setHexDraft('#9333ea')
      return
    }
    // Keep the user's slider positions intact during slider drags instead of snapping
    // vibrance down to sRGB gamut-clamped roundtrip values (e.g. cyan/teal max ~42%).
    if (lastEmittedHexRef.current === activeHex) {
      return
    }
    const next = hexToHctControls(activeHex)
    if (next.vibrance > 2) setHue(next.hue)
    setVibrance(next.vibrance)
    setHexDraft(activeHex)
  }, [activeHex])

  useEffect(() => {
    setScaleDraftPct(Math.round(settings.uiScale * 100))
  }, [settings.uiScale, open])

  useEffect(() => {
    if (!open) setCustomPortalOpen(false)
  }, [open])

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

  const updatePosition = useCallback(() => {
    const next = computeAnchorRight(anchorRef.current)
    setRightPx((prev) => (Math.abs(prev - next) >= 0.25 ? next : prev))
  }, [anchorRef])

  const updatePortalPos = useCallback(() => {
    const pop = popoverRef.current
    const btn = customBtnRef.current
    if (!pop || !btn) return
    const zoom = Number.parseFloat(document.documentElement.style.zoom || '1') || 1
    const popRect = pop.getBoundingClientRect()
    const btnRect = btn.getBoundingClientRect()
    const viewW = window.innerWidth / zoom
    const viewH = window.innerHeight / zoom
    const popLeft = popRect.left / zoom
    // Open cleanly to the left of the Appearance popover if room, else below the swatch row
    const canOpenLeft = popLeft - COLOR_PORTAL_WIDTH - 10 >= 12
    const left = canOpenLeft
      ? popLeft - COLOR_PORTAL_WIDTH - 10
      : Math.max(12, Math.min(viewW - COLOR_PORTAL_WIDTH - 12, popLeft + 19))
    const desiredTop = canOpenLeft ? btnRect.top / zoom - 12 : btnRect.bottom / zoom + 10
    const maxTop = Math.max(12, viewH - 210)
    setPortalPos({ top: Math.max(12, Math.min(desiredTop, maxTop)), left })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
  }, [open, settings.windowControlsSide, settings.windowButtonStyle, settings.uiScale, updatePosition])

  // Follow the anchor button smoothly across the 280ms titlebar layout/style CSS transitions
  useEffect(() => {
    if (!open) return
    const start = performance.now()
    let rafId = 0
    const tick = () => {
      updatePosition()
      if (performance.now() - start < 360) {
        rafId = window.requestAnimationFrame(tick)
      }
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [open, settings.windowControlsSide, settings.windowButtonStyle, updatePosition])

  useLayoutEffect(() => {
    if (!open || !customPortalOpen) return
    updatePortalPos()
  }, [open, customPortalOpen, rightPx, settings.uiScale, settings.windowControlsSide, settings.windowButtonStyle, updatePortalPos])

  const updateScrollHints = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setCanScrollUp(el.scrollTop > 4)
    setCanScrollDown(el.scrollTop + el.clientHeight < el.scrollHeight - 4)
  }, [])

  useEffect(() => {
    if (!open) return
    const el = scrollRef.current
    if (!el) return

    updateScrollHints()
    const raf = window.requestAnimationFrame(() => {
      updatePosition()
      updateScrollHints()
    })

    const ro = new ResizeObserver(updateScrollHints)
    ro.observe(el)
    for (const child of Array.from(el.children)) {
      ro.observe(child)
    }
    const onResize = () => {
      updatePosition()
      updateScrollHints()
      if (customPortalOpen) updatePortalPos()
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [open, customPortalOpen, settings.uiScale, settings.windowControlsSide, updatePosition, updateScrollHints, updatePortalPos])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (colorPortalRef.current?.contains(target)) return
      if (customBtnRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) {
        if (customPortalOpen) setCustomPortalOpen(false)
        return
      }
      if (anchorRef.current?.contains(target)) return
      if (target.closest('[data-settings-portal="true"]')) return
      setCustomPortalOpen(false)
      onClose()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (customPortalOpen) setCustomPortalOpen(false)
        else onClose()
      }
    }

    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, customPortalOpen, anchorRef, onClose])

  if (!open) return null

  const commitDraftScale = () => {
    const next = scaleDraftPct / 100
    if (Math.abs(next - settings.uiScale) >= 0.005) {
      onCommitScale(next)
    }
  }

  return (
    <>
      <div
        ref={popoverRef}
        className="settings-popover"
        style={{ right: `${rightPx}px` }}
        role="dialog"
        aria-label={t.appearance}
      >
        <div
          className={`scroll-fade scroll-fade--top ${canScrollUp ? 'is-visible' : ''}`}
          aria-hidden="true"
        />

        <div
          ref={scrollRef}
          className="settings-popover-scroll"
          onScroll={updateScrollHints}
        >
          <div className="popover-section">
            <span className="popover-label">{t.theme}</span>
            <SegmentedControl<ThemeMode>
              value={settings.theme}
              ariaLabel={t.theme}
              options={[
                { value: 'light', label: t.light, icon: <SunIcon size={16} /> },
                { value: 'dark', label: t.dark, icon: <MoonIcon size={16} /> },
              ]}
              onChange={(theme) => onUpdateSettings({ theme })}
            />
          </div>

          <div className="popover-section">
            <div className="popover-label-row">
              <span className="popover-label">{t.accentColor}</span>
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

            <div className="accent-swatch-row" role="radiogroup" aria-label={t.accentColor}>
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
                    onClick={() => onUpdateSettings({ accentColor: preset.hex })}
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
                aria-label={t.customColor}
                aria-expanded={customPortalOpen}
                title={t.customColor}
                onClick={() => setCustomPortalOpen((prev) => !prev)}
              >
                <span
                  className="accent-swatch-custom-core"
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

          <div className="popover-section">
            <div className="popover-label-row">
              <label className="popover-label" htmlFor="ui-scale-slider">
                {t.uiScale}
              </label>
              <div className="scale-value-wrap">
                {scaleDraftPct !== 100 && (
                  <button
                    type="button"
                    tabIndex={-1}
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
                id="ui-scale-slider"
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
              />
            </div>
          </div>

          <div className="popover-section">
            <span className="popover-label">{t.windowControls}</span>
            <SegmentedControl<WindowButtonStyle>
              value={settings.windowButtonStyle}
              ariaLabel={t.windowControls}
              options={[
                { value: 'mac', label: t.styleMac },
                { value: 'windows', label: t.styleWinLike },
              ]}
              onChange={(windowButtonStyle) => onUpdateSettings({ windowButtonStyle })}
            />

            <SegmentedControl<WindowGlyphStyle>
              value={settings.windowGlyphStyle}
              ariaLabel={t.windowControls}
              options={[
                { value: 'mac', label: t.macGlyphs },
                { value: 'windows', label: t.windowsGlyphs },
              ]}
              onChange={(windowGlyphStyle) => onUpdateSettings({ windowGlyphStyle })}
            />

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

        <div
          className={`scroll-fade scroll-fade--bottom ${canScrollDown ? 'is-visible' : ''}`}
          aria-hidden="true"
        />
        <button
          type="button"
          tabIndex={-1}
          className={`scroll-more-pill ${canScrollDown ? 'is-visible' : ''}`}
          onClick={() => scrollRef.current?.scrollBy({ top: 180, behavior: 'smooth' })}
          aria-hidden={!canScrollDown}
        >
          <ChevronDownIcon size={16} />
        </button>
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
                  onBlur={() => {
                    if (!normalizeHexColor(hexDraft)) {
                      setHexDraft(activeHex || hctControlsToHex(hue, vibrance))
                    }
                  }}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
