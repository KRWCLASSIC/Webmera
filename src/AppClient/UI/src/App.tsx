import { useCallback, useEffect, useRef, useState } from 'react'
import {
  checkForUpdates,
  clearHostLogs,
  forgetAllPairedDevices,
  forgetPairedDevice,
  installAvailableUpdate,
  installVirtualCamera,
  renamePairedDevice,
  renamePc,
  restartSession,
  sendFlash,
  sendPaused,
  sendSelectLens,
  setVirtualCameraEnabled,
  uninstallVirtualCamera,
} from './bridge/hostBridge'
import { ResizeEdges } from './components/chrome/ResizeEdges'
import { TitleBar } from './components/chrome/TitleBar'
import { DiagnosticsSheet } from './components/diagnostics/DiagnosticsSheet'
import { CrashReportModal } from './components/modals/CrashReportModal'
import { VcamSetupModal } from './components/modals/VcamSetupModal'
import { OnboardingView } from './components/onboarding/OnboardingView'
import { AppearancePopover } from './components/settings/AppearancePopover'
import { QuickSettingsPopover } from './components/settings/QuickSettingsPopover'
import { type SettingsTabKey, SettingsView } from './components/settings/SettingsView'
import { PairingStage } from './components/stage/PairingStage'
import { VideoStage } from './components/stage/VideoStage'
import { useAppSettings } from './hooks/useAppSettings'
import { useAutoHideDock } from './hooks/useAutoHideDock'
import { useHostSession } from './hooks/useHostSession'
import { detectSuggestedLanguage, TRANSLATIONS } from './i18n'
import type { LanguageCode } from './types'

