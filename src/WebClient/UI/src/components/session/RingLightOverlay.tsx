import type { CSSProperties } from 'react'
import type { RingLightConfig } from '../../types'

interface RingLightOverlayProps {
  visible: boolean
  config: RingLightConfig
}

function buildRingLightStyle(cfg: RingLightConfig): CSSProperties {
  const alpha = Math.max(0.25, Math.min(1, cfg.brightness / 100))
  const color = `rgba(255, 255, 255, ${alpha.toFixed(3)})`

  if (cfg.mode === 'full') {
    return { background: color }
  }

  if (cfg.mode === 'hard') {
    // Crisp ring border scaled cleanly by size (15..85 -> 5..36vmin)
    const thicknessVmin = Math.round(5 + ((cfg.size - 15) / 70) * 32)
    return {
      boxShadow: `inset 0 0 0 ${thicknessVmin}vmin ${color}`,
    }
  }

  // Smooth elliptical edge gradient vignette (zero harsh corners)
  const innerStop = Math.max(12, Math.round(78 - ((cfg.size - 15) / 70) * 60))
  const midStop = Math.min(96, innerStop + 28)
  return {
    background: `radial-gradient(ellipse at center, transparent ${innerStop}%, rgba(255, 255, 255, ${(alpha * 0.62).toFixed(3)}) ${midStop}%, ${color} 100%)`,
  }
}

export function RingLightOverlay({ visible, config }: RingLightOverlayProps) {
  if (!visible) return null

  return (
    <div
      className="ring-light-overlay"
      style={buildRingLightStyle(config)}
      aria-hidden="true"
    />
  )
}
