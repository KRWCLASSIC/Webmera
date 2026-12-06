import type React from 'react'
import { postRaw } from '../../bridge/hostBridge'

export function ResizeEdges({ disabled }: { disabled?: boolean }) {
  if (disabled) return null

  const startResize = (action: string) => (event: React.PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    postRaw(action)
  }

  return (
    <>
      <div className="win-resize win-resize-top" onPointerDown={startResize('resize_top')} />
      <div className="win-resize win-resize-bottom" onPointerDown={startResize('resize_bottom')} />
      <div className="win-resize win-resize-left" onPointerDown={startResize('resize_left')} />
      <div className="win-resize win-resize-right" onPointerDown={startResize('resize_right')} />
      <div className="win-resize win-resize-tl" onPointerDown={startResize('resize_topleft')} />
      <div className="win-resize win-resize-tr" onPointerDown={startResize('resize_topright')} />
      <div className="win-resize win-resize-bl" onPointerDown={startResize('resize_bottomleft')} />
      <div className="win-resize win-resize-br" onPointerDown={startResize('resize_bottomright')} />
    </>
  )
}
