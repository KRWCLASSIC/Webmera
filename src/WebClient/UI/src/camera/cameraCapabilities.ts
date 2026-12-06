import type { CameraLensInfo, FacingMode, SessionErrorKind } from '../types'

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean
  zoom?: { min?: number; max?: number; step?: number }
}

export interface TorchConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean
  zoom?: number
}

export interface ZoomRange {
  min: number
  max: number
}

export interface SensorBounds {
  maxLongSide: number | null
  maxShortSide: number | null
  maxFps: number | null
}

export function classifyMediaError(err: unknown): { kind: SessionErrorKind; message: string } {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return { kind: 'permission_denied', message: 'Camera access was denied.' }
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return { kind: 'no_camera', message: 'No camera was found on this device.' }
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return { kind: 'unknown', message: 'Camera is already in use by another app.' }
    }
  }
  return {
    kind: 'unknown',
    message: err instanceof Error ? err.message : String(err),
  }
}

export function detectTorch(track: MediaStreamTrack): boolean {
  try {
    const caps = track.getCapabilities?.() as ExtendedTrackCapabilities | undefined
    return Boolean(caps?.torch)
  } catch {
    return false
  }
}

export function readZoomRange(track: MediaStreamTrack): ZoomRange | null {
  try {
    const caps = track.getCapabilities?.() as ExtendedTrackCapabilities | undefined
    const min = caps?.zoom?.min
    const max = caps?.zoom?.max
    if (typeof min === 'number' && typeof max === 'number' && min > 0 && max > min) {
      return { min, max }
    }
    return null
  } catch {
    return null
  }
}

export function readCurrentZoom(track: MediaStreamTrack): number | null {
  try {
    const settings = track.getSettings?.() as (MediaTrackSettings & { zoom?: number }) | undefined
    return typeof settings?.zoom === 'number' && settings.zoom > 0 ? settings.zoom : null
  } catch {
    return null
  }
}

export async function applyZoomConstraint(
  track: MediaStreamTrack,
  zoom: number,
): Promise<boolean> {
  try {
    await track.applyConstraints({ zoom } as TorchConstraintSet)
    const cur = readCurrentZoom(track)
    if (cur === null || Math.abs(cur - zoom) < 0.08) return true
  } catch {
    // Try legacy advanced constraint shape below
  }
  try {
    await track.applyConstraints({ advanced: [{ zoom } as TorchConstraintSet] })
    const cur = readCurrentZoom(track)
    return cur === null || Math.abs(cur - zoom) < 0.08
  } catch {
    return false
  }
}

const AUX_REAR_LABEL_RE =
  /\b(ultra\s*-?\s*wide|ultrawide|0\.[4-8]\s*[x×]?|macro|tele(?:photo)?|depth|tof|mono(?:chrome)?|bokeh|infrared|aux(?:iliary)?)\b/i

export function isAuxiliaryRearLabel(label: string): boolean {
  return AUX_REAR_LABEL_RE.test(label)
}

/** Lower score = more likely the standard 1x main rear camera. */
export function scoreRearLensPriority(label: string): number {
  const lower = label.toLowerCase().trim()
  if (!lower) return 10
  if (AUX_REAR_LABEL_RE.test(lower)) return 100
  // Android Camera2: camera2 0, facing back is the primary 1x rear sensor
  if (/\bcamera2?\s*0\b/.test(lower)) return 0
  // iOS / OEM explicit main rear camera ("Back Wide Camera" on iOS is 1x; "Ultra Wide" is already penalized above)
  if (/^(back|rear)\s+(camera|wide(\s+angle)?\s+camera)?$/i.test(lower)) return 1
  if (/\b(main|primary|standard)\b/.test(lower)) return 1
  // Other numbered Camera2 rear sensors (e.g. camera2 2, facing back = ultrawide/macro/tele)
  const camNum = lower.match(/\bcamera2?\s*(\d+)\b/)
  if (camNum) {
    const idx = Number.parseInt(camNum[1], 10)
    if (Number.isFinite(idx)) return 10 + idx
  }
  return 5
}

