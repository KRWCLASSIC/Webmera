import { useCallback, useEffect, useRef, useState } from 'react'
import {
  isWebViewHost,
  saveHostSettings,
  sendAppIconPng,
  sendFlipCamera,
  sendStatusCardPng,
  setServerUrl,
  syncCameraSettings,
  syncLanguage,
  syncTheme,
  syncWindowScale,
} from '../bridge/hostBridge'
import { renderAppIconPngBase64, renderStatusCardPngBase64 } from '../cards/statusCardRenderer'
import { applyM3ThemeToDocument, normalizeHexColor } from '../theme/m3Theme'
import type {
  AppSettings,
  LanguageCode,
  PhoneFacing,
  QualityPreset,
  RemoteSyncEvent,
  SessionSnapshot,
  VideoFitMode,
  VideoRotation,
} from '../types'

const VALID_LANGS: LanguageCode[] = ['en', 'pl', 'es', 'ja']
const VALID_QUALITY: QualityPreset[] = ['auto', '1080p60', '1080p30', '720p60', '720p30', '480p30']

export const DEFAULT_SERVER_URL = 'https://webmera.krwclassic.com'

const DEFAULT_SETTINGS: AppSettings = {
  serverUrl: DEFAULT_SERVER_URL,
  theme: 'dark',
  accentColor: '',
  language: 'en',
  langHintDismissed: false,
  onboardingCompleted: false,
  lastSeenVersion: '',
  windowControlsSide: 'right',
  windowButtonStyle: 'mac',
  windowGlyphStyle: 'windows',
  uiScale: 1,
  mirrored: false,
  rotation: 0,
  fitMode: 'contain',
  qualityPreset: 'auto',
  lowLatency: true,
  preferredFacing: 'environment',
}

