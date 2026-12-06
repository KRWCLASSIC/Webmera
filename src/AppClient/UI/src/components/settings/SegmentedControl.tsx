import type React from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  icon?: React.ReactNode
}

interface SegmentedControlProps<T extends string> {
  value: T
  options: [SegmentedOption<T>, SegmentedOption<T>]
  ariaLabel: string
  compact?: boolean
  onChange: (value: T) => void
}

export function SegmentedControl<T extends string>({
  value,
  options,
  ariaLabel,
  compact = false,
  onChange,
}: SegmentedControlProps<T>) {
  const activeIndex = value === options[1].value ? 1 : 0

  return (
    <div
      className={`segmented-control ${compact ? 'segmented-control--compact' : ''}`}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      <div
        className="segment-thumb"
        aria-hidden="true"
        style={{ left: activeIndex === 1 ? '50%' : '0%' }}
      />
      {options.map((opt) => {
        const isSelected = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            tabIndex={-1}
            role="radio"
            aria-checked={isSelected}
            className={`segment-btn ${compact ? 'segment-btn--sm' : ''} ${isSelected ? 'is-selected' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}
