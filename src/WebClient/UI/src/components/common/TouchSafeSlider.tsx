import { useRef } from 'react'

interface TouchSafeSliderProps {
  value: number
  min: number
  max: number
  step?: number
  ariaLabel: string
  onChange: (value: number) => void
}

/**
 * Mobile-safe horizontal slider that yields vertical swipes to parent scroll containers
 * so scrolling a bottom sheet never accidentally moves the slider.
 */
export function TouchSafeSlider({
  value,
  min,
  max,
  step = 1,
  ariaLabel,
  onChange,
}: TouchSafeSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const gestureRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    mode: 'pending' | 'drag' | 'scroll'
  } | null>(null)

  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))

  const valueFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return value
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const raw = min + ratio * (max - min)
    const snapped = Math.round((raw - min) / step) * step + min
    return Math.max(min, Math.min(max, snapped))
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      mode: e.pointerType === 'mouse' ? 'drag' : 'pending',
    }
    if (e.pointerType === 'mouse') {
      e.currentTarget.setPointerCapture(e.pointerId)
      const next = valueFromClientX(e.clientX)
      if (next !== value) onChange(next)
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== e.pointerId || g.mode === 'scroll') return

    if (g.mode === 'pending') {
      const dx = Math.abs(e.clientX - g.startX)
      const dy = Math.abs(e.clientY - g.startY)
      if (dy > 8 && dy >= dx) {
        g.mode = 'scroll'
        return
      }
      if (dx > 6 && dx > dy) {
        g.mode = 'drag'
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // Ignore if capture is unavailable
        }
      } else {
        return
      }
    }

    const next = valueFromClientX(e.clientX)
    if (next !== value) onChange(next)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== e.pointerId) return
    if (g.mode === 'pending') {
      const dx = Math.abs(e.clientX - g.startX)
      const dy = Math.abs(e.clientY - g.startY)
      if (dx <= 6 && dy <= 6) {
        const next = valueFromClientX(e.clientX)
        if (next !== value) onChange(next)
      }
    }
    gestureRef.current = null
  }

  const handlePointerCancel = () => {
    gestureRef.current = null
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      onChange(Math.min(max, value + step))
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      onChange(Math.max(min, value - step))
    }
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className="touch-slider"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onKeyDown={handleKeyDown}
    >
      <div className="touch-slider-track">
        <div className="touch-slider-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="touch-slider-thumb" style={{ left: `${pct}%` }} />
    </div>
  )
}
