import { useCallback, useEffect, useRef, useState } from 'react'
import {
  dismissCrashReport,
  dismissVirtualCameraPrompt,
  ensureSessionStarted,
  isWebViewHost,
  notifyPainted,
  notifyReady,
  sendRingLight,
  setAutoStart,
  setCloseToTray,
  setUpdatePreferences,
  subscribeHostEvents,
  syncWindowScale,
} from '../bridge/hostBridge'
import type {
  HostState,
  ReleaseNotesEvent,
  RemoteSyncEvent,
  RingLightConfig,
  SessionSnapshot,
  UpdateSchedule,
} from '../types'

const INITIAL_HOST_STATE: HostState = {
  maximized: false,
  focused: true,
  autoStart: false,
  startInTray: true,
  closeToTray: true,
  vcamStatus: 'unsupported',
  vcamBusy: false,
  vcamError: '',
  vcamPromptDismissed: false,
  previewPort: 0,
  previewToken: '',
  pcName: '',
  defaultPcName: '',
  pairedDevices: [],
  update: {
    currentVersion: '',
    schedule: 'daily',
    autoInstall: false,
    status: 'idle',
    availableVersion: '',
    releaseNotes: '',
    releaseUrl: '',
    publishedAt: '',
    lastCheckedAt: '',
    downloadSizeBytes: 0,
    downloadProgress: 0,
    error: '',
    showBadge: false,
    isPortable: false,
  },
  pendingCrash: null,
}

const INITIAL_SESSION: SessionSnapshot = {
  phase: 'creating',
  phoneUrl: '',
  secondsLeft: 60,
  reconnectSecondsLeft: 0,
  cooldownSecondsLeft: 0,
  isRateLimited: false,
  errorMessage: '',
  disconnectReason: null,
  activePairId: null,
  paused: false,
  phoneCaps: null,
  stats: {
    iceGatheringState: 'new',
    iceConnectionState: 'new',
    connectionState: 'new',
    width: 0,
    height: 0,
    fps: null,
    kbps: null,
    codec: null,
    jitterMs: null,
    latencyMs: null,
    rttMs: null,
    bufferMs: null,
    packetsLost: 0,
  },
  logs: [],
}

interface UseHostSessionOptions {
  initialUiScale: number
  initialServerUrl: string
  onRemoteSync: (ev: RemoteSyncEvent) => void
  onInitialSnapshot: (snap: SessionSnapshot) => void
  onReleaseNotes?: (ev: ReleaseNotesEvent) => void
}

export function useHostSession({
  initialUiScale,
  initialServerUrl,
  onRemoteSync,
  onInitialSnapshot,
  onReleaseNotes,
}: UseHostSessionOptions) {
  const [hostState, setHostState] = useState<HostState>(INITIAL_HOST_STATE)
  const [session, setSession] = useState<SessionSnapshot>(INITIAL_SESSION)
  const [revealed, setRevealed] = useState(() => !isWebViewHost())
  const [windowFocused, setWindowFocused] = useState(() =>
    isWebViewHost() ? true : document.hasFocus(),
  )
  const [vcamModalOpen, setVcamModalOpen] = useState(false)

  const initialScaleSyncedRef = useRef(false)
  const initialSnapshotHandledRef = useRef(false)
  const vcamPromptedRef = useRef(false)
  const onRemoteSyncRef = useRef(onRemoteSync)
  onRemoteSyncRef.current = onRemoteSync
  const onInitialSnapshotRef = useRef(onInitialSnapshot)
  onInitialSnapshotRef.current = onInitialSnapshot
  const onReleaseNotesRef = useRef(onReleaseNotes)
  onReleaseNotesRef.current = onReleaseNotes

  // Host bridge init + subscribe to native C# session state
  useEffect(() => {
    const unsubscribe = subscribeHostEvents({
      onHostState: (next) => {
        setHostState(next)
        setWindowFocused(next.focused)
        if (next.vcamStatus === 'active' || next.vcamStatus === 'installed') {
          setVcamModalOpen(false)
        } else if (
          !vcamPromptedRef.current &&
          !next.vcamPromptDismissed &&
          (next.vcamStatus === 'not_installed' || next.vcamStatus === 'update_required')
        ) {
          vcamPromptedRef.current = true
          setVcamModalOpen(true)
        }
        if (!initialScaleSyncedRef.current) {
          initialScaleSyncedRef.current = true
          if (Math.abs(initialUiScale - 1) >= 0.005) {
            syncWindowScale(initialUiScale)
          }
          ensureSessionStarted(initialServerUrl)
        }
      },
      onSessionState: (next) => {
        if (!initialSnapshotHandledRef.current) {
          initialSnapshotHandledRef.current = true
          onInitialSnapshotRef.current(next)
        }
        setSession(next)
      },
      onRemoteSync: (ev) => {
        onRemoteSyncRef.current(ev)
      },
      onReleaseNotes: (ev) => {
        onReleaseNotesRef.current?.(ev)
      },
      onRevealed: () => {
        setRevealed(true)
      },
      onFocusChange: (focused) => {
        setWindowFocused(focused)
      },
    })

    notifyReady()

    let raf2 = 0
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        notifyPainted()
      })
    })

    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
      unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Track window focus for traffic-light dimming (native Win32 WM_ACTIVATE drives WebView2)
  useEffect(() => {
    if (isWebViewHost()) return
    const onFocus = () => setWindowFocused(true)
    const onBlur = () => setWindowFocused(false)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const updateAutoStart = useCallback((enabled: boolean, startInTray: boolean) => {
    setHostState((prev) => ({ ...prev, autoStart: enabled, startInTray }))
    setAutoStart(enabled, startInTray)
  }, [])

  const updateCloseToTray = useCallback((enabled: boolean) => {
    setHostState((prev) => ({ ...prev, closeToTray: enabled }))
    setCloseToTray(enabled)
  }, [])

  const updateUpdatePrefs = useCallback(
    (patch: { schedule?: UpdateSchedule; autoInstall?: boolean }) => {
      setHostState((prev) => {
        const nextAuto = patch.autoInstall ?? prev.update.autoInstall
        const hasAvailable =
          prev.update.status === 'available' ||
          prev.update.status === 'downloading' ||
          prev.update.status === 'installing'
        return {
          ...prev,
          update: {
            ...prev.update,
            schedule: patch.schedule ?? prev.update.schedule,
            autoInstall: prev.update.isPortable ? false : nextAuto,
            showBadge: (prev.update.isPortable || !nextAuto) && hasAvailable,
          },
        }
      })
      setUpdatePreferences(patch)
    },
    [],
  )

  const setRingLight = useCallback(
    (patch: Partial<RingLightConfig>) => {
      const base: RingLightConfig = session.phoneCaps?.ringLight ?? {
        enabled: false,
        mode: 'gradient',
        size: 45,
        brightness: 95,
      }
      sendRingLight({ ...base, ...patch })
    },
    [session.phoneCaps],
  )

  const dismissVcamModal = useCallback(() => {
    vcamPromptedRef.current = true
    setVcamModalOpen(false)
    dismissVirtualCameraPrompt()
  }, [])

  const dismissPendingCrash = useCallback(() => {
    setHostState((prev) => (prev.pendingCrash ? { ...prev, pendingCrash: null } : prev))
    dismissCrashReport()
  }, [])

  return {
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
  }
}
