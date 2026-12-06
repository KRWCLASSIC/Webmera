import { useEffect } from 'react'
import type { Translations } from '../../i18n'
import type { VcamStatus } from '../../types'

interface VcamSetupModalProps {
  t: Translations
  open: boolean
  status: VcamStatus
  busy: boolean
  onInstall: () => void
  onDismiss: () => void
}

export function VcamSetupModal({
  t,
  open,
  status,
  busy,
  onInstall,
  onDismiss,
}: VcamSetupModalProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onDismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onDismiss])

  if (!open) return null

  const isUpdate = status === 'update_required'

  return (
    <div
      className="vcam-dialog-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vcam-setup-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onDismiss()
      }}
    >
      <div className="vcam-dialog">
        <h2 id="vcam-setup-title" className="vcam-dialog-title">
          {isUpdate ? t.vcamUpdateTitle : t.vcamSetupTitle}
        </h2>

        <p className="vcam-dialog-body">
          {isUpdate ? t.vcamUpdateDesc : t.vcamSetupDesc}
        </p>

        <div className="vcam-dialog-actions">
          <button
            type="button"
            tabIndex={-1}
            className="m3-dialog-text-btn"
            disabled={busy}
            onClick={onDismiss}
          >
            {t.vcamNotNow}
          </button>

          <button
            type="button"
            tabIndex={-1}
            className="md-btn md-btn--filled"
            disabled={busy}
            onClick={onInstall}
          >
            {busy
              ? t.vcamInstalling
              : isUpdate
                ? t.vcamUpdateAction
                : t.vcamInstallAction}
          </button>
        </div>
      </div>
    </div>
  )
}
