import type { Translations } from '../../i18n'
import type { PhoneCapabilities, PhoneFacing, VideoFitMode, VideoRotation } from '../../types'
import {
  AspectIcon,
  DisconnectIcon,
  FlipCameraIcon,
  MirrorIcon,
  RingLightIcon,
  RotateIcon,
  TorchIcon,
  VideoOffIcon,
  VideoOnIcon,
} from '../icons'

interface FloatingDockProps {
  t: Translations
  visible: boolean
  phoneCaps: PhoneCapabilities | null
  paused: boolean
  mirrored: boolean
  rotation: VideoRotation
  fitMode: VideoFitMode
  onMouseEnter: () => void
  onMouseLeave: () => void
  onFlipCamera: (facing: PhoneFacing) => void
  onToggleFlash: (enabled: boolean) => void
  onTogglePause: () => void
  onToggleMirror: () => void
  onStepRotation: (delta: 90 | -90) => void
  onToggleFitMode: () => void
  onEndSession: () => void
}

export function FloatingDock({
  t,
  visible,
  phoneCaps,
  paused,
  mirrored,
  rotation,
  fitMode,
  onMouseEnter,
  onMouseLeave,
  onFlipCamera,
  onToggleFlash,
  onTogglePause,
  onToggleMirror,
  onStepRotation,
  onToggleFitMode,
  onEndSession,
}: FloatingDockProps) {
  return (
    <div
      className={`floating-dock ${visible ? 'is-visible' : ''}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {phoneCaps && (
        <>
          <button
            type="button"
            tabIndex={-1}
            className="dock-btn"
            onClick={() => onFlipCamera(phoneCaps.facing === 'user' ? 'environment' : 'user')}
            title={t.flipLens}
          >
            <FlipCameraIcon size={18} />
            <span>{t.flipLens}</span>
          </button>

          {(phoneCaps.facing === 'user' || phoneCaps.torchSupported) && (
            <button
              type="button"
              tabIndex={-1}
              disabled={paused && phoneCaps.facing !== 'user'}
              className={`dock-btn ${
                (phoneCaps.facing === 'user' ? phoneCaps.ringLight.enabled : phoneCaps.torchOn)
                  ? 'is-active'
                  : ''
              }`}
              onClick={() => {
                const active =
                  phoneCaps.facing === 'user' ? phoneCaps.ringLight.enabled : Boolean(phoneCaps.torchOn)
                onToggleFlash(!active)
              }}
              title={phoneCaps.facing === 'user' ? t.ringLight : t.flash}
            >
              {phoneCaps.facing === 'user' ? <RingLightIcon size={18} /> : <TorchIcon size={18} />}
              <span>{phoneCaps.facing === 'user' ? t.ringLight : t.flash}</span>
            </button>
          )}

          <span className="dock-divider" aria-hidden="true" />
        </>
      )}

      <button
        type="button"
        tabIndex={-1}
        className={`dock-btn ${mirrored ? 'is-active' : ''}`}
        onClick={onToggleMirror}
        title={t.mirror}
        aria-pressed={mirrored}
      >
        <MirrorIcon size={18} />
        <span>{t.mirror}</span>
      </button>

      <button
        type="button"
        tabIndex={-1}
        className={`dock-btn ${rotation !== 0 ? 'is-active' : ''}`}
        onClick={() => onStepRotation(90)}
        onContextMenu={(e) => {
          e.preventDefault()
          onStepRotation(-90)
        }}
        title={t.rotate}
      >
        <RotateIcon size={18} />
        <span>{rotation === 0 ? t.rotate : `${rotation}°`}</span>
      </button>

      <button
        type="button"
        tabIndex={-1}
        className={`dock-btn ${fitMode === 'cover' ? 'is-active' : ''}`}
        onClick={onToggleFitMode}
        title={fitMode === 'contain' ? t.fill : t.fit}
      >
        <AspectIcon size={18} />
        <span>{fitMode === 'contain' ? t.fit : t.fill}</span>
      </button>

      <span className="dock-divider" aria-hidden="true" />

      <button
        type="button"
        tabIndex={-1}
        className={`dock-btn ${paused ? 'is-active' : ''}`}
        onClick={onTogglePause}
        title={paused ? t.resume : t.pause}
        aria-pressed={paused}
      >
        {paused ? <VideoOffIcon size={18} /> : <VideoOnIcon size={18} />}
        <span>{paused ? t.resume : t.pause}</span>
      </button>

      <button
        type="button"
        tabIndex={-1}
        className="dock-btn dock-btn--danger"
        onClick={onEndSession}
        title={t.end}
      >
        <DisconnectIcon size={18} />
        <span>{t.end}</span>
      </button>
    </div>
  )
}
