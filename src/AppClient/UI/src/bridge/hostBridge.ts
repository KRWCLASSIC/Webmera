import type {
  AppSettings,
  CrashReport,
  HostState,
  LanguageCode,
  PhoneFacing,
  QualityPreset,
  ReleaseNotesEvent,
  RemoteSyncEvent,
  RingLightConfig,
  SessionSnapshot,
  ThemeMode,
  UpdateSchedule,
  UpdateState,
  UpdateStatus,
  VcamStatus,
  VideoFitMode,
  VideoRotation,
} from '../types'

interface WebView2Bridge {
  postMessage(message: string): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
}

declare global {
  interface Window {
    __WEBMERA_SETTINGS__?: Partial<AppSettings>
    chrome?: {
      webview?: WebView2Bridge
    }
  }
}

export function isWebViewHost(): boolean {
  return Boolean(window.chrome?.webview)
}

export function postRaw(action: string): void {
  window.chrome?.webview?.postMessage(action)
}

function postJson(payload: Record<string, unknown>): void {
  window.chrome?.webview?.postMessage(JSON.stringify(payload))
}

export function notifyReady(): void {
  postRaw('ready')
}

export function notifyPainted(): void {
  postRaw('painted')
}

export function startWindowDrag(): void {
  postRaw('drag')
}

export function minimizeWindow(): void {
  postRaw('minimize')
}

export function toggleMaximizeWindow(): void {
  postRaw('maximize')
}

export function closeWindow(): void {
  postRaw('close')
}

export function syncTheme(theme: ThemeMode, surfaceHex?: string, primaryHex?: string): void {
  const base = theme === 'dark' ? 'theme_dark' : 'theme_light'
  if (surfaceHex && primaryHex) {
    postRaw(`${base}:${surfaceHex}|${primaryHex}`)
  } else if (surfaceHex) {
    postRaw(`${base}:${surfaceHex}`)
  } else {
    postRaw(base)
  }
}

export function syncWindowScale(scale: number): void {
  postRaw(`scale:${scale.toFixed(2)}`)
}

export function setAutoStart(enabled: boolean, startInTray: boolean): void {
  if (!enabled) {
    postRaw('autostart:off')
  } else {
    postRaw(startInTray ? 'autostart:tray' : 'autostart:on')
  }
}

export function setCloseToTray(enabled: boolean): void {
  postRaw(enabled ? 'closetotray:on' : 'closetotray:off')
}

export function syncLanguage(lang: LanguageCode): void {
  postRaw(`lang:${lang}`)
}

export function installVirtualCamera(): void {
  postRaw('vcam:install')
}

export function uninstallVirtualCamera(): void {
  postRaw('vcam:uninstall')
}

export function setVirtualCameraEnabled(enabled: boolean): void {
  postRaw(enabled ? 'vcam:enable' : 'vcam:disable')
}

export function dismissVirtualCameraPrompt(): void {
  postRaw('vcam:dismiss')
}

// Desktop host commands
export function ensureSessionStarted(serverUrl: string): void {
  postJson({ cmd: 'ensureStarted', serverUrl })
}

export function restartSession(serverUrl?: string): void {
  postJson(serverUrl ? { cmd: 'startSession', serverUrl } : { cmd: 'startSession' })
}

export function setServerUrl(serverUrl: string): void {
  postJson({ cmd: 'setServer', serverUrl })
}

export function syncCameraSettings(opts: {
  preset: QualityPreset
  lowLatency: boolean
  mirrored: boolean
  rotation: VideoRotation
  fitMode: VideoFitMode
}): void {
  postJson({ cmd: 'applySettings', ...opts })
}

export function sendFlipCamera(facing: PhoneFacing): void {
  postJson({ cmd: 'flipCamera', facing })
}

export function sendSelectLens(deviceId: string): void {
  postJson({ cmd: 'selectLens', deviceId })
}

export function sendFlash(enabled: boolean): void {
  postJson({ cmd: 'setFlash', enabled })
}

export function sendRingLight(ringLight: RingLightConfig): void {
  postJson({ cmd: 'setRingLight', ringLight })
}

export function sendPaused(paused: boolean): void {
  postJson({ cmd: 'setPaused', paused })
}

export function sendStatusCardPng(
  kind: 'disconnected' | 'paused',
  theme: ThemeMode,
  lang: LanguageCode,
  pngBase64: string,
): void {
  postJson({ cmd: 'updateStatusCard', kind, theme, lang, pngBase64 })
}

export function sendAppIconPng(pngBase64: string): void {
  postJson({ cmd: 'updateAppIcon', pngBase64 })
}

export function clearHostLogs(): void {
  postJson({ cmd: 'clearLogs' })
}

export function renamePc(name: string): void {
  postJson({ cmd: 'renamePc', name })
}

