import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LANGUAGE_LABELS, QUALITY_LABELS, type Translations } from '../../i18n'
import { partitionCameraLenses } from '../../utils/formatLensLabels'
import type {
  AppSettings,
  LanguageCode,
  PhoneCapabilities,
  PhoneFacing,
  QualityPreset,
  RingLightConfig,
  RingLightMode,
  VideoFitMode,
  VideoRotation,
} from '../../types'
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  MirrorIcon,
  RingLightIcon,
  RotateIcon,
  SettingsIcon,
  TorchIcon,
} from '../icons'
import { CustomSelect, type CustomSelectOption } from './CustomSelect'
import { SegmentedControl } from './SegmentedControl'

const POPOVER_WIDTH = 324
const ROTATIONS: VideoRotation[] = [0, 90, 180, 270]
const LANGUAGES: LanguageCode[] = ['en', 'pl', 'es', 'ja']
const QUALITY_SPECS: Array<{ preset: QualityPreset; shortSide: number; fps: number }> = [
  { preset: 'auto', shortSide: 0, fps: 0 },
  { preset: '1080p60', shortSide: 1080, fps: 60 },
  { preset: '1080p30', shortSide: 1080, fps: 30 },
  { preset: '720p60', shortSide: 720, fps: 60 },
  { preset: '720p30', shortSide: 720, fps: 30 },
  { preset: '480p30', shortSide: 480, fps: 30 },
]
const RING_MODES: RingLightMode[] = ['gradient', 'hard', 'full']

function computeAnchorRight(anchor: HTMLElement | null): number {
  if (!anchor) return 12
  const zoom = Number.parseFloat(document.documentElement.style.zoom || '1') || 1
  const viewW = window.innerWidth / zoom
  // Transform-invariant measurement (icon button scales to 0.95 while pressed).
  const rect = anchor.getBoundingClientRect()
  const anchorRight = (rect.left + rect.width / 2 + anchor.offsetWidth / 2) / zoom
  const rawRight = viewW - anchorRight
  return Math.max(12, Math.min(Math.max(12, viewW - POPOVER_WIDTH - 12), rawRight))
}

interface QuickSettingsPopoverProps {
  t: Translations
  open: boolean
  settings: AppSettings
  phoneCaps: PhoneCapabilities | null
  paused: boolean
  updateBadge: boolean
  languageOnly?: boolean
  anchorRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onSetRotation: (rotation: VideoRotation) => void
  onFlipPhoneCamera: (facing: PhoneFacing) => void
  onSelectPhoneLens: (deviceId: string) => void
  onSetPhoneFlash: (enabled: boolean) => void
  onSetRingLight: (patch: Partial<RingLightConfig>) => void
  onOpenSettings: () => void
}

