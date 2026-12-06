import type { Appearance } from '../../appearance'
import type { WebTranslations } from '../../i18n'
import type {
  FacingMode,
  LanguageCode,
  PairedPc,
  SenderPhase,
  SessionErrorKind,
} from '../../types'
import {
  AlertIcon,
  ArrowLeftIcon,
  BrandCameraIcon,
  HangupIcon,
  QrScanIcon,
  RefreshIcon,
  VideoOffIcon,
  VideoOnIcon,
} from '../common/Icons'
import { AppearanceMenuButton } from '../common/AppearanceMenuButton'
import { LanguageMenuButton } from '../common/LanguageMenuButton'

function getErrorCopy(
  t: WebTranslations,
  kind: SessionErrorKind | null,
  raw: string | null,
): {
  title: string
  desc: string
  canRetry: boolean
} {
  switch (kind) {
    case 'invalid_code':
      return { title: t.errInvalidTitle, desc: t.errInvalidDesc, canRetry: false }
    case 'expired':
      return { title: t.errExpiredTitle, desc: t.errExpiredDesc, canRetry: false }
    case 'already_used':
      return { title: t.errUsedTitle, desc: t.errUsedDesc, canRetry: false }
    case 'different_network':
      return { title: t.errDiffNetTitle, desc: raw || t.errDiffNetDesc, canRetry: true }
    case 'pc_offline':
      return { title: t.errOfflineTitle, desc: raw || t.errOfflineDesc, canRetry: true }
    case 'pc_busy':
      return { title: t.errBusyTitle, desc: raw || t.errBusyDesc, canRetry: true }
    case 'pair_revoked':
      return { title: t.errRevokedTitle, desc: raw || t.errRevokedDesc, canRetry: false }
    case 'permission_denied':
      return { title: t.errPermTitle, desc: t.errPermDesc, canRetry: true }
    case 'no_camera':
      return { title: t.errNoCamTitle, desc: t.errNoCamDesc, canRetry: true }
    case 'insecure_context':
      return { title: t.errHttpsTitle, desc: t.errHttpsDesc, canRetry: false }
    case 'network':
      return { title: t.errNetworkTitle, desc: raw || t.errNetworkDesc, canRetry: true }
    default:
      return { title: t.errUnknownTitle, desc: raw || t.errUnknownDesc, canRetry: true }
  }
}

interface ViewfinderStatePillProps {
  t: WebTranslations
  phase: SenderPhase
  reconnecting?: boolean
  pcName?: string
  paused: boolean
  uiHidden: boolean
}

export function ViewfinderStatePill({
  t,
  phase,
  reconnecting,
  pcName,
  paused,
  uiHidden,
}: ViewfinderStatePillProps) {
  if (uiHidden) return null

  if (phase === 'connecting') {
    const label = reconnecting
      ? pcName
        ? t.reconnectingTo(pcName)
        : t.reconnecting
      : pcName
        ? t.connectingTo(pcName)
        : t.connectingToPc
    return (
      <div className="vf-center-pill">
        <div className="mini-spinner" aria-hidden="true" />
        <span>{label}</span>
      </div>
    )
  }

  if (phase === 'live' && paused) {
    return (
      <div className="vf-center-pill">
        <VideoOffIcon size={18} />
        <span>{t.videoPaused}</span>
      </div>
    )
  }

  return null
}

interface SessionStateCardsProps {
  t: WebTranslations
  language: LanguageCode
  phase: SenderPhase
  facing: FacingMode
  errorKind: SessionErrorKind | null
  errorMessage: string | null
  reconnectPc: PairedPc | null
  isPairedSession: boolean
  appearance: Appearance
  onChangeAppearance: (patch: Partial<Appearance>) => void
  onChangeLanguage: (lang: LanguageCode) => void
  onSelectFacing: (facing: FacingMode) => void
  onStartStreaming: () => void
  onReconnectPaired?: () => void
  onOpenScanner: () => void
  onGoHome: () => void
}

