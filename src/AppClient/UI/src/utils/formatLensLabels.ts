import type { CameraLensInfo, PhoneFacing } from '../types'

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

  const withoutTrailingCamera = trimmed.replace(/\s+camera$/i, '').trim()
  return withoutTrailingCamera || trimmed
}

export function formatCameraLensLabels(
  lenses: CameraLensInfo[],
  copy: LensLabelCopy,
): Array<{ id: string; label: string; facing: PhoneFacing | null }> {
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
  facing: PhoneFacing | null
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
