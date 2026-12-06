import { useCallback, useEffect, useState } from 'react'
import { applyAppearance, type Appearance, loadAppearance, saveAppearance } from './appearance'
import { HomeView } from './components/home/HomeView'
import { QrScannerView } from './components/home/QrScannerView'
import { SessionView } from './components/session/SessionView'
import { dismissLanguageHint, loadLanguage, saveLanguage, TRANSLATIONS } from './i18n'
import type { LanguageCode, PairedPc, SessionTarget } from './types'

type RouteState =
  | { kind: 'home' }
  | { kind: 'scanner'; returnTarget: SessionTarget | null }
  | { kind: 'session'; target: SessionTarget; key: string }

function getInitialRoute(): RouteState {
  const sid = new URLSearchParams(window.location.search).get('s')
  if (sid !== null) {
    return { kind: 'session', target: { kind: 'qr', sid, autoStart: false }, key: `qr:${sid}` }
  }
  return { kind: 'home' }
}

export function App() {
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  const [language, setLanguage] = useState<LanguageCode>(loadLanguage)
  const [route, setRoute] = useState<RouteState>(getInitialRoute)

  useEffect(() => {
    applyAppearance(appearance)
    saveAppearance(appearance)
  }, [appearance])

  useEffect(() => {
    document.documentElement.lang = language
    saveLanguage(language)
  }, [language])

  const handleChangeLanguage = useCallback((next: LanguageCode) => {
    dismissLanguageHint()
    setLanguage(next)
  }, [])

  const changeAppearance = useCallback((patch: Partial<Appearance>) => {
    setAppearance((prev) => ({ ...prev, ...patch }))
  }, [])

  const openScanner = useCallback(() => {
    setRoute((prev) => ({
      kind: 'scanner',
      returnTarget: prev.kind === 'session' ? prev.target : null,
    }))
  }, [])

  const goHome = useCallback(() => {
    window.history.replaceState(null, '', '/')
    setRoute({ kind: 'home' })
  }, [])

  const handleScannedSid = useCallback((sid: string) => {
    window.history.replaceState(null, '', `/?s=${encodeURIComponent(sid)}`)
    setRoute({ kind: 'session', target: { kind: 'qr', sid, autoStart: true }, key: `qr:${sid}` })
  }, [])

  const handleConnectPaired = useCallback((pc: PairedPc) => {
    window.history.replaceState(null, '', '/')
    setRoute({
      kind: 'session',
      target: { kind: 'paired', pc },
      key: `paired:${pc.pairId}:${Date.now()}`,
    })
  }, [])

  const t = TRANSLATIONS[language]

  if (route.kind === 'scanner') {
    return (
      <QrScannerView
        t={t}
        onValidSid={handleScannedSid}
        onClose={() => {
          if (route.returnTarget) {
            const ret = route.returnTarget
            setRoute({
              kind: 'session',
              target: ret.kind === 'qr' ? { ...ret, autoStart: false } : ret,
              key: ret.kind === 'qr' ? `qr:${ret.sid}` : `paired:${ret.pc.pairId}`,
            })
          } else {
            goHome()
          }
        }}
      />
    )
  }

  if (route.kind === 'session') {
    return (
      <SessionView
        key={route.key}
        target={route.target}
        appearance={appearance}
        language={language}
        t={t}
        onChangeAppearance={changeAppearance}
        onChangeLanguage={handleChangeLanguage}
        onOpenScanner={openScanner}
        onGoHome={goHome}
      />
    )
  }

  return (
    <HomeView
      appearance={appearance}
      language={language}
      t={t}
      onChangeAppearance={changeAppearance}
      onChangeLanguage={handleChangeLanguage}
      onOpenScanner={openScanner}
      onConnectPaired={handleConnectPaired}
    />
  )
}