export function SessionStateCards({
  t,
  language,
  phase,
  facing,
  errorKind,
  errorMessage,
  reconnectPc,
  isPairedSession,
  appearance,
  onChangeAppearance,
  onChangeLanguage,
  onSelectFacing,
  onStartStreaming,
  onReconnectPaired,
  onOpenScanner,
  onGoHome,
}: SessionStateCardsProps) {
  const errorCopy = getErrorCopy(t, errorKind, errorMessage)

  return (
    <div className="page-shell">
      <header className="site-header">
        <button type="button" className="brand brand-btn" onClick={onGoHome}>
          <span className="brand-badge">
            <BrandCameraIcon size={30} />
          </span>
          <span className="brand-name">Webmera</span>
        </button>

        <div className="header-actions">
          <LanguageMenuButton
            language={language}
            label={t.language}
            onChangeLanguage={onChangeLanguage}
          />

          <AppearanceMenuButton t={t} appearance={appearance} onChange={onChangeAppearance} />
        </div>
      </header>

      <main className="session-main">
        {phase === 'checking' && (
          <section className="m3-card state-card">
            <div className="state-spinner" aria-hidden="true" />
            <h1 className="state-title">{t.checkingSession}</h1>
            <p className="state-desc">{t.checkingSessionDesc}</p>
          </section>
        )}

        {phase === 'ready' && (
          <section className="m3-card state-card">
            <div className="state-icon">
              <VideoOnIcon size={26} />
            </div>
            <h1 className="state-title">{t.readyTitle}</h1>
            <p className="state-desc">{t.readyDesc}</p>

            <div className="segmented-control" role="radiogroup" aria-label={t.cameraLens}>
              <div
                className="segment-thumb"
                aria-hidden="true"
                style={{ transform: `translateX(${facing === 'user' ? '100%' : '0%'})` }}
              />
              <button
                type="button"
                role="radio"
                aria-checked={facing === 'environment'}
                className={`segment-btn ${facing === 'environment' ? 'is-selected' : ''}`}
                onClick={() => onSelectFacing('environment')}
              >
                {t.backCamera}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={facing === 'user'}
                className={`segment-btn ${facing === 'user' ? 'is-selected' : ''}`}
                onClick={() => onSelectFacing('user')}
              >
                {t.frontCamera}
              </button>
            </div>

            <div className="state-actions">
              <button
                type="button"
                className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full"
                onClick={onStartStreaming}
              >
                <VideoOnIcon size={20} />
                <span>{t.startCamera}</span>
              </button>

              <button
                type="button"
                className="m3-btn m3-btn--tonal-neutral m3-btn--full"
                onClick={onOpenScanner}
              >
                <QrScanIcon size={18} />
                <span>{t.scanDifferentQr}</span>
              </button>
            </div>
          </section>
        )}

        {phase === 'disconnected' && (
          <section className="m3-card state-card">
            <div className="state-icon">
              <HangupIcon size={26} />
            </div>
            <h1 className="state-title">{t.disconnectedTitle}</h1>
            <p className="state-desc">{t.disconnectedDesc}</p>

            <div className="state-actions">
              {reconnectPc && onReconnectPaired ? (
                <>
                  <button
                    type="button"
                    className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full"
                    onClick={onReconnectPaired}
                  >
                    <RefreshIcon size={19} />
                    <span>{t.reconnectTo(reconnectPc.pcName)}</span>
                  </button>

                  <button
                    type="button"
                    className="m3-btn m3-btn--tonal m3-btn--full"
                    onClick={onOpenScanner}
                  >
                    <QrScanIcon size={18} />
                    <span>{t.scanNewQr}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full"
                  onClick={onOpenScanner}
                >
                  <QrScanIcon size={20} />
                  <span>{t.scanNewQr}</span>
                </button>
              )}

              <button
                type="button"
                className="m3-btn m3-btn--tonal-neutral m3-btn--full"
                onClick={onGoHome}
              >
                <ArrowLeftIcon size={18} />
                <span>{t.backToHome}</span>
              </button>
            </div>
          </section>
        )}

        {phase === 'error' && (
          <section className="m3-card state-card">
            <div className="state-icon state-icon--error">
              <AlertIcon size={26} />
            </div>
            <h1 className="state-title">{errorCopy.title}</h1>
            <p className="state-desc">{errorCopy.desc}</p>

            <div className="state-actions">
              {errorCopy.canRetry ? (
                <button
                  type="button"
                  className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full"
                  onClick={isPairedSession && onReconnectPaired ? onReconnectPaired : onStartStreaming}
                >
                  <RefreshIcon size={19} />
                  <span>{t.tryAgain}</span>
                </button>
              ) : reconnectPc && onReconnectPaired ? (
                <button
                  type="button"
                  className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full"
                  onClick={onReconnectPaired}
                >
                  <RefreshIcon size={19} />
                  <span>{t.reconnectTo(reconnectPc.pcName)}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full"
                  onClick={onOpenScanner}
                >
                  <QrScanIcon size={20} />
                  <span>{t.scanNewQr}</span>
                </button>
              )}

              {(errorCopy.canRetry || (reconnectPc && onReconnectPaired)) && (
                <button
                  type="button"
                  className="m3-btn m3-btn--tonal m3-btn--full"
                  onClick={onOpenScanner}
                >
                  <QrScanIcon size={18} />
                  <span>{t.scanNewQr}</span>
                </button>
              )}

              <button
                type="button"
                className="m3-btn m3-btn--tonal-neutral m3-btn--full"
                onClick={onGoHome}
              >
                <ArrowLeftIcon size={18} />
                <span>{t.backToHome}</span>
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
