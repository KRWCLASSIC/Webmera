import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Appearance } from '../../appearance'
import type { WebTranslations } from '../../i18n'
import type { LanguageCode, PairedPc, PairedPcStatus } from '../../types'
import { fetchPairedStatuses, loadPairedPcs, removePairedPc } from '../../webrtc/pairedPcs'
import {
  BrandCameraIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  GitHubIcon,
  MonitorIcon,
  QrScanIcon,
  RefreshIcon,
  VideoOnIcon,
} from '../common/Icons'
import { AppearanceMenuButton } from '../common/AppearanceMenuButton'
import { LanguageMenuButton } from '../common/LanguageMenuButton'

const GITHUB_URL = 'https://github.com/KRWCLASSIC/Webmera'
const RELEASES_LATEST_URL = `${GITHUB_URL}/releases/latest`
const RELEASES_API_URL = 'https://api.github.com/repos/KRWCLASSIC/Webmera/releases/latest'
const DESKTOP_HOST = 'webmera.krwclassic.com'
const DESKTOP_URL = `https://${DESKTOP_HOST}`
const DEVICE_OVERRIDE_KEY = 'webmera.device.v1'

interface GitHubReleaseAsset {
  name?: string
  browser_download_url?: string
}

interface GitHubReleaseResponse {
  draft?: boolean
  prerelease?: boolean
  assets?: GitHubReleaseAsset[]
}

let cachedWindowsSetupUrlPromise: Promise<string | null> | null = null

function fetchLatestWindowsSetupUrl(): Promise<string | null> {
  if (cachedWindowsSetupUrlPromise) return cachedWindowsSetupUrlPromise
  cachedWindowsSetupUrlPromise = (async () => {
    try {
      const res = await fetch(RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
      })
      if (!res.ok) return null
      const release = (await res.json()) as GitHubReleaseResponse
      if (!release || release.draft || release.prerelease || !Array.isArray(release.assets)) {
        return null
      }
      const isReleaseSetup = (a: GitHubReleaseAsset) =>
        typeof a.name === 'string' &&
        typeof a.browser_download_url === 'string' &&
        a.browser_download_url.startsWith('https://') &&
        !/debug/i.test(a.name) &&
        /Setup\.exe$/i.test(a.name)

      const asset =
        release.assets.find((a) => isReleaseSetup(a) && /win-x64/i.test(a.name!)) ??
        release.assets.find(isReleaseSetup)

      return asset?.browser_download_url ?? null
    } catch {
      return null
    }
  })()
  return cachedWindowsSetupUrlPromise
}

type DeviceKind = 'mobile' | 'windows' | 'linux' | 'other'
type DeviceOverride = 'auto' | DeviceKind

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    mobile?: boolean
    platform?: string
  }
}

function detectDeviceKind(): DeviceKind {
  if (typeof navigator === 'undefined') return 'other'

  const nav = navigator as NavigatorWithUAData
  const ua = navigator.userAgent || ''
  const rawPlatform = (nav.userAgentData?.platform || navigator.platform || '').toLowerCase()
  const isIpad = /ipad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  if (
    nav.userAgentData?.mobile === true ||
    isIpad ||
    /android|iphone|ipod|mobile/i.test(ua)
  ) {
    return 'mobile'
  }

  if (rawPlatform.includes('win') || /windows/i.test(ua)) {
    return 'windows'
  }

  if ((rawPlatform.includes('linux') || /linux/i.test(ua)) && !/cros/i.test(ua)) {
    return 'linux'
  }

  return 'other'
}

function loadDeviceOverride(): DeviceOverride {
  try {
    const raw = window.localStorage.getItem(DEVICE_OVERRIDE_KEY)
    if (raw === 'phone' || raw === 'tablet' || raw === 'mobile') return 'mobile'
    if (raw === 'windows' || raw === 'linux' || raw === 'other') return raw
  } catch {
    // Ignore storage read restrictions
  }
  return 'auto'
}

function saveDeviceOverride(next: DeviceOverride): void {
  try {
    if (next === 'auto') {
      window.localStorage.removeItem(DEVICE_OVERRIDE_KEY)
    } else {
      window.localStorage.setItem(DEVICE_OVERRIDE_KEY, next)
    }
  } catch {
    // Ignore storage write restrictions
  }
}

interface HomeViewProps {
  appearance: Appearance
  language: LanguageCode
  t: WebTranslations
  onChangeAppearance: (patch: Partial<Appearance>) => void
  onChangeLanguage: (lang: LanguageCode) => void
  onOpenScanner: () => void
  onConnectPaired: (pc: PairedPc) => void
}

