import { useMemo } from 'react'
import QRCode from 'qrcode'

interface QrCodeProps {
  value: string
  size?: number
}

function isFinderCell(row: number, col: number, count: number): boolean {
  const topLeft = row < 7 && col < 7
  const topRight = row < 7 && col >= count - 7
  const bottomLeft = row >= count - 7 && col < 7
  return topLeft || topRight || bottomLeft
}

export function QrCode({ value, size = 216 }: QrCodeProps) {
  const qr = useMemo(() => {
    if (!value) return null
    const created = QRCode.create(value, { errorCorrectionLevel: 'M' })
    const count = created.modules.size
    const data = created.modules.data
    const dots: Array<{ x: number; y: number }> = []

    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (isFinderCell(r, c, count)) continue
        if (data[r * count + c]) {
          dots.push({ x: c, y: r })
        }
      }
    }

    return { count, dots }
  }, [value])

  if (!qr) return null

  const quiet = 2
  const viewSize = qr.count + quiet * 2
  const finders = [
    { x: 0, y: 0 },
    { x: qr.count - 7, y: 0 },
    { x: 0, y: qr.count - 7 },
  ]

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      className="qr-svg"
      role="img"
      aria-label="Pairing QR code"
    >
      <rect width={viewSize} height={viewSize} fill="#FFFFFF" />
      <g transform={`translate(${quiet}, ${quiet})`} fill="#111318">
        {finders.map(({ x, y }) => (
          <g key={`${x}-${y}`} transform={`translate(${x}, ${y})`}>
            <rect x="0.5" y="0.5" width="6" height="6" rx="1.6" fill="none" stroke="#111318" strokeWidth="1" />
            <rect x="2" y="2" width="3" height="3" rx="0.85" fill="#111318" />
          </g>
        ))}
        {qr.dots.map(({ x, y }) => (
          <rect key={`${x}-${y}`} x={x + 0.08} y={y + 0.08} width={0.84} height={0.84} rx={0.28} />
        ))}
      </g>
    </svg>
  )
}
