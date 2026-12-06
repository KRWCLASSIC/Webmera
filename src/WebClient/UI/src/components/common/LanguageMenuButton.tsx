import { useCallback, useEffect, useRef, useState } from 'react'
import {
  detectSuggestedLanguage,
  dismissLanguageHint,
  LANGUAGE_HINT_COPY,
  LANGUAGE_LABELS,
  LANGUAGES,
} from '../../i18n'
import type { LanguageCode } from '../../types'
import { CheckIcon, GlobeIcon } from './Icons'

interface LanguageMenuButtonProps {
  language: LanguageCode
  label: string
  onChangeLanguage: (lang: LanguageCode) => void
}

export function LanguageMenuButton({
  language,
  label,
  onChangeLanguage,
}: LanguageMenuButtonProps) {
  const [open, setOpen] = useState(false)
  const [suggestedLang, setSuggestedLang] = useState<LanguageCode | null>(() =>
    detectSuggestedLanguage(language),
  )
  const wrapRef = useRef<HTMLDivElement | null>(null)

  const hideHint = useCallback(() => {
    setSuggestedLang(null)
    dismissLanguageHint()
  }, [])

  useEffect(() => {
    if (language !== 'en' && suggestedLang !== null) {
      hideHint()
    }
  }, [language, suggestedLang, hideHint])

  useEffect(() => {
    if (!suggestedLang) return
    const onAnyPointerDown = () => hideHint()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideHint()
    }
    window.addEventListener('pointerdown', onAnyPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onAnyPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [suggestedLang, hideHint])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const showHint = !open && suggestedLang !== null

  return (
    <div className="lang-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`m3-icon-btn ${open ? 'is-active' : ''}`}
        onClick={() => {
          if (suggestedLang) hideHint()
          setOpen((prev) => !prev)
        }}
        title={label}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <GlobeIcon size={20} />
      </button>

      {showHint && (
        <div className="lang-hint-bubble" role="status" aria-live="polite" lang={suggestedLang}>
          {LANGUAGE_HINT_COPY[suggestedLang]}
        </div>
      )}

      {open && (
        <div className="lang-menu-popover" role="listbox" aria-label={label}>
          {LANGUAGES.map((code) => {
            const selected = code === language
            return (
              <button
                key={code}
                type="button"
                role="option"
                aria-selected={selected}
                className={`lang-menu-option ${selected ? 'is-selected' : ''}`}
                onClick={() => {
                  dismissLanguageHint()
                  onChangeLanguage(code)
                  setOpen(false)
                }}
              >
                <span>{LANGUAGE_LABELS[code]}</span>
                {selected && <CheckIcon size={16} className="lang-menu-check" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
