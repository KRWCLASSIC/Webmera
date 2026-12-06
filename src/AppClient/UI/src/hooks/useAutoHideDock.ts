import { useCallback, useEffect, useRef, useState } from 'react'

export function useAutoHideDock(isLive: boolean, delayMs = 2600) {
  const [dockVisible, setDockVisible] = useState(true)
  const hideDockTimerRef = useRef<number | null>(null)

  const cancelDockHide = useCallback(() => {
    if (hideDockTimerRef.current !== null) {
      window.clearTimeout(hideDockTimerRef.current)
      hideDockTimerRef.current = null
    }
    setDockVisible(true)
  }, [])

  const scheduleDockHide = useCallback(() => {
    if (hideDockTimerRef.current !== null) {
      window.clearTimeout(hideDockTimerRef.current)
    }
    setDockVisible(true)
    hideDockTimerRef.current = window.setTimeout(() => {
      setDockVisible(false)
    }, delayMs)
  }, [delayMs])

  useEffect(() => {
    if (!isLive) {
      cancelDockHide()
      return
    }
    scheduleDockHide()
    return () => {
      if (hideDockTimerRef.current !== null) {
        window.clearTimeout(hideDockTimerRef.current)
      }
    }
  }, [isLive, cancelDockHide, scheduleDockHide])

  return {
    dockVisible,
    scheduleDockHide,
    cancelDockHide,
  }
}
