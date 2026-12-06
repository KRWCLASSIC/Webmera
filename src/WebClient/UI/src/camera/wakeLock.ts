import { useCallback, useEffect, useRef, useState } from 'react'

export function useWakeLock(
  shouldReacquire?: () => boolean,
  onLog?: (message: string, level?: 'info' | 'warn') => void,
) {
  const supported =
    typeof navigator !== 'undefined' && typeof navigator.wakeLock?.request === 'function'
  const [wakeLockActive, setWakeLockActive] = useState(false)
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)
  const pendingRef = useRef(false)
  const genRef = useRef(0)
  const loggedUnsupportedRef = useRef(false)
  const shouldReacquireRef = useRef(shouldReacquire)
  shouldReacquireRef.current = shouldReacquire
  const onLogRef = useRef(onLog)
  onLogRef.current = onLog

  const releaseWakeLock = useCallback(() => {
    genRef.current += 1
    pendingRef.current = false
    const wl = wakeLockRef.current
    wakeLockRef.current = null
    setWakeLockActive(false)
    if (wl) {
      wl.release().catch(() => undefined)
    }
  }, [])

  const acquireWakeLock = useCallback(() => {
    if (!supported) {
      if (!loggedUnsupportedRef.current) {
        loggedUnsupportedRef.current = true
        onLogRef.current?.('screen wake lock is not supported by this browser', 'warn')
      }
      return
    }
    if (wakeLockRef.current || pendingRef.current) return

    const gen = genRef.current
    pendingRef.current = true
    navigator.wakeLock
      .request('screen')
      .then((sentinel) => {
        pendingRef.current = false
        // If disconnected/released while the request was in flight, release immediately so screen doesn't stay awake
        if (gen !== genRef.current) {
          sentinel.release().catch(() => undefined)
          return
        }
        wakeLockRef.current = sentinel
        setWakeLockActive(true)
        onLogRef.current?.('screen wake lock active')
        sentinel.addEventListener('release', () => {
          if (wakeLockRef.current === sentinel) {
            wakeLockRef.current = null
            setWakeLockActive(false)
          }
        })
      })
      .catch((err) => {
        pendingRef.current = false
        if (gen === genRef.current) {
          onLogRef.current?.(
            `screen wake lock unavailable: ${err instanceof Error ? err.message : String(err)}`,
            'warn',
          )
        }
      })
  }, [supported])

  useEffect(() => {
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        shouldReacquireRef.current?.() &&
        !wakeLockRef.current &&
        !pendingRef.current
      ) {
        acquireWakeLock()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      releaseWakeLock()
    }
  }, [acquireWakeLock, releaseWakeLock])

  return {
    wakeLockSupported: supported,
    wakeLockActive,
    acquireWakeLock,
    releaseWakeLock,
  }
}
