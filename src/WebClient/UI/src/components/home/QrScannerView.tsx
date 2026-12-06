import jsQR from 'jsqr'
import { useEffect, useRef, useState } from 'react'
import type { WebTranslations } from '../../i18n'
import { validateWebmeraQr } from '../../utils/qrValidate'
import { AlertIcon, ArrowLeftIcon } from '../common/Icons'

interface QrScannerViewProps {
  t: WebTranslations
  onValidSid: (sid: string) => void
  onClose: () => void
}

export function QrScannerView({ t, onValidSid, onClose }: QrScannerViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [scanNotice, setScanNotice] = useState<string | null>(null)
  const [otherServerUrl, setOtherServerUrl] = useState<{ host: string; url: string } | null>(null)

  const noticeTimerRef = useRef<number | null>(null)
  const lastInvalidRawRef = useRef<string>('')
  const tRef = useRef(t)
  tRef.current = t

  useEffect(() => {
    let active = true
    let stream: MediaStream | null = null
    let scanTimer: number | null = null

    const showNotice = (msg: string) => {
      setScanNotice(msg)
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = window.setTimeout(() => {
        setScanNotice(null)
        lastInvalidRawRef.current = ''
      }, 2800)
    }

    async function bootScanner() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(tRef.current.scannerHttpsError)
        return
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })

        if (!active) {
          stream.getTracks().forEach((tr) => tr.stop())
          return
        }

        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play().catch(() => undefined)

        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return

        scanTimer = window.setInterval(() => {
          if (!active || !videoRef.current) return
          const v = videoRef.current
          if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || v.videoWidth === 0) return

          const maxDim = 640
          const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight))
          const w = Math.max(1, Math.round(v.videoWidth * scale))
          const h = Math.max(1, Math.round(v.videoHeight * scale))
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w
            canvas.height = h
          }

          ctx.drawImage(v, 0, 0, w, h)
          const imageData = ctx.getImageData(0, 0, w, h)
          const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' })
          if (!decoded?.data) return

          const result = validateWebmeraQr(decoded.data)
          if (result.ok) {
            active = false
            if (scanTimer !== null) window.clearInterval(scanTimer)
            stream?.getTracks().forEach((tr) => tr.stop())
            navigator.vibrate?.(25)
            onValidSid(result.sid)
            return
          }

          if (decoded.data !== lastInvalidRawRef.current) {
            lastInvalidRawRef.current = decoded.data
            if (result.reason === 'different_server') {
              setOtherServerUrl({ host: result.host, url: result.url })
              showNotice(tRef.current.scannerOtherServer(result.host))
            } else {
              setOtherServerUrl(null)
              showNotice(tRef.current.scannerInvalidQr)
            }
          }
        }, 110)
      } catch (err) {
        if (!active) return
        if (
          err instanceof DOMException &&
          (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
        ) {
          setCameraError(tRef.current.scannerPermissionError)
        } else {
          setCameraError(err instanceof Error ? err.message : tRef.current.scannerOpenError)
        }
      }
    }

    void bootScanner()

    return () => {
      active = false
      if (scanTimer !== null) window.clearInterval(scanTimer)
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      stream?.getTracks().forEach((tr) => tr.stop())
    }
  }, [onValidSid])

  return (
    <div className="scanner-screen">
      <video ref={videoRef} className="scanner-video" autoPlay playsInline muted />

      <div className="scanner-topbar">
        <button
          type="button"
          className="frosted-icon-btn"
          onClick={onClose}
          aria-label={t.back}
        >
          <ArrowLeftIcon size={20} />
        </button>
        <span className="frosted-title-pill">{t.scannerTitle}</span>
        <div style={{ width: 42 }} />
      </div>

      {cameraError ? (
        <div className="scanner-error-wrap">
          <div className="m3-card scanner-error-card">
            <div className="state-icon state-icon--error">
              <AlertIcon size={28} />
            </div>
            <h2 className="state-title">{t.cameraUnavailable}</h2>
            <p className="state-desc">{cameraError}</p>
            <button type="button" className="m3-btn m3-btn--filled" onClick={onClose}>
              {t.goBack}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="scanner-reticle-wrap" aria-hidden="true">
            <div className="scanner-reticle">
              <span className="corner corner--tl" />
              <span className="corner corner--tr" />
              <span className="corner corner--bl" />
              <span className="corner corner--br" />
            </div>
            <p className="scanner-hint">{t.scannerHint}</p>
          </div>

          {scanNotice && (
            <div className="scanner-toast-wrap">
              <div className="scanner-toast">
                <span>{scanNotice}</span>
                {otherServerUrl && (
                  <a className="toast-link" href={otherServerUrl.url}>
                    {t.open}
                  </a>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
