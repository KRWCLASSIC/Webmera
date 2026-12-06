export const ICE_GATHER_TIMEOUT_MS = 10_000

export function waitForIceComplete(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve, reject) => {
    if (pc.iceGatheringState === 'complete') {
      resolve()
      return
    }
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer)
        pc.removeEventListener('icegatheringstatechange', onChange)
        resolve()
      }
    }
    const timer = setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', onChange)
      reject(new Error(`ICE gathering timed out after ${ICE_GATHER_TIMEOUT_MS / 1000}s`))
    }, ICE_GATHER_TIMEOUT_MS)
    pc.addEventListener('icegatheringstatechange', onChange)
  })
}

export function extractPrivateIpv4Subnets(sdp: string): string[] {
  const subnets = new Set<string>()
  const re =
    /^a=candidate:\S+\s+\d+\s+\S+\s+\d+\s+(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\s+\d+\s+typ\s+host/gm
  let match: RegExpExecArray | null
  while ((match = re.exec(sdp)) !== null) {
    const prefix = match[1]
    if (
      prefix.startsWith('10.') ||
      prefix.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(prefix)
    ) {
      subnets.add(prefix)
    }
  }
  return [...subnets]
}