const OPTICAL_ZOOM_MARKER = '::zoom:'

export function makeZoomLensId(baseDeviceId: string, zoom: number): string {
  return `${baseDeviceId}${OPTICAL_ZOOM_MARKER}${zoom.toFixed(2)}`
}

export function parseLensId(lensId: string): { deviceId: string; zoom: number | null } {
  const idx = lensId.indexOf(OPTICAL_ZOOM_MARKER)
  if (idx <= 0) return { deviceId: lensId, zoom: null }
  const parsed = Number.parseFloat(lensId.slice(idx + OPTICAL_ZOOM_MARKER.length))
  return {
    deviceId: lensId.slice(0, idx),
    zoom: Number.isFinite(parsed) && parsed > 0 ? parsed : null,
  }
}

export function readSensorBounds(track: MediaStreamTrack): SensorBounds {
  try {
    const caps = track.getCapabilities?.()
    const wMax = typeof caps?.width?.max === 'number' ? Math.round(caps.width.max) : null
    const hMax = typeof caps?.height?.max === 'number' ? Math.round(caps.height.max) : null
    const maxFps = typeof caps?.frameRate?.max === 'number' ? Math.round(caps.frameRate.max) : null

    let maxLongSide: number | null = null
    let maxShortSide: number | null = null
    if (wMax !== null && hMax !== null) {
      maxLongSide = Math.max(wMax, hMax)
      maxShortSide = Math.min(wMax, hMax)
    }
    return { maxLongSide, maxShortSide, maxFps }
  } catch {
    return { maxLongSide: null, maxShortSide: null, maxFps: null }
  }
}

export function buildFrameRateConstraint(
  targetFps: number,
  knownMaxFps: number | null,
): ConstrainDoubleRange {
  if (knownMaxFps !== null && knownMaxFps > 0) {
    const clamped = Math.min(targetFps, knownMaxFps)
    // Never pass a hard `min` into getUserMedia: multi-mode sensors (e.g. 60fps at 720p only, or low-light drop)
    // reject with OverconstrainedError. Strict min floor is attempted safely later via try/catch applyConstraints().
    return { ideal: clamped, max: clamped }
  }
  return { ideal: targetFps }
}

export function inferFacingFromLabel(label: string): FacingMode | null {
  const lower = label.toLowerCase()
  if (/\b(front|user|selfie|facetime|truedepth)\b/.test(lower)) return 'user'
  if (/\b(back|rear|environment|world|triple|dual)\b/.test(lower)) return 'environment'
  return null
}

export async function enumerateCameraLenses(
  activeTrack?: MediaStreamTrack | null,
  backWideZoomMin?: number | null,
): Promise<CameraLensInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const activeSettings = activeTrack?.getSettings?.()
    const activeId = activeSettings?.deviceId || null
    const activeFacing: FacingMode | null =
      activeSettings?.facingMode === 'user' || activeSettings?.facingMode === 'environment'
        ? activeSettings.facingMode
        : null

    const rawLenses: CameraLensInfo[] = []
    const seen = new Set<string>()
    for (const d of devices) {
      if (d.kind !== 'videoinput' || !d.deviceId || seen.has(d.deviceId)) continue
      seen.add(d.deviceId)
      const label = (d.label || '').trim()
      const facing =
        d.deviceId === activeId && activeFacing ? activeFacing : inferFacingFromLabel(label)
      rawLenses.push({ id: d.deviceId, label, facing })
    }

    // Order cleanly: primary 1x rear lens first, auxiliary rear lenses next, front lenses, then external/unknown
    const rank = (f: FacingMode | null) => (f === 'environment' ? 0 : f === 'user' ? 1 : 2)
    rawLenses.sort((a, b) => {
      const rDiff = rank(a.facing) - rank(b.facing)
      if (rDiff !== 0) return rDiff
      if (a.facing === 'environment' && b.facing === 'environment') {
        return scoreRearLensPriority(a.label) - scoreRearLensPriority(b.label)
      }
      return 0
    })

    // Many Android phones (Camera2 logical multi-camera HAL) expose 0.5x/0.6x ultrawide via
    // track.getCapabilities().zoom.min < 1 instead of a separate videoinput device.
    const backLenses = rawLenses.filter((l) => l.facing === 'environment')
    if (
      backLenses.length === 1 &&
      typeof backWideZoomMin === 'number' &&
      backWideZoomMin > 0.1 &&
      backWideZoomMin < 0.95
    ) {
      const zoomLabel = Number(backWideZoomMin.toFixed(1))
      rawLenses.splice(1, 0, {
        id: makeZoomLensId(backLenses[0].id, backWideZoomMin),
        label: `Wide (${zoomLabel}×)`,
        facing: 'environment',
      })
    }

    return rawLenses
  } catch {
    return []
  }
}

