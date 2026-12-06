import { useEffect } from 'react'
import { openExternalUrl } from '../../bridge/hostBridge'
import type { Translations } from '../../i18n'
import type { ReleaseEntry } from '../../types'
import { AlertIcon, OpenInNewIcon, TagIcon } from '../icons'
import { MarkdownNotes } from '../common/MarkdownNotes'

export interface ChangelogModalState {
  open: boolean
  mode: 'changelog' | 'whats_new'
  simulated: boolean
  loading: boolean
  isHistory: boolean
  version: string
  title: string
  body: string
  releaseUrl: string
  publishedAt: string
  entries: ReleaseEntry[]
  error: string
}

interface ChangelogModalProps {
  t: Translations
  currentVersion: string
  state: ChangelogModalState
  onClose: () => void
}

function formatReleaseDate(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function cleanVersion(v: string): string {
  return v.trim().replace(/^v/i, '')
}

export function ChangelogModal({ t, currentVersion, state, onClose }: ChangelogModalProps) {
  useEffect(() => {
    if (!state.open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state.open, onClose])

  if (!state.open) return null

  const heading = state.mode === 'whats_new' ? t.whatsNewTitle : t.changelogTitle
  const showTimeline = state.isHistory || state.entries.length > 1
  const normalizedCurrent = cleanVersion(currentVersion)

  const singleDate = formatReleaseDate(state.publishedAt)
  const singleVersionLabel = state.version ? `v${cleanVersion(state.version)}` : ''
  const headerMeta = showTimeline
    ? normalizedCurrent
      ? `v${normalizedCurrent}`
      : ''
    : [singleVersionLabel, singleDate].filter(Boolean).join(' · ')

  return (
    <div
      className="vcam-dialog-scrim changelog-dialog-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="changelog-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className={`vcam-dialog changelog-dialog${showTimeline ? ' changelog-dialog--history' : ''}`}>
        <div className="changelog-dialog-head">
          <span className="changelog-dialog-icon" aria-hidden="true">
            <TagIcon size={20} />
          </span>
          <div className="changelog-dialog-titles">
            <h2 id="changelog-modal-title" className="vcam-dialog-title changelog-dialog-title">
              {heading}
            </h2>
            {headerMeta && (
              <span className="changelog-dialog-meta tabular">{headerMeta}</span>
            )}
          </div>
        </div>

        <div className={`changelog-notes-box${showTimeline ? ' changelog-notes-box--history' : ''}`}>
          {state.loading ? (
            <div className="changelog-state-placeholder">{t.changelogLoading}</div>
          ) : state.error ? (
            <div className="changelog-error-state" role="alert">
              <AlertIcon size={17} />
              <span>{state.error}</span>
            </div>
          ) : showTimeline ? (
            state.entries.length === 0 ? (
              <p className="md-notes-empty">{t.changelogEmpty}</p>
            ) : (
              <div className="changelog-entry-list">
                {state.entries.map((entry) => {
                  const ver = cleanVersion(entry.version)
                  const isCurrent = Boolean(normalizedCurrent && ver === normalizedCurrent)
                  const dateLabel = formatReleaseDate(entry.publishedAt)
                  return (
                    <section key={ver} className="changelog-entry-card">
                      <div className="changelog-entry-head">
                        <div className="changelog-entry-title-group">
                          <span className="changelog-entry-ver tabular">v{ver}</span>
                          {isCurrent && (
                            <span className="changelog-entry-current">{t.changelogCurrentBadge}</span>
                          )}
                          {dateLabel && (
                            <span className="changelog-entry-date tabular">{dateLabel}</span>
                          )}
                        </div>
                        {entry.releaseUrl && (
                          <button
                            type="button"
                            className="changelog-entry-link"
                            title={t.changelogViewOnGitHub}
                            aria-label={`${t.changelogViewOnGitHub} v${ver}`}
                            onClick={() => openExternalUrl(entry.releaseUrl)}
                          >
                            <OpenInNewIcon size={14} />
                          </button>
                        )}
                      </div>
                      <MarkdownNotes markdown={entry.body} emptyText={t.changelogEmpty} />
                    </section>
                  )
                })}
              </div>
            )
          ) : (
            <MarkdownNotes markdown={state.body} emptyText={t.changelogEmpty} />
          )}
        </div>

        <div className="vcam-dialog-actions changelog-dialog-actions">
          {state.releaseUrl && (
            <button
              type="button"
              className="m3-dialog-text-btn changelog-github-btn"
              onClick={() => openExternalUrl(state.releaseUrl)}
            >
              <span>{t.changelogViewOnGitHub}</span>
              <OpenInNewIcon size={15} />
            </button>
          )}

          <button type="button" className="md-btn md-btn--filled" onClick={onClose}>
            {state.mode === 'whats_new' ? t.whatsNewGotIt : t.close}
          </button>
        </div>
      </div>
    </div>
  )
}
