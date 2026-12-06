import { useEffect, useRef, useState } from 'react'
import type { WebTranslations } from '../../i18n'
import type { LogEntry, OutboundStats, QualityPreset } from '../../types'
import { ActivityIcon, CheckIcon, CloseIcon, CopyIcon } from '../common/Icons'

interface SessionDiagnosticsSheetProps {
  t: WebTranslations
  stats: OutboundStats | null
  qualityPreset: QualityPreset
  wakeLockSupported: boolean
  wakeLockActive: boolean
  logs: LogEntry[]
  onClose: () => void
  onClearLogs: () => void
  onShowToast: (msg: string, durationMs?: number) => void
}

export function SessionDiagnosticsSheet({
  t,
  stats,
  qualityPreset,
  wakeLockSupported,
  wakeLockActive,
  logs,
  onClose,
  onClearLogs,
  onShowToast,
}: SessionDiagnosticsSheetProps) {
  const logListRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  // Jump to latest log entry when opened
  useEffect(() => {
    stickToBottomRef.current = true
    const el = logListRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  // Follow new logs only if the user hasn't scrolled up to read earlier events
  useEffect(() => {
    if (!stickToBottomRef.current) return
    const el = logListRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logs.length])

  const handleLogScroll = () => {
    const el = logListRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottomRef.current = distanceFromBottom < 28
  }

  const handleCopyLogs = async () => {
    const text = logs.map((entry) => `[${entry.time}] ${entry.message}`).join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 1600)
    } catch {
      setCopyState('failed')
      onShowToast(t.copyLogsFailedToast, 2400)
      window.setTimeout(() => setCopyState('idle'), 2200)
    }
  }

  const hasLiveStats = Boolean(stats && stats.width > 0)
  const resolutionText = stats && stats.width > 0 ? `${stats.width}×${stats.height}` : null
  const fpsText =
    stats && stats.fps !== null
      ? `${Math.round(stats.fps)} / ${stats.captureFps !== null ? Math.round(stats.captureFps) : '?'} fps`
      : null
  const bitrateText = stats && stats.kbps !== null ? `${Math.round(stats.kbps)} kbps` : null
  const codecText = stats?.codec ? stats.codec.replace(/^video\//i, '') : null
  const latencyText = stats && stats.latencyMs !== null ? `${Math.round(stats.latencyMs)} ms` : null
  const presetText = `${qualityPreset}${stats?.maxSensorFps ? ` (${t.maxShort(stats.maxSensorFps)})` : ''}`
  const limiterText = stats?.qualityLimitation ?? t.limiterNone
  const wakeLockLabel = !wakeLockSupported
    ? t.wakeLockUnsupported
    : wakeLockActive
      ? t.wakeLockActive
      : t.wakeLockInactive

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="bottom-sheet bottom-sheet--diagnostics"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div className="diag-title-group">
            <span className={`diag-title-badge ${hasLiveStats ? 'is-live' : ''}`} aria-hidden="true">
              <ActivityIcon size={15} />
            </span>
            <h2 className="sheet-title">{t.diagnostics}</h2>
          </div>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={onClose}
            aria-label={t.close}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="telemetry-grid">
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.resolution}</span>
            <span className={`telemetry-val ${!resolutionText ? 'is-empty' : ''}`}>
              {resolutionText ?? '—'}
            </span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.encodeCapture}</span>
            <span className={`telemetry-val ${!fpsText ? 'is-empty' : ''}`}>
              {fpsText ?? '—'}
            </span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.bitrate}</span>
            <span className={`telemetry-val ${!bitrateText ? 'is-empty' : ''}`}>
              {bitrateText ?? '—'}
            </span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.codec}</span>
            <span className={`telemetry-val ${!codecText ? 'is-empty' : ''}`}>
              {codecText ?? '—'}
            </span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.latency}</span>
            <span className={`telemetry-val ${!latencyText ? 'is-empty' : ''}`}>
              {latencyText ?? '—'}
            </span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.presetCap}</span>
            <span className="telemetry-val">{presetText}</span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.limiter}</span>
            <span className="telemetry-val">{limiterText}</span>
          </div>
          <div className="telemetry-tile">
            <span className="telemetry-key">{t.wakeLock}</span>
            <span className={`telemetry-val ${!wakeLockActive ? 'is-empty' : ''}`}>
              {wakeLockLabel}
            </span>
          </div>
        </div>

        <div className="diag-log-section">
          <div className="log-toolbar">
            <div className="log-heading">
              <span className="log-title">{t.sessionLog}</span>
              {logs.length > 0 && <span className="log-count">{logs.length}</span>}
            </div>
            <div className="log-actions">
              <button
                type="button"
                className="diag-pill-btn"
                onClick={() => void handleCopyLogs()}
                disabled={logs.length === 0}
              >
                {copyState === 'copied' ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                <span>
                  {copyState === 'copied'
                    ? t.copied
                    : copyState === 'failed'
                      ? t.copyFailed
                      : t.copy}
                </span>
              </button>
              <button
                type="button"
                className="diag-pill-btn"
                onClick={onClearLogs}
                disabled={logs.length === 0}
              >
                {t.clear}
              </button>
            </div>
          </div>

          <div ref={logListRef} className="log-list" onScroll={handleLogScroll}>
            {logs.length === 0 ? (
              <div className="log-empty">{t.noEvents}</div>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className={`log-row log-row--${entry.level}`}>
                  <span className="log-time">{entry.time}</span>
                  <span className="log-msg">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