export interface LensLabelCopy {
  backLens: string
  frontLens: string
  cameraLens: string
}

const GENERIC_ANDROID_RE = /^(camera2?\s*\d+\s*,?\s*(facing\s+(back|front|rear|external))?)$/i
const GENERIC_SIMPLE_RE = /^(back|rear|front)\s*(facing\s*)?(camera|lens)?\s*\d*$/i

function cleanOpticalLabel(raw: string): string | null {
  const trimmed = raw
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!trimmed) return null
  if (GENERIC_ANDROID_RE.test(trimmed) || GENERIC_SIMPLE_RE.test(trimmed)) return null

  // Clean trailing redundant "Camera" on descriptive iOS/OEM names like "Back Ultra Wide Camera"
  const withoutTrailingCamera = trimmed.replace(/\s+camera$/i, '').trim()
  return withoutTrailingCamera || trimmed
}

export function formatCameraLensLabels(
  lenses: CameraLensInfo[],
  copy: LensLabelCopy,
): Array<{ id: string; label: string; facing: FacingMode | null }> {
  const groupTotals: Record<string, number> = { environment: 0, user: 0, other: 0 }
  for (const lens of lenses) {
    const key = lens.facing ?? 'other'
    groupTotals[key] = (groupTotals[key] ?? 0) + 1
  }

  const groupIndex: Record<string, number> = { environment: 0, user: 0, other: 0 }
  const preliminary = lenses.map((lens) => {
    const key = lens.facing ?? 'other'
    groupIndex[key] = (groupIndex[key] ?? 0) + 1
    const idx = groupIndex[key]
    const total = groupTotals[key]

    const descriptive = cleanOpticalLabel(lens.label)
    if (descriptive) {
      return { id: lens.id, label: descriptive, facing: lens.facing }
    }

    const base =
      lens.facing === 'environment'
        ? copy.backLens
        : lens.facing === 'user'
          ? copy.frontLens
          : copy.cameraLens
    return {
      id: lens.id,
      label: total > 1 ? `${base} ${idx}` : base,
      facing: lens.facing,
    }
  })

  // Disambiguate any duplicate descriptive labels (e.g. two identical USB cameras)
  const counts = new Map<string, number>()
  for (const item of preliminary) {
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  return preliminary.map((item) => {
    if ((counts.get(item.label) ?? 0) <= 1) return item
    const next = (seen.get(item.label) ?? 0) + 1
    seen.set(item.label, next)
    return { ...item, label: `${item.label} ${next}` }
  })
}

export interface FormattedCameraLens {
  id: string
  label: string
  facing: FacingMode | null
}

export interface PartitionedLenses {
  all: FormattedCameraLens[]
  primaryBack: FormattedCameraLens | null
  primaryFront: FormattedCameraLens | null
  extras: FormattedCameraLens[]
}

export function partitionCameraLenses(
  lenses: CameraLensInfo[],
  copy: LensLabelCopy,
): PartitionedLenses {
  const all = formatCameraLensLabels(lenses, copy)
  const primaryBack = all.find((l) => l.facing === 'environment') ?? null
  const primaryFront = all.find((l) => l.facing === 'user') ?? null
  const extras = all.filter((l) => l.id !== primaryBack?.id && l.id !== primaryFront?.id)
  return { all, primaryBack, primaryFront, extras }
}