export function QuickSettingsPopover({
  t,
  open,
  settings,
  phoneCaps,
  paused,
  updateBadge,
  languageOnly = false,
  anchorRef,
  onClose,
  onUpdateSettings,
  onSetRotation,
  onFlipPhoneCamera,
  onSelectPhoneLens,
  onSetPhoneFlash,
  onSetRingLight,
  onOpenSettings,
}: QuickSettingsPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const lensAnchorRef = useRef<HTMLDivElement | null>(null)
  const lensTriggerRef = useRef<HTMLButtonElement | null>(null)
  const lensMenuRef = useRef<HTMLDivElement | null>(null)
  const [rightPx, setRightPx] = useState(12)
  const [canScrollUp, setCanScrollUp] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)
  const [lensMenuOpen, setLensMenuOpen] = useState(false)
  const [lensMenuCoords, setLensMenuCoords] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
    openUp: boolean
  } | null>(null)

  const updatePosition = useCallback(() => {
    const next = computeAnchorRight(anchorRef.current)
    setRightPx((prev) => (Math.abs(prev - next) >= 0.25 ? next : prev))
  }, [anchorRef])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
  }, [open, settings.windowControlsSide, settings.windowButtonStyle, settings.uiScale, updatePosition])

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
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [open, settings.uiScale, settings.windowControlsSide, phoneCaps, updatePosition, updateScrollHints])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (popoverRef.current?.contains(target)) return
      if (anchorRef.current?.contains(target)) return
      if (target.closest('[data-settings-portal="true"]')) return
      onClose()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, anchorRef, onClose])

  const qualityOptions = useMemo<Array<CustomSelectOption<QualityPreset>>>(
    () =>
      QUALITY_SPECS.map(({ preset, shortSide, fps }) => {
        let disabledReason: string | undefined
        if (preset !== 'auto' && phoneCaps) {
          const reasons: string[] = []
          if (
            phoneCaps.maxShortSide !== null &&
            phoneCaps.maxShortSide > 0 &&
            shortSide > phoneCaps.maxShortSide + 16
          ) {
            reasons.push(t.lockedBySensorRes(phoneCaps.maxShortSide))
          }
          if (phoneCaps.maxFps !== null && phoneCaps.maxFps > 0 && fps > phoneCaps.maxFps + 1) {
            reasons.push(t.lockedBySensorFps(phoneCaps.maxFps))
          }
          if (reasons.length > 0) disabledReason = reasons.join(' ')
        }

        return {
          value: preset,
          label: QUALITY_LABELS[preset](t),
          disabled: Boolean(disabledReason),
          disabledReason,
        }
      }),
    [phoneCaps, t],
  )

  const languageOptions = useMemo(
    () => LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_LABELS[code] })),
    [],
  )

  const partitionedLenses = useMemo(
    () =>
      partitionCameraLenses(phoneCaps?.lenses ?? [], {
        backLens: t.backCamera,
        frontLens: t.frontCamera,
        cameraLens: t.cameraLens,
      }),
    [phoneCaps?.lenses, t],
  )

  const hasStandardPair = Boolean(partitionedLenses.primaryBack && partitionedLenses.primaryFront)
  const hasExtraLenses = Boolean(phoneCaps && hasStandardPair && partitionedLenses.extras.length > 0)

  const activeLens = useMemo(() => {
    const { all, primaryBack, primaryFront } = partitionedLenses
    if (all.length === 0) return null
    if (phoneCaps?.activeDeviceId) {
      const exact = all.find((l) => l.id === phoneCaps.activeDeviceId)
      if (exact) return exact
    }
    return (phoneCaps?.facing === 'user' ? primaryFront : primaryBack) ?? all[0]
  }, [partitionedLenses, phoneCaps?.activeDeviceId, phoneCaps?.facing])

  const activeExtraLens = useMemo(
    () => partitionedLenses.extras.find((l) => l.id === activeLens?.id) ?? null,
    [partitionedLenses.extras, activeLens?.id],
  )

  const nonStandardLensOptions = useMemo<Array<CustomSelectOption<string>>>(
    () => partitionedLenses.all.map((lens) => ({ value: lens.id, label: lens.label })),
    [partitionedLenses.all],
  )

  const computeLensMenuPosition = useCallback(() => {
    const anchor = lensAnchorRef.current ?? lensTriggerRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const zoom = Number.parseFloat(document.documentElement.style.zoom || '1') || 1
    const viewW = window.innerWidth / zoom
    const viewH = window.innerHeight / zoom

    const left = rect.left / zoom
    const top = rect.top / zoom
    const bottom = rect.bottom / zoom
    const width = rect.width / zoom

    const estimatedHeight = Math.min(300, partitionedLenses.extras.length * 40 + 14)
    const spaceBelow = viewH - bottom - 10
    const spaceAbove = top - 10
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow

    const maxHeight = Math.max(120, Math.min(320, openUp ? spaceAbove : spaceBelow))
    const finalTop = openUp
      ? Math.max(10, top - Math.min(estimatedHeight, maxHeight) - 6)
      : bottom + 6
    const finalLeft = Math.max(8, Math.min(left, viewW - width - 8))

    setLensMenuCoords({ left: finalLeft, top: finalTop, width, maxHeight, openUp })
  }, [partitionedLenses.extras.length])

  useEffect(() => {
    if (!open || !hasExtraLenses) {
      setLensMenuOpen(false)
    }
  }, [open, hasExtraLenses])

  useLayoutEffect(() => {
    if (!lensMenuOpen) return
    computeLensMenuPosition()
  }, [lensMenuOpen, computeLensMenuPosition])

  useEffect(() => {
    if (!lensMenuOpen) return

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (lensTriggerRef.current?.contains(target)) return
      if (lensMenuRef.current?.contains(target)) return
      setLensMenuOpen(false)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setLensMenuOpen(false)
      }
    }

    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', computeLensMenuPosition)
    window.addEventListener('scroll', computeLensMenuPosition, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', computeLensMenuPosition)
      window.removeEventListener('scroll', computeLensMenuPosition, true)
    }
  }, [lensMenuOpen, computeLensMenuPosition])

  if (!open) return null

  const rotationIndex = ROTATIONS.indexOf(settings.rotation)
  const effectiveFacing: PhoneFacing = phoneCaps?.facing ?? settings.preferredFacing
  const isFront = phoneCaps?.facing === 'user'
  const triLensIndex = activeExtraLens ? 2 : isFront ? 1 : 0
  const hideLensSwitcher = Boolean(phoneCaps && phoneCaps.lenses && phoneCaps.lenses.length <= 1)
  const showStandardTwoWay =
    !phoneCaps || (!hideLensSwitcher && (!phoneCaps.lenses?.length || (hasStandardPair && !hasExtraLenses)))
  const showNonStandardSelect =
    Boolean(phoneCaps) && !hideLensSwitcher && !hasStandardPair && partitionedLenses.all.length > 1
  const ringLight = phoneCaps?.ringLight ?? {
    enabled: false,
    mode: 'gradient' as RingLightMode,
    size: 45,
    brightness: 95,
  }
  const flashAvailable = Boolean(phoneCaps && (isFront || phoneCaps.torchSupported))
  const flashActive = Boolean(phoneCaps && (isFront ? ringLight.enabled : phoneCaps.torchOn))
  const ringModeIdx = Math.max(0, RING_MODES.indexOf(ringLight.mode))

  const ringModeLabel = (mode: RingLightMode) =>
    mode === 'hard' ? t.ringHard : mode === 'full' ? t.ringFull : t.ringGradient

  return (
    <div
      ref={popoverRef}
      className="settings-popover"
      style={{ right: `${rightPx}px` }}
      role="dialog"
      aria-label={t.quickSettings}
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
        {!languageOnly && (
          <button
            type="button"
            tabIndex={-1}
            className="popover-settings-btn"
            onClick={() => {
              onClose()
              onOpenSettings()
            }}
          >
            <span className="popover-nav-label">
              <SettingsIcon size={17} />
              <span>{t.settings}</span>
            </span>
            <span className="popover-nav-trailing">
              {updateBadge && <span className="update-dot" aria-hidden="true" />}
              <ChevronDownIcon size={18} className="chevron-right" />
            </span>
          </button>
        )}

        <div className="popover-section">
          <span className="popover-label">{t.language}</span>
          <CustomSelect<LanguageCode>
            id="language-select"
            value={settings.language}
            options={languageOptions}
            ariaLabel={t.language}
            leadingIcon={<GlobeIcon size={16} />}
            onChange={(language) => onUpdateSettings({ language })}
          />
        </div>

        {!languageOnly && (
          <>
            <div className="popover-divider" aria-hidden="true" />

            <div className="popover-section">
          <span className="popover-label">{t.camera}</span>

          {showStandardTwoWay && (
            <SegmentedControl<PhoneFacing>
              value={effectiveFacing}
              ariaLabel={t.flipLens}
              options={[
                { value: 'environment', label: t.backLens },
                { value: 'user', label: t.frontLens },
              ]}
              onChange={onFlipPhoneCamera}
            />
          )}

          {hasExtraLenses && (
            <div
              ref={lensAnchorRef}
              className="tri-segmented"
              role="radiogroup"
              aria-label={t.cameraLens}
            >
              <div
                className="tri-thumb"
                aria-hidden="true"
                style={{ left: `${(triLensIndex * 100) / 3}%` }}
              />
              <button
                type="button"
                tabIndex={-1}
                role="radio"
                aria-checked={triLensIndex === 0}
                className={`segment-btn segment-btn--sm ${triLensIndex === 0 ? 'is-selected' : ''}`}
                onClick={() => {
                  setLensMenuOpen(false)
                  onFlipPhoneCamera('environment')
                }}
              >
                <span>{t.backLens}</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                role="radio"
                aria-checked={triLensIndex === 1}
                className={`segment-btn segment-btn--sm ${triLensIndex === 1 ? 'is-selected' : ''}`}
                onClick={() => {
                  setLensMenuOpen(false)
                  onFlipPhoneCamera('user')
                }}
              >
                <span>{t.frontLens}</span>
              </button>
              <button
                ref={lensTriggerRef}
                type="button"
                tabIndex={-1}
                role="radio"
                aria-checked={triLensIndex === 2}
                aria-haspopup="listbox"
                aria-expanded={lensMenuOpen}
                className={`segment-btn segment-btn--sm segment-btn--dropdown ${triLensIndex === 2 ? 'is-selected' : ''}`}
                onClick={() => setLensMenuOpen((prev) => !prev)}
                title={activeExtraLens?.label ?? t.moreLenses}
              >
                <span className="segment-btn-label">{activeExtraLens?.label ?? t.moreLenses}</span>
                <ChevronDownIcon
                  size={14}
                  className={`custom-select-chevron ${lensMenuOpen ? 'is-open' : ''}`}
                />
              </button>
            </div>
          )}

          {hasExtraLenses &&
            lensMenuOpen &&
            lensMenuCoords &&
            createPortal(
              <div
                ref={lensMenuRef}
                data-settings-portal="true"
                role="listbox"
                aria-label={t.cameraLens}
                className={`custom-select-menu ${lensMenuCoords.openUp ? 'is-up' : ''}`}
                style={{
                  left: lensMenuCoords.left,
                  top: lensMenuCoords.top,
                  width: lensMenuCoords.width,
                  maxHeight: lensMenuCoords.maxHeight,
                }}
              >
                {partitionedLenses.extras.map((lens) => {
                  const isSelected = lens.id === activeLens?.id
                  return (
                    <div
                      key={lens.id}
                      className={`custom-select-row ${isSelected ? 'is-selected' : ''}`}
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        role="option"
                        aria-selected={isSelected}
                        className="custom-select-option"
                        onClick={() => {
                          onSelectPhoneLens(lens.id)
                          setLensMenuOpen(false)
                        }}
                      >
                        <span className="custom-select-option-label">{lens.label}</span>
                        {isSelected && <CheckIcon size={15} className="custom-select-check" />}
                      </button>
                    </div>
                  )
                })}
              </div>,
              document.body,
            )}

          {showNonStandardSelect && (
            <CustomSelect<string>
              id="camera-lens-select"
              value={activeLens?.id ?? ''}
              options={nonStandardLensOptions}
              ariaLabel={t.cameraLens}
              onChange={onSelectPhoneLens}
            />
          )}

          {flashAvailable && (
            <>
              <button
                type="button"
                tabIndex={-1}
                role="switch"
                aria-checked={flashActive}
                disabled={paused && !isFront}
                className="switch-row"
                onClick={() => onSetPhoneFlash(!flashActive)}
              >
                <span className="switch-label-with-icon">
                  {isFront ? <RingLightIcon size={15} /> : <TorchIcon size={16} />}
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
                        style={{ left: `${(ringModeIdx * 100) / 3}%` }}
                      />
                      {RING_MODES.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          tabIndex={-1}
                          role="radio"
                          aria-checked={ringLight.mode === mode}
                          className={`segment-btn segment-btn--sm ${ringLight.mode === mode ? 'is-selected' : ''}`}
                          onClick={() => onSetRingLight({ mode })}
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
                        <div className="popover-slider-box">
                          <div className="popover-slider-head">
                            <span>{t.ringCoverage}</span>
                            <span className="tabular">{ringLight.size}%</span>
                          </div>
                          <input
                            className="m3-slider"
                            type="range"
                            min={15}
                            max={85}
                            step={1}
                            value={ringLight.size}
                            style={
                              { '--slider-pct': `${((ringLight.size - 15) / 70) * 100}%` } as React.CSSProperties
                            }
                            onChange={(e) => onSetRingLight({ size: Number(e.target.value) })}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="popover-slider-box">
                      <div className="popover-slider-head">
                        <span>{t.ringStrength}</span>
                        <span className="tabular">{ringLight.brightness}%</span>
                      </div>
                      <input
                        className="m3-slider"
                        type="range"
                        min={25}
                        max={100}
                        step={1}
                        value={ringLight.brightness}
                        style={
                          {
                            '--slider-pct': `${((ringLight.brightness - 25) / 75) * 100}%`,
                          } as React.CSSProperties
                        }
                        onChange={(e) => onSetRingLight({ brightness: Number(e.target.value) })}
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
              tabIndex={-1}
              className={`toggle-pill ${settings.mirrored ? 'is-selected' : ''}`}
              onClick={() => onUpdateSettings({ mirrored: !settings.mirrored })}
              aria-pressed={settings.mirrored}
            >
              <MirrorIcon size={16} />
              <span>{t.mirror}</span>
            </button>

            <SegmentedControl<VideoFitMode>
              value={settings.fitMode}
              ariaLabel={t.camera}
              compact
              options={[
                { value: 'contain', label: t.fit },
                { value: 'cover', label: t.fill },
              ]}
              onChange={(fitMode) => onUpdateSettings({ fitMode })}
            />
          </div>

          <div className="rotation-group" role="radiogroup" aria-label={t.rotate}>
            <span className="rotation-icon" aria-hidden="true">
              <RotateIcon size={16} />
            </span>
            <div className="rotation-track">
              <div
                className="rotation-thumb"
                aria-hidden="true"
                style={{ left: `${Math.max(0, rotationIndex) * 25}%` }}
              />
              {ROTATIONS.map((deg) => (
                <button
                  key={deg}
                  type="button"
                  tabIndex={-1}
                  role="radio"
                  aria-checked={settings.rotation === deg}
                  className={`rotation-btn tabular ${settings.rotation === deg ? 'is-selected' : ''}`}
                  onClick={() => onSetRotation(deg)}
                >
                  {deg}°
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="popover-section">
          <span className="popover-label">{t.quality}</span>
          <CustomSelect<QualityPreset>
            id="quality-select"
            value={settings.qualityPreset}
            options={qualityOptions}
            ariaLabel={t.quality}
            onChange={(qualityPreset) => onUpdateSettings({ qualityPreset })}
          />

          <button
            type="button"
            tabIndex={-1}
            role="switch"
            aria-checked={settings.lowLatency}
            className="switch-row"
            onClick={() => onUpdateSettings({ lowLatency: !settings.lowLatency })}
          >
            <span className="switch-label">{t.lowLatency}</span>
            <span className={`m3-switch ${settings.lowLatency ? 'is-on' : ''}`}>
              <span className="m3-switch-thumb" />
            </span>
          </button>
        </div>
          </>
        )}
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
  )
}
