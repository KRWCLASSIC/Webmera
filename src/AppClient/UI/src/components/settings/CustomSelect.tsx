import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckIcon, ChevronDownIcon, InfoIcon } from '../icons'

export interface CustomSelectOption<T extends string = string> {
  value: T
  label: string
  disabled?: boolean
  disabledReason?: string
}

interface CustomSelectProps<T extends string> {
  id?: string
  value: T
  options: Array<CustomSelectOption<T>>
  ariaLabel: string
  leadingIcon?: React.ReactNode
  onChange: (value: T) => void
}

export function CustomSelect<T extends string>({
  id,
  value,
  options,
  ariaLabel,
  leadingIcon,
  onChange,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false)
  const [toastText, setToastText] = useState<string | null>(null)
  const [coords, setCoords] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
    openUp: boolean
  } | null>(null)

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const selected = options.find((opt) => opt.value === value)

  const showToast = (message: string) => {
    setToastText(message)
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null
      setToastText(null)
    }, 3200)
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
      }
    }
  }, [])

  const computePosition = () => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const zoom = Number.parseFloat(document.documentElement.style.zoom || '1') || 1
    const viewW = window.innerWidth / zoom
    const viewH = window.innerHeight / zoom

    const left = rect.left / zoom
    const top = rect.top / zoom
    const bottom = rect.bottom / zoom
    const width = rect.width / zoom

    const estimatedHeight = Math.min(300, options.length * 40 + 14)
    const spaceBelow = viewH - bottom - 10
    const spaceAbove = top - 10
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow

    const maxHeight = Math.max(120, Math.min(320, openUp ? spaceAbove : spaceBelow))
    const finalTop = openUp
      ? Math.max(10, top - Math.min(estimatedHeight, maxHeight) - 6)
      : bottom + 6
    const finalLeft = Math.max(8, Math.min(left, viewW - width - 8))

    setCoords({ left: finalLeft, top: finalTop, width, maxHeight, openUp })
  }

  useLayoutEffect(() => {
    if (!open) return
    computePosition()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      setOpen(false)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
      }
    }

    const onResizeOrScroll = () => computePosition()

    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResizeOrScroll)
    window.addEventListener('scroll', onResizeOrScroll, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResizeOrScroll)
      window.removeEventListener('scroll', onResizeOrScroll, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <div className="custom-select">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        tabIndex={-1}
        className={`custom-select-trigger ${open ? 'is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="custom-select-leading">
          {leadingIcon && <span className="custom-select-icon">{leadingIcon}</span>}
          <span className="custom-select-value">{selected?.label ?? value}</span>
        </span>
        <ChevronDownIcon
          size={16}
          className={`custom-select-chevron ${open ? 'is-open' : ''}`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            data-settings-portal="true"
            role="listbox"
            aria-label={ariaLabel}
            className={`custom-select-menu ${coords.openUp ? 'is-up' : ''}`}
            style={{
              left: coords.left,
              top: coords.top,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }}
          >
            {options.map((opt) => {
              const isSelected = opt.value === value
              return (
                <div
                  key={opt.value}
                  className={`custom-select-row ${opt.disabled ? 'is-disabled' : ''} ${isSelected ? 'is-selected' : ''}`}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    className="custom-select-option"
                    onClick={() => {
                      onChange(opt.value)
                      setOpen(false)
                    }}
                  >
                    <span className="custom-select-option-label">{opt.label}</span>
                    {isSelected && !opt.disabled && (
                      <CheckIcon size={15} className="custom-select-check" />
                    )}
                  </button>

                  {opt.disabled && opt.disabledReason && (
                    <button
                      type="button"
                      tabIndex={-1}
                      className="custom-select-info-btn"
                      title={opt.disabledReason}
                      aria-label={opt.disabledReason}
                      onClick={(e) => {
                        e.stopPropagation()
                        showToast(opt.disabledReason ?? '')
                      }}
                    >
                      <InfoIcon size={15} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>,
          document.body,
        )}

      {toastText &&
        createPortal(
          <div className="pc-toast-wrap" data-settings-portal="true" role="status" aria-live="polite">
            <div className="pc-toast" onClick={() => setToastText(null)}>
              <InfoIcon size={15} />
              <span>{toastText}</span>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
