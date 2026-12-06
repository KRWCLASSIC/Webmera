import type { PairedPc, PairedPcStatus } from '../types'

const STORAGE_KEY = 'webmera.p.v1'
const MAX_SAVED_PCS = 12

export type PairKnockResult =
  | { ok: true; sid: string; offer: string; networkMismatch: boolean }
  | {
      ok: false
      reason: 'offline' | 'revoked' | 'busy' | 'timeout' | 'http_error' | 'network'
      status?: number
    }

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64Url(encoded: string): string {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

function isValidEntry(raw: unknown): raw is PairedPc {
  if (!raw || typeof raw !== 'object') return false
  const o = raw as Record<string, unknown>
  return (
    typeof o.hostId === 'string' &&
    o.hostId.length >= 16 &&
    typeof o.pairId === 'string' &&
    o.pairId.length >= 16 &&
    typeof o.pairSecret === 'string' &&
    o.pairSecret.length >= 16 &&
    typeof o.pcName === 'string' &&
    o.pcName.length > 0 &&
    typeof o.lastConnectedAt === 'number'
  )
}

function persistPairedPcs(list: PairedPc[]): void {
  try {
    if (list.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY)
      return
    }
    const payload = encodeBase64Url(JSON.stringify(list.slice(0, MAX_SAVED_PCS)))
    window.localStorage.setItem(STORAGE_KEY, payload)
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

export function loadPairedPcs(): PairedPc[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(decodeBase64Url(raw)) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isValidEntry)
      .sort((a, b) => b.lastConnectedAt - a.lastConnectedAt)
      .slice(0, MAX_SAVED_PCS)
  } catch {
    return []
  }
}

export function upsertPairedPc(next: PairedPc): PairedPc[] {
  const existing = loadPairedPcs()
  // Replace any prior entry for the same hostId or pairId to prevent duplicate cards
  const filtered = existing.filter(
    (item) => item.hostId !== next.hostId && item.pairId !== next.pairId,
  )
  const updated = [next, ...filtered]
    .sort((a, b) => b.lastConnectedAt - a.lastConnectedAt)
    .slice(0, MAX_SAVED_PCS)
  persistPairedPcs(updated)
  return updated
}

export function updatePairedPcMeta(
  pairId: string,
  patch: { pcName?: string; lastConnectedAt?: number },
): PairedPc | null {
  const list = loadPairedPcs()
  const idx = list.findIndex((item) => item.pairId === pairId)
  if (idx < 0) return null
  const updated: PairedPc = {
    ...list[idx],
    pcName: patch.pcName && patch.pcName.trim() ? patch.pcName.trim() : list[idx].pcName,
    lastConnectedAt: patch.lastConnectedAt ?? list[idx].lastConnectedAt,
  }
  list[idx] = updated
  list.sort((a, b) => b.lastConnectedAt - a.lastConnectedAt)
  persistPairedPcs(list)
  return updated
}

export function removePairedPc(pairId: string): PairedPc[] {
  const updated = loadPairedPcs().filter((item) => item.pairId !== pairId)
  persistPairedPcs(updated)
  return updated
}

export function findPairedPcByHostId(hostId: string): PairedPc | null {
  return loadPairedPcs().find((item) => item.hostId === hostId) ?? null
}

export function getMostRecentPairedPc(): PairedPc | null {
  return loadPairedPcs()[0] ?? null
}

interface NavigatorUADataHints {
  mobile?: boolean
  platform?: string
  brands?: Array<{ brand: string; version: string }>
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<{ model?: string; platform?: string; platformVersion?: string }>
}

function detectBrowserName(ua: string, brands?: Array<{ brand: string; version: string }>): string {
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet'
  if (/OPR|Opera|OPiOS/i.test(ua)) return 'Opera'
  if (/Vivaldi/i.test(ua)) return 'Vivaldi'
  if (/DuckDuckGo/i.test(ua)) return 'DuckDuckGo'
  if (/EdgA?|EdgiOS/i.test(ua)) return 'Edge'
  if (/FxiOS|Firefox/i.test(ua)) return 'Firefox'
  if (brands?.some((b) => /brave/i.test(b.brand))) return 'Brave'
  if (/CriOS/i.test(ua)) return 'Chrome'
  if (/Chrome/i.test(ua) && !/Edg/i.test(ua)) return 'Chrome'
  if (/Safari/i.test(ua)) return 'Safari'
  return 'Browser'
}

function extractAndroidUaModel(ua: string): string | null {
  const match = ua.match(/Android\s+[\d.]+;\s*([^;)]+?)(?:\s+Build\/|\))/i)
  if (!match) return null
  const candidate = match[1].trim()
  // Ignore Chromium's User-Agent Reduction frozen token ("K") and locale codes
  if (!candidate || candidate.length <= 2 || /^[a-z]{2}(?:-[a-z]{2})?$/i.test(candidate)) {
    return null
  }
  if (/^(?:mobile|tablet|wv|linux|u)$/i.test(candidate)) return null
  return candidate.replace(/\s+/g, ' ').slice(0, 30)
}

