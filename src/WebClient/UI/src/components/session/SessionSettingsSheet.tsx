import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { partitionCameraLenses } from '../../camera/cameraCapabilities'
import { QUALITY_PROFILES, VALID_PRESETS } from '../../camera/qualityProfiles'
import { LANGUAGE_LABELS, LANGUAGES, QUALITY_LABELS, type WebTranslations } from '../../i18n'
import type {
  CameraCapabilitiesInfo,
  FacingMode,
  LanguageCode,
  QualityPreset,
  RingLightConfig,
  RingLightMode,
  VideoFitMode,
  VideoRotation,
} from '../../types'
import {
  ActivityIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  InfoIcon,
  MirrorIcon,
  RingLightIcon,
  RotateIcon,
  TorchIcon,
} from '../common/Icons'
import { TouchSafeSlider } from '../common/TouchSafeSlider'

const RING_MODES: RingLightMode[] = ['gradient', 'hard', 'full']
const ROTATIONS: VideoRotation[] = [0, 90, 180, 270]

function getLocalizedLockReason(
  preset: QualityPreset,
  caps: CameraCapabilitiesInfo | null,
  t: WebTranslations,
): string | null {
  if (preset === 'auto' || !caps) return null
  const profile = QUALITY_PROFILES[preset]
  const reasons: string[] = []
  if (caps.maxShortSide !== null && caps.maxShortSide > 0 && profile.height > caps.maxShortSide + 16) {
    reasons.push(t.lockedBySensorRes(caps.maxShortSide))
  }
  if (caps.maxFps !== null && caps.maxFps > 0 && profile.fps > caps.maxFps + 1) {
    reasons.push(t.lockedBySensorFps(caps.maxFps))
  }
  return reasons.length > 0 ? reasons.join(' ') : null
}

interface SessionSettingsSheetProps {
  t: WebTranslations
  language: LanguageCode
  isFront: boolean
  paused: boolean
  flashAvailable: boolean
  flashActive: boolean
  ringLight: RingLightConfig
  remoteMirrored: boolean
  remoteRotation: VideoRotation
  remoteFitMode: VideoFitMode
  qualityPreset: QualityPreset
  lowLatency: boolean
  capabilities: CameraCapabilitiesInfo | null
  showStats: boolean
  onClose: () => void
  onChangeLanguage: (lang: LanguageCode) => void
  onSwitchFacing: (facing: FacingMode) => void
  onSelectLens: (deviceId: string) => void
  onToggleFlash: () => void
  onUpdateRingLight: (patch: Partial<RingLightConfig>) => void
  onSendDesktopTransform: (patch: {
    mirrored?: boolean
    rotation?: VideoRotation
    fitMode?: VideoFitMode
  }) => void
  onSetQuality: (preset: QualityPreset, lowLatency?: boolean) => void
  onToggleShowStats: () => void
  onOpenDiagnostics: () => void
  onShowToast: (msg: string, durationMs?: number) => void
}

