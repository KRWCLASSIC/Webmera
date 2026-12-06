import type { LanguageCode, QualityPreset } from '../types'
import { en } from './en'
import { es } from './es'
import { ja } from './ja'
import { pl } from './pl'
import type { WebTranslations } from './types'

export type { WebTranslations }

export const LANGUAGES: LanguageCode[] = ['en', 'pl', 'es', 'ja']

export const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  en: 'English',
  pl: 'Polski',
  es: 'Español',
  ja: '日本語',
}

export const TRANSLATIONS: Record<LanguageCode, WebTranslations> = {
  en,
  pl,
  es,
  ja,
}

export const QUALITY_LABELS: Record<QualityPreset, (t: WebTranslations) => string> = {
  auto: (t) => t.qualityAuto,
  '1080p60': () => '1080p · 60 fps',
  '1080p30': () => '1080p · 30 fps',
  '720p60': () => '720p · 60 fps',
  '720p30': () => '720p · 30 fps',
  '480p30': () => '480p · 30 fps',
}

const LANG_STORAGE_KEY = 'webmera.web.lang.v1'
const LANG_HINT_DISMISSED_KEY = 'webmera.web.langHintDismissed.v1'

export const LANGUAGE_HINT_COPY: Record<LanguageCode, string> = {
  en: 'Prefer English? Switch here',
  pl: 'Wolisz po polsku? Zmień język tutaj',
  es: '¿Prefieres español? Cámbialo aquí',
  ja: '日本語にしますか？ここから変更',
}

export function detectSuggestedLanguage(current: LanguageCode): LanguageCode | null {
  if (current !== 'en') return null
  if (typeof navigator === 'undefined') return null
  try {
    if (window.localStorage.getItem(LANG_HINT_DISMISSED_KEY) === '1') return null
  } catch {
    // Ignore storage restrictions
  }
  const candidates =
    navigator.languages && navigator.languages.length > 0
      ? navigator.languages
      : navigator.language
        ? [navigator.language]
        : []
  for (const raw of candidates) {
    const code = raw.toLowerCase().split('-')[0]
    if (code === 'en') return null
    if (code === 'pl' || code === 'es' || code === 'ja') return code
  }
  return null
}

export function dismissLanguageHint(): void {
  try {
    window.localStorage.setItem(LANG_HINT_DISMISSED_KEY, '1')
  } catch {
    // Ignore storage restrictions
  }
}

export function loadLanguage(): LanguageCode {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY)
    if (saved === 'en' || saved === 'pl' || saved === 'es' || saved === 'ja') {
      return saved
    }
  } catch {
    // Ignore storage restrictions
  }
  return 'en'
}

export function saveLanguage(lang: LanguageCode): void {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang)
  } catch {
    // Ignore storage restrictions
  }
}
