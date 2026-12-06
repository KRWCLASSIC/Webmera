import { useState } from 'react'
import type { Translations } from '../../i18n'
import type { SessionSnapshot } from '../../types'
import {
  CheckIcon,
  CopyIcon,
  DisconnectIcon,
  InfoIcon,
  RefreshIcon,
  SettingsIcon,
} from '../icons'
import { QrCode } from './QrCode'

interface PairingStageProps {
  t: Translations
  session: SessionSnapshot
  hasPairedDevices: boolean
  pairedHintDismissed: boolean
  onDismissPairedHint: () => void
  onRestartSession: () => void
  onOpenSettings: () => void
}

export function PairingStage({
  t,
  session,
  hasPairedDevices,
  pairedHintDismissed,
  onDismissPairedHint,
  onRestartSession,
  onOpenSettings,
}: PairingStageProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [hintExiting, setHintExiting] = useState(false)

  const progressPct = Math.max(0, Math.min(100, (session.secondsLeft / 60) * 100))
  const hasQr = session.phase === 'pairing' && Boolean(session.phoneUrl)
  const isError = session.phase === 'error'
  const isLoadingQr = !isError && !hasQr

  const handleCopyLink = async () => {
    if (!session.phoneUrl) return
    try {
      await navigator.clipboard.writeText(session.phoneUrl)
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 1800)
    } catch {
      setCopyState('failed')
      window.setTimeout(() => setCopyState('idle'), 2200)
    }
  }

  return (
    <section className="pairing-shell" aria-label={t.connectPhoneTitle}>
      <div className="pairing-card">
        <div className="pairing-left">
          <div className={`qr-well ${isError ? 'qr-well--plain' : 'qr-well--qr'}`}>
            {isError ? (
              <div className="qr-state qr-state--error">
                <DisconnectIcon size={32} />
                <span>{session.isRateLimited ? t.cooldownShort : t.serverUnreachable}</span>
              </div>
            ) : hasQr ? (
              <QrCode value={session.phoneUrl} size={216} />
            ) : (
              <div className="qr-empty-loading" aria-busy="true">
                <div className="qr-spinner" aria-hidden="true" />
              </div>
            )}
          </div>

          {!isError && (
            <div className={`ttl-track ${isLoadingQr ? 'is-muted' : ''}`} aria-hidden="true">
              <div
                className="ttl-fill"
                style={{ width: isLoadingQr ? '100%' : `${progressPct}%` }}
              />
            </div>
          )}
        </div>

        <div className="pairing-right">
          <div className="pairing-copy">
            <h1 className="pairing-title">
              {session.phase === 'connecting'
                ? t.connectingTitle
                : isError
                  ? session.isRateLimited
                    ? t.cooldownTitle
                    : t.errorTitle
                  : t.connectPhoneTitle}
            </h1>

            {isError ? (
              <p className="pairing-subtitle tabular">
                {session.isRateLimited
                  ? t.cooldownMessage(Math.max(1, session.cooldownSecondsLeft))
                  : `${session.errorMessage || t.errorFallback} ${t.errorHint}`}
              </p>
            ) : (
              <ol className="pairing-steps">
                <li>{t.step1}</li>
                <li>{t.step2}</li>
                <li>{t.step3}</li>
              </ol>
            )}

            {!isError && (
              <p className={`pairing-ttl tabular ${isLoadingQr ? 'is-muted' : ''}`}>
                {hasQr
                  ? t.codeRefreshesIn(session.secondsLeft)
                  : session.phase === 'connecting'
                    ? t.connectingShort
                    : t.preparingShort}
              </p>
            )}
          </div>

          <div className="pairing-actions">
            {!isError && (
              <button
                type="button"
                tabIndex={-1}
                className="md-btn md-btn--tonal"
                disabled={!hasQr}
                onClick={handleCopyLink}
              >
                {copyState === 'copied' ? <CheckIcon size={18} /> : <CopyIcon size={18} />}
                <span>
                  {copyState === 'copied'
                    ? t.copied
                    : copyState === 'failed'
                      ? 'Copy failed'
                      : t.copyLink}
                </span>
              </button>
            )}

            <button
              type="button"
              tabIndex={-1}
              className={`md-btn tabular ${isError ? 'md-btn--filled' : 'md-btn--tonal-neutral'}`}
              disabled={session.phase === 'creating' || session.cooldownSecondsLeft > 0}
              onClick={onRestartSession}
            >
              <RefreshIcon size={18} />
              <span>
                {isError
                  ? session.cooldownSecondsLeft > 0
                    ? t.retryIn(session.cooldownSecondsLeft)
                    : t.retry
                  : session.cooldownSecondsLeft > 0
                    ? t.refreshIn(session.cooldownSecondsLeft)
                    : t.refresh}
              </span>
            </button>

            {isError && !session.isRateLimited && (
              <button
                type="button"
                tabIndex={-1}
                className="md-btn md-btn--tonal-neutral"
                onClick={onOpenSettings}
              >
                <SettingsIcon size={17} />
                <span>{t.serverBtn}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {!isError && hasPairedDevices && !pairedHintDismissed && (
        <div
          className={`pairing-hint-wrap ${hintExiting ? 'is-exiting' : ''}`}
          role="status"
          onAnimationEnd={(e) => {
            if (hintExiting && e.animationName === 'pairing-hint-out') {
              onDismissPairedHint()
            }
          }}
        >
          <div className="pairing-hint-pill">
            <InfoIcon size={15} className="pairing-hint-icon" />
            <span>{t.pairedHint}</span>
            <button
              type="button"
              tabIndex={-1}
              className="pairing-hint-close"
              onClick={onDismissPairedHint}
              title={t.dismiss}
              aria-label={t.dismiss}
            >
              <svg className="pairing-hint-ring" viewBox="0 0 26 26" aria-hidden="true">
                <g transform="rotate(-90 13 13)">
                  <circle className="pairing-hint-ring-track" cx="13" cy="13" r="11.5" />
                  <circle
                    className="pairing-hint-ring-fill"
                    cx="13"
                    cy="13"
                    r="11.5"
                    onAnimationEnd={(e) => {
                      e.stopPropagation()
                      if (e.animationName === 'pairing-hint-ring') {
                        setHintExiting(true)
                      }
                    }}
                  />
                </g>
                <path className="pairing-hint-x" d="M9.5 9.5L16.5 16.5M16.5 9.5L9.5 16.5" />
              </svg>
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