export function SessionSettingsSheet({
  t,
  language,
  isFront,
  paused,
  flashAvailable,
  flashActive,
  ringLight,
  remoteMirrored,
  remoteRotation,
  remoteFitMode,
  qualityPreset,
  lowLatency,
  capabilities,
  showStats,
  onClose,
  onChangeLanguage,
  onSwitchFacing,
  onSelectLens,
  onToggleFlash,
  onUpdateRingLight,
  onSendDesktopTransform,
  onSetQuality,
  onToggleShowStats,
  onOpenDiagnostics,
  onShowToast,
}: SessionSettingsSheetProps) {
  const [openMenu, setOpenMenu] = useState<'language' | 'lens' | 'quality' | null>(null)
  const [floatingCoords, setFloatingCoords] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
    openUp: boolean
  } | null>(null)

  const partitionedLenses = useMemo(
    () =>
      partitionCameraLenses(capabilities?.lenses ?? [], {
        backLens: t.backLensNamed,
        frontLens: t.frontLensNamed,
        cameraLens: t.cameraLens,
      }),
    [capabilities?.lenses, t],
  )
  const activeLens = useMemo(() => {
    const { all, primaryBack, primaryFront } = partitionedLenses
    if (all.length === 0) return null
    if (capabilities?.activeDeviceId) {
      const exact = all.find((l) => l.id === capabilities.activeDeviceId)
      if (exact) return exact
    }
    return (isFront ? primaryFront : primaryBack) ?? all[0]
  }, [partitionedLenses, capabilities?.activeDeviceId, isFront])

  const hasStandardPair = Boolean(partitionedLenses.primaryBack && partitionedLenses.primaryFront)
  const hasExtraLenses = hasStandardPair && partitionedLenses.extras.length > 0
  const activeExtraLens = useMemo(
    () => partitionedLenses.extras.find((l) => l.id === activeLens?.id) ?? null,
    [partitionedLenses.extras, activeLens?.id],
  )
  const triLensIndex = activeExtraLens ? 2 : isFront ? 1 : 0

  const langTriggerRef = useRef<HTMLButtonElement | null>(null)
  const lensAnchorRef = useRef<HTMLDivElement | null>(null)
  const lensTriggerRef = useRef<HTMLButtonElement | null>(null)
  const qualityTriggerRef = useRef<HTMLButtonElement | null>(null)
  const floatingMenuRef = useRef<HTMLDivElement | null>(null)

  const computeMenuPosition = useCallback(() => {
    if (!openMenu) return
    const anchorEl =
      openMenu === 'language'
        ? langTriggerRef.current
        : openMenu === 'quality'
          ? qualityTriggerRef.current
          : lensAnchorRef.current ?? lensTriggerRef.current
    if (!anchorEl) return

    const itemCount =
      openMenu === 'language'
        ? LANGUAGES.length
        : openMenu === 'quality'
          ? VALID_PRESETS.length
          : hasExtraLenses
            ? partitionedLenses.extras.length
            : partitionedLenses.all.length
    const rect = anchorEl.getBoundingClientRect()
    const viewW = window.innerWidth
    const viewH = window.innerHeight
    const estimatedHeight = itemCount * 45 + 14
    const spaceBelow = viewH - rect.bottom - 10
    const spaceAbove = rect.top - 10
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow
    const maxHeight = Math.max(120, Math.min(280, openUp ? spaceAbove : spaceBelow))
    const top = openUp
      ? Math.max(10, rect.top - Math.min(estimatedHeight, maxHeight) - 6)
      : rect.bottom + 6
    const width = Math.min(viewW - 16, Math.max(rect.width, 190))
    const left = Math.max(8, Math.min(rect.right - width, viewW - width - 8))
    setFloatingCoords({ left, top, width, maxHeight, openUp })
  }, [openMenu, hasExtraLenses, partitionedLenses.extras.length, partitionedLenses.all.length])

  useLayoutEffect(() => {
    if (!openMenu) {
      setFloatingCoords(null)
      return
    }
    computeMenuPosition()
  }, [openMenu, computeMenuPosition])

  useEffect(() => {
    if (!openMenu) return

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (floatingMenuRef.current?.contains(target)) return
      if (openMenu === 'language' && langTriggerRef.current?.contains(target)) return
      if (openMenu === 'quality' && qualityTriggerRef.current?.contains(target)) return
      if (openMenu === 'lens' && lensTriggerRef.current?.contains(target)) return
      setOpenMenu(null)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpenMenu(null)
      }
    }

    const onScroll = (event: Event) => {
      if (event.target instanceof Node && floatingMenuRef.current?.contains(event.target)) return
      setOpenMenu(null)
    }

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', computeMenuPosition)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', computeMenuPosition)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [openMenu, computeMenuPosition])

  const ringModeIndex = Math.max(0, RING_MODES.indexOf(ringLight.mode))
  const rotationIndex = Math.max(0, ROTATIONS.indexOf(remoteRotation))

  const ringModeLabel = (mode: RingLightMode) =>
    mode === 'hard' ? t.ringHard : mode === 'full' ? t.ringFull : t.ringGradient

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <h2 className="sheet-title">{t.quickSettings}</h2>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={onClose}
            aria-label={t.close}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="sheet-scroll">
          {/* Language (matches desktop Quick settings dropdown) */}
          <div className="sheet-section">
            <span className="sheet-label">{t.language}</span>
            <div className="sheet-select">
              <button
                ref={langTriggerRef}
                type="button"
                className={`sheet-select-trigger ${openMenu === 'language' ? 'is-open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === 'language'}
                onClick={() => setOpenMenu((prev) => (prev === 'language' ? null : 'language'))}
              >
                <span className="sheet-select-leading">
                  <span className="sheet-select-icon">
                    <GlobeIcon size={17} />
                  </span>
                  <span>{LANGUAGE_LABELS[language]}</span>
                </span>
                <ChevronDownIcon
                  size={18}
                  className={`sheet-select-chevron ${openMenu === 'language' ? 'is-open' : ''}`}
                />
              </button>

              {openMenu === 'language' &&
                floatingCoords &&
                createPortal(
                  <div
                    ref={floatingMenuRef}
                    className={`sheet-select-menu sheet-select-menu--floating ${floatingCoords.openUp ? 'is-up' : ''}`}
                    role="listbox"
                    aria-label={t.language}
                    style={{
                      left: floatingCoords.left,
                      top: floatingCoords.top,
                      width: floatingCoords.width,
                      maxHeight: floatingCoords.maxHeight,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {LANGUAGES.map((code) => {
                      const selected = language === code
                      return (
                        <div
                          key={code}
                          className={`sheet-select-row ${selected ? 'is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className="sheet-select-option"
                            onClick={() => {
                              onChangeLanguage(code)
                              setOpenMenu(null)
                            }}
                          >
                            <span>{LANGUAGE_LABELS[code]}</span>
                            {selected && <CheckIcon size={17} />}
                          </button>
                        </div>
                      )
                    })}
                  </div>,
                  document.body,
                )}
            </div>
          </div>

          <div className="sheet-divider" aria-hidden="true" />

          {/* Unified Camera Section (identical order & labels as Desktop Quick settings) */}
          <div className="sheet-section">
            <span className="sheet-label">{t.camera}</span>

            {partitionedLenses.all.length > 1 && hasStandardPair && !hasExtraLenses && (
              <div className="segmented-control" role="radiogroup" aria-label={t.camera}>
                <div
                  className="segment-thumb"
                  aria-hidden="true"
                  style={{ transform: `translateX(${isFront ? '100%' : '0%'})` }}
                />
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isFront}
                  className={`segment-btn ${!isFront ? 'is-selected' : ''}`}
                  onClick={() => onSwitchFacing('environment')}
                >
                  {t.backLens}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={isFront}
                  className={`segment-btn ${isFront ? 'is-selected' : ''}`}
                  onClick={() => onSwitchFacing('user')}
                >
                  {t.frontLens}
                </button>
              </div>
            )}

            {hasExtraLenses && (
              <div
                ref={lensAnchorRef}
                className="tri-segmented"
                role="radiogroup"
                aria-label={t.camera}
              >
                <div
                  className="tri-thumb"
                  aria-hidden="true"
                  style={{ transform: `translateX(${triLensIndex * 100}%)` }}
                />
                <button
                  type="button"
                  role="radio"
                  aria-checked={triLensIndex === 0}
                  className={`segment-btn ${triLensIndex === 0 ? 'is-selected' : ''}`}
                  onClick={() => {
                    setOpenMenu(null)
                    onSwitchFacing('environment')
                  }}
                >
                  {t.backLens}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={triLensIndex === 1}
                  className={`segment-btn ${triLensIndex === 1 ? 'is-selected' : ''}`}
                  onClick={() => {
                    setOpenMenu(null)
                    onSwitchFacing('user')
                  }}
                >
                  {t.frontLens}
                </button>
                <button
                  ref={lensTriggerRef}
                  type="button"
                  role="radio"
                  aria-checked={triLensIndex === 2}
                  aria-haspopup="listbox"
                  aria-expanded={openMenu === 'lens'}
                  className={`segment-btn segment-btn--dropdown ${triLensIndex === 2 ? 'is-selected' : ''}`}
                  onClick={() => setOpenMenu((prev) => (prev === 'lens' ? null : 'lens'))}
                >
                  <span className="segment-btn-label">
                    {activeExtraLens ? activeExtraLens.label : t.moreLenses}
                  </span>
                  <ChevronDownIcon
                    size={15}
                    className={`sheet-select-chevron ${openMenu === 'lens' ? 'is-open' : ''}`}
                  />
                </button>
              </div>
            )}

            {partitionedLenses.all.length > 1 && !hasStandardPair && activeLens && (
              <div className="sheet-select">
                <button
                  ref={lensTriggerRef}
                  type="button"
                  className={`sheet-select-trigger ${openMenu === 'lens' ? 'is-open' : ''}`}
                  aria-label={t.cameraLens}
                  aria-haspopup="listbox"
                  aria-expanded={openMenu === 'lens'}
                  onClick={() => setOpenMenu((prev) => (prev === 'lens' ? null : 'lens'))}
                >
                  <span>{activeLens.label}</span>
                  <ChevronDownIcon
                    size={18}
                    className={`sheet-select-chevron ${openMenu === 'lens' ? 'is-open' : ''}`}
                  />
                </button>
              </div>
            )}

            {openMenu === 'lens' &&
              floatingCoords &&
              createPortal(
                <div
                  ref={floatingMenuRef}
                  className={`sheet-select-menu sheet-select-menu--floating ${floatingCoords.openUp ? 'is-up' : ''}`}
                  role="listbox"
                  aria-label={t.cameraLens}
                  style={{
                    left: floatingCoords.left,
                    top: floatingCoords.top,
                    width: floatingCoords.width,
                    maxHeight: floatingCoords.maxHeight,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {(hasExtraLenses ? partitionedLenses.extras : partitionedLenses.all).map((lens) => {
                    const selected = lens.id === activeLens?.id
                    return (
                      <div
                        key={lens.id}
                        className={`sheet-select-row ${selected ? 'is-selected' : ''}`}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className="sheet-select-option"
                          onClick={() => {
                            onSelectLens(lens.id)
                            setOpenMenu(null)
                          }}
                        >
                          <span>{lens.label}</span>
                          {selected && <CheckIcon size={17} />}
                        </button>
                      </div>
                    )
                  })}
                </div>,
                document.body,
              )}

            {flashAvailable && (
              <>
                <button
                  type="button"
                  role="switch"
                  aria-checked={flashActive}
                  disabled={paused && !isFront}
                  className="sheet-switch-row"
                  onClick={onToggleFlash}
                >
                  <span className="sheet-row-icon-label">
                    {isFront ? <RingLightIcon size={16} /> : <TorchIcon size={16} />}
                    <span>{isFront ? t.ringLight : t.flash}</span>
                  </span>
                  <span className={`m3-switch ${flashActive ? 'is-on' : ''}`}>
                    <span className="m3-switch-thumb" />
                  </span>
                </button>

                {isFront && (
                  <div
                    className={`collapse-panel ${ringLight.enabled ? 'is-open' : ''}`}
                    aria-hidden={!ringLight.enabled}
                  >
                    <div className="collapse-panel-inner">
                      <div className="tri-segmented" role="radiogroup" aria-label={t.ringLight}>
                        <div
                          className="tri-thumb"
                          aria-hidden="true"
                          style={{ transform: `translateX(${ringModeIndex * 100}%)` }}
                        />
                        {RING_MODES.map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            role="radio"
                            tabIndex={ringLight.enabled ? 0 : -1}
                            aria-checked={ringLight.mode === mode}
                            className={`segment-btn ${ringLight.mode === mode ? 'is-selected' : ''}`}
                            onClick={() => onUpdateRingLight({ mode })}
                          >
                            <span>{ringModeLabel(mode)}</span>
                          </button>
                        ))}
                      </div>

                      <div
                        className={`collapse-panel ${ringLight.mode !== 'full' ? 'is-open' : ''}`}
                        aria-hidden={ringLight.mode === 'full'}
                      >
                        <div className="collapse-panel-inner">
                          <div className="sheet-slider-box">
                            <div className="sheet-slider-head">
                              <span>{t.ringCoverage}</span>
                              <span className="tabular">{ringLight.size}%</span>
                            </div>
                            <TouchSafeSlider
                              value={ringLight.size}
                              min={15}
                              max={85}
                              step={5}
                              ariaLabel={t.ringCoverage}
                              onChange={(size) => onUpdateRingLight({ size })}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="sheet-slider-box">
                        <div className="sheet-slider-head">
                          <span>{t.ringStrength}</span>
                          <span className="tabular">{ringLight.brightness}%</span>
                        </div>
                        <TouchSafeSlider
                          value={ringLight.brightness}
                          min={25}
                          max={100}
                          step={5}
                          ariaLabel={t.ringStrength}
                          onChange={(brightness) => onUpdateRingLight({ brightness })}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="camera-controls-row">
              <button
                type="button"
                className={`toggle-pill ${remoteMirrored ? 'is-selected' : ''}`}
                aria-pressed={remoteMirrored}
                onClick={() => onSendDesktopTransform({ mirrored: !remoteMirrored })}
              >
                <MirrorIcon size={16} />
                <span>{t.mirror}</span>
              </button>

              <div
                className="segmented-control segmented-control--compact"
                role="radiogroup"
                aria-label={t.fit}
              >
                <div
                  className="segment-thumb"
                  aria-hidden="true"
                  style={{ transform: `translateX(${remoteFitMode === 'cover' ? '100%' : '0%'})` }}
                />
                <button
                  type="button"
                  role="radio"
                  aria-checked={remoteFitMode === 'contain'}
                  className={`segment-btn ${remoteFitMode === 'contain' ? 'is-selected' : ''}`}
                  onClick={() => onSendDesktopTransform({ fitMode: 'contain' })}
                >
                  {t.fit}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={remoteFitMode === 'cover'}
                  className={`segment-btn ${remoteFitMode === 'cover' ? 'is-selected' : ''}`}
                  onClick={() => onSendDesktopTransform({ fitMode: 'cover' })}
                >
                  {t.fill}
                </button>
              </div>
            </div>

            <div className="rotation-group" role="radiogroup" aria-label={t.rotate}>
              <span className="rotation-icon" aria-hidden="true">
                <RotateIcon size={16} />
              </span>
              <div className="rotation-track">
                <div
                  className="rotation-thumb"
                  aria-hidden="true"
                  style={{ transform: `translateX(${rotationIndex * 100}%)` }}
                />
                {ROTATIONS.map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    role="radio"
                    aria-checked={remoteRotation === deg}
                    className={`rotation-btn tabular ${remoteRotation === deg ? 'is-selected' : ''}`}
                    onClick={() => onSendDesktopTransform({ rotation: deg })}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quality (under Camera, matching desktop Quick settings) */}
          <div className="sheet-section">
            <span className="sheet-label">{t.quality}</span>
            <div className="sheet-select">
              <button
                ref={qualityTriggerRef}
                type="button"
                className={`sheet-select-trigger ${openMenu === 'quality' ? 'is-open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === 'quality'}
                onClick={() => setOpenMenu((prev) => (prev === 'quality' ? null : 'quality'))}
              >
                <span>{QUALITY_LABELS[qualityPreset](t)}</span>
                <ChevronDownIcon
                  size={18}
                  className={`sheet-select-chevron ${openMenu === 'quality' ? 'is-open' : ''}`}
                />
              </button>

              {openMenu === 'quality' &&
                floatingCoords &&
                createPortal(
                  <div
                    ref={floatingMenuRef}
                    className={`sheet-select-menu sheet-select-menu--floating ${floatingCoords.openUp ? 'is-up' : ''}`}
                    role="listbox"
                    aria-label={t.quality}
                    style={{
                      left: floatingCoords.left,
                      top: floatingCoords.top,
                      width: floatingCoords.width,
                      maxHeight: floatingCoords.maxHeight,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {VALID_PRESETS.map((preset) => {
                      const lockReason = getLocalizedLockReason(preset, capabilities, t)
                      const isLocked = lockReason !== null
                      const selected = qualityPreset === preset
                      return (
                        <div
                          key={preset}
                          className={`sheet-select-row ${isLocked ? 'is-locked' : ''} ${selected ? 'is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            role="option"
                            aria-selected={selected}
                            disabled={isLocked}
                            className="sheet-select-option"
                            onClick={() => {
                              onSetQuality(preset)
                              setOpenMenu(null)
                            }}
                          >
                            <span>{QUALITY_LABELS[preset](t)}</span>
                            {selected && !isLocked && <CheckIcon size={17} />}
                          </button>

                          {isLocked && (
                            <button
                              type="button"
                              className="lock-info-btn"
                              aria-label={t.optionUnavailableAria}
                              onClick={(e) => {
                                e.stopPropagation()
                                onShowToast(lockReason, 3400)
                              }}
                            >
                              <InfoIcon size={17} />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>,
                  document.body,
                )}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={lowLatency}
              className="sheet-switch-row"
              onClick={() => onSetQuality(qualityPreset, !lowLatency)}
            >
              <span>{t.lowLatency}</span>
              <span className={`m3-switch ${lowLatency ? 'is-on' : ''}`}>
                <span className="m3-switch-thumb" />
              </span>
            </button>
          </div>

          <div className="sheet-divider" aria-hidden="true" />

          {/* Phone Display */}
          <div className="sheet-section">
            <span className="sheet-label">{t.display}</span>
            <button
              type="button"
              role="switch"
              aria-checked={showStats}
              className="sheet-switch-row"
              onClick={onToggleShowStats}
            >
              <span>{t.showStatsPill}</span>
              <span className={`m3-switch ${showStats ? 'is-on' : ''}`}>
                <span className="m3-switch-thumb" />
              </span>
            </button>

            <button type="button" className="sheet-action-row" onClick={onOpenDiagnostics}>
              <span className="sheet-row-icon-label">
                <ActivityIcon size={16} />
                <span>{t.diagnostics}</span>
              </span>
              <ChevronDownIcon size={17} className="chevron-right" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