export function renamePairedDevice(pairId: string, name: string): void {
  postJson({ cmd: 'renamePairedDevice', pairId, name })
}

export function forgetPairedDevice(pairId: string): void {
  postJson({ cmd: 'forgetPairedDevice', pairId })
}

export function forgetAllPairedDevices(): void {
  postJson({ cmd: 'forgetAllPairedDevices' })
}

export function checkForUpdates(): void {
  postRaw('update:check')
}

export function installAvailableUpdate(): void {
  postRaw('update:install')
}

export function setUpdatePreferences(opts: {
  schedule?: UpdateSchedule
  autoInstall?: boolean
}): void {
  postJson({ cmd: 'setUpdatePrefs', ...opts })
}

export function saveHostSettings(settings: AppSettings): void {
  postJson({ cmd: 'saveSettings', settings })
}

export function openExternalUrl(url: string): void {
  if (isWebViewHost()) {
    postJson({ cmd: 'openUrl', url })
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

export function dismissCrashReport(): void {
  postJson({ cmd: 'dismissCrash' })
}

export function openLogsFolder(): void {
  postJson({ cmd: 'openLogsFolder' })
}

export function triggerDebugCrash(reason?: string): void {
  postJson(reason ? { cmd: 'debugCrash', reason } : { cmd: 'debugCrash' })
}

export function triggerPretendLatestUpdate(): void {
  postJson({ cmd: 'debugPretendLatestUpdate' })
}

export function triggerPretendWhatsNew(version?: string): void {
  postJson(version ? { cmd: 'debugPretendWhatsNew', version } : { cmd: 'debugPretendWhatsNew' })
}

export function fetchChangelog(opts: {
  version?: string
  latest?: boolean
  all?: boolean
  mode?: 'changelog' | 'whats_new'
  silent?: boolean
}): void {
  postJson({ cmd: 'fetchChangelog', ...opts })
}

function parseCrashReport(raw: unknown): CrashReport | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const exceptionType = typeof c.exceptionType === 'string' ? c.exceptionType : ''
  if (!exceptionType) return null
  return {
    occurredAtUtc: typeof c.occurredAtUtc === 'string' ? c.occurredAtUtc : '',
    appVersion: typeof c.appVersion === 'string' ? c.appVersion : '',
    osVersion: typeof c.osVersion === 'string' ? c.osVersion : '',
    isPortable: Boolean(c.isPortable),
    source: typeof c.source === 'string' ? c.source : '',
    exceptionType,
    message: typeof c.message === 'string' ? c.message : '',
    stackTrace: typeof c.stackTrace === 'string' ? c.stackTrace : '',
    logTail: typeof c.logTail === 'string' ? c.logTail : '',
    issueUrl: typeof c.issueUrl === 'string' ? c.issueUrl : '',
    crashLogPath: typeof c.crashLogPath === 'string' ? c.crashLogPath : '',
  }
}

const VALID_VCAM_STATUS: VcamStatus[] = [
  'unsupported',
  'not_installed',
  'update_required',
  'installed',
  'active',
]

const VALID_UPDATE_SCHEDULES: UpdateSchedule[] = ['off', 'startup', 'daily', 'weekly']
const VALID_UPDATE_STATUS: UpdateStatus[] = [
  'idle',
  'checking',
  'available',
  'up_to_date',
  'downloading',
  'installing',
  'error',
]

function parseUpdateState(raw: unknown): UpdateState {
  const u = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawSched = typeof u.schedule === 'string' ? u.schedule : 'daily'
  const schedule: UpdateSchedule = VALID_UPDATE_SCHEDULES.includes(rawSched as UpdateSchedule)
    ? (rawSched as UpdateSchedule)
    : 'daily'
  const rawStatus = typeof u.status === 'string' ? u.status : 'idle'
  const status: UpdateStatus = VALID_UPDATE_STATUS.includes(rawStatus as UpdateStatus)
    ? (rawStatus as UpdateStatus)
    : 'idle'
  return {
    currentVersion: typeof u.currentVersion === 'string' ? u.currentVersion : '',
    schedule,
    autoInstall: Boolean(u.autoInstall),
    status,
    availableVersion: typeof u.availableVersion === 'string' ? u.availableVersion : '',
    releaseNotes: typeof u.releaseNotes === 'string' ? u.releaseNotes : '',
    releaseUrl: typeof u.releaseUrl === 'string' ? u.releaseUrl : '',
    publishedAt: typeof u.publishedAt === 'string' ? u.publishedAt : '',
    lastCheckedAt: typeof u.lastCheckedAt === 'string' ? u.lastCheckedAt : '',
    downloadSizeBytes: typeof u.downloadSizeBytes === 'number' ? u.downloadSizeBytes : 0,
    downloadProgress: typeof u.downloadProgress === 'number' ? u.downloadProgress : 0,
    error: typeof u.error === 'string' ? u.error : '',
    showBadge: Boolean(u.showBadge),
    isPortable: Boolean(u.isPortable),
  }
}

export function subscribeHostEvents(handlers: {
  onHostState: (state: HostState) => void
  onSessionState: (snapshot: SessionSnapshot) => void
  onRemoteSync: (ev: RemoteSyncEvent) => void
  onReleaseNotes?: (ev: ReleaseNotesEvent) => void
  onRevealed: () => void
  onFocusChange: (focused: boolean) => void
}): () => void {
  const webview = window.chrome?.webview
  if (!webview) return () => undefined

  const listener = (event: { data: unknown }) => {
    try {
      const parsed =
        typeof event.data === 'string'
          ? (JSON.parse(event.data) as Record<string, unknown>)
          : (event.data as Record<string, unknown>)

      if (!parsed || typeof parsed !== 'object') return

      if (parsed.type === 'hostState') {
        const rawVcam = typeof parsed.vcamStatus === 'string' ? parsed.vcamStatus : 'unsupported'
        const vcamStatus: VcamStatus = VALID_VCAM_STATUS.includes(rawVcam as VcamStatus)
          ? (rawVcam as VcamStatus)
          : 'unsupported'

        const rawPaired = Array.isArray(parsed.pairedDevices) ? parsed.pairedDevices : []
        const pairedDevices = rawPaired
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            id: typeof item.id === 'string' ? item.id : '',
            name: typeof item.name === 'string' && item.name ? item.name : 'Phone',
            pairedAt: typeof item.pairedAt === 'string' ? item.pairedAt : '',
            lastSeen: typeof item.lastSeen === 'string' ? item.lastSeen : '',
          }))
          .filter((item) => item.id.length > 0)

        handlers.onHostState({
          maximized: Boolean(parsed.maximized),
          focused: typeof parsed.focused === 'boolean' ? parsed.focused : true,
          autoStart: Boolean(parsed.autoStart),
          startInTray: Boolean(parsed.startInTray),
          closeToTray: Boolean(parsed.closeToTray),
          vcamStatus,
          vcamBusy: Boolean(parsed.vcamBusy),
          vcamError: typeof parsed.vcamError === 'string' ? parsed.vcamError : '',
          vcamPromptDismissed: Boolean(parsed.vcamPromptDismissed),
          previewPort: typeof parsed.previewPort === 'number' ? parsed.previewPort : 0,
          previewToken: typeof parsed.previewToken === 'string' ? parsed.previewToken : '',
          pcName: typeof parsed.pcName === 'string' ? parsed.pcName : '',
          defaultPcName: typeof parsed.defaultPcName === 'string' ? parsed.defaultPcName : '',
          pairedDevices,
          update: parseUpdateState(parsed.update),
          pendingCrash: parseCrashReport(parsed.pendingCrash),
        })
      } else if (parsed.type === 'sessionState') {
        handlers.onSessionState(parsed as unknown as SessionSnapshot)
      } else if (parsed.type === 'remoteSync') {
        handlers.onRemoteSync(parsed as unknown as RemoteSyncEvent)
      } else if (parsed.type === 'releaseNotes') {
        const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : []
        const entries = rawEntries
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            version: typeof item.version === 'string' ? item.version : '',
            title: typeof item.title === 'string' ? item.title : '',
            body: typeof item.body === 'string' ? item.body : '',
            releaseUrl: typeof item.releaseUrl === 'string' ? item.releaseUrl : '',
            publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : '',
          }))
          .filter((item) => item.version.length > 0)

        handlers.onReleaseNotes?.({
          mode: parsed.mode === 'whats_new' ? 'whats_new' : 'changelog',
          simulated: Boolean(parsed.simulated),
          silent: Boolean(parsed.silent),
          version: typeof parsed.version === 'string' ? parsed.version : '',
          title: typeof parsed.title === 'string' ? parsed.title : '',
          body: typeof parsed.body === 'string' ? parsed.body : '',
          releaseUrl: typeof parsed.releaseUrl === 'string' ? parsed.releaseUrl : '',
          publishedAt: typeof parsed.publishedAt === 'string' ? parsed.publishedAt : '',
          entries,
          error: typeof parsed.error === 'string' ? parsed.error : '',
        })
      } else if (parsed.type === 'revealed') {
        handlers.onRevealed()
      } else if (parsed.type === 'focus') {
        handlers.onFocusChange(Boolean(parsed.focused))
      }
    } catch {
      // Ignore malformed host messages
    }
  }

  webview.addEventListener('message', listener)
  return () => webview.removeEventListener('message', listener)
}
