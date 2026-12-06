export type VcamStatus =
  | 'unsupported'
  | 'not_installed'
  | 'update_required'
  | 'installed'
  | 'active'

export type UpdateSchedule = 'off' | 'startup' | 'daily' | 'weekly'

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up_to_date'
  | 'downloading'
  | 'installing'
  | 'error'

export interface UpdateState {
  currentVersion: string
  schedule: UpdateSchedule
  autoInstall: boolean
  status: UpdateStatus
  availableVersion: string
  releaseNotes: string
  releaseUrl: string
  publishedAt: string
  lastCheckedAt: string
  downloadSizeBytes: number
  downloadProgress: number
  error: string
  showBadge: boolean
  isPortable: boolean
}

export interface PairedDevice {
  id: string
  name: string
  pairedAt: string
  lastSeen: string
}

export interface CrashReport {
  occurredAtUtc: string
  appVersion: string
  osVersion: string
  isPortable: boolean
  source: string
  exceptionType: string
  message: string
  stackTrace: string
  logTail: string
  issueUrl: string
  crashLogPath: string
}

export interface ReleaseEntry {
  version: string
  title: string
  body: string
  releaseUrl: string
  publishedAt: string
}

export interface ReleaseNotesEvent {
  mode: 'changelog' | 'whats_new'
  simulated: boolean
  silent: boolean
  version: string
  title: string
  body: string
  releaseUrl: string
  publishedAt: string
  entries: ReleaseEntry[]
  error: string
}

export interface HostState {
  maximized: boolean
  focused: boolean
  autoStart: boolean
  startInTray: boolean
  closeToTray: boolean
  vcamStatus: VcamStatus
  vcamBusy: boolean
  vcamError: string
  vcamPromptDismissed: boolean
  previewPort: number
  previewToken: string
  pcName: string
  defaultPcName: string
  pairedDevices: PairedDevice[]
  update: UpdateState
  pendingCrash: CrashReport | null
}
