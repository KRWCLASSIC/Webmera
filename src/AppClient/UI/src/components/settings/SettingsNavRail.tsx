import type React from 'react'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'

export interface SettingsNavOption<T extends string> {
  value: T
  label: string
  sublabel: string
  icon: React.ReactNode
  badge?: boolean
}

interface SettingsNavRailProps<T extends string> {
  options: Array<SettingsNavOption<T>>
  value: T
  ariaLabel: string
  onChange: (value: T) => void
}

export function SettingsNavRail<T extends string>({
  options,
  value,
  ariaLabel,
  onChange,
}: SettingsNavRailProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [animate, setAnimate] = useState(false)
  const [indicator, setIndicator] = useState<{
    x: number
    y: number
    w: number
    h: number
    ready: boolean
  }>({ x: 0, y: 0, w: 0, h: 0, ready: false })

  const updateIndicator = useCallback(() => {
    const activeBtn = btnRefs.current[value]
    if (!activeBtn) return
    setIndicator({
      x: activeBtn.offsetLeft,
      y: activeBtn.offsetTop,
      w: activeBtn.offsetWidth,
      h: activeBtn.offsetHeight,
      ready: true,
    })
  }, [value])

  useLayoutEffect(() => {
    updateIndicator()
    const container = containerRef.current
    const activeBtn = btnRefs.current[value]
    if (!container || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(updateIndicator)
    ro.observe(container)
    if (activeBtn) ro.observe(activeBtn)
    return () => ro.disconnect()
  }, [value, options, updateIndicator])

  const selectTab = (next: T) => {
    if (next === value) return
    setAnimate(true)
    onChange(next)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = options.findIndex((o) => o.value === value)
    if (idx < 0) return
    let nextIdx = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIdx = (idx + 1) % options.length
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + options.length) % options.length
    } else if (event.key === 'Home') {
      nextIdx = 0
    } else if (event.key === 'End') {
      nextIdx = options.length - 1
    }
    if (nextIdx >= 0) {
      event.preventDefault()
      const next = options[nextIdx].value
      selectTab(next)
      btnRefs.current[next]?.focus()
    }
  }

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      className="settings-nav-rail"
      onKeyDown={handleKeyDown}
    >
      <span
        aria-hidden="true"
        className={`settings-nav-indicator${indicator.ready ? ' is-ready' : ''}${
          animate ? ' can-animate' : ''
        }`}
        style={{
          transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)`,
          width: `${indicator.w}px`,
          height: `${indicator.h}px`,
        }}
      />

      {options.map((opt) => {
        const isActive = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el
            }}
            type="button"
            role="tab"
            id={`settings-tab-${opt.value}`}
            aria-selected={isActive}
            aria-controls={`settings-panel-${opt.value}`}
            tabIndex={isActive ? 0 : -1}
            className={`settings-nav-btn${isActive ? ' is-active' : ''}`}
            onClick={() => selectTab(opt.value)}
          >
            <span className="settings-nav-icon" aria-hidden="true">
              {opt.icon}
            </span>
            <span className="settings-nav-text">
              <strong>{opt.label}</strong>
              <small>{opt.sublabel}</small>
            </span>
            {opt.badge && <span className="update-dot settings-nav-dot" aria-hidden="true" />}
          </button>
        )
      })}
    </div>
  )
}
