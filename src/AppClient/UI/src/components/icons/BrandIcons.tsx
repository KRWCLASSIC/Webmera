import type { SVGProps } from 'react'

export type IconProps = SVGProps<SVGSVGElement> & { size?: number }

export function BaseIcon({ size = 20, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export function BrandCameraIcon({ size = 26, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" {...rest}>
      <rect width="40" height="40" rx="6" fill="var(--logo-bg, var(--md-sys-color-primary, #a8c7fa))" />
      <path
        fill="var(--logo-fg, var(--md-sys-color-on-primary, #062e6f))"
        d="M20 2c.33 0 .66.01.99.03V37.97c-.33.02-.66.03-.99.03-9.94 0-18-8.06-18-18S10.06 2 20 2Zm-7.8 28c1.64 3.26 4.05 5.48 6.8 5.92V30h-6.8Zm-4.68 0c1.4 1.74 3.14 3.17 5.12 4.2-1.01-1.18-1.9-2.59-2.62-4.2h-2.5ZM4.05 21c.15 2.47.87 4.86 2.11 7h3.1c-.7-2.13-1.13-4.49-1.23-7H4.05Zm5.98 0c.1 2.54.56 4.92 1.32 7H19v-7h-8.97ZM6.16 12c-1.24 2.14-1.96 4.53-2.11 7h3.98c.1-2.5.53-4.87 1.23-7h-3.1Zm5.19 0c-.76 2.08-1.22 4.46-1.32 7H19v-7h-7.65Zm1.29-6.2c-1.98 1.03-3.72 2.46-5.12 4.2h2.5c.72-1.6 1.61-3.02 2.62-4.2ZM19 4.08c-2.75.44-5.16 2.66-6.8 5.92H19V4.08Z"
      />
      <path
        fill="var(--logo-fg, var(--md-sys-color-on-primary, #062e6f))"
        d="M20 11h.99a1 1 0 0 0 1 1h13.57S38 12 38 14.46v11.08S38 28 35.56 28H21.99a1 1 0 0 0-1 1H20V11Zm1.5.29s0-.61.56-.61h3.33s.55 0 .55.61v1.21H21.5v-1.21Z"
      />
      <ellipse cx="28.83" cy="20" rx="6.11" ry="6.15" fill="var(--logo-bg, var(--md-sys-color-primary, #a8c7fa))" />
      <ellipse cx="28.83" cy="20" rx="4.89" ry="4.92" fill="var(--logo-fg, var(--md-sys-color-on-primary, #062e6f))" />
      <ellipse cx="28.83" cy="20" rx="3.06" ry="3.08" fill="var(--logo-bg, var(--md-sys-color-primary, #a8c7fa))" />
      <circle cx="35.86" cy="14.15" r="0.92" fill="var(--logo-bg, var(--md-sys-color-primary, #a8c7fa))" />
      <path
        fill="var(--logo-bg, var(--md-sys-color-primary, #a8c7fa))"
        d="M18.5 13.23h3.92a.92.92 0 1 1 0 1.85H18.5v-1.85Z"
      />
    </svg>
  )
}