export function detectFriendlyDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Phone'
  const ua = navigator.userAgent || ''
  const platform = navigator.platform || ''
  const touchPoints = navigator.maxTouchPoints || 0
  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUADataHints }).userAgentData

  let device = 'Phone'
  if (/iPhone/i.test(ua)) device = 'iPhone'
  else if (/iPad/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1)) device = 'iPad'
  else if (/Android/i.test(ua)) {
    const model = extractAndroidUaModel(ua)
    if (model) {
      device = model
    } else if (/Pixel/i.test(ua)) {
      device = 'Pixel'
    } else if (/SM-[A-Z0-9]+|Samsung/i.test(ua)) {
      device = 'Galaxy'
    } else {
      const isTablet = !/Mobile/i.test(ua)
      device = isTablet ? 'Android Tablet' : 'Android'
    }
  } else if (/Macintosh/i.test(ua)) device = 'Mac'
  else if (/Windows/i.test(ua)) device = 'Windows'
  else if (/Linux/i.test(ua)) device = 'Linux'

  const browser = detectBrowserName(ua, uaData?.brands)
  return `${device} · ${browser}`
}

export async function detectFriendlyDeviceNameAsync(): Promise<string> {
  if (typeof navigator === 'undefined') return 'Phone'
  const ua = navigator.userAgent || ''
  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUADataHints }).userAgentData

  if (uaData?.getHighEntropyValues) {
    try {
      const hints = await uaData.getHighEntropyValues(['model', 'platform', 'platformVersion'])
      const model = typeof hints.model === 'string' ? hints.model.trim() : ''
      const browser = detectBrowserName(ua, uaData.brands)
      if (model && model.length > 1 && model !== 'K') {
        return `${model.replace(/\s+/g, ' ').slice(0, 32)} · ${browser}`
      }
      if (/Android/i.test(ua)) {
        const major = typeof hints.platformVersion === 'string'
          ? hints.platformVersion.split('.')[0]?.trim()
          : ''
        if (major && /^\d+$/.test(major) && Number(major) > 0) {
          const kind = uaData.mobile === false ? 'Android Tablet' : 'Android'
          return `${kind} ${major} · ${browser}`
        }
      }
    } catch {
      // High-entropy hints denied/unsupported — use standard UA detection below
    }
  }

  return detectFriendlyDeviceName()
}

async function sha256Hex(value: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

export async function fetchPairedStatuses(
  pcs: PairedPc[],
): Promise<Record<string, PairedPcStatus>> {
  const result: Record<string, PairedPcStatus> = {}
  if (pcs.length === 0) return result

  const items: Array<{ hostId: string; pairId: string; secretHash: string }> = []
  for (const pc of pcs) {
    const hash = await sha256Hex(pc.pairSecret)
    if (hash) {
      items.push({ hostId: pc.hostId, pairId: pc.pairId, secretHash: hash })
    }
  }
  if (items.length === 0) return result

  try {
    const res = await fetch('/api/pair/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ items }),
    })
    if (!res.ok) return result
    const data = (await res.json()) as { statuses?: Record<string, string> }
    if (!data.statuses) return result
    for (const pc of pcs) {
      const s = data.statuses[pc.pairId]
      if (s === 'online' || s === 'busy' || s === 'offline' || s === 'revoked') {
        result[pc.pairId] = s
      }
    }
  } catch {
    // Network unreachable — leave statuses unchanged/offline by caller
  }
  return result
}

export async function knockPairedPc(pc: PairedPc): Promise<PairKnockResult> {
  let res: Response
  try {
    res = await fetch(`/api/pair/${encodeURIComponent(pc.pairId)}/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pair-Secret': pc.pairSecret,
      },
      cache: 'no-store',
      body: JSON.stringify({ hostId: pc.hostId }),
    })
  } catch {
    return { ok: false, reason: 'network' }
  }

  if (res.status === 404) return { ok: false, reason: 'offline', status: 404 }
  if (res.status === 403) return { ok: false, reason: 'revoked', status: 403 }
  if (res.status === 409) return { ok: false, reason: 'busy', status: 409 }
  if (res.status === 504) return { ok: false, reason: 'timeout', status: 504 }
  if (!res.ok) return { ok: false, reason: 'http_error', status: res.status }

  try {
    const data = (await res.json()) as {
      sid?: string
      offer?: string
      networkMismatch?: boolean
    }
    return {
      ok: true,
      sid: typeof data.sid === 'string' ? data.sid : '',
      offer: typeof data.offer === 'string' ? data.offer : '',
      networkMismatch: Boolean(data.networkMismatch),
    }
  } catch {
    return { ok: false, reason: 'http_error', status: res.status }
  }
}
