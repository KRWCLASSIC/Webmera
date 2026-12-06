export function MinimizeWinIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="1" y="5.5" width="10" height="1.2" rx="0.6" fill="currentColor" />
    </svg>
  )
}

export function MaximizeWinIcon({ maximized }: { maximized: boolean }) {
  if (maximized) {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path
          d="M3.2 3.2V1.5H10.5V8.8H8.8M1.5 3.2H8.8V10.5H1.5V3.2Z"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function CloseWinIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M1.8 1.8L10.2 10.2M10.2 1.8L1.8 10.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  )
}
