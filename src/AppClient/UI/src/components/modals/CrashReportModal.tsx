import { useEffect, useMemo, useState } from 'react'
import { openExternalUrl, openLogsFolder } from '../../bridge/hostBridge'
import type { Translations } from '../../i18n'
import type { CrashReport } from '../../types'
import { BugReportIcon, CheckIcon, CopyIcon, OpenInNewIcon } from '../icons'

interface CrashReportModalProps {
  t: Translations
  report: CrashReport | null
  onDismiss: () => void
}

function formatCrashTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function shortExceptionName(fullName: string): string {
  const dot = fullName.lastIndexOf('.')
  return dot >= 0 ? fullName.slice(dot + 1) : fullName
}

function buildClipboardReport(report: CrashReport): string {
  const lines = [
    `Webmera: v${report.appVersion || 'unknown'} (${report.isPortable ? 'portable' : 'installed'})`,
    `OS: ${report.osVersion || 'Windows'}`,
    `Time (UTC): ${report.occurredAtUtc}`,
    `Source: ${report.source}`,
    `Exception: ${report.exceptionType}: ${report.message}`,
    '',
    '--- Stack Trace ---',
    report.stackTrace.trim(),
  ]
  if (report.logTail.trim()) {
    lines.push('', '--- Recent Session Log ---', report.logTail.trim())
  }
  return lines.join('\n')
}

export function CrashReportModal({ t, report, onDismiss }: CrashReportModalProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (!report) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [report, onDismiss])

  const fullText = useMemo(() => (report ? buildClipboardReport(report) : ''), [report])

  if (!report) return null

  const timeLabel = formatCrashTime(report.occurredAtUtc)
  const shortEx = shortExceptionName(report.exceptionType)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullText)
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 1600)
    } catch {
      setCopyState('failed')
      window.setTimeout(() => setCopyState('idle'), 2200)
    }
  }

  const handleReportGitHub = () => {
    if (report.issueUrl) {
      openExternalUrl(report.issueUrl)
    }
    onDismiss()
  }

  return (
    <div
      className="vcam-dialog-scrim crash-dialog-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crash-report-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismiss()
      }}
    >
      <div className="vcam-dialog crash-dialog">
        <div className="crash-dialog-head">
          <span className="crash-dialog-icon" aria-hidden="true">
            <BugReportIcon size={20} />
          </span>
          <div className="crash-dialog-titles">
            <h2 id="crash-report-title" className="vcam-dialog-title crash-dialog-title">
              {t.crashTitle}
            </h2>
            {(timeLabel || report.appVersion) && (
              <span className="crash-dialog-meta tabular">
                {[
                  report.appVersion ? `v${report.appVersion}` : null,
                  report.osVersion || null,
                  timeLabel || null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}
          </div>
        </div>

        <p className="vcam-dialog-body crash-dialog-desc">{t.crashDesc}</p>

        <div className="crash-summary-box">
          <span className="crash-summary-type">{shortEx}</span>
          <span className="crash-summary-msg">{report.message}</span>
        </div>

        <div className="crash-log-block">
          <div className="crash-log-toolbar">
            <span className="crash-log-label">{t.crashDetailsLabel}</span>
            <div className="crash-log-tools">
              <button type="button" className="diag-action-btn" onClick={() => void handleCopy()}>
                {copyState === 'copied' ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                <span>
                  {copyState === 'copied'
                    ? t.copied
                    : copyState === 'failed'
                      ? t.copyFailed
                      : t.copy}
                </span>
              </button>
              <button type="button" className="diag-action-btn" onClick={openLogsFolder}>
                <span>{t.crashOpenLogs}</span>
              </button>
            </div>
          </div>

          <pre className="crash-log-pre">{fullText}</pre>
        </div>

        <div className="vcam-dialog-actions crash-dialog-actions">
          <button type="button" className="m3-dialog-text-btn" onClick={onDismiss}>
            {t.dismiss}
          </button>

          <button type="button" className="md-btn md-btn--filled" onClick={handleReportGitHub}>
            <span>{t.crashReportGitHub}</span>
            <OpenInNewIcon size={15} />
          </button>
        </div>
      </div>
    </div>
  )
}
