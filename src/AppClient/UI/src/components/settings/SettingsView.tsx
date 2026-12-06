import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { openExternalUrl } from '../../bridge/hostBridge'
import { DEFAULT_SERVER_URL } from '../../hooks/useAppSettings'
import type { Translations } from '../../i18n'
import type {
  PairedDevice,
  SessionPhase,
  UpdateSchedule,
  UpdateState,
  VcamStatus,
} from '../../types'
import {
  AlertIcon,
  ArrowLeftIcon,
  BrandCameraIcon,
  BugReportIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  InfoIcon,
  MonitorIcon,
  OpenInNewIcon,
  PhoneIcon,
  RocketIcon,
  ServerIcon,
  TagIcon,
  VideoOnIcon,
} from '../icons'
import { MarkdownNotes } from '../common/MarkdownNotes'
import { CustomSelect, type CustomSelectOption } from './CustomSelect'
import { SettingsCard } from './SettingsCard'
import { SettingsNavRail, type SettingsNavOption } from './SettingsNavRail'

export type SettingsTabKey = 'camera' | 'devices' | 'startup' | 'network' | 'updates' | 'about'

const REPO_URL = 'https://github.com/KRWCLASSIC/Webmera'

function formatShortDate(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function formatDateTime(iso: string): string {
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

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ''
  const mb = bytes / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

interface SettingsViewProps {
  t: Translations
  initialTab?: SettingsTabKey
  serverUrl: string
  autoStart: boolean
  startInTray: boolean
  closeToTray: boolean
  vcamStatus: VcamStatus
  vcamBusy: boolean
  vcamError: string
  pcName: string
  defaultPcName: string
  pairedDevices: PairedDevice[]
  activePairId: string | null
  sessionPhase: SessionPhase
  update: UpdateState
  onClose: () => void
  onApplyServer: (serverUrl: string) => void
  onUpdateAutoStart: (enabled: boolean, startInTray: boolean) => void
  onUpdateCloseToTray: (enabled: boolean) => void
  onInstallVcam: () => void
  onUninstallVcam: () => void
  onToggleVcam: (enabled: boolean) => void
  onRenamePc: (name: string) => void
  onRenamePairedDevice: (pairId: string, name: string) => void
  onForgetPairedDevice: (pairId: string) => void
  onForgetAllPairedDevices: () => void
  onCheckForUpdates: () => void
  onInstallUpdate: () => void
  onUpdateUpdatePrefs: (patch: { schedule?: UpdateSchedule; autoInstall?: boolean }) => void
  onOpenCurrentChangelog: () => void
}

export function SettingsView({
  t,
  initialTab = 'camera',
  serverUrl,
  autoStart,
  startInTray,
  closeToTray,
  vcamStatus,
  vcamBusy,
  vcamError,
  pcName,
  defaultPcName,
  pairedDevices,
  activePairId,
  sessionPhase,
  update,
  onClose,
  onApplyServer,
  onUpdateAutoStart,
  onUpdateCloseToTray,
  onInstallVcam,
  onUninstallVcam,
  onToggleVcam,
  onRenamePc,
  onRenamePairedDevice,
  onForgetPairedDevice,
  onForgetAllPairedDevices,
  onCheckForUpdates,
  onInstallUpdate,
  onUpdateUpdatePrefs,
  onOpenCurrentChangelog,
}: SettingsViewProps) {
  const orderedPairedDevices = useMemo(() => {
    if (!activePairId) return pairedDevices
    const idx = pairedDevices.findIndex((d) => d.id === activePairId)
    if (idx <= 0) return pairedDevices
    return [pairedDevices[idx], ...pairedDevices.slice(0, idx), ...pairedDevices.slice(idx + 1)]
  }, [pairedDevices, activePairId])

  const [activeTab, setActiveTab] = useState<SettingsTabKey>(initialTab)
  const [serverDraft, setServerDraft] = useState(serverUrl)
  const [pcNameDraft, setPcNameDraft] = useState(pcName)
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null)
  const [editingDeviceName, setEditingDeviceName] = useState('')
  const [versionCopied, setVersionCopied] = useState(false)
  const [panelCanScrollUp, setPanelCanScrollUp] = useState(false)
  const [panelCanScrollDown, setPanelCanScrollDown] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const updatePanelScrollHints = useCallback(() => {
    const el = panelRef.current
    if (!el) return
    setPanelCanScrollUp(el.scrollTop > 56)
    setPanelCanScrollDown(el.scrollTop + el.clientHeight < el.scrollHeight - 4)
  }, [])

  useEffect(() => {
    const el = panelRef.current
    if (!el) return
    updatePanelScrollHints()
    const raf = window.requestAnimationFrame(updatePanelScrollHints)
    const ro = new ResizeObserver(updatePanelScrollHints)
    ro.observe(el)
    window.addEventListener('resize', updatePanelScrollHints)
    return () => {
      window.cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('resize', updatePanelScrollHints)
    }
  }, [activeTab, pairedDevices.length, update.status, updatePanelScrollHints])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    setServerDraft(serverUrl)
  }, [serverUrl])

  useEffect(() => {
    setPcNameDraft(pcName)
  }, [pcName])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (editingDeviceId !== null) {
          setEditingDeviceId(null)
          return
        }
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editingDeviceId, onClose])

  const tabs = useMemo<Array<SettingsNavOption<SettingsTabKey>>>(
    () => [
      {
        value: 'camera',
        label: t.vcamSection,
        sublabel: t.tabCameraSub,
        icon: <VideoOnIcon size={20} />,
      },
      {
        value: 'devices',
        label: t.pairedSection,
        sublabel: t.tabDevicesSub,
        icon: <PhoneIcon size={20} />,
      },
      {
        value: 'startup',
        label: t.startupSection,
        sublabel: t.tabStartupSub,
        icon: <RocketIcon size={20} />,
      },
      {
        value: 'network',
        label: t.networkTab,
        sublabel: t.tabNetworkSub,
        icon: <ServerIcon size={20} />,
      },
      {
        value: 'updates',
        label: t.updatesTab,
        sublabel: t.tabUpdatesSub,
        icon: <DownloadIcon size={20} />,
        badge: update.showBadge,
      },
      {
        value: 'about',
        label: t.aboutTab,
        sublabel: t.tabAboutSub,
        icon: <InfoIcon size={20} />,
      },
    ],
    [t, update.showBadge],
  )

  const aboutCredits = useMemo(
    () => [
      {
        name: 'SharpCam',
        desc: t.aboutCreditSharpCam,
        url: 'https://github.com/KRWCLASSIC/SharpCam',
      },
      {
        name: 'Native2WebForms',
        desc: t.aboutCreditNative2WebForms,
        url: 'https://github.com/KRWCLASSIC/Native2WebForms',
      },
      {
        name: 'SIPSorcery',
        desc: t.aboutCreditSipSorcery,
        url: 'https://github.com/sipsorcery-org/sipsorcery',
      },
      {
        name: 'React & Vite',
        desc: t.aboutCreditReactVite,
        url: 'https://react.dev',
      },
      {
        name: 'Material Symbols',
        desc: t.aboutCreditMaterialSymbols,
        url: 'https://fonts.google.com/icons',
      },
      {
        name: 'Inno Setup',
        desc: t.aboutCreditInnoSetup,
        url: 'https://jrsoftware.org/isinfo.php',
      },
    ],
    [t],
  )

  const handleCopyVersion = () => {
    const label = update.currentVersion ? `Webmera v${update.currentVersion}` : 'Webmera'
    navigator.clipboard?.writeText(label).catch(() => undefined)
    setVersionCopied(true)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setVersionCopied(false), 1800)
  }

  const scheduleOptions = useMemo<Array<CustomSelectOption<UpdateSchedule>>>(
    () => [
      { value: 'off', label: t.updateScheduleOff },
      { value: 'startup', label: t.updateScheduleStartup },
      { value: 'daily', label: t.updateScheduleDaily },
      { value: 'weekly', label: t.updateScheduleWeekly },
    ],
    [t],
  )

  const updateBusy =
    update.status === 'checking' ||
    update.status === 'downloading' ||
    update.status === 'installing'
  const updateAvailable =
    Boolean(update.availableVersion) &&
    (update.status === 'available' ||
      update.status === 'downloading' ||
      update.status === 'installing')
  const lastCheckedLabel = formatDateTime(update.lastCheckedAt)
  const updateSubtitle =
    update.status === 'checking'
      ? t.updateChecking
      : update.status === 'up_to_date'
        ? t.updateUpToDate
        : update.status === 'available' && update.availableVersion
          ? t.updateAvailableTitle(update.availableVersion)
          : update.status === 'downloading'
            ? t.updateDownloading(update.downloadProgress)
            : update.status === 'installing'
              ? t.updateInstalling
              : update.status === 'error'
                ? t.updateCheckFailed
                : lastCheckedLabel
                  ? t.updateLastChecked(lastCheckedLabel)
                  : t.updateNeverChecked

  const normalizedDraft = serverDraft.trim().replace(/\/+$/, '')
  const isDirty = normalizedDraft !== serverUrl.trim().replace(/\/+$/, '')
  const canResetDefault = normalizedDraft !== DEFAULT_SERVER_URL

  const trimmedPcName = pcNameDraft.trim()
  const pcNameDirty = trimmedPcName.length > 0 && trimmedPcName !== pcName
  const canResetPcName = Boolean(defaultPcName) && pcNameDraft.trim() !== defaultPcName

  const vcamDriverTitle =
    vcamStatus === 'update_required'
      ? t.vcamDriverUpdateTitle
      : vcamStatus === 'not_installed'
        ? t.vcamDriverNotInstalledTitle
        : t.vcamDriverTitle

  const vcamDriverDesc =
    vcamStatus === 'update_required'
      ? t.vcamDriverUpdateDesc
      : vcamStatus === 'not_installed'
        ? t.vcamDriverNotInstalledDesc
        : t.vcamDriverInstalledDesc

  const handlePcNameSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!trimmedPcName) return
    onRenamePc(trimmedPcName)
  }

  const startDeviceRename = (dev: PairedDevice) => {
    setEditingDeviceId(dev.id)
    setEditingDeviceName(dev.name)
  }

  const commitDeviceRename = (pairId: string) => {
    const clean = editingDeviceName.trim()
    if (clean) {
      onRenamePairedDevice(pairId, clean)
    }
    setEditingDeviceId(null)
  }

  const handleServerSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!normalizedDraft) return
    onApplyServer(normalizedDraft)
    onClose()
  }

  return (
    <section className="settings-page" aria-label={t.settings}>
      <div className="settings-shell">
        <div className="settings-layout">
          <div className="settings-sidebar">
            <div className="settings-header">
              <button
                type="button"
                tabIndex={-1}
                className="m3-icon-btn"
                onClick={onClose}
                title={t.back}
                aria-label={t.back}
              >
                <ArrowLeftIcon size={20} />
              </button>
              <h1 className="settings-page-title">{t.settings}</h1>
            </div>

            <aside className="settings-nav-wrap" aria-label={t.settings}>
              <SettingsNavRail
                options={tabs}
                value={activeTab}
                ariaLabel={t.settings}
                onChange={(next) => {
                  setEditingDeviceId(null)
                  setActiveTab(next)
                }}
              />
            </aside>
          </div>

          <div className="settings-panel-wrap">
            <div
              className={`settings-panel-fade settings-panel-fade--top ${panelCanScrollUp ? 'is-visible' : ''}`}
              aria-hidden="true"
            />
            <div
              key={activeTab}
              ref={panelRef}
              id={`settings-panel-${activeTab}`}
              role="tabpanel"
              aria-labelledby={`settings-tab-${activeTab}`}
              className="settings-panel"
              onScroll={updatePanelScrollHints}
            >
            {activeTab === 'camera' && (
              <SettingsCard icon={<VideoOnIcon size={20} />} title={t.vcamSection}>
                {(vcamStatus === 'active' || vcamStatus === 'installed') && (
                  <button
                    type="button"
                    tabIndex={-1}
                    role="switch"
                    aria-checked={vcamStatus === 'active'}
                    disabled={vcamBusy}
                    className="settings-row settings-row--interactive"
                    onClick={() => onToggleVcam(vcamStatus !== 'active')}
                  >
                    <div className="setting-info">
                      <span className="setting-name">{t.vcamToggle}</span>
                      <span className="setting-desc">{t.vcamToggleDesc}</span>
                    </div>
                    <span className={`m3-switch ${vcamStatus === 'active' ? 'is-on' : ''}`}>
                      <span className="m3-switch-thumb" />
                    </span>
                  </button>
                )}

                {vcamStatus === 'unsupported' ? (
                  <div className="settings-row">
                    <div className="setting-info">
                      <span className="setting-name">{t.vcamStatusUnsupported}</span>
                      <span className="setting-desc">{t.vcamUnsupportedDesc}</span>
                    </div>
                  </div>
                ) : (
                  <div className="settings-row">
                    <div className="setting-info">
                      <span className="setting-name">{vcamDriverTitle}</span>
                      <span className="setting-desc">{vcamDriverDesc}</span>
                    </div>
                    <div className="settings-row-actions">
                      {(vcamStatus === 'not_installed' || vcamStatus === 'update_required') && (
                        <button
                          type="button"
                          tabIndex={-1}
                          className="md-btn md-btn--filled settings-row-btn"
                          disabled={vcamBusy}
                          onClick={onInstallVcam}
                        >
                          {vcamBusy
                            ? t.vcamInstalling
                            : vcamStatus === 'update_required'
                              ? t.vcamUpdateAction
                              : t.vcamInstallAction}
                        </button>
                      )}

                      {(vcamStatus === 'active' ||
                        vcamStatus === 'installed' ||
                        vcamStatus === 'update_required') && (
                        <button
                          type="button"
                          tabIndex={-1}
                          className="md-btn md-btn--tonal-neutral settings-row-btn"
                          disabled={vcamBusy}
                          onClick={onUninstallVcam}
                        >
                          {t.vcamUninstall}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {vcamError && (
                  <div className="settings-error-banner" role="alert">
                    <AlertIcon size={17} />
                    <span>{vcamError}</span>
                  </div>
                )}
              </SettingsCard>
            )}

            {activeTab === 'devices' && (
              <>
                <SettingsCard
                  icon={<MonitorIcon size={20} />}
                  title={t.thisPcName}
                  onSubmit={handlePcNameSubmit}
                  actions={
                    canResetPcName ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="m3-text-btn"
                        onClick={() => setPcNameDraft(defaultPcName)}
                      >
                        {t.resetDefault}
                      </button>
                    ) : undefined
                  }
                >
                  <div className="settings-field">
                    <div className="pc-name-row">
                      <input
                        id="pc-name-input"
                        className="m3-input pc-name-input"
                        type="text"
                        maxLength={48}
                        value={pcNameDraft}
                        onChange={(e) => setPcNameDraft(e.target.value)}
                        placeholder={defaultPcName || 'Windows PC'}
                        aria-label={t.thisPcName}
                      />
                      <button
                        type="submit"
                        tabIndex={-1}
                        className="md-btn md-btn--filled pc-name-save-btn"
                        disabled={!pcNameDirty}
                      >
                        {t.save}
                      </button>
                    </div>
                    <span className="settings-field-hint">{t.thisPcNameDesc}</span>
                  </div>
                </SettingsCard>

                <SettingsCard
                  icon={<PhoneIcon size={20} />}
                  title={t.pairedSection}
                  actions={
                    pairedDevices.length >= 2 ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="m3-text-btn"
                        onClick={onForgetAllPairedDevices}
                      >
                        {t.forgetAllDevices}
                      </button>
                    ) : undefined
                  }
                >
                  <span className="settings-field-hint">{t.pairedSectionDesc}</span>

                  {pairedDevices.length === 0 ? (
                    <div className="settings-empty">{t.pairedEmpty}</div>
                  ) : (
                    <div className="paired-device-list">
                      {orderedPairedDevices.map((dev) => {
                        const dateLabel = formatShortDate(dev.lastSeen || dev.pairedAt)
                        const isEditing = editingDeviceId === dev.id
                        const isConnected = Boolean(activePairId && dev.id === activePairId)
                        return (
                          <div
                            key={dev.id}
                            className={`settings-row paired-device-row ${isConnected ? 'is-connected' : ''}`}
                          >
                            {isEditing ? (
                              <form
                                className="paired-rename-form"
                                onSubmit={(e) => {
                                  e.preventDefault()
                                  commitDeviceRename(dev.id)
                                }}
                              >
                                <input
                                  className="m3-input paired-rename-input"
                                  type="text"
                                  maxLength={48}
                                  autoFocus
                                  value={editingDeviceName}
                                  onChange={(e) => setEditingDeviceName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      e.stopPropagation()
                                      setEditingDeviceId(null)
                                    }
                                  }}
                                  aria-label={t.renameDevice}
                                />
                                <div className="paired-row-actions">
                                  <button
                                    type="submit"
                                    className="m3-icon-btn paired-icon-btn paired-icon-btn--save"
                                    disabled={!editingDeviceName.trim()}
                                    title={t.save}
                                    aria-label={t.save}
                                  >
                                    <CheckIcon size={16} />
                                  </button>
                                  <button
                                    type="button"
                                    className="m3-icon-btn paired-icon-btn"
                                    onClick={() => setEditingDeviceId(null)}
                                    title={t.cancel}
                                    aria-label={t.cancel}
                                  >
                                    <CloseIcon size={16} />
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <div className="setting-info paired-device-info">
                                  <span className="setting-name paired-device-name">
                                    {dev.name}
                                  </span>
                                  {isConnected ? (
                                    <span className="setting-desc paired-device-connected">
                                      {sessionPhase === 'reconnecting'
                                        ? t.reconnectingTitle
                                        : t.pairedConnected}
                                    </span>
                                  ) : (
                                    dateLabel && (
                                      <span className="setting-desc">
                                        {t.pairedLastUsed(dateLabel)}
                                      </span>
                                    )
                                  )}
                                </div>
                                <div className="paired-row-actions">
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    className="m3-icon-btn paired-icon-btn"
                                    onClick={() => startDeviceRename(dev)}
                                    title={t.renameDevice}
                                    aria-label={`${t.renameDevice} ${dev.name}`}
                                  >
                                    <EditIcon size={16} />
                                  </button>
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    className="md-btn md-btn--tonal-neutral paired-forget-btn"
                                    onClick={() => onForgetPairedDevice(dev.id)}
                                  >
                                    {t.forgetDevice}
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </SettingsCard>
              </>
            )}

            {activeTab === 'startup' && (
              <SettingsCard icon={<RocketIcon size={20} />} title={t.startupSection}>
                <button
                  type="button"
                  tabIndex={-1}
                  role="switch"
                  aria-checked={autoStart}
                  className="settings-row settings-row--interactive"
                  onClick={() => onUpdateAutoStart(!autoStart, startInTray)}
                >
                  <div className="setting-info">
                    <span className="setting-name">{t.startWithWindows}</span>
                    <span className="setting-desc">{t.startWithWindowsDesc}</span>
                  </div>
                  <span className={`m3-switch ${autoStart ? 'is-on' : ''}`}>
                    <span className="m3-switch-thumb" />
                  </span>
                </button>

                <button
                  type="button"
                  tabIndex={-1}
                  role="switch"
                  aria-checked={startInTray}
                  disabled={!autoStart}
                  className="settings-row settings-row--interactive"
                  onClick={() => onUpdateAutoStart(autoStart, !startInTray)}
                >
                  <div className="setting-info">
                    <span className="setting-name">{t.startInTray}</span>
                    <span className="setting-desc">{t.startInTrayDesc}</span>
                  </div>
                  <span className={`m3-switch ${startInTray ? 'is-on' : ''}`}>
                    <span className="m3-switch-thumb" />
                  </span>
                </button>

                <div className="settings-divider" aria-hidden="true" />

                <button
                  type="button"
                  tabIndex={-1}
                  role="switch"
                  aria-checked={closeToTray}
                  className="settings-row settings-row--interactive"
                  onClick={() => onUpdateCloseToTray(!closeToTray)}
                >
                  <div className="setting-info">
                    <span className="setting-name">{t.closeToTray}</span>
                    <span className="setting-desc">{t.closeToTrayDesc}</span>
                  </div>
                  <span className={`m3-switch ${closeToTray ? 'is-on' : ''}`}>
                    <span className="m3-switch-thumb" />
                  </span>
                </button>
              </SettingsCard>
            )}

            {activeTab === 'network' && (
              <SettingsCard
                icon={<ServerIcon size={20} />}
                title={t.signalingServer}
                onSubmit={handleServerSubmit}
                actions={
                  canResetDefault ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      className="m3-text-btn"
                      onClick={() => setServerDraft(DEFAULT_SERVER_URL)}
                    >
                      {t.resetDefault}
                    </button>
                  ) : undefined
                }
              >
                <div className="settings-field">
                  <input
                    id="server-url-input"
                    className="m3-input"
                    type="url"
                    value={serverDraft}
                    onChange={(e) => setServerDraft(e.target.value)}
                    placeholder={DEFAULT_SERVER_URL}
                    aria-label={t.signalingServer}
                    spellCheck={false}
                  />
                  <span className="settings-field-hint">{t.signalingServerDesc}</span>
                </div>

                <div className="settings-card-footer">
                  <button
                    type="submit"
                    tabIndex={-1}
                    className="md-btn md-btn--filled"
                    disabled={!normalizedDraft || !isDirty}
                  >
                    {t.applyReconnect}
                  </button>
                </div>
              </SettingsCard>
            )}

            {activeTab === 'updates' && (
              <SettingsCard icon={<DownloadIcon size={20} />} title={t.updatesSection}>
                <div className="settings-row">
                  <div className="setting-info">
                    <span className="setting-name">
                      {update.currentVersion
                        ? t.currentVersionLabel(update.currentVersion)
                        : 'Webmera'}
                    </span>
                    <span className="setting-desc">{updateSubtitle}</span>
                  </div>
                  <div className="settings-row-actions">
                    <button
                      type="button"
                      tabIndex={-1}
                      className="md-btn md-btn--tonal-neutral settings-row-btn"
                      onClick={onOpenCurrentChangelog}
                    >
                      {t.changelogBtn}
                    </button>
                    <button
                      type="button"
                      tabIndex={-1}
                      className="md-btn md-btn--tonal-neutral settings-row-btn"
                      disabled={updateBusy}
                      onClick={onCheckForUpdates}
                    >
                      {update.status === 'checking' ? t.updateChecking : t.updateCheckBtn}
                    </button>
                  </div>
                </div>

                {updateAvailable && (
                  <div className="update-available-banner">
                    <div className="update-available-head">
                      <div className="setting-info update-available-info">
                        <span className="setting-name">
                          {t.updateAvailableTitle(update.availableVersion)}
                          {update.downloadSizeBytes > 0 && (
                            <span className="update-size-tag tabular">
                              {formatBytes(update.downloadSizeBytes)}
                            </span>
                          )}
                        </span>
                        <span className="setting-desc">{t.updateAvailableDesc}</span>
                      </div>
                      <button
                        type="button"
                        tabIndex={-1}
                        className="md-btn md-btn--filled settings-row-btn update-install-btn"
                        disabled={
                          update.isPortable ||
                          update.status === 'downloading' ||
                          update.status === 'installing'
                        }
                        title={update.isPortable ? t.updatePortableHint : undefined}
                        onClick={onInstallUpdate}
                      >
                        {update.status === 'downloading'
                          ? t.updateDownloading(update.downloadProgress)
                          : update.status === 'installing'
                            ? t.updateInstalling
                            : t.updateInstallBtn}
                      </button>
                    </div>

                    {update.releaseNotes.trim() && (
                      <div className="update-notes-card">
                        <span className="update-notes-label">{t.changelogReleaseNotes}</span>
                        <MarkdownNotes markdown={update.releaseNotes} />
                      </div>
                    )}

                    {(update.status === 'downloading' || update.status === 'installing') && (
                      <div className="update-progress-track" aria-hidden="true">
                        <div
                          className="update-progress-fill"
                          style={{
                            width: `${update.status === 'installing' ? 100 : Math.max(4, update.downloadProgress)}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {update.error && (
                  <div className="settings-error-banner" role="alert">
                    <AlertIcon size={17} />
                    <span>{update.error}</span>
                  </div>
                )}

                <div className="settings-divider" aria-hidden="true" />

                <div className="settings-row">
                  <div className="setting-info">
                    <span className="setting-name">{t.updateScheduleTitle}</span>
                    <span className="setting-desc">{t.updateScheduleDesc}</span>
                  </div>
                  <div className="update-schedule-select">
                    <CustomSelect<UpdateSchedule>
                      id="update-schedule-select"
                      value={update.schedule}
                      options={scheduleOptions}
                      ariaLabel={t.updateScheduleTitle}
                      onChange={(schedule) => onUpdateUpdatePrefs({ schedule })}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  tabIndex={-1}
                  role="switch"
                  aria-checked={!update.isPortable && update.autoInstall}
                  disabled={update.isPortable}
                  className="settings-row settings-row--interactive"
                  onClick={() => onUpdateUpdatePrefs({ autoInstall: !update.autoInstall })}
                >
                  <div className="setting-info">
                    <span className="setting-name">{t.updateAutoInstallTitle}</span>
                    <span className="setting-desc">
                      {update.isPortable ? t.updatePortableHint : t.updateAutoInstallDesc}
                    </span>
                  </div>
                  <span className={`m3-switch ${!update.isPortable && update.autoInstall ? 'is-on' : ''}`}>
                    <span className="m3-switch-thumb" />
                  </span>
                </button>
              </SettingsCard>
            )}

            {activeTab === 'about' && (
              <>
                <div className="about-hero-card">
                  <div className="about-hero-top">
                    <div className="about-hero-logo" aria-hidden="true">
                      <BrandCameraIcon size={56} />
                    </div>
                    <div className="about-hero-meta">
                      <div className="about-hero-title-row">
                        <h2 className="about-hero-name">Webmera</h2>
                        {update.currentVersion && (
                          <button
                            type="button"
                            tabIndex={-1}
                            className={`about-version-pill tabular${versionCopied ? ' is-copied' : ''}`}
                            onClick={handleCopyVersion}
                            title={t.aboutCopyVersion}
                          >
                            <span>{versionCopied ? t.copied : `v${update.currentVersion}`}</span>
                            {versionCopied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                          </button>
                        )}
                        <button
                          type="button"
                          tabIndex={-1}
                          className="about-changelog-pill"
                          onClick={onOpenCurrentChangelog}
                        >
                          <TagIcon size={13} />
                          <span>{t.changelogBtn}</span>
                        </button>
                      </div>
                      <p className="about-hero-tagline">{t.aboutTagline}</p>
                      <span className="about-hero-author">{t.aboutAuthor}</span>
                    </div>
                  </div>

                  <div className="about-links-row">
                    <button
                      type="button"
                      tabIndex={-1}
                      className="about-link-tile"
                      onClick={() => openExternalUrl(REPO_URL)}
                    >
                      <span className="about-link-leading">
                        <CodeIcon size={17} />
                        <span>{t.aboutSourceCode}</span>
                      </span>
                      <OpenInNewIcon size={15} className="about-ext-icon" />
                    </button>

                    <button
                      type="button"
                      tabIndex={-1}
                      className="about-link-tile"
                      onClick={() => openExternalUrl(`${REPO_URL}/releases`)}
                    >
                      <span className="about-link-leading">
                        <TagIcon size={17} />
                        <span>{t.aboutReleases}</span>
                      </span>
                      <OpenInNewIcon size={15} className="about-ext-icon" />
                    </button>

                    <button
                      type="button"
                      tabIndex={-1}
                      className="about-link-tile"
                      onClick={() => openExternalUrl(`${REPO_URL}/issues`)}
                    >
                      <span className="about-link-leading">
                        <BugReportIcon size={17} />
                        <span>{t.aboutReportIssue}</span>
                      </span>
                      <OpenInNewIcon size={15} className="about-ext-icon" />
                    </button>
                  </div>
                </div>

                <SettingsCard icon={<CodeIcon size={20} />} title={t.aboutBuiltWith}>
                  <div className="about-credits-grid">
                    {aboutCredits.map((item) => (
                      <button
                        key={item.name}
                        type="button"
                        tabIndex={-1}
                        className="about-credit-tile"
                        onClick={() => openExternalUrl(item.url)}
                      >
                        <div className="about-credit-text">
                          <span className="about-credit-name">{item.name}</span>
                          <span className="about-credit-desc">{item.desc}</span>
                        </div>
                        <OpenInNewIcon size={15} className="about-ext-icon" />
                      </button>
                    ))}
                  </div>
                </SettingsCard>

                <p className="about-footer tabular">
                  © 2026 KRWCLASSIC
                  {update.currentVersion ? ` · Webmera v${update.currentVersion}` : ''}
                </p>
              </>
            )}
            </div>
            <div
              className={`settings-panel-fade settings-panel-fade--bottom ${panelCanScrollDown ? 'is-visible' : ''}`}
              aria-hidden="true"
            />
            <button
              type="button"
              tabIndex={-1}
              className={`scroll-more-pill ${panelCanScrollDown ? 'is-visible' : ''}`}
              onClick={() => panelRef.current?.scrollBy({ top: 220, behavior: 'smooth' })}
              aria-hidden={!panelCanScrollDown}
            >
              <ChevronDownIcon size={16} />
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