export function App() {
  const {
    settings,
    updateSettings,
    reconcileFromHostSnapshot,
    applyRemoteSync,
    stepRotation,
    setTargetRotation,
    commitScale,
    applyServer,
    flipPhoneCamera,
  } = useAppSettings()

  const {
    hostState,
    session,
    revealed,
    windowFocused,
    vcamModalOpen,
    setVcamModalOpen,
    dismissVcamModal,
    dismissPendingCrash,
    updateAutoStart,
    updateCloseToTray,
    updateUpdatePrefs,
    setRingLight,
  } = useHostSession({
    initialUiScale: settings.uiScale,
    initialServerUrl: settings.serverUrl,
    onRemoteSync: applyRemoteSync,
    onInitialSnapshot: reconcileFromHostSnapshot,
  })

  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false)
  const [settingsPageOpen, setSettingsPageOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTabKey>('camera')
  const [pairedHintDismissed, setPairedHintDismissed] = useState(false)
  const [suggestedLang, setSuggestedLang] = useState<LanguageCode | null>(() =>
    detectSuggestedLanguage(settings.language, settings.langHintDismissed),
  )

  const hideLanguageHint = useCallback(() => {
    setSuggestedLang(null)
    updateSettings({ langHintDismissed: true })
  }, [updateSettings])

  const showOnboarding = !settings.onboardingCompleted

  const showLanguageHint =
    revealed &&
    suggestedLang !== null &&
    settings.language === 'en' &&
    !quickSettingsOpen &&
    !appearanceOpen &&
    !diagnosticsOpen &&
    !settingsPageOpen &&
    !vcamModalOpen &&
    !hostState.pendingCrash

  useEffect(() => {
    if (settings.language !== 'en' && suggestedLang !== null) {
      hideLanguageHint()
    }
  }, [settings.language, suggestedLang, hideLanguageHint])

  useEffect(() => {
    if (!showLanguageHint) return
    const onAnyPointerDown = () => hideLanguageHint()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideLanguageHint()
    }
    window.addEventListener('pointerdown', onAnyPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onAnyPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [showLanguageHint, hideLanguageHint])

  const appearanceBtnRef = useRef<HTMLButtonElement | null>(null)
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null)
  const { dockVisible, scheduleDockHide, cancelDockHide } = useAutoHideDock(
    session.phase === 'live',
  )

  const t = TRANSLATIONS[settings.language]

  const diagnosticsDisabled = showOnboarding || settingsPageOpen || vcamModalOpen
  const openSettingsTab = useCallback((tab: SettingsTabKey) => {
    setDiagnosticsOpen(false)
    setSettingsTab(tab)
    setSettingsPageOpen(true)
  }, [])

  const showVideoStage =
    !showOnboarding &&
    !settingsPageOpen &&
    (session.phase === 'live' || session.phase === 'reconnecting' || session.phase === 'disconnected')
  const showPairingStage = !showOnboarding && !settingsPageOpen && !showVideoStage

  return (
    <div
      className={`app-shell ${hostState.maximized ? 'is-maximized' : ''} ${revealed ? 'is-revealed' : ''}`}
    >
      <ResizeEdges disabled={hostState.maximized} />

      <TitleBar
        t={t}
        maximized={hostState.maximized}
        windowFocused={windowFocused}
        windowControlsSide={settings.windowControlsSide}
        windowButtonStyle={settings.windowButtonStyle}
        windowGlyphStyle={settings.windowGlyphStyle}
        diagnosticsOpen={diagnosticsOpen}
        diagnosticsDisabled={diagnosticsDisabled}
        appearanceOpen={appearanceOpen}
        settingsOpen={quickSettingsOpen}
        vcamStatus={hostState.vcamStatus}
        vcamBusy={hostState.vcamBusy}
        updateBadge={hostState.update.showBadge}
        onboardingMode={showOnboarding}
        suggestedLanguage={showLanguageHint ? suggestedLang : null}
        appearanceButtonRef={appearanceBtnRef}
        settingsButtonRef={settingsBtnRef}
        onToggleDiagnostics={() => {
          if (diagnosticsDisabled) return
          setDiagnosticsOpen((prev) => !prev)
        }}
        onToggleAppearance={() => {
          setQuickSettingsOpen(false)
          setAppearanceOpen((prev) => !prev)
        }}
        onToggleSettings={() => {
          setAppearanceOpen(false)
          setQuickSettingsOpen((prev) => !prev)
        }}
        onOpenVcamSetup={() => setVcamModalOpen(true)}
      />

      <VcamSetupModal
        t={t}
        open={vcamModalOpen && !showOnboarding && !hostState.pendingCrash}
        status={hostState.vcamStatus}
        busy={hostState.vcamBusy}
        onInstall={installVirtualCamera}
        onDismiss={dismissVcamModal}
      />

      <CrashReportModal
        t={t}
        report={hostState.pendingCrash}
        onDismiss={dismissPendingCrash}
      />

      <AppearancePopover
        t={t}
        open={appearanceOpen && !showOnboarding}
        settings={settings}
        anchorRef={appearanceBtnRef}
        onClose={() => setAppearanceOpen(false)}
        onUpdateSettings={updateSettings}
        onCommitScale={commitScale}
      />

      <QuickSettingsPopover
        t={t}
        open={quickSettingsOpen}
        settings={settings}
        phoneCaps={session.phoneCaps}
        paused={session.paused}
        updateBadge={hostState.update.showBadge}
        languageOnly={showOnboarding}
        anchorRef={settingsBtnRef}
        onClose={() => setQuickSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onSetRotation={setTargetRotation}
        onFlipPhoneCamera={flipPhoneCamera}
        onSelectPhoneLens={sendSelectLens}
        onSetPhoneFlash={sendFlash}
        onSetRingLight={setRingLight}
        onOpenSettings={() => openSettingsTab('camera')}
      />

      <div className="workspace">
        <main
          className="stage"
          onMouseMove={session.phase === 'live' && !settingsPageOpen ? scheduleDockHide : undefined}
        >
          {/* Single canonical preview rendered directly from the C# CameraCompositor */}
          <VideoStage
            t={t}
            visible={showVideoStage}
            session={session}
            hasPairedDevices={hostState.pairedDevices.length > 0}
            previewPort={hostState.previewPort}
            previewToken={hostState.previewToken}
            mirrored={settings.mirrored}
            rotation={settings.rotation}
            fitMode={settings.fitMode}
            dockVisible={dockVisible}
            onDockMouseEnter={cancelDockHide}
            onDockMouseLeave={scheduleDockHide}
            onFlipCamera={flipPhoneCamera}
            onToggleFlash={sendFlash}
            onTogglePause={() => sendPaused(!session.paused)}
            onToggleMirror={() => updateSettings({ mirrored: !settings.mirrored })}
            onStepRotation={stepRotation}
            onToggleFitMode={() =>
              updateSettings({ fitMode: settings.fitMode === 'contain' ? 'cover' : 'contain' })
            }
            onRestartSession={() => restartSession()}
            onOpenDiagnostics={() => setDiagnosticsOpen(true)}
          />

          {showOnboarding && (
            <OnboardingView
              t={t}
              settings={settings}
              onUpdateSettings={updateSettings}
              onCommitScale={commitScale}
              onComplete={() => {
                setQuickSettingsOpen(false)
                updateSettings({ onboardingCompleted: true })
              }}
            />
          )}

          {showPairingStage && (
            <PairingStage
              t={t}
              session={session}
              hasPairedDevices={hostState.pairedDevices.length > 0}
              pairedHintDismissed={pairedHintDismissed}
              onDismissPairedHint={() => setPairedHintDismissed(true)}
              onRestartSession={() => restartSession()}
              onOpenSettings={() => openSettingsTab('network')}
            />
          )}

          {settingsPageOpen && (
            <SettingsView
              t={t}
              initialTab={settingsTab}
              serverUrl={settings.serverUrl}
              autoStart={hostState.autoStart}
              startInTray={hostState.startInTray}
              closeToTray={hostState.closeToTray}
              vcamStatus={hostState.vcamStatus}
              vcamBusy={hostState.vcamBusy}
              vcamError={hostState.vcamError}
              pcName={hostState.pcName}
              defaultPcName={hostState.defaultPcName}
              pairedDevices={hostState.pairedDevices}
              activePairId={session.activePairId ?? null}
              sessionPhase={session.phase}
              update={hostState.update}
              onClose={() => setSettingsPageOpen(false)}
              onApplyServer={applyServer}
              onUpdateAutoStart={updateAutoStart}
              onUpdateCloseToTray={updateCloseToTray}
              onInstallVcam={installVirtualCamera}
              onUninstallVcam={uninstallVirtualCamera}
              onToggleVcam={setVirtualCameraEnabled}
              onRenamePc={renamePc}
              onRenamePairedDevice={renamePairedDevice}
              onForgetPairedDevice={forgetPairedDevice}
              onForgetAllPairedDevices={forgetAllPairedDevices}
              onCheckForUpdates={checkForUpdates}
              onInstallUpdate={installAvailableUpdate}
              onUpdateUpdatePrefs={updateUpdatePrefs}
            />
          )}
        </main>

        <DiagnosticsSheet
          t={t}
          open={diagnosticsOpen && !diagnosticsDisabled}
          stats={session.stats}
          logs={session.logs}
          onClose={() => setDiagnosticsOpen(false)}
          onClearLogs={clearHostLogs}
        />
      </div>
    </div>
  )
}
