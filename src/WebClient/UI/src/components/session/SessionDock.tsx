import type { MouseEvent } from 'react'
import type { WebTranslations } from '../../i18n'
import type { PauseHintKind } from '../../webrtc/useCameraSender'
import {
  AlertIcon,
  FlipCameraIcon,
  HangupIcon,
  RingLightIcon,
  SlidersIcon,
  TorchIcon,
  VideoOffIcon,
  VideoOnIcon,
} from '../common/Icons'

export interface HoldTooltipBindings {
  onPointerDown: () => void
  onPointerUp: () => void
  onPointerCancel: () => void
  onPointerLeave: () => void
  onContextMenu: (e: MouseEvent) => void
  onClick: (e: MouseEvent) => void
}

export type BindHoldTooltip = (label: string, onClick: () => void) => HoldTooltipBindings

interface SessionDockProps {
  t: WebTranslations
  uiHidden: boolean
  isLive: boolean
  isFront: boolean
  flashAvailable: boolean
  flashActive: boolean
  settingsOpen: boolean
  paused: boolean
  cameraPermissionBlocked: boolean
  pauseHintKind: PauseHintKind
  pauseHintPulse: number
  bindHoldTooltip: BindHoldTooltip
  onFlipCamera: () => void
  onToggleFlash: () => void
  onToggleSettings: () => void
  onTogglePause: () => void
  onDismissPauseHint: () => void
  onDisconnect: () => void
}

export function SessionDock({
  t,
  uiHidden,
  isLive,
  isFront,
  flashAvailable,
  flashActive,
  settingsOpen,
  paused,
  cameraPermissionBlocked,
  pauseHintKind,
  pauseHintPulse,
  bindHoldTooltip,
  onFlipCamera,
  onToggleFlash,
  onToggleSettings,
  onTogglePause,
  onDismissPauseHint,
  onDisconnect,
}: SessionDockProps) {
  const showHint = !uiHidden && isLive && !settingsOpen && pauseHintKind !== null

  return (
    <div className={`vf-dock-wrap ${uiHidden ? 'is-ui-hidden' : ''}`}>
      <div className="vf-dock">
        <button
          type="button"
          className="vf-dock-btn"
          disabled={!isLive || cameraPermissionBlocked}
          aria-label={t.flip}
          {...bindHoldTooltip(t.flipTip, onFlipCamera)}
        >
          <FlipCameraIcon size={21} />
        </button>

        {flashAvailable && (
          <button
            type="button"
            className={`vf-dock-btn ${flashActive ? 'is-active' : ''}`}
            disabled={!isLive || (paused && !isFront)}
            aria-label={isFront ? t.ringLight : t.flash}
            aria-pressed={flashActive}
            {...bindHoldTooltip(isFront ? t.ringLight : t.flash, onToggleFlash)}
          >
            {isFront ? <RingLightIcon size={20} /> : <TorchIcon size={20} />}
          </button>
        )}

        <button
          type="button"
          className={`vf-dock-btn ${settingsOpen ? 'is-active' : ''}`}
          disabled={!isLive}
          aria-label={t.quickSettings}
          {...bindHoldTooltip(t.quickSettingsTip, onToggleSettings)}
        >
          <SlidersIcon size={20} />
        </button>

        <div className="vf-dock-btn-wrap">
          <button
            type="button"
            className={`vf-dock-btn ${paused && !cameraPermissionBlocked ? 'is-active' : ''} ${cameraPermissionBlocked ? 'is-locked' : ''}`}
            disabled={!isLive}
            aria-disabled={cameraPermissionBlocked || undefined}
            aria-label={
              cameraPermissionBlocked
                ? t.cameraPermissionHint
                : paused
                  ? t.resumeVideo
                  : t.pauseVideo
            }
            aria-pressed={paused}
            {...bindHoldTooltip(
              cameraPermissionBlocked
                ? t.cameraPermissionHint
                : paused
                  ? t.resumeCameraTip
                  : t.pauseCameraTip,
              onTogglePause,
            )}
          >
            {paused ? <VideoOffIcon size={21} /> : <VideoOnIcon size={21} />}
          </button>

          {showHint && (
            <div
              key={`${pauseHintKind}-${pauseHintPulse}`}
              className={`vf-dock-hint ${pauseHintKind === 'permission' ? 'vf-dock-hint--warn' : ''}`}
              role="status"
              aria-live="polite"
              onClick={(e) => {
                e.stopPropagation()
                onDismissPauseHint()
              }}
            >
              {pauseHintKind === 'permission' ? (
                <AlertIcon size={15} className="vf-dock-hint-icon" />
              ) : (
                <VideoOnIcon size={15} className="vf-dock-hint-icon" />
              )}
              <span>
                {pauseHintKind === 'permission' ? t.cameraPermissionHint : t.unpauseHint}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          className="vf-dock-btn vf-dock-btn--end"
          aria-label={t.disconnect}
          {...bindHoldTooltip(t.endSessionTip, onDisconnect)}
        >
          <HangupIcon size={21} />
          <span>{t.end}</span>
        </button>
      </div>
    </div>
  )
}