export function HomeView({
  appearance,
  language,
  t,
  onChangeAppearance,
  onChangeLanguage,
  onOpenScanner,
  onConnectPaired,
}: HomeViewProps) {
  const [windowsDownloadUrl, setWindowsDownloadUrl] = useState<string | null>(null)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [pairedPcs, setPairedPcs] = useState<PairedPc[]>(() => loadPairedPcs())
  const [statuses, setStatuses] = useState<Record<string, PairedPcStatus>>({})
  const [checking, setChecking] = useState(false)
  const [revokedNames, setRevokedNames] = useState<string[] | null>(null)
  const [deviceOverride, setDeviceOverride] = useState<DeviceOverride>(() => loadDeviceOverride())
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false)

  const detectedDevice = useMemo(() => detectDeviceKind(), [])
  const activeDevice: DeviceKind = deviceOverride === 'auto' ? detectedDevice : deviceOverride
  const isCameraDevice = activeDevice === 'mobile'

  const deviceLabels = useMemo<Record<DeviceKind, string>>(
    () => ({
      mobile: t.deviceMobile,
      windows: t.deviceWindows,
      linux: t.deviceLinux,
      other: t.deviceOther,
    }),
    [t],
  )

  const deviceOptions = useMemo<Array<{ value: DeviceOverride; label: string }>>(
    () => [
      { value: 'auto', label: t.deviceAuto(deviceLabels[detectedDevice]) },
      { value: 'mobile', label: t.deviceMobile },
      { value: 'windows', label: t.deviceWindows },
      { value: 'linux', label: t.deviceLinux },
      { value: 'other', label: t.deviceOther },
    ],
    [detectedDevice, deviceLabels, t],
  )

  const deviceMenuRef = useRef<HTMLDivElement | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (isCameraDevice || activeDevice !== 'windows') return
    let cancelled = false
    void fetchLatestWindowsSetupUrl().then((url) => {
      if (!cancelled && url) setWindowsDownloadUrl(url)
    })
    return () => {
      cancelled = true
    }
  }, [isCameraDevice, activeDevice])

  useEffect(() => {
    if (!deviceMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!deviceMenuRef.current?.contains(event.target as Node)) {
        setDeviceMenuOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDeviceMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [deviceMenuOpen])

  const refreshStatuses = useCallback(async (list?: PairedPc[]) => {
    const current = list ?? loadPairedPcs()
    setPairedPcs(current)
    if (current.length === 0) {
      setStatuses({})
      return
    }

    setChecking(true)
    const next = await fetchPairedStatuses(current)
    setChecking(false)

    // Auto-clear any PC that explicitly reported this phone as revoked/forgotten
    const revoked: string[] = []
    let remaining = current
    for (const pc of current) {
      if (next[pc.pairId] === 'revoked') {
        revoked.push(pc.pcName)
        remaining = removePairedPc(pc.pairId)
      }
    }

    if (revoked.length > 0) {
      setPairedPcs(remaining)
      setRevokedNames(revoked)
    }

    setStatuses((prev) => {
      const merged: Record<string, PairedPcStatus> = {}
      for (const pc of remaining) {
        merged[pc.pairId] = next[pc.pairId] ?? prev[pc.pairId] ?? 'offline'
      }
      return merged
    })
  }, [])

  useEffect(() => {
    if (!isCameraDevice) return
    void refreshStatuses()

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshStatuses()
      }
    }
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)
    return () => {
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
    }
  }, [isCameraDevice, refreshStatuses])

  const handleForgetPc = (pairId: string) => {
    const updated = removePairedPc(pairId)
    setPairedPcs(updated)
    setStatuses((prev) => {
      const copy = { ...prev }
      delete copy[pairId]
      return copy
    })
  }

  const handleCopyDesktopUrl = async () => {
    if (!navigator.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(DESKTOP_URL)
      setCopiedUrl(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedUrl(false), 2000)
    } catch {
      // Clipboard blocked by browser policy
    }
  }

  const handleOverrideChange = (next: DeviceOverride) => {
    setDeviceOverride(next)
    setDeviceMenuOpen(false)
    saveDeviceOverride(next)
  }

  const activeOptionLabel =
    deviceOptions.find((opt) => opt.value === deviceOverride)?.label ??
    t.deviceAuto(deviceLabels[detectedDevice])

  const headerActions = (
    <div className="header-actions">
      <LanguageMenuButton
        language={language}
        label={t.language}
        onChangeLanguage={onChangeLanguage}
      />

      <AppearanceMenuButton t={t} appearance={appearance} onChange={onChangeAppearance} />
    </div>
  )

  const deviceSwitcher = (
    <footer className={`home-footer ${isCameraDevice ? '' : 'home-footer--wide'}`}>
      <span className="device-switch-label" id="device-type-label">
        {t.miscategorized}
      </span>
      <div className="device-select-wrap" ref={deviceMenuRef}>
        <button
          type="button"
          className={`device-select-trigger ${deviceMenuOpen ? 'is-open' : ''}`}
          aria-labelledby="device-type-label"
          aria-haspopup="listbox"
          aria-expanded={deviceMenuOpen}
          onClick={() => setDeviceMenuOpen((prev) => !prev)}
        >
          <span>{activeOptionLabel}</span>
          <ChevronDownIcon
            size={13}
            className={`device-select-chevron ${deviceMenuOpen ? 'is-open' : ''}`}
          />
        </button>

        {deviceMenuOpen && (
          <div
            className="device-select-menu"
            role="listbox"
            aria-labelledby="device-type-label"
          >
            {deviceOptions.map((opt) => {
              const selected = opt.value === deviceOverride
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`device-select-option ${selected ? 'is-selected' : ''}`}
                  onClick={() => handleOverrideChange(opt.value)}
                >
                  <span>{opt.label}</span>
                  {selected && <CheckIcon size={14} className="device-select-check" />}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </footer>
  )

  if (!isCameraDevice) {
    return (
      <div className="page-shell">
        <header className="site-header site-header--wide">
          <div className="brand">
            <span className="brand-badge">
              <BrandCameraIcon size={30} />
            </span>
            <span className="brand-name">Webmera</span>
          </div>

          {headerActions}
        </header>

        <main className="pc-home-main">
          <section className="pc-hero">
            <h1 className="pc-hero-title">{t.pcHeroTitle}</h1>
            <p className="pc-hero-lead">{t.pcHeroLead}</p>

            <div className="pc-hero-actions">
              {activeDevice === 'windows' ? (
                <>
                  <a
                    className="m3-btn m3-btn--filled m3-btn--lg pc-cta-btn"
                    href={windowsDownloadUrl ?? RELEASES_LATEST_URL}
                    target={windowsDownloadUrl ? undefined : '_blank'}
                    rel={windowsDownloadUrl ? undefined : 'noopener noreferrer'}
                  >
                    <DownloadIcon size={19} />
                    <span>{t.downloadForWindows}</span>
                  </a>

                  <a
                    className="m3-btn m3-btn--tonal-neutral m3-btn--lg pc-cta-btn"
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <GitHubIcon size={18} />
                    <span>{t.viewOnGitHub}</span>
                  </a>
                </>
              ) : (
                <>
                  <div className="pc-status-pill" role="status">
                    <MonitorIcon size={17} />
                    <span>
                      {activeDevice === 'linux' ? t.linuxComingSoon : t.availableForWindows}
                    </span>
                  </div>

                  <a
                    className="m3-btn m3-btn--tonal m3-btn--lg pc-cta-btn"
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <GitHubIcon size={18} />
                    <span>{t.viewOnGitHub}</span>
                  </a>
                </>
              )}
            </div>

            <p className="pc-hero-meta">{t.desktopMeta}</p>
          </section>

          <section className="pc-steps-section" aria-label={t.howItWorks}>
            <h2 className="pc-section-heading">{t.howItWorks}</h2>
            <ol className="pc-steps-grid">
              <li className="pc-step-card">
                <span className="pc-step-num tabular" aria-hidden="true">
                  1
                </span>
                <h3 className="pc-step-title">{t.pcStep1Title}</h3>
                <p className="pc-step-desc">{t.pcStep1Desc}</p>
              </li>

              <li className="pc-step-card">
                <span className="pc-step-num tabular" aria-hidden="true">
                  2
                </span>
                <h3 className="pc-step-title">{t.pcStep2Title}</h3>
                <p className="pc-step-desc">
                  {t.pcStep2DescPrefix}
                  <strong>{DESKTOP_HOST}</strong>
                  {t.pcStep2DescSuffix}
                </p>
              </li>

              <li className="pc-step-card">
                <span className="pc-step-num tabular" aria-hidden="true">
                  3
                </span>
                <h3 className="pc-step-title">{t.pcStep3Title}</h3>
                <p className="pc-step-desc">
                  {t.pcStep3DescPrefix}
                  <strong>Webmera</strong>
                  {t.pcStep3DescSuffix}
                </p>
              </li>
            </ol>
          </section>
        </main>

        {deviceSwitcher}
      </div>
    )
  }

  const hasSavedPcs = pairedPcs.length > 0

  return (
    <div className="page-shell">
      <header className="site-header">
        <div className="brand">
          <span className="brand-badge">
            <BrandCameraIcon size={30} />
          </span>
          <span className="brand-name">Webmera</span>
        </div>

        {headerActions}
      </header>

      <main className="home-main">
        {revokedNames && revokedNames.length > 0 && (
          <div className="paired-notice" role="status">
            <span>{t.revokedNotice(revokedNames.join(', '))}</span>
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              aria-label={t.dismiss}
              onClick={() => setRevokedNames(null)}
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}

        {hasSavedPcs ? (
          <section className="m3-card saved-pcs-card">
            <div className="saved-pcs-head">
              <div className="saved-pcs-titles">
                <h1 className="saved-pcs-title">{t.yourPcsTitle}</h1>
                <p className="saved-pcs-subtitle">{t.yourPcsSubtitle}</p>
              </div>
              <button
                type="button"
                className="m3-icon-btn m3-icon-btn--sm"
                onClick={() => void refreshStatuses()}
                disabled={checking}
                title={t.refreshStatus}
                aria-label={t.refreshStatus}
              >
                <RefreshIcon size={18} className={checking ? 'is-spinning' : undefined} />
              </button>
            </div>

            <div className="saved-pc-list">
              {pairedPcs.map((pc) => {
                const st: PairedPcStatus = statuses[pc.pairId] ?? (checking ? 'checking' : 'offline')
                const isOnline = st === 'online'
                const isBusy = st === 'busy'
                const statusLabel =
                  st === 'online'
                    ? t.statusOnline
                    : st === 'busy'
                      ? t.statusInUse
                      : st === 'checking'
                        ? t.statusChecking
                        : t.statusOffline

                return (
                  <div key={pc.pairId} className="saved-pc-row">
                    <div className="saved-pc-info">
                      <span className="saved-pc-name">{pc.pcName}</span>
                      <span className={`saved-pc-status saved-pc-status--${st}`}>
                        <span className="saved-pc-dot" aria-hidden="true" />
                        <span>{statusLabel}</span>
                      </span>
                    </div>

                    <div className="saved-pc-actions">
                      <button
                        type="button"
                        className={`m3-btn saved-pc-connect ${isOnline ? 'm3-btn--filled' : 'm3-btn--tonal-neutral'}`}
                        disabled={isBusy}
                        onClick={() => onConnectPaired(pc)}
                      >
                        <VideoOnIcon size={17} />
                        <span>{isBusy ? t.busy : t.connect}</span>
                      </button>

                      <button
                        type="button"
                        className="m3-icon-btn m3-icon-btn--sm saved-pc-forget"
                        aria-label={t.forgetPc(pc.pcName)}
                        title={t.forgetPc(pc.pcName)}
                        onClick={() => handleForgetPc(pc.pairId)}
                      >
                        <CloseIcon size={16} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="saved-pcs-footer">
              <button
                type="button"
                className="m3-btn m3-btn--tonal m3-btn--lg m3-btn--full"
                onClick={onOpenScanner}
              >
                <QrScanIcon size={19} />
                <span>{t.pairAnotherPc}</span>
              </button>
            </div>
          </section>
        ) : (
          <section className="m3-card hero-card">
            <div className="hero-copy">
              <h1 className="hero-title">{t.mobileHeroTitle}</h1>
              <p className="hero-subtitle">{t.mobileHeroSubtitle}</p>
            </div>

            <button
              type="button"
              className="m3-btn m3-btn--filled m3-btn--lg m3-btn--full home-primary-btn"
              onClick={onOpenScanner}
            >
              <QrScanIcon size={20} />
              <span>{t.scanQrCode}</span>
            </button>

            <ol className="guide-steps">
              <li>
                {t.mobileStep1Prefix}
                <strong>{t.mobileStep1Strong}</strong>
                {t.mobileStep1Suffix}
              </li>
              <li>
                {t.mobileStep2Prefix}
                <strong>{t.mobileStep2Strong}</strong>
                {t.mobileStep2Suffix}
              </li>
              <li>{t.mobileStep3}</li>
            </ol>
          </section>
        )}

        <section className="m3-card download-card">
          <div className="download-head">
            <div className="download-icon" aria-hidden="true">
              <MonitorIcon size={22} />
            </div>
            <div className="download-titles">
              <h2 className="card-heading">{t.desktopAppTitle}</h2>
              <span className="download-meta">{t.desktopMeta}</span>
            </div>
          </div>

          <p className="card-desc">{t.desktopAppDesc}</p>

          <div className="download-hint download-hint--copy">
            <span>
              {t.visitOnPcPrefix}
              <strong>{DESKTOP_HOST}</strong>
              {t.visitOnPcSuffix}
            </span>
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={() => void handleCopyDesktopUrl()}
              title={copiedUrl ? t.copiedLink : t.copyLink}
              aria-label={copiedUrl ? t.copiedLink : t.copyLink}
            >
              {copiedUrl ? <CheckIcon size={17} /> : <CopyIcon size={17} />}
            </button>
          </div>

          <a
            className="m3-btn m3-btn--tonal-neutral m3-btn--lg m3-btn--full"
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            <GitHubIcon size={18} />
            <span>{t.viewOnGitHub}</span>
          </a>
        </section>
      </main>

      {deviceSwitcher}
    </div>
  )
}
