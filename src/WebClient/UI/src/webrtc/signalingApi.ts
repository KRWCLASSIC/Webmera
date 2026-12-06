export type OfferFetchResult =
  | { ok: true; offer: string; networkMismatch: boolean }
  | { ok: false; reason: 'expired' | 'http_error' | 'network'; status?: number }

export type AnswerPostResult =
  | { ok: true }
  | { ok: false; reason: 'expired' | 'already_used' | 'http_error' | 'network'; status?: number }

export async function fetchSessionOffer(sid: string): Promise<OfferFetchResult> {
  const url = `/api/session/${encodeURIComponent(sid)}/offer`
  let res: Response
  try {
    res = await fetch(url, { cache: 'no-store' })
  } catch {
    return { ok: false, reason: 'network' }
  }

  if (res.status === 404) {
    return { ok: false, reason: 'expired', status: 404 }
  }
  if (!res.ok) {
    return { ok: false, reason: 'http_error', status: res.status }
  }

  let data: { offer?: string; networkMismatch?: boolean } = {}
  try {
    data = (await res.json()) as { offer?: string; networkMismatch?: boolean }
  } catch {
    // Ignore parse failure when only validating session availability
  }

  return {
    ok: true,
    offer: typeof data.offer === 'string' ? data.offer : '',
    networkMismatch: Boolean(data.networkMismatch),
  }
}

export async function postSessionAnswer(sid: string, answerSdp: string): Promise<AnswerPostResult> {
  const url = `/api/session/${encodeURIComponent(sid)}/answer`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: answerSdp }),
    })
  } catch {
    return { ok: false, reason: 'network' }
  }

  if (res.status === 404) {
    return { ok: false, reason: 'expired', status: 404 }
  }
  if (res.status === 409) {
    return { ok: false, reason: 'already_used', status: 409 }
  }
  if (!res.ok) {
    return { ok: false, reason: 'http_error', status: res.status }
  }

  return { ok: true }
}
