export type ThemeMode = 'dark' | 'light'
export type WindowControlsSide = 'left' | 'right'
export type WindowButtonStyle = 'mac' | 'windows'
export type WindowGlyphStyle = 'mac' | 'windows'
export type VideoFitMode = 'contain' | 'cover'
export type VideoRotation = 0 | 90 | 180 | 270
export type LanguageCode = 'en' | 'pl' | 'es' | 'ja'
export type QualityPreset = 'auto' | '1080p60' | '1080p30' | '720p60' | '720p30' | '480p30'
export type PhoneFacing = 'environment' | 'user'
export type RingLightMode = 'gradient' | 'hard' | 'full'

export interface RingLightConfig {
  enabled: boolean
  mode: RingLightMode
  size: number // 15..85 (% of half-screen coverage)
  brightness: number // 25..100 (% opacity/intensity)
}

export interface AppSettings {
  serverUrl: string
  theme: ThemeMode
  accentColor: string
  language: LanguageCode
  langHintDismissed: boolean
  onboardingCompleted: boolean
  lastSeenVersion: string
  windowControlsSide: WindowControlsSide
  windowButtonStyle: WindowButtonStyle
  windowGlyphStyle: WindowGlyphStyle
  uiScale: number
  mirrored: boolean
  rotation: VideoRotation
  fitMode: VideoFitMode
  qualityPreset: QualityPreset
  lowLatency: boolean
  preferredFacing: PhoneFacing
}
