import { useCallback, useEffect, useRef, useState } from 'react'
import type { Translations } from '../../i18n'
import type { LogEntry, StreamStats } from '../../types'
import { ActivityIcon, CheckIcon, CloseIcon, CopyIcon } from '../icons'

interface DiagnosticsSheetProps {
  t: Translations
  open: boolean
  stats: StreamStats | null
  logs: LogEntry[]
  onClose: () => void
  onClearLogs: () => void
}

const WIDTH_STORAGE_KEY = 'webmera.diagWidth'
const DEFAULT_WIDTH = 388
const MIN_WIDTH = 304
const MAX_WIDTH_CAP = 760

function clampWidth(width: number): number {
  const maxForViewport =
    typeof window !== 'undefined' ? Math.max(MIN_WIDTH + 40, window.innerWidth - 48) : MAX_WIDTH_CAP
  return Math.round(Math.min(Math.max(width, MIN_WIDTH), Math.min(MAX_WIDTH_CAP, maxForViewport)))
}

function readSavedWidth(): number {
  try {
    const raw = window.localStorage.getItem(WIDTH_STORAGE_KEY)
    if (raw) {
      const parsed = Number(raw)
      if (Number.isFinite(parsed)) return clampWidth(parsed)
    }
  } catch {
    // Ignore storage access failures.
  }
  return clampWidth(DEFAULT_WIDTH)
}

export function DiagnosticsSheet({
  t,
  open,
  stats,
  logs,
  onClose,
  onClearLogs,
}: DiagnosticsSheetProps) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [width, setWidth] = useState<number>(readSavedWidth)
  const [resizing, setResizing] = useState(false)
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)

  // Reset stick-to-bottom when opening the sheet and jump to latest entry
  useEffect(() => {
    if (!open) return
    stickToBottomRef.current = true
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [open])

  // Follow new logs only if the user hasn't scrolled up to inspect history
  useEffect(() => {
    if (!open || !stickToBottomRef.current) return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [open, logs.length])

  // Keep saved width within viewport when window resizes
  useEffect(() => {
    const onResize = () => setWidth((w) => clampWidth(w))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Escape closes the floating sidebar
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const handleResizeStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      dragRef.current = { startX: e.clientX, startWidth: width }
      setResizing(true)

      const prevCursor = document.body.style.cursor
      document.body.style.cursor = 'ew-resize'

      const onMove = (ev: PointerEvent) => {
        const drag = dragRef.current
        if (!drag) return
        const next = clampWidth(drag.startWidth + (drag.startX - ev.clientX))
        setWidth(next)
      }

      const onUp = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
        document.body.style.cursor = prevCursor
        setResizing(false)
        setWidth((finalWidth) => {
          try {
            window.localStorage.setItem(WIDTH_STORAGE_KEY, String(finalWidth))
          } catch {
            // Ignore storage write errors.
          }
          return finalWidth
        })
        dragRef.current = null
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    },
    [width],
  )

  const handleResetWidth = useCallback(() => {
    const reset = clampWidth(DEFAULT_WIDTH)
    setWidth(reset)
    try {
      window.localStorage.setItem(WIDTH_STORAGE_KEY, String(reset))
    } catch {
      // Ignore storage write errors.
    }
  }, [])

  const handleListScroll = () => {
    const el = listRef.current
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
      window.setTimeout(() => setCopyState('idle'), 2200)
    }
  }

  const hasLiveStats = Boolean(stats && stats.width > 0)
  const resolutionText = stats && stats.width > 0 ? `${stats.width}×${stats.height}` : null
  const fpsText = stats && typeof stats.fps === 'number' ? `${stats.fps.toFixed(1)} fps` : null
  const bitrateText = stats && typeof stats.kbps === 'number' ? `${Math.round(stats.kbps)} kbps` : null
  const codecText = stats?.codec ? stats.codec.replace(/^video\//i, '') : null
  const latencyText =
    stats && typeof stats.latencyMs === 'number' ? `${Math.round(stats.latencyMs)} ms` : null
  const jitterText =
    stats && typeof stats.jitterMs === 'number' ? `${stats.jitterMs.toFixed(1)} ms` : null

  return (
    <aside
      className={`diagnostics-sheet ${open ? 'is-open' : ''} ${resizing ? 'is-resizing' : ''}`}
      style={{ width: `${width}px` }}
      aria-label={t.diagnostics}
      aria-hidden={!open}
    >
      <div
        className="diag-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={t.diagnostics}
        onPointerDown={handleResizeStart}
        onDoubleClick={handleResetWidth}
      >
        <span className="diag-resize-pill" aria-hidden="true" />
      </div>

      <div className="diag-inner">
        <div className="sheet-header">
          <div className="sheet-title-group">
            <span className={`sheet-title-badge ${hasLiveStats ? 'is-live' : ''}`} aria-hidden="true">
              <ActivityIcon size={15} />
            </span>
            <h2 className="sheet-title">{t.diagnostics}</h2>
          </div>
          <button
            type="button"
            tabIndex={open ? 0 : -1}
            className="m3-icon-btn icon-btn--sm"
            onClick={onClose}
            title={t.close}
            aria-label={t.close}
          >
            <CloseIcon size={16} />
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
            <span className="telemetry-key">{t.frameRate}</span>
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
            <span className="telemetry-key">{t.jitter}</span>
            <span className={`telemetry-val ${!jitterText ? 'is-empty' : ''}`}>
              {jitterText ?? '—'}
            </span>
          </div>
        </div>

        <div className="log-section">
          <div className="log-toolbar">
            <div className="log-toolbar-heading">
              <span className="settings-label">{t.sessionLog}</span>
              {logs.length > 0 && <span className="log-count tabular">{logs.length}</span>}
            </div>
            <div className="log-toolbar-actions">
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                className="diag-action-btn"
                onClick={handleCopyLogs}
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
                tabIndex={open ? 0 : -1}
                className="diag-action-btn"
                onClick={onClearLogs}
                disabled={logs.length === 0}
              >
                {t.clear}
              </button>
            </div>
          </div>

          <div ref={listRef} className="log-list" onScroll={handleListScroll}>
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
    </aside>
  )
}
