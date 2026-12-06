import type { PhoneFacing, QualityPreset, RingLightConfig, VideoFitMode, VideoRotation } from './settings'

export interface CameraLensInfo {
  id: string
  label: string
  facing: PhoneFacing | null
}

export interface PhoneCapabilities {
  maxLongSide: number | null
  maxShortSide: number | null
  maxFps: number | null
  facing: PhoneFacing
  activeDeviceId?: string | null
  lenses?: CameraLensInfo[]
  torchSupported: boolean
  torchOn: boolean
  ringLight: RingLightConfig
}

export type SessionPhase =
  | 'creating'
  | 'pairing'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'disconnected'
  | 'error'

export type DisconnectReason = 'ended' | 'timeout' | 'different_network' | null

export interface StreamStats {
  iceGatheringState: string
  iceConnectionState: string
  connectionState: string
  width: number
  height: number
  fps: number | null
  kbps: number | null
  codec: string | null
  jitterMs: number | null
  latencyMs: number | null
  rttMs: number | null
  bufferMs: number | null
  packetsLost: number
}

export interface LogEntry {
  id: number
  time: string
  message: string
  level: 'info' | 'warn' | 'error'
}

export interface SessionSnapshot {
  phase: SessionPhase
  phoneUrl: string
  secondsLeft: number
  reconnectSecondsLeft: number
  cooldownSecondsLeft: number
  isRateLimited: boolean
  errorMessage: string
  disconnectReason: DisconnectReason
  activePairId?: string | null
  paused: boolean
  hasSyncedSettings?: boolean
  activeQualityPreset?: QualityPreset
  activeLowLatency?: boolean
  activeMirrored?: boolean
  activeRotation?: VideoRotation
  activeFitMode?: VideoFitMode
  phoneCaps: PhoneCapabilities | null
  stats: StreamStats
  logs: LogEntry[]
}

export interface RemoteSyncEvent {
  qualityPreset?: QualityPreset
  lowLatency?: boolean
  mirrored?: boolean
  rotation?: VideoRotation
  fitMode?: VideoFitMode
}