function loadSettings(): AppSettings {
  try {
    const parsed = window.__WEBMERA_SETTINGS__
    if (!parsed || typeof parsed !== 'object') return DEFAULT_SETTINGS
    const uiScale =
      typeof parsed.uiScale === 'number' && parsed.uiScale >= 0.8 && parsed.uiScale <= 1.5
        ? parsed.uiScale
        : DEFAULT_SETTINGS.uiScale
    const rotation: VideoRotation =
      parsed.rotation === 90 || parsed.rotation === 180 || parsed.rotation === 270
        ? parsed.rotation
        : 0
    const language: LanguageCode =
      typeof parsed.language === 'string' && VALID_LANGS.includes(parsed.language as LanguageCode)
        ? (parsed.language as LanguageCode)
        : 'en'
    const qualityPreset: QualityPreset =
      typeof parsed.qualityPreset === 'string' &&
      VALID_QUALITY.includes(parsed.qualityPreset as QualityPreset)
        ? (parsed.qualityPreset as QualityPreset)
        : 'auto'

    return {
      serverUrl:
        typeof parsed.serverUrl === 'string' && parsed.serverUrl.trim().length > 0
          ? parsed.serverUrl.trim()
          : DEFAULT_SETTINGS.serverUrl,
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      accentColor: normalizeHexColor(parsed.accentColor),
      language,
      langHintDismissed: Boolean(parsed.langHintDismissed),
      onboardingCompleted: Boolean(parsed.onboardingCompleted),
      lastSeenVersion:
        typeof parsed.lastSeenVersion === 'string'
          ? parsed.lastSeenVersion.trim().replace(/^v/i, '')
          : '',
      windowControlsSide: parsed.windowControlsSide === 'left' ? 'left' : 'right',
      windowButtonStyle: parsed.windowButtonStyle === 'windows' ? 'windows' : 'mac',
      windowGlyphStyle: parsed.windowGlyphStyle === 'mac' ? 'mac' : 'windows',
      uiScale,
      mirrored: Boolean(parsed.mirrored),
      rotation,
      fitMode: parsed.fitMode === 'cover' ? 'cover' : 'contain',
      qualityPreset,
      lowLatency: parsed.lowLatency === undefined ? true : Boolean(parsed.lowLatency),
      preferredFacing: parsed.preferredFacing === 'user' ? 'user' : 'environment',
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(loadSettings)
  const didMountRef = useRef(false)
  // Gate initial camera settings sync until first host snapshot arrives
  // so reopening WebView2 from tray reconciles with C#'s live state instead of reverting phone changes.
  const [hostReconciled, setHostReconciled] = useState(() => !isWebViewHost())

  // Apply theme & Material You palette to document + native chrome surface & spinner accent
  useEffect(() => {
    const tokens = applyM3ThemeToDocument(settings.accentColor, settings.theme)
    syncTheme(settings.theme, tokens.surface, tokens.primary)
  }, [settings.theme, settings.accentColor])

  // Render live themed taskbar & tray icon PNG (debounced to avoid flooding Windows Explorer's WM_SETICON handler)
  useEffect(() => {
    if (!isWebViewHost()) return
    let cancelled = false

    const timer = window.setTimeout(async () => {
      try {
        const iconPng = await renderAppIconPngBase64(settings.theme, settings.accentColor, 128)
        if (cancelled) return
        sendAppIconPng(iconPng)
      } catch (err) {
        console.error('Themed app icon render failed:', err)
      }
    }, 450)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [settings.theme, settings.accentColor])

  // Sync language to C# disconnected card
  useEffect(() => {
    syncLanguage(settings.language)
  }, [settings.language])

  // Render real HTML/CSS Disconnected & Paused cards inside WebView2 and cache them in C#
  // Debounced slightly so dragging custom theme sliders stays 120fps without spamming canvas renders.
  useEffect(() => {
    if (!isWebViewHost()) return
    let cancelled = false

    const timer = window.setTimeout(async () => {
      try {
        const [disconnectedPng, pausedPng] = await Promise.all([
          renderStatusCardPngBase64(
            'disconnected',
            settings.theme,
            settings.language,
            settings.accentColor,
          ),
          renderStatusCardPngBase64(
            'paused',
            settings.theme,
            settings.language,
            settings.accentColor,
          ),
        ])
        if (cancelled) return
        sendStatusCardPng('disconnected', settings.theme, settings.language, disconnectedPng)
        sendStatusCardPng('paused', settings.theme, settings.language, pausedPng)
      } catch (err) {
        console.error('Status card HTML render failed:', err)
      }
    }, 180)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [settings.theme, settings.language, settings.accentColor])

  // Sync camera transform & quality settings to the single canonical C# engine
  useEffect(() => {
    if (!hostReconciled) return
    syncCameraSettings({
      preset: settings.qualityPreset,
      lowLatency: settings.lowLatency,
      mirrored: settings.mirrored,
      rotation: settings.rotation,
      fitMode: settings.fitMode,
    })
  }, [
    hostReconciled,
    settings.qualityPreset,
    settings.lowLatency,
    settings.mirrored,
    settings.rotation,
    settings.fitMode,
  ])

  // Inside WebView2, native CoreWebView2Controller.ZoomFactor handles crisp browser page zoom
  // without CSS zoom's sub-pixel border/toggle drift; keep CSS zoom only for standalone browser preview.
  useEffect(() => {
    if (isWebViewHost()) {
      document.documentElement.style.zoom = ''
      return
    }
    document.documentElement.style.zoom = String(settings.uiScale)
  }, [settings.uiScale])

  // Persist settings to host settings.json (debounced so live slider drags stay instant)
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true
      return
    }
    const timer = window.setTimeout(() => {
      saveHostSettings(settings)
    }, 140)
    return () => window.clearTimeout(timer)
  }, [settings])

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }))
  }, [])

  const reconcileFromHostSnapshot = useCallback((snap: SessionSnapshot) => {
    if (snap.hasSyncedSettings) {
      setSettings((prev) => {
        const nextQuality =
          snap.activeQualityPreset && VALID_QUALITY.includes(snap.activeQualityPreset)
            ? snap.activeQualityPreset
            : prev.qualityPreset
        const nextRot: VideoRotation =
          snap.activeRotation === 0 ||
          snap.activeRotation === 90 ||
          snap.activeRotation === 180 ||
          snap.activeRotation === 270
            ? snap.activeRotation
            : prev.rotation
        const nextFit: VideoFitMode =
          snap.activeFitMode === 'cover' || snap.activeFitMode === 'contain'
            ? snap.activeFitMode
            : prev.fitMode
        return {
          ...prev,
          qualityPreset: nextQuality,
          lowLatency:
            typeof snap.activeLowLatency === 'boolean' ? snap.activeLowLatency : prev.lowLatency,
          mirrored: typeof snap.activeMirrored === 'boolean' ? snap.activeMirrored : prev.mirrored,
          rotation: nextRot,
          fitMode: nextFit,
        }
      })
    }
    setHostReconciled(true)
  }, [])

  const applyRemoteSync = useCallback((ev: RemoteSyncEvent) => {
    setSettings((prev) => ({
      ...prev,
      qualityPreset: ev.qualityPreset ?? prev.qualityPreset,
      lowLatency: ev.lowLatency ?? prev.lowLatency,
      mirrored: ev.mirrored ?? prev.mirrored,
      rotation: ev.rotation ?? prev.rotation,
      fitMode: ev.fitMode ?? prev.fitMode,
    }))
  }, [])

  const stepRotation = useCallback((delta: 90 | -90) => {
    setSettings((prev) => ({
      ...prev,
      rotation: ((((prev.rotation + delta) % 360) + 360) % 360) as VideoRotation,
    }))
  }, [])

  const setTargetRotation = useCallback((target: VideoRotation) => {
    setSettings((prev) => (prev.rotation === target ? prev : { ...prev, rotation: target }))
  }, [])

  const commitScale = useCallback((nextScale: number) => {
    setSettings((prev) => ({ ...prev, uiScale: nextScale }))
    syncWindowScale(nextScale)
  }, [])

  const applyServer = useCallback((serverUrl: string) => {
    setSettings((prev) => ({ ...prev, serverUrl }))
    setServerUrl(serverUrl)
  }, [])

  const flipPhoneCamera = useCallback(
    (facing: PhoneFacing) => {
      updateSettings({ preferredFacing: facing })
      sendFlipCamera(facing)
    },
    [updateSettings],
  )

  return {
    settings,
    updateSettings,
    reconcileFromHostSnapshot,
    applyRemoteSync,
    stepRotation,
    setTargetRotation,
    commitScale,
    applyServer,
    flipPhoneCamera,
  }
}
