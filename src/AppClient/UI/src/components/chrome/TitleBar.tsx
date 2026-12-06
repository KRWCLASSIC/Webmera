import type React from 'react'
import { startWindowDrag, toggleMaximizeWindow } from '../../bridge/hostBridge'
import { LANGUAGE_HINT_COPY, type Translations } from '../../i18n'
import type {
  LanguageCode,
  VcamStatus,
  WindowButtonStyle,
  WindowControlsSide,
  WindowGlyphStyle,
} from '../../types'
import { ActivityIcon, BrandCameraIcon, GlobeIcon, PaletteIcon, SettingsIcon } from '../icons'
import { TrafficLights } from './TrafficLights'

interface TitleBarProps {
  t: Translations
  maximized: boolean
  windowFocused: boolean
  windowControlsSide: WindowControlsSide
  windowButtonStyle: WindowButtonStyle
  windowGlyphStyle: WindowGlyphStyle
  diagnosticsOpen: boolean
  diagnosticsDisabled: boolean
  appearanceOpen: boolean
  settingsOpen: boolean
  vcamStatus: VcamStatus
  vcamBusy: boolean
  updateBadge: boolean
  onboardingMode?: boolean
  suggestedLanguage: LanguageCode | null
  appearanceButtonRef: React.RefObject<HTMLButtonElement | null>
  settingsButtonRef: React.RefObject<HTMLButtonElement | null>
  onToggleDiagnostics: () => void
  onToggleAppearance: () => void
  onToggleSettings: () => void
  onOpenVcamSetup: () => void
}

export function TitleBar({
  t,
  maximized,
  windowFocused,
  windowControlsSide,
  windowButtonStyle,
  windowGlyphStyle,
  diagnosticsOpen,
  diagnosticsDisabled,
  appearanceOpen,
  settingsOpen,
  vcamStatus,
  vcamBusy,
  updateBadge,
  onboardingMode = false,
  suggestedLanguage,
  appearanceButtonRef,
  settingsButtonRef,
  onToggleDiagnostics,
  onToggleAppearance,
  onToggleSettings,
  onOpenVcamSetup,
}: TitleBarProps) {
  const handlePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-no-drag="true"], button, input')) return
    startWindowDrag()
  }

  const handleDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-no-drag="true"], button, input')) return
    toggleMaximizeWindow()
  }

  const isMacLeft = windowControlsSide === 'left'
  const isWinlike = windowButtonStyle === 'windows'

  return (
    <header
      className={`titlebar ${isMacLeft ? 'is-controls-left' : 'is-controls-right'} ${isWinlike ? 'is-winlike' : ''}`}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
    >
      {/* Left traffic-lights slot (collapses smoothly when on right) */}
      <div className={`traffic-slot ${isMacLeft ? 'is-visible' : 'is-collapsed'}`}>
        <TrafficLights
          t={t}
          side="left"
          buttonStyle={windowButtonStyle}
          glyphStyle={windowGlyphStyle}
          maximized={maximized}
          windowFocused={windowFocused}
        />
      </div>

      {/* Persistent brand glides smoothly between flush-left (9px) and center (50%) */}
      <div className={`brand ${isMacLeft ? 'brand--centered' : 'brand--left'}`}>
        <span className="brand-badge">
          <BrandCameraIcon size={26} />
        </span>
        <span className="brand-name">Webmera</span>
      </div>

      <div className="titlebar-right">
        <div className="titlebar-actions" data-no-drag="true">
          {!onboardingMode && (vcamStatus === 'not_installed' || vcamStatus === 'update_required') && (
            <button
              type="button"
              tabIndex={-1}
              className="vcam-setup-chip"
              disabled={vcamBusy}
              onClick={onOpenVcamSetup}
              title={vcamStatus === 'update_required' ? t.vcamUpdateTitle : t.vcamSetupTitle}
            >
              {vcamBusy
                ? t.vcamInstalling
                : vcamStatus === 'update_required'
                  ? t.vcamBadgeUpdate
                  : t.vcamBadgeSetup}
            </button>
          )}

          {!onboardingMode && (
            <button
              type="button"
              tabIndex={-1}
              disabled={diagnosticsDisabled}
              className={`m3-icon-btn ${diagnosticsOpen && !diagnosticsDisabled ? 'is-active' : ''}`}
              onClick={onToggleDiagnostics}
              title={t.diagnostics}
              aria-label={t.diagnostics}
              aria-pressed={diagnosticsOpen && !diagnosticsDisabled}
            >
              <ActivityIcon size={20} />
            </button>
          )}

          {!onboardingMode && (
            <button
              ref={appearanceButtonRef}
              type="button"
              tabIndex={-1}
              className={`m3-icon-btn ${appearanceOpen ? 'is-active' : ''}`}
              onClick={onToggleAppearance}
              title={t.appearance}
              aria-label={t.appearance}
              aria-expanded={appearanceOpen}
            >
              <PaletteIcon size={20} />
            </button>
          )}

          <div className="titlebar-btn-wrap">
            <button
              ref={settingsButtonRef}
              type="button"
              tabIndex={-1}
              className={`m3-icon-btn ${settingsOpen ? 'is-active' : ''}`}
              onClick={onToggleSettings}
              title={onboardingMode ? t.language : t.quickSettings}
              aria-label={onboardingMode ? t.language : t.quickSettings}
              aria-expanded={settingsOpen}
            >
              <SettingsIcon size={20} />
              {!onboardingMode && updateBadge && (
                <span className="update-dot update-dot--titlebar" aria-hidden="true" />
              )}
            </button>

            {suggestedLanguage && (
              <div
                className="lang-hint-bubble"
                role="status"
                aria-live="polite"
                lang={suggestedLanguage}
              >
                <GlobeIcon size={14} className="lang-hint-icon" />
                <span>{LANGUAGE_HINT_COPY[suggestedLanguage]}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right traffic-lights slot (collapses smoothly when on left) */}
        <div className={`traffic-slot traffic-slot--right ${!isMacLeft ? 'is-visible' : 'is-collapsed'}`}>
          <TrafficLights
            t={t}
            side="right"
            buttonStyle={windowButtonStyle}
            glyphStyle={windowGlyphStyle}
            maximized={maximized}
            windowFocused={windowFocused}
          />
        </div>
      </div>
    </header>
  )
}
