import type { QualityPreset } from './camera'

export type ThemeMode = 'dark' | 'light'
export type LanguageCode = 'en' | 'pl' | 'es' | 'ja'

export type SenderPhase =
  | 'checking'
  | 'ready'
  | 'connecting'
  | 'live'
  | 'disconnected'
  | 'error'

export type SessionErrorKind =
  | 'invalid_code'
  | 'expired'
  | 'already_used'
  | 'different_network'
  | 'pc_offline'
  | 'pc_busy'
  | 'pair_revoked'
  | 'permission_denied'
  | 'no_camera'
  | 'insecure_context'
  | 'network'
  | 'unknown'

export interface PairedPc {
  hostId: string
  pairId: string
  pairSecret: string
  pcName: string
  lastConnectedAt: number
}

export type PairedPcStatus = 'checking' | 'online' | 'busy' | 'offline' | 'revoked'

export type SessionTarget =
  | { kind: 'qr'; sid: string; autoStart: boolean }
  | { kind: 'paired'; pc: PairedPc }

export interface OutboundStats {
  width: number
  height: number
  fps: number | null
  captureFps: number | null
  maxSensorFps: number | null
  kbps: number | null
  codec: string | null
  latencyMs: number | null
  rttMs: number | null
  bufferMs: number | null
  qualityLimitation: string | null
  preset: QualityPreset
  lowLatency: boolean
  connectionState: string
  iceConnectionState: string
}

export interface LogEntry {
  id: number
  time: string
  message: string
  level: 'info' | 'warn' | 'error'
}
