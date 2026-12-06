import type { CameraCapabilitiesInfo, QualityPreset, RingLightConfig } from '../types'

export const VALID_PRESETS: QualityPreset[] = [
  'auto',
  '1080p60',
  '1080p30',
  '720p60',
  '720p30',
  '480p30',
]

export const DEFAULT_RING_LIGHT: RingLightConfig = {
  enabled: false,
  mode: 'gradient',
  size: 45,
  brightness: 95,
}

export interface QualityProfile {
  width: number
  height: number
  fps: number
  maxBitrate: number
}

export const QUALITY_PROFILES: Record<QualityPreset, QualityProfile> = {
  auto: { width: 1920, height: 1080, fps: 60, maxBitrate: 18_000_000 },
  '1080p60': { width: 1920, height: 1080, fps: 60, maxBitrate: 18_000_000 },
  '1080p30': { width: 1920, height: 1080, fps: 30, maxBitrate: 6_500_000 },
  '720p60': { width: 1280, height: 720, fps: 60, maxBitrate: 6_000_000 },
  '720p30': { width: 1280, height: 720, fps: 30, maxBitrate: 3_500_000 },
  '480p30': { width: 854, height: 480, fps: 30, maxBitrate: 1_800_000 },
}

export function getPresetLockReason(
  preset: QualityPreset,
  caps: CameraCapabilitiesInfo | null,
): string | null {
  if (preset === 'auto' || !caps) return null
  const profile = QUALITY_PROFILES[preset]
  const reasons: string[] = []

  if (caps.maxShortSide !== null && caps.maxShortSide > 0 && profile.height > caps.maxShortSide + 16) {
    reasons.push(`sensor max resolution is ${caps.maxShortSide}p`)
  }
  if (caps.maxFps !== null && caps.maxFps > 0 && profile.fps > caps.maxFps + 1) {
    reasons.push(`sensor / browser caps this lens at ${caps.maxFps} fps`)
  }

  if (reasons.length === 0) return null
  return `Unavailable on this lens: ${reasons.join(' and ')}.`
}
