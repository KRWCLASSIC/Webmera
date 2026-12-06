import { closeWindow, minimizeWindow, toggleMaximizeWindow } from '../../bridge/hostBridge'
import type { Translations } from '../../i18n'
import type { WindowButtonStyle, WindowControlsSide, WindowGlyphStyle } from '../../types'

interface TrafficLightsProps {
  t: Translations
  side: WindowControlsSide
  buttonStyle: WindowButtonStyle
  glyphStyle: WindowGlyphStyle
  maximized: boolean
  windowFocused: boolean
}

export function TrafficLights({
  t,
  side,
  buttonStyle,
  glyphStyle,
  maximized,
  windowFocused,
}: TrafficLightsProps) {
  const closeBtn = (
    <button
      key="close"
      type="button"
      tabIndex={-1}
      className="traffic-hit"
      onClick={closeWindow}
      title={t.close}
      aria-label={t.close}
    >
      <span className="traffic-dot traffic-close">
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
          <path
            d="M2.6 2.6L7.4 7.4M7.4 2.6L2.6 7.4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </span>
    </button>
  )

  const minBtn = (
    <button
      key="min"
      type="button"
      tabIndex={-1}
      className="traffic-hit"
      onClick={minimizeWindow}
      title={t.minimize}
      aria-label={t.minimize}
    >
      <span className="traffic-dot traffic-min">
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
          <path d="M2.2 5H7.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </span>
    </button>
  )

  const maxBtn = (
    <button
      key="max"
      type="button"
      tabIndex={-1}
      className="traffic-hit"
      onClick={toggleMaximizeWindow}
      title={maximized ? t.restore : t.maximize}
      aria-label={maximized ? t.restore : t.maximize}
    >
      <span className="traffic-dot traffic-max">
        {glyphStyle === 'windows' ? (
          <svg viewBox="0 0 10 10" width="10" height="10" fill="none" aria-hidden="true">
            {maximized ? (
              <path
                d="M3.5 3.5V1.8H8.2V6.5H6.5M1.8 3.5H6.5V8.2H1.8V3.5Z"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinejoin="round"
              />
            ) : (
              <rect
                x="2.2"
                y="2.2"
                width="5.6"
                height="5.6"
                rx="0.9"
                stroke="currentColor"
                strokeWidth="1.35"
              />
            )}
          </svg>
        ) : (
          <svg viewBox="0 0 10 10" width="10" height="10" fill="currentColor" aria-hidden="true">
            {maximized ? (
              <>
                <path d="M5.4 4.6H8.4L5.4 1.6V4.6Z" />
                <path d="M4.6 5.4H1.6L4.6 8.4V5.4Z" />
              </>
            ) : (
              <>
                <path d="M7.9 2.1H4.5L7.9 5.5V2.1Z" />
                <path d="M2.1 7.9H5.5L2.1 4.5V7.9Z" />
              </>
            )}
          </svg>
        )}
      </span>
    </button>
  )

  const ordered = side === 'left' ? [closeBtn, minBtn, maxBtn] : [minBtn, maxBtn, closeBtn]

  return (
    <div
      className={`traffic-lights ${buttonStyle === 'windows' ? 'traffic-lights--winlike' : ''} ${windowFocused ? '' : 'is-unfocused'}`}
      data-no-drag="true"
    >
      {ordered}
    </div>
  )
}
