import { useCallback, useEffect, useRef, useState } from 'react'
import type { Appearance } from '../../appearance'
import type { WebTranslations } from '../../i18n'
import type { LanguageCode, SessionTarget } from '../../types'
import { getMostRecentPairedPc } from '../../webrtc/pairedPcs'
import { useCameraSender } from '../../webrtc/useCameraSender'
import {
  EyeOffIcon,
  FullscreenEnterIcon,
  FullscreenExitIcon,
  LandscapeIcon,
} from '../common/Icons'
import { RingLightOverlay } from './RingLightOverlay'
import { SessionDiagnosticsSheet } from './SessionDiagnosticsSheet'
import { SessionDock, type BindHoldTooltip } from './SessionDock'
import { SessionSettingsSheet } from './SessionSettingsSheet'
import { SessionStateCards, ViewfinderStatePill } from './SessionStateCards'

const SHOW_STATS_KEY = 'webmera.web.showStats'

interface FullscreenElementLike extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void
}

interface FullscreenDocumentLike extends Document {
  webkitFullscreenEnabled?: boolean
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

interface OrientationLockLike {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>
  unlock?: () => void
}

interface SessionViewProps {
  target: SessionTarget
  appearance: Appearance
  language: LanguageCode
  t: WebTranslations
  onChangeAppearance: (patch: Partial<Appearance>) => void
  onChangeLanguage: (lang: LanguageCode) => void
  onOpenScanner: () => void
  onGoHome: () => void
}

export function SessionView({
  target,
  appearance,
  language,
  t,
  onChangeAppearance,
  onChangeLanguage,
  onOpenScanner,
  onGoHome,
}: SessionViewProps) {
  const previewRef = useRef<HTMLVideoElement | null>(null)
  const [logsOpen, setLogsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [uiHidden, setUiHidden] = useState(false)
  const [showStats, setShowStats] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SHOW_STATS_KEY) !== 'false'
    } catch {
      return true
    }
  })
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [landscapeLocked, setLandscapeLocked] = useState(false)
  const [toastText, setToastText] = useState<string | null>(null)

  const toastTimerRef = useRef<number | null>(null)
  const holdTimerRef = useRef<number | null>(null)
  const holdTriggeredRef = useRef(false)

  const sender = useCameraSender(target, previewRef)
  const isViewfinder = sender.phase === 'connecting' || sender.phase === 'live'
  const reconnectPc =
    sender.pairedPc ??
    (sender.errorKind === 'pair_revoked' ? null : getMostRecentPairedPc())

  const toggleShowStats = () => {
    setShowStats((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SHOW_STATS_KEY, String(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }

  const exitFullscreenAndUnlock = useCallback(async () => {
    const orientation = screen.orientation as OrientationLockLike | undefined
    try {
      orientation?.unlock?.()
    } catch {
      // Ignore orientation unlock errors
    }
    setLandscapeLocked(false)
    const doc = document as FullscreenDocumentLike
    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen()
        } else {
          await doc.webkitExitFullscreen?.()
        }
      } catch {
        // Ignore fullscreen exit errors
      }
    }
  }, [])

  const isIosDevice =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

  const fullscreenSupported =
    typeof document !== 'undefined' &&
    Boolean(
      document.fullscreenEnabled ||
        ((document as FullscreenDocumentLike).webkitFullscreenEnabled &&
          (document.documentElement as FullscreenElementLike).webkitRequestFullscreen),
    )

  // Apple WebKit blocks screen.orientation.lock() across all iOS/iPadOS browsers (even iPadOS with fullscreen)
  const landscapeSupported =
    !isIosDevice &&
    fullscreenSupported &&
    typeof screen !== 'undefined' &&
    typeof (screen.orientation as OrientationLockLike | undefined)?.lock === 'function'

  const showToast = useCallback((msg: string, durationMs = 2400) => {
    setToastText(msg)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      setToastText(null)
    }, durationMs)
  }, [])

  const bindHoldTooltip: BindHoldTooltip = (label, onClick) => ({
    onPointerDown: () => {
      holdTriggeredRef.current = false
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current)
      holdTimerRef.current = window.setTimeout(() => {
        holdTriggeredRef.current = true
        navigator.vibrate?.(15)
        showToast(label, 1800)
      }, 420)
    },
    onPointerUp: () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current)
        holdTimerRef.current = null
      }
    },
    onPointerCancel: () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current)
        holdTimerRef.current = null
      }
    },
    onPointerLeave: () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current)
        holdTimerRef.current = null
      }
    },
    onContextMenu: (e) => e.preventDefault(),
    onClick: (e) => {
      e.stopPropagation()
      if (holdTriggeredRef.current) {
        holdTriggeredRef.current = false
        return
      }
      onClick()
    },
  })

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current)
      void exitFullscreenAndUnlock()
    }
  }, [exitFullscreenAndUnlock])

  // Automatically leave fullscreen & forced landscape whenever the camera stream ends/disconnects
  useEffect(() => {
    if (!isViewfinder) {
      setUiHidden(false)
      setSettingsOpen(false)
      setLogsOpen(false)
      void exitFullscreenAndUnlock()
    }
  }, [isViewfinder, exitFullscreenAndUnlock])

  useEffect(() => {
    const syncFs = () => {
      const doc = document as FullscreenDocumentLike
      const active = Boolean(document.fullscreenElement || doc.webkitFullscreenElement)
      setIsFullscreen(active)
      if (!active) {
        setLandscapeLocked(false)
      }
    }
    document.addEventListener('fullscreenchange', syncFs)
    document.addEventListener('webkitfullscreenchange', syncFs)
    return () => {
      document.removeEventListener('fullscreenchange', syncFs)
      document.removeEventListener('webkitfullscreenchange', syncFs)
    }
  }, [])

  const enterFullscreenIfNeeded = async () => {
    const doc = document as FullscreenDocumentLike
    const root = document.documentElement as FullscreenElementLike
    if (document.fullscreenElement || doc.webkitFullscreenElement) return
    if (root.requestFullscreen) {
      await root.requestFullscreen()
    } else if (root.webkitRequestFullscreen) {
      await root.webkitRequestFullscreen()
    }
    sender.acquireWakeLock()
  }

  const handleToggleFullscreen = async () => {
    const doc = document as FullscreenDocumentLike
    try {
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        await exitFullscreenAndUnlock()
      } else {
        await enterFullscreenIfNeeded()
      }
    } catch {
      showToast(t.fullscreenUnsupported)
    }
  }

  const handleToggleLandscape = async () => {
    const orientation = screen.orientation as OrientationLockLike | undefined
    if (!orientation?.lock) {
      showToast(t.orientationUnsupported, 2600)
      return
    }

    if (landscapeLocked) {
      try {
        orientation.unlock?.()
      } catch {
        // Ignore unlock errors
      }
      setLandscapeLocked(false)
      return
    }

    try {
      await enterFullscreenIfNeeded()
      await orientation.lock('landscape')
      setLandscapeLocked(true)
    } catch {
      showToast(t.orientationLockFailed, 2600)
    }
  }

  // Auto-hide the permission hint after a few seconds so subsequent taps on the locked Unpause button re-pop it cleanly
  useEffect(() => {
    if (sender.pauseHintKind !== 'permission') return
    const timer = window.setTimeout(() => {
      sender.dismissPauseHint()
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [sender.pauseHintKind, sender.pauseHintPulse, sender.dismissPauseHint])

  const handleHideUi = () => {
    setLogsOpen(false)
    setSettingsOpen(false)
    sender.dismissPauseHint()
    setUiHidden(true)
    showToast(t.tapToShowControls, 1700)
  }

  if (!isViewfinder) {
    return (
      <SessionStateCards
        t={t}
        language={language}
        phase={sender.phase}
        facing={sender.facing}
        errorKind={sender.errorKind}
        errorMessage={sender.errorMessage}
        reconnectPc={reconnectPc}
        isPairedSession={Boolean(sender.pairedPc)}
        appearance={appearance}
        onChangeAppearance={onChangeAppearance}
        onChangeLanguage={onChangeLanguage}
        onSelectFacing={sender.setFacing}
        onStartStreaming={() => void sender.startStreaming()}
        onReconnectPaired={
          reconnectPc ? () => void sender.reconnectPaired(reconnectPc) : undefined
        }
        onOpenScanner={onOpenScanner}
        onGoHome={onGoHome}
      />
    )
  }

  const shortSide =
    sender.stats && sender.stats.width > 0 && sender.stats.height > 0
      ? Math.min(sender.stats.width, sender.stats.height)
      : 0
  const resLabel = shortSide > 0 ? `${shortSide}p` : ''
  const fpsLabel =
    sender.stats && sender.stats.fps !== null ? `${Math.round(sender.stats.fps)} fps` : ''
  const latencyLabel =
    sender.stats && sender.stats.latencyMs !== null
      ? `${Math.round(sender.stats.latencyMs)} ms`
      : ''
  const telemetryText = [resLabel, fpsLabel, latencyLabel].filter(Boolean).join(' · ')

  const isFront = sender.facing === 'user'
  const flashAvailable = isFront || sender.torchSupported
  const flashActive = isFront ? sender.ringLight.enabled : sender.torchOn

  return (
    <div
      className="viewfinder-screen"
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (uiHidden) {
          setUiHidden(false)
        } else if (sender.pauseHintKind) {
          sender.dismissPauseHint()
        }
      }}
    >
      <video
        ref={previewRef}
        className={`viewfinder-video ${isFront ? 'is-mirrored' : ''} ${sender.paused ? 'is-paused' : ''}`}
        autoPlay
        playsInline
        muted
        disablePictureInPicture
        controlsList="nodownload noplaybackrate noremoteplayback"
        onContextMenu={(e) => e.preventDefault()}
      />

      <RingLightOverlay visible={isFront && sender.ringLight.enabled} config={sender.ringLight} />

      {/* Top floating bar */}
      <div className={`vf-topbar ${uiHidden ? 'is-ui-hidden' : ''}`}>
        {showStats || sender.phase !== 'live' ? (
          <button
            type="button"
            className={`vf-status-pill ${logsOpen ? 'is-active' : ''}`}
            aria-label={t.streamDiagnostics}
            {...bindHoldTooltip(t.streamDiagnosticsTip, () => {
              setSettingsOpen(false)
              setLogsOpen((prev) => !prev)
            })}
          >
            <span className="vf-status-text tabular">
              {sender.phase === 'live' ? telemetryText || sender.qualityPreset : t.connectingShort}
            </span>
          </button>
        ) : (
          <div className="vf-topbar-spacer" aria-hidden="true" />
        )}

        <div className="vf-top-actions">
          <button
            type="button"
            className="frosted-icon-btn"
            aria-label={t.hideInterface}
            {...bindHoldTooltip(t.hideInterfaceTip, handleHideUi)}
          >
            <EyeOffIcon size={19} />
          </button>

          {landscapeSupported && (
            <button
              type="button"
              className={`frosted-icon-btn ${landscapeLocked ? 'is-active' : ''}`}
              aria-label={landscapeLocked ? t.unlockOrientation : t.forceLandscape}
              {...bindHoldTooltip(
                landscapeLocked ? t.unlockOrientation : t.forceLandscape,
                () => void handleToggleLandscape(),
              )}
            >
              <LandscapeIcon size={19} />
            </button>
          )}

          {fullscreenSupported && (
            <button
              type="button"
              className={`frosted-icon-btn ${isFullscreen ? 'is-active' : ''}`}
              aria-label={isFullscreen ? t.exitFullscreen : t.fullscreen}
              {...bindHoldTooltip(
                isFullscreen ? t.exitFullscreen : t.fullscreen,
                () => void handleToggleFullscreen(),
              )}
            >
              {isFullscreen ? <FullscreenExitIcon size={19} /> : <FullscreenEnterIcon size={19} />}
            </button>
          )}
        </div>
      </div>

      <ViewfinderStatePill
        t={t}
        phase={sender.phase}
        reconnecting={sender.reconnecting}
        pcName={sender.pairedPc?.pcName}
        paused={sender.paused}
        uiHidden={uiHidden}
      />

      <SessionDock
        t={t}
        uiHidden={uiHidden}
        isLive={sender.phase === 'live'}
        isFront={isFront}
        flashAvailable={flashAvailable}
        flashActive={flashActive}
        settingsOpen={settingsOpen}
        paused={sender.paused}
        cameraPermissionBlocked={sender.cameraPermissionBlocked}
        pauseHintKind={sender.pauseHintKind}
        pauseHintPulse={sender.pauseHintPulse}
        bindHoldTooltip={bindHoldTooltip}
        onFlipCamera={() => void sender.flipCamera()}
        onToggleFlash={() => void sender.toggleFlash()}
        onToggleSettings={() => {
          setLogsOpen(false)
          sender.dismissPauseHint()
          setSettingsOpen((prev) => !prev)
        }}
        onTogglePause={sender.togglePause}
        onDismissPauseHint={sender.dismissPauseHint}
        onDisconnect={sender.disconnect}
      />

      {settingsOpen && (
        <SessionSettingsSheet
          t={t}
          language={language}
          isFront={isFront}
          paused={sender.paused}
          flashAvailable={flashAvailable}
          flashActive={flashActive}
          ringLight={sender.ringLight}
          remoteMirrored={sender.remoteMirrored}
          remoteRotation={sender.remoteRotation}
          remoteFitMode={sender.remoteFitMode}
          qualityPreset={sender.qualityPreset}
          lowLatency={sender.lowLatency}
          capabilities={sender.capabilities}
          showStats={showStats}
          onClose={() => setSettingsOpen(false)}
          onChangeLanguage={onChangeLanguage}
          onSwitchFacing={(facing) => void sender.switchFacing(facing)}
          onSelectLens={(deviceId) => void sender.switchLens(deviceId)}
          onToggleFlash={() => void sender.toggleFlash()}
          onUpdateRingLight={sender.updateRingLight}
          onSendDesktopTransform={sender.sendDesktopTransform}
          onSetQuality={sender.setQuality}
          onToggleShowStats={toggleShowStats}
          onOpenDiagnostics={() => {
            setSettingsOpen(false)
            setLogsOpen(true)
          }}
          onShowToast={showToast}
        />
      )}

      {logsOpen && (
        <SessionDiagnosticsSheet
          t={t}
          stats={sender.stats}
          qualityPreset={sender.qualityPreset}
          wakeLockSupported={sender.wakeLockSupported}
          wakeLockActive={sender.wakeLockActive}
          logs={sender.logs}
          onClose={() => setLogsOpen(false)}
          onClearLogs={sender.clearLogs}
          onShowToast={showToast}
        />
      )}

      {/* Global Floating Toast (sits above sheets & viewfinder so (i) explanations are always visible) */}
      {toastText && (
        <div className="vf-toast-wrap" aria-live="polite">
          <div className="vf-toast">{toastText}</div>
        </div>
      )}
    </div>
  )
}
