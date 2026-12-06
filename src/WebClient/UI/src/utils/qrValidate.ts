const SID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

export type QrValidationResult =
  | { ok: true; sid: string }
  | { ok: false; reason: 'different_server'; host: string; url: string }
  | { ok: false; reason: 'not_webmera' }

export function isValidSid(sid: string | null | undefined): sid is string {
  return typeof sid === 'string' && SID_PATTERN.test(sid)
}

export function validateWebmeraQr(rawText: string): QrValidationResult {
  const trimmed = rawText.trim()
  if (!trimmed) return { ok: false, reason: 'not_webmera' }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'not_webmera' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'not_webmera' }
  }

  const sid = parsed.searchParams.get('s')
  if (!isValidSid(sid)) {
    return { ok: false, reason: 'not_webmera' }
  }

  if (parsed.origin !== window.location.origin) {
    return {
      ok: false,
      reason: 'different_server',
      host: parsed.host,
      url: parsed.href,
    }
  }

  return { ok: true, sid }
}
