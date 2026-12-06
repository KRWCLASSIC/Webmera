import type { Translations } from '../../i18n'
import type { PhoneFacing, SessionSnapshot, VideoFitMode, VideoRotation } from '../../types'
import { ActivityIcon, AlertIcon, ArrowLeftIcon, DisconnectIcon, InfoIcon } from '../icons'
import { FloatingDock } from './FloatingDock'
import { Nv12PreviewCanvas } from './Nv12PreviewCanvas'

interface VideoStageProps {
  t: Translations
  visible: boolean
  session: SessionSnapshot
  hasPairedDevices: boolean
  previewPort: number
  previewToken: string
  mirrored: boolean
  rotation: VideoRotation
  fitMode: VideoFitMode
  dockVisible: boolean
  onDockMouseEnter: () => void
  onDockMouseLeave: () => void
  onFlipCamera: (facing: PhoneFacing) => void
  onToggleFlash: (enabled: boolean) => void
  onTogglePause: () => void
  onToggleMirror: () => void
  onStepRotation: (delta: 90 | -90) => void
  onToggleFitMode: () => void
  onRestartSession: () => void
  onOpenDiagnostics: () => void
}

export function VideoStage({
  t,
  visible,
  session,
  hasPairedDevices,
  previewPort,
  previewToken,
  mirrored,
  rotation,
  fitMode,
  dockVisible,
  onDockMouseEnter,
  onDockMouseLeave,
  onFlipCamera,
  onToggleFlash,
  onTogglePause,
  onToggleMirror,
  onStepRotation,
  onToggleFitMode,
  onRestartSession,
  onOpenDiagnostics,
}: VideoStageProps) {
  const isVideoDimmed = session.phase === 'reconnecting' || session.phase === 'disconnected'
  const isDiffNetwork = session.disconnectReason === 'different_network'
  const isTimeout = session.disconnectReason === 'timeout'
  const isErrorDisconnect = isDiffNetwork || isTimeout

  return (
    <div className={`video-stage ${visible ? 'is-visible' : 'is-hidden'}`}>
      <div className="video-frame">
        <Nv12PreviewCanvas
          active={visible}
          dimmed={isVideoDimmed}
          port={previewPort}
          token={previewToken}
        />

        {session.phase === 'reconnecting' && (
          <div className="reconnect-overlay" role="status" aria-live="polite">
            <div className="m3-progress-ring" aria-hidden="true">
              <svg className="m3-progress-svg" viewBox="0 0 56 56">
                <circle className="m3-progress-track" cx="28" cy="28" r="24" />
                <circle className="m3-progress-indicator" cx="28" cy="28" r="24" />
              </svg>
              <span className="m3-progress-timer tabular">{session.reconnectSecondsLeft}s</span>
            </div>
            <div className="reconnect-copy">
              <h2 className="reconnect-title">{t.reconnectingTitle}</h2>
              <p className="reconnect-hint">{t.reconnectingHint}</p>
            </div>
            <button
              type="button"
              tabIndex={-1}
              className="md-btn reconnect-end-btn"
              onClick={onRestartSession}
            >
              <DisconnectIcon size={17} />
              <span>{t.end}</span>
            </button>
          </div>
        )}

        {session.phase === 'disconnected' && (
          <div className="stage-overlay">
            <div className="overlay-card">
              <div
                className={`overlay-icon ${isErrorDisconnect ? 'overlay-icon--error' : ''}`}
                aria-hidden="true"
              >
                {isErrorDisconnect ? <AlertIcon size={26} /> : <DisconnectIcon size={26} />}
              </div>
              <h2 className="overlay-title">
                {isDiffNetwork
                  ? t.differentNetworkTitle
                  : isTimeout
                    ? t.connectionTimedOutTitle
                    : t.cameraDisconnected}
              </h2>
              <p className="overlay-desc">
                {isDiffNetwork
                  ? t.differentNetworkDesc
                  : isTimeout
                    ? t.connectionTimedOutDesc
                    : t.cameraDisconnectedDesc}
              </p>
              <div className="overlay-actions">
                <button
                  type="button"
                  tabIndex={-1}
                  className="md-btn md-btn--filled overlay-btn"
                  onClick={onRestartSession}
                >
                  <ArrowLeftIcon size={18} />
                  <span>{t.backToHome}</span>
                </button>
                {isErrorDisconnect && (
                  <button
                    type="button"
                    tabIndex={-1}
                    className="md-btn md-btn--tonal-neutral overlay-btn"
                    onClick={onOpenDiagnostics}
                  >
                    <ActivityIcon size={17} />
                    <span>{t.diagnostics}</span>
                  </button>
                )}
              </div>
              {hasPairedDevices && (
                <p className="overlay-hint">
                  <InfoIcon size={14} className="overlay-hint-icon" />
                  <span>{t.disconnectPairedHint}</span>
                </p>
              )}
            </div>
          </div>
        )}

        {session.phase === 'live' && (
          <FloatingDock
            t={t}
            visible={dockVisible}
            phoneCaps={session.phoneCaps}
            paused={session.paused}
            mirrored={mirrored}
            rotation={rotation}
            fitMode={fitMode}
            onMouseEnter={onDockMouseEnter}
            onMouseLeave={onDockMouseLeave}
            onFlipCamera={onFlipCamera}
            onToggleFlash={onToggleFlash}
            onTogglePause={onTogglePause}
            onToggleMirror={onToggleMirror}
            onStepRotation={onStepRotation}
            onToggleFitMode={onToggleFitMode}
            onEndSession={onRestartSession}
          />
        )}
      </div>
    </div>
  )
}
