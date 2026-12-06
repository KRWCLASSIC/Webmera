import type { LanguageCode, QualityPreset } from '../types'
import { en } from './en'
import { es } from './es'
import { ja } from './ja'
import { pl } from './pl'
import type { Translations } from './types'

export type { Translations }

export const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  en: 'English',
  pl: 'Polski',
  es: 'Español',
  ja: '日本語',
}

export const QUALITY_LABELS: Record<QualityPreset, (t: Translations) => string> = {
  auto: (t) => t.qualityAuto,
  '1080p60': () => '1080p · 60 fps',
  '1080p30': () => '1080p · 30 fps',
  '720p60': () => '720p · 60 fps',
  '720p30': () => '720p · 30 fps',
  '480p30': () => '480p · 30 fps',
}

export const TRANSLATIONS: Record<LanguageCode, Translations> = {
  en,
  pl,
  es,
  ja,
}

export const LANGUAGE_HINT_COPY: Record<LanguageCode, string> = {
  en: 'Prefer English? Switch here',
  pl: 'Wolisz po polsku? Zmień język tutaj',
  es: '¿Prefieres español? Cámbialo aquí',
  ja: '日本語にしますか？ここから変更',
}

export function detectSuggestedLanguage(
  current: LanguageCode,
  dismissed: boolean,
): LanguageCode | null {
  if (current !== 'en' || dismissed) return null
  if (typeof navigator === 'undefined') return null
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
