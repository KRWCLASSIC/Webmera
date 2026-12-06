export type FacingMode = 'environment' | 'user'
export type QualityPreset = 'auto' | '1080p60' | '1080p30' | '720p60' | '720p30' | '480p30'
export type RingLightMode = 'gradient' | 'hard' | 'full'
export type VideoRotation = 0 | 90 | 180 | 270
export type VideoFitMode = 'contain' | 'cover'

export interface RingLightConfig {
  enabled: boolean
  mode: RingLightMode
  size: number // 15..85 (%)
  brightness: number // 25..100 (%)
}

export interface CameraLensInfo {
  id: string
  label: string
  facing: FacingMode | null
}

export interface CameraCapabilitiesInfo {
  maxLongSide: number | null
  maxShortSide: number | null
  maxFps: number | null
  facing: FacingMode
  activeDeviceId: string | null
  lenses: CameraLensInfo[]
  torchSupported: boolean
  torchOn: boolean
  ringLight: RingLightConfig
}
