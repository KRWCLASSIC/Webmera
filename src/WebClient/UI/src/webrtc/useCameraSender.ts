import { useCallback, useEffect, useRef, useState } from 'react'
import {
  applyZoomConstraint,
  buildFrameRateConstraint,
  classifyMediaError,
  detectTorch,
  enumerateCameraLenses,
  isAuxiliaryRearLabel,
  parseLensId,
  readCurrentZoom,
  readSensorBounds,
  readZoomRange,
  scoreRearLensPriority,
  type SensorBounds,
  type TorchConstraintSet,
} from '../camera/cameraCapabilities'
import {
  DEFAULT_RING_LIGHT,
  getPresetLockReason,
  QUALITY_PROFILES,
  VALID_PRESETS,
} from '../camera/qualityProfiles'
import { useWakeLock } from '../camera/wakeLock'
import type {
  CameraCapabilitiesInfo,
  CameraLensInfo,
  FacingMode,
  LogEntry,
  OutboundStats,
  PairedPc,
  QualityPreset,
  RingLightConfig,
  SenderPhase,
  SessionErrorKind,
  SessionTarget,
  VideoFitMode,
  VideoRotation,
} from '../types'
import { isValidSid } from '../utils/qrValidate'
import { extractPrivateIpv4Subnets, waitForIceComplete } from './iceHelpers'
import {
  detectFriendlyDeviceNameAsync,
  knockPairedPc,
  removePairedPc,
  updatePairedPcMeta,
  upsertPairedPc,
} from './pairedPcs'
import { fetchSessionOffer, postSessionAnswer } from './signalingApi'

const LAN_CONNECT_TIMEOUT_MS = 6_000
const LIVE_DISCONNECT_GRACE_MS = 5_000
const MAX_AUTO_RECONNECT_ATTEMPTS = 2

export type PauseHintKind = 'unpause' | 'permission' | null

function createPausedPlaceholderStream(): { stream: MediaStream; track: MediaStreamTrack } {
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 2
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, 2, 2)
  }
  const stream = canvas.captureStream(0)
  const track = stream.getVideoTracks()[0]
  if (!track) {
    throw new Error('Could not initialize placeholder video track.')
  }
  track.enabled = false
  return { stream, track }
}

async function queryCameraPermissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    const status = await navigator.permissions?.query?.({ name: 'camera' as PermissionName })
    if (status?.state === 'granted' || status?.state === 'denied' || status?.state === 'prompt') {
      return status.state
    }
  } catch {
    // Safari / browsers without camera permission query
  }
  return 'unknown'
}

interface SenderState {
  phase: SenderPhase
  reconnecting: boolean
  pairedPc: PairedPc | null
  errorKind: SessionErrorKind | null
  errorMessage: string | null
  facing: FacingMode
  qualityPreset: QualityPreset
  lowLatency: boolean
  torchSupported: boolean
  torchOn: boolean
  ringLight: RingLightConfig
  remoteMirrored: boolean
  remoteRotation: VideoRotation
  remoteFitMode: VideoFitMode
  capabilities: CameraCapabilitiesInfo | null
  paused: boolean
  cameraPermissionBlocked: boolean
  pauseHintKind: PauseHintKind
  pauseHintPulse: number
  stats: OutboundStats | null
  logs: LogEntry[]
}

export function useCameraSender(
  target: SessionTarget,
  previewRef: React.RefObject<HTMLVideoElement | null>,
) {
  const initialPaired = target.kind === 'paired' ? target.pc : null
  const [state, setState] = useState<SenderState>({
    phase: target.kind === 'paired' ? 'connecting' : 'checking',
    reconnecting: false,
    pairedPc: initialPaired,
    errorKind: null,
    errorMessage: null,
    facing: 'environment',
    qualityPreset: 'auto',
    lowLatency: true,
    torchSupported: false,
    torchOn: false,
    ringLight: DEFAULT_RING_LIGHT,
    remoteMirrored: false,
    remoteRotation: 0,
    remoteFitMode: 'contain',
    capabilities: null,
    paused: false,
    cameraPermissionBlocked: false,
    pauseHintKind: null,
    pauseHintPulse: 0,
    stats: null,
    logs: [],
  })

  const genRef = useRef(0)
  const logIdRef = useRef(0)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const dcRef = useRef<RTCDataChannel | null>(null)
  const senderRef = useRef<RTCRtpSender | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const statsTimerRef = useRef<number | null>(null)
  const connectTimeoutRef = useRef<number | null>(null)
  const disconnectGraceTimerRef = useRef<number | null>(null)
  const autoReconnectTimerRef = useRef<number | null>(null)
  const autoReconnectAttemptsRef = useRef(0)
  const activePairedPcRef = useRef<PairedPc | null>(initialPaired)
  const startStreamFnRef = useRef<
    ((opts?: {
      facing?: FacingMode
      pairedPc?: PairedPc
      reuseStream?: boolean
      isAutoReconnect?: boolean
      startPaused?: boolean
    }) => Promise<void>) | null
  >(null)
  const presetRef = useRef<QualityPreset>('auto')
  const lowLatencyRef = useRef(true)
  const facingRef = useRef<FacingMode>('environment')
  const activeDeviceIdRef = useRef<string | null>(null)
  const backWideZoomMinRef = useRef<number | null>(null)
  const lensesRef = useRef<CameraLensInfo[]>([])
  const torchSupportedRef = useRef(false)
  const torchOnRef = useRef(false)
  const torchBusyRef = useRef(false)
  const ringLightRef = useRef<RingLightConfig>(DEFAULT_RING_LIGHT)
  const hasBeenLiveRef = useRef(false)
  const pausedRef = useRef(false)
  const usingPlaceholderTrackRef = useRef(false)
  const cameraPermissionBlockedRef = useRef(false)
  const cameraAttachInFlightRef = useRef(false)
  const autoUnpauseAfterCameraRef = useRef(true)
  const switchingTrackRef = useRef(false)
  const pendingFacingRef = useRef<FacingMode | null>(null)
  const pendingLensRef = useRef<string | null>(null)
  const pendingQualityRef = useRef<{
    preset: QualityPreset
    lowLatency: boolean
    notifyDesktop: boolean
  } | null>(null)
  const drainPendingRef = useRef<() => void>(() => undefined)
  const onTrackEndedRef = useRef<(() => void) | null>(null)

  const sensorBoundsByFacingRef = useRef<Record<FacingMode, SensorBounds>>({
    environment: { maxLongSide: null, maxShortSide: null, maxFps: null },
    user: { maxLongSide: null, maxShortSide: null, maxFps: null },
  })
  const sensorBoundsByDeviceRef = useRef<Record<string, SensorBounds>>({})

  const remoteTelemetryRef = useRef<{
    latencyMs: number | null
    rttMs: number | null
    bufferMs: number | null
  }>({ latencyMs: null, rttMs: null, bufferMs: null })

  const appendLog = useCallback((message: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toISOString().slice(11, 23)
    const id = ++logIdRef.current
    setState((prev) => ({
      ...prev,
      logs: [...prev.logs.slice(-149), { id, time, message, level }],
    }))
  }, [])

  const { wakeLockSupported, wakeLockActive, acquireWakeLock, releaseWakeLock } = useWakeLock(
    () => hasBeenLiveRef.current,
    appendLog,
  )

  const clearLogs = useCallback(() => {
    setState((prev) => ({ ...prev, logs: [] }))
  }, [])

  const getKnownSensorBounds = useCallback((deviceId: string | null, facing: FacingMode): SensorBounds => {
    if (deviceId && sensorBoundsByDeviceRef.current[deviceId]) {
      return sensorBoundsByDeviceRef.current[deviceId]
    }
    return sensorBoundsByFacingRef.current[facing]
  }, [])

  const buildCurrentCaps = useCallback((): CameraCapabilitiesInfo => {
    const bounds = getKnownSensorBounds(activeDeviceIdRef.current, facingRef.current)
    return {
      maxLongSide: bounds.maxLongSide,
      maxShortSide: bounds.maxShortSide,
      maxFps: bounds.maxFps,
      facing: facingRef.current,
      activeDeviceId: activeDeviceIdRef.current,
      lenses: lensesRef.current,
      torchSupported: torchSupportedRef.current,
      torchOn: torchOnRef.current,
      ringLight: ringLightRef.current,
    }
  }, [getKnownSensorBounds])

  const pushCapabilities = useCallback(() => {
    const caps = buildCurrentCaps()
    setState((prev) => ({ ...prev, capabilities: caps }))
    if (dcRef.current?.readyState === 'open') {
      try {
        dcRef.current.send(JSON.stringify({ type: 'capabilities', ...caps }))
      } catch {
        // Ignore transient channel errors
      }
    }
  }, [buildCurrentCaps])

  const refreshLenses = useCallback(
    async (track: MediaStreamTrack | null, gen: number, explicitActiveLensId?: string | null) => {
      if (track && facingRef.current === 'environment') {
        const trackZoomRange = readZoomRange(track)
        if (trackZoomRange && trackZoomRange.min < 0.95) {
          backWideZoomMinRef.current = trackZoomRange.min
        }
      }

      const discovered = await enumerateCameraLenses(track, backWideZoomMinRef.current)
      if (gen !== genRef.current) return
      lensesRef.current = discovered

      if (explicitActiveLensId) {
        activeDeviceIdRef.current = explicitActiveLensId
      } else {
        const settingsId = track?.getSettings?.().deviceId
        if (settingsId) {
          const curParsed = activeDeviceIdRef.current ? parseLensId(activeDeviceIdRef.current) : null
          if (curParsed?.zoom !== null && curParsed?.deviceId === settingsId) {
            // Preserve active synthetic zoom lens ID on the same physical sensor
          } else {
            activeDeviceIdRef.current = settingsId
          }
        }
      }

      pushCapabilities()
    },
    [pushCapabilities],
  )

  const sendBye = useCallback(() => {
    const dc = dcRef.current
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify({ type: 'bye' }))
      } catch {
        // Ignore transient channel errors during hangup
      }
    }
  }, [])

  const closePeerOnly = useCallback(() => {
    if (connectTimeoutRef.current !== null) {
      window.clearTimeout(connectTimeoutRef.current)
      connectTimeoutRef.current = null
    }
    if (disconnectGraceTimerRef.current !== null) {
      window.clearTimeout(disconnectGraceTimerRef.current)
      disconnectGraceTimerRef.current = null
    }
    if (autoReconnectTimerRef.current !== null) {
      window.clearTimeout(autoReconnectTimerRef.current)
      autoReconnectTimerRef.current = null
    }
    if (statsTimerRef.current !== null) {
      window.clearInterval(statsTimerRef.current)
      statsTimerRef.current = null
    }
    if (dcRef.current) {
      try { dcRef.current.close() } catch { /* ignore */ }
      dcRef.current = null
    }
    if (pcRef.current) {
      try { pcRef.current.close() } catch { /* ignore */ }
      pcRef.current = null
    }
    senderRef.current = null
  }, [])

  const stopAllMediaAndPeer = useCallback(() => {
    switchingTrackRef.current = false
    pendingFacingRef.current = null
    pendingLensRef.current = null
    pendingQualityRef.current = null
    activeDeviceIdRef.current = null
    backWideZoomMinRef.current = null
    lensesRef.current = []
    pausedRef.current = false
    usingPlaceholderTrackRef.current = false
    cameraPermissionBlockedRef.current = false
    cameraAttachInFlightRef.current = false
    autoUnpauseAfterCameraRef.current = true
    onTrackEndedRef.current = null
    remoteTelemetryRef.current = { latencyMs: null, rttMs: null, bufferMs: null }
    torchSupportedRef.current = false
    torchOnRef.current = false
    torchBusyRef.current = false
    ringLightRef.current = { ...ringLightRef.current, enabled: false }
    closePeerOnly()
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
    trackRef.current = null
    if (previewRef.current) {
      previewRef.current.srcObject = null
    }
    releaseWakeLock()
  }, [closePeerOnly, previewRef, releaseWakeLock])

  const applySenderEncoding = useCallback(
    async (sender: RTCRtpSender, maxBitrate: number, maxFramerate: number, lowLatency: boolean) => {
      try {
        const params = sender.getParameters()
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}]
        }
        params.encodings[0].maxBitrate = maxBitrate
        params.encodings[0].maxFramerate = maxFramerate
        params.degradationPreference = lowLatency ? 'maintain-framerate' : 'balanced'
        try {
          await sender.setParameters(params)
        } catch {
          // Some browsers reject degradationPreference; retry applying bitrate/framerate without it
          const retryParams = sender.getParameters()
          if (!retryParams.encodings || retryParams.encodings.length === 0) {
            retryParams.encodings = [{}]
          }
          retryParams.encodings[0].maxBitrate = maxBitrate
          retryParams.encodings[0].maxFramerate = maxFramerate
          delete retryParams.degradationPreference
          await sender.setParameters(retryParams)
        }
      } catch (err) {
        appendLog(`setParameters warning: ${err instanceof Error ? err.message : String(err)}`, 'warn')
      }
    },
    [appendLog],
  )

  const attachTrackEndedListener = useCallback((track: MediaStreamTrack, gen: number) => {
    track.addEventListener('ended', () => {
      if (
        gen === genRef.current &&
        hasBeenLiveRef.current &&
        !switchingTrackRef.current &&
        trackRef.current === track
      ) {
        onTrackEndedRef.current?.()
      }
    })
  }, [])

  const openCameraTrack = useCallback(
    async (
      facing: FacingMode,
      preset: QualityPreset,
      lowLatency: boolean,
      exactFacing = false,
      lensId?: string | null,
      allowMainLensRedirect = true,
    ): Promise<{
      stream: MediaStream
      track: MediaStreamTrack
      deviceId: string | null
      facing: FacingMode
    }> => {
      const profile = QUALITY_PROFILES[preset] ?? QUALITY_PROFILES.auto
      const parsedLens = lensId ? parseLensId(lensId) : null
      let physicalDeviceId = parsedLens?.deviceId ?? null
      const requestedZoom = parsedLens?.zoom ?? null

      // When opening the default rear camera and camera labels are already available (permission
      // previously granted), explicitly target the highest-ranked 1x primary rear sensor so browsers
      // don't score a secondary 0.5x ultrawide / macro sensor above the main lens.
      if (!physicalDeviceId && facing === 'environment') {
        const preLenses = await enumerateCameraLenses()
        const labeledRear = preLenses.filter(
          (l) => l.facing === 'environment' && l.label.trim().length > 0 && !parseLensId(l.id).zoom,
        )
        if (labeledRear.length >= 2 && !isAuxiliaryRearLabel(labeledRear[0].label)) {
          physicalDeviceId = labeledRear[0].id
        }
      }

      const knownBounds = getKnownSensorBounds(lensId ?? physicalDeviceId ?? null, facing)

      const videoConstraints: MediaTrackConstraints & {
        zoom?: boolean | number | ConstrainDoubleRange
      } = {
        width: { ideal: profile.width },
        height: { ideal: profile.height },
        frameRate: buildFrameRateConstraint(profile.fps, knownBounds.maxFps),
      }
      const supportedConstraints = navigator.mediaDevices.getSupportedConstraints?.() as
        | (MediaTrackSupportedConstraints & { zoom?: boolean })
        | undefined
      if (supportedConstraints?.zoom) {
        // Request ideal 1x by default instead of bare `zoom: true`, which causes some Camera2
        // logical multi-cameras to open at zoom.min (0.5x ultrawide).
        videoConstraints.zoom = requestedZoom !== null ? { ideal: requestedZoom } : { ideal: 1 }
      }
      if (physicalDeviceId) {
        videoConstraints.deviceId = { exact: physicalDeviceId }
      } else {
        videoConstraints.facingMode = exactFacing ? { exact: facing } : { ideal: facing }
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      })

      const track = stream.getVideoTracks()[0]
      if (!track) {
        stream.getTracks().forEach((t) => t.stop())
        throw new Error('No video track available')
      }

      if ('contentHint' in track) {
        track.contentHint = lowLatency ? 'motion' : 'detail'
      }

      const initialSettings = track.getSettings()
      const resolvedPhysicalId = initialSettings.deviceId || physicalDeviceId || null
      const matchedLens = lensId
        ? lensesRef.current.find((l) => l.id === lensId)
        : resolvedPhysicalId
          ? lensesRef.current.find((l) => l.id === resolvedPhysicalId)
          : undefined
      const resolvedFacing: FacingMode =
        initialSettings.facingMode === 'user' || initialSettings.facingMode === 'environment'
          ? initialSettings.facingMode
          : matchedLens?.facing ?? facing

      // On first-ever permission grant, labels weren't visible before getUserMedia(). If the browser
      // defaulted to an ultrawide/auxiliary rear sensor while a better 1x main rear sensor exists,
      // switch cleanly to the primary rear lens once.
      if (allowMainLensRedirect && !lensId && !physicalDeviceId && resolvedFacing === 'environment') {
        const postLenses = await enumerateCameraLenses(track)
        const bestBack = postLenses.find(
          (l) => l.facing === 'environment' && l.label.trim().length > 0 && !parseLensId(l.id).zoom,
        )
        const openedLabel = (track.label || '').trim()
        if (
          bestBack &&
          bestBack.id !== resolvedPhysicalId &&
          !isAuxiliaryRearLabel(bestBack.label) &&
          (isAuxiliaryRearLabel(openedLabel) ||
            scoreRearLensPriority(bestBack.label) < scoreRearLensPriority(openedLabel))
        ) {
          appendLog(
            `default rear lens was "${openedLabel || 'auxiliary'}", switching to main rear lens (${bestBack.label})`,
          )
          stream.getTracks().forEach((t) => t.stop())
          return openCameraTrack(facing, preset, lowLatency, exactFacing, bestBack.id, false)
        }
      }

      const zRange = readZoomRange(track)
      if (resolvedFacing === 'environment' && zRange && zRange.min < 0.95) {
        backWideZoomMinRef.current = zRange.min
      }

      if (requestedZoom !== null && zRange) {
        const clampedZoom = Math.max(zRange.min, Math.min(zRange.max, requestedZoom))
        await applyZoomConstraint(track, clampedZoom)
      } else if (requestedZoom === null && zRange && zRange.min < 0.95 && zRange.max >= 1) {
        const curZoom = readCurrentZoom(track)
        if (curZoom === null || curZoom < 0.95) {
          await applyZoomConstraint(track, 1)
        }
      }

      const resolvedLensId =
        requestedZoom !== null && lensId ? lensId : resolvedPhysicalId

      const bounds = readSensorBounds(track)
      if (bounds.maxFps !== null || bounds.maxShortSide !== null) {
        if (resolvedLensId) {
          sensorBoundsByDeviceRef.current[resolvedLensId] = bounds
        }
        if (!physicalDeviceId) {
          sensorBoundsByFacingRef.current[resolvedFacing] = bounds
        }
      }

      if (
        knownBounds.maxFps === null &&
        bounds.maxFps !== null &&
        bounds.maxFps >= 29 &&
        (initialSettings.frameRate ?? 0) < 28
      ) {
        const target = Math.min(profile.fps, bounds.maxFps)
        const minFloor = target >= 55 ? 48 : 28
        try {
          await track.applyConstraints({
            width: { ideal: profile.width },
            height: { ideal: profile.height },
            frameRate: { min: Math.min(minFloor, target), ideal: target, max: target },
          })
        } catch {
          // Hardware rejected strict min fps
        }
      }

      const finalSettings = track.getSettings()
      const finalLensId =
        requestedZoom !== null && lensId ? lensId : finalSettings.deviceId || resolvedLensId
      appendLog(
        `camera (${preset}): ${finalSettings.width ?? '?'}×${finalSettings.height ?? '?'} @ ` +
          `${Math.round(finalSettings.frameRate ?? 0)} fps` +
          (bounds.maxFps !== null ? ` (sensor max ${bounds.maxFps} fps)` : '') +
          (requestedZoom !== null ? ` · zoom ${requestedZoom.toFixed(1)}×` : ''),
      )

      return { stream, track, deviceId: finalLensId, facing: resolvedFacing }
    },
    [appendLog, getKnownSensorBounds],
  )

  const reconfigureLiveQuality = useCallback(
    async (preset: QualityPreset, lowLatency: boolean, notifyDesktop: boolean) => {
      if (switchingTrackRef.current) {
        pendingQualityRef.current = { preset, lowLatency, notifyDesktop }
        return
      }

      const currentCaps = buildCurrentCaps()
      let downgraded = false
      if (getPresetLockReason(preset, currentCaps) !== null) {
        preset = 'auto'
        downgraded = true
      }

      const prevPreset = presetRef.current
      const prevLowLatency = lowLatencyRef.current
      const profile = QUALITY_PROFILES[preset] ?? QUALITY_PROFILES.auto
      presetRef.current = preset
      lowLatencyRef.current = lowLatency
      setState((prev) => ({ ...prev, qualityPreset: preset, lowLatency }))

      if ((notifyDesktop || downgraded) && dcRef.current?.readyState === 'open') {
        try {
          dcRef.current.send(JSON.stringify({ type: 'quality', preset, lowLatency }))
          appendLog(`sent quality -> ${preset} (lowLatency=${lowLatency})`)
        } catch {
          // Ignore channel error
        }
      }

      const sender = senderRef.current
      const oldTrack = trackRef.current
      const oldStream = streamRef.current
      if (!sender || !oldTrack || usingPlaceholderTrackRef.current) return

      const gen = genRef.current
      const wasEnabled = oldTrack.enabled
      switchingTrackRef.current = true

      try {
        // Release active sensor first so iOS Safari doesn't fire 'ended' or reject concurrent capture
        trackRef.current = null
        oldStream?.getTracks().forEach((t) => t.stop())

        const opened = await openCameraTrack(
          facingRef.current,
          preset,
          lowLatency,
          false,
          activeDeviceIdRef.current,
        )
        const newStream = opened.stream
        const newTrack = opened.track
        if (gen !== genRef.current) {
          newStream.getTracks().forEach((t) => t.stop())
          return
        }

        newTrack.enabled = wasEnabled
        await sender.replaceTrack(newTrack)

        streamRef.current = newStream
        trackRef.current = newTrack
        if (opened.deviceId) activeDeviceIdRef.current = opened.deviceId
        attachTrackEndedListener(newTrack, gen)

        if (previewRef.current) {
          previewRef.current.srcObject = newStream
          previewRef.current.play().catch(() => undefined)
        }

        const torchSupported = detectTorch(newTrack)
        torchSupportedRef.current = torchSupported
        torchOnRef.current = false
        setState((prev) => ({ ...prev, torchSupported, torchOn: false }))
        pushCapabilities()

        const maxSensor = getKnownSensorBounds(activeDeviceIdRef.current, facingRef.current).maxFps
        const targetFps = maxSensor ? Math.min(profile.fps, maxSensor) : profile.fps
        await applySenderEncoding(sender, profile.maxBitrate, targetFps, lowLatency)
      } catch (err) {
        appendLog(
          `quality switch error: ${err instanceof Error ? err.message : String(err)}`,
          'warn',
        )
        // Recover previous working stream so the session isn't bricked with a stopped track
        if (gen === genRef.current && !trackRef.current) {
          try {
            const recovered = await openCameraTrack(
              facingRef.current,
              prevPreset,
              prevLowLatency,
              false,
              activeDeviceIdRef.current,
            )
            const recStream = recovered.stream
            const recTrack = recovered.track
            if (gen !== genRef.current) {
              recStream.getTracks().forEach((t) => t.stop())
              return
            }
            recTrack.enabled = wasEnabled
            await sender.replaceTrack(recTrack)
            streamRef.current = recStream
            trackRef.current = recTrack
            presetRef.current = prevPreset
            lowLatencyRef.current = prevLowLatency
            attachTrackEndedListener(recTrack, gen)
            if (previewRef.current) {
              previewRef.current.srcObject = recStream
              previewRef.current.play().catch(() => undefined)
            }
            const torchSupported = detectTorch(recTrack)
            torchSupportedRef.current = torchSupported
            torchOnRef.current = false
            setState((prev) => ({
              ...prev,
              qualityPreset: prevPreset,
              lowLatency: prevLowLatency,
              torchSupported,
              torchOn: false,
            }))
            pushCapabilities()
          } catch {
            onTrackEndedRef.current?.()
          }
        }
      } finally {
        switchingTrackRef.current = false
        drainPendingRef.current()
      }
    },
    [
      appendLog,
      applySenderEncoding,
      attachTrackEndedListener,
      buildCurrentCaps,
      getKnownSensorBounds,
      openCameraTrack,
      previewRef,
      pushCapabilities,
    ],
  )

  const switchFacing = useCallback(
    async (nextFacing: FacingMode) => {
      if (switchingTrackRef.current) {
        pendingLensRef.current = null
        pendingFacingRef.current = nextFacing
        return
      }
      const primaryForFacing = lensesRef.current.find((l) => l.facing === nextFacing)?.id ?? null
      if (
        nextFacing === facingRef.current &&
        (!primaryForFacing || activeDeviceIdRef.current === primaryForFacing)
      ) {
        return
      }
      const sender = senderRef.current
      const oldTrack = trackRef.current
      const oldStream = streamRef.current

      // Fast-path: if returning from an optical zoom lens (e.g. Wide 0.6x) to primary Back on the same track,
      // reset zoom to 1.0 in place without stopping/reopening the sensor!
      if (
        oldTrack &&
        primaryForFacing &&
        activeDeviceIdRef.current &&
        parseLensId(activeDeviceIdRef.current).deviceId === primaryForFacing &&
        parseLensId(activeDeviceIdRef.current).zoom !== null
      ) {
        if (await applyZoomConstraint(oldTrack, 1)) {
          activeDeviceIdRef.current = primaryForFacing
          appendLog('lens -> primary 1.0× (in-place zoom reset)')
          pushCapabilities()
          return
        }
      }

      if (!sender || !oldTrack || usingPlaceholderTrackRef.current) {
        facingRef.current = nextFacing
        setState((prev) => ({ ...prev, facing: nextFacing }))
        return
      }

      const prevFacing = facingRef.current
      const prevDeviceId = activeDeviceIdRef.current
      const gen = genRef.current
      const wasEnabled = oldTrack.enabled
      switchingTrackRef.current = true

      try {
        appendLog(`switching to ${nextFacing === 'environment' ? 'rear' : 'front'} camera...`)

        // iOS Safari only allows one active camera sensor at a time: releasing the current track
        // before opening the opposite lens prevents iOS from killing the track mid-switch.
        trackRef.current = null
        oldStream?.getTracks().forEach((t) => t.stop())

        const opened = await openCameraTrack(
          nextFacing,
          presetRef.current,
          lowLatencyRef.current,
          true,
          null,
        )
        const newStream = opened.stream
        const newTrack = opened.track
        if (gen !== genRef.current) {
          newStream.getTracks().forEach((t) => t.stop())
          return
        }

        newTrack.enabled = wasEnabled
        await sender.replaceTrack(newTrack)

        streamRef.current = newStream
        trackRef.current = newTrack
        facingRef.current = nextFacing
        activeDeviceIdRef.current = opened.deviceId
        attachTrackEndedListener(newTrack, gen)

        if (previewRef.current) {
          previewRef.current.srcObject = newStream
          previewRef.current.play().catch(() => undefined)
        }

        const torchSupported = detectTorch(newTrack)
        torchSupportedRef.current = torchSupported
        torchOnRef.current = false
        if (nextFacing === 'environment') {
          ringLightRef.current = { ...ringLightRef.current, enabled: false }
        }

        setState((prev) => ({
          ...prev,
          facing: nextFacing,
          torchSupported,
          torchOn: false,
          ringLight: ringLightRef.current,
        }))
        void refreshLenses(newTrack, gen, opened.deviceId)

        const profile = QUALITY_PROFILES[presetRef.current] ?? QUALITY_PROFILES.auto
        const maxSensor = getKnownSensorBounds(opened.deviceId, nextFacing).maxFps
        const targetFps = maxSensor ? Math.min(profile.fps, maxSensor) : profile.fps
        await applySenderEncoding(sender, profile.maxBitrate, targetFps, lowLatencyRef.current)

        const newCaps = buildCurrentCaps()
        if (getPresetLockReason(presetRef.current, newCaps) !== null) {
          pendingQualityRef.current = {
            preset: 'auto',
            lowLatency: lowLatencyRef.current,
            notifyDesktop: true,
          }
        }
      } catch (err) {
        appendLog(`camera switch failed: ${err instanceof Error ? err.message : String(err)}`, 'warn')
        // Re-open the previous working lens so single-camera / rejected switches never brick the live stream
        if (gen === genRef.current && !trackRef.current) {
          try {
            const recovered = await openCameraTrack(
              prevFacing,
              presetRef.current,
              lowLatencyRef.current,
              false,
              prevDeviceId,
            )
            const recStream = recovered.stream
            const recTrack = recovered.track
            if (gen !== genRef.current) {
              recStream.getTracks().forEach((t) => t.stop())
              return
            }
            recTrack.enabled = wasEnabled
            await sender.replaceTrack(recTrack)
            streamRef.current = recStream
            trackRef.current = recTrack
            facingRef.current = prevFacing
            activeDeviceIdRef.current = recovered.deviceId
            attachTrackEndedListener(recTrack, gen)
            if (previewRef.current) {
              previewRef.current.srcObject = recStream
              previewRef.current.play().catch(() => undefined)
            }
            const torchSupported = detectTorch(recTrack)
            torchSupportedRef.current = torchSupported
            torchOnRef.current = false
            setState((prev) => ({ ...prev, facing: prevFacing, torchSupported, torchOn: false }))
            pushCapabilities()
          } catch {
            onTrackEndedRef.current?.()
          }
        }
      } finally {
        switchingTrackRef.current = false
        drainPendingRef.current()
      }
    },
    [
      appendLog,
      applySenderEncoding,
      attachTrackEndedListener,
      buildCurrentCaps,
      getKnownSensorBounds,
      openCameraTrack,
      previewRef,
      pushCapabilities,
      refreshLenses,
    ],
  )

  const switchLens = useCallback(
    async (deviceId: string) => {
      if (!deviceId) return
      if (switchingTrackRef.current) {
        pendingFacingRef.current = null
        pendingLensRef.current = deviceId
        return
      }
      if (deviceId === activeDeviceIdRef.current) return

      const sender = senderRef.current
      const oldTrack = trackRef.current
      const oldStream = streamRef.current
      if (!sender || !oldTrack || usingPlaceholderTrackRef.current) return

      const targetLens = lensesRef.current.find((l) => l.id === deviceId)
      const hintFacing: FacingMode = targetLens?.facing ?? facingRef.current
      const prevFacing = facingRef.current
      const prevDeviceId = activeDeviceIdRef.current
      const gen = genRef.current
      const wasEnabled = oldTrack.enabled

      // Fast-path: switching between 1x and optical <1x zoom on the exact same physical sensor
      const targetParsed = parseLensId(deviceId)
      const currentParsed = prevDeviceId ? parseLensId(prevDeviceId) : null
      if (currentParsed && targetParsed.deviceId === currentParsed.deviceId) {
        const nextZoom = targetParsed.zoom ?? 1
        if (await applyZoomConstraint(oldTrack, nextZoom)) {
          activeDeviceIdRef.current = deviceId
          appendLog(`lens -> ${targetLens?.label || `${nextZoom.toFixed(1)}×`} (in-place)`)
          pushCapabilities()
          return
        }
      }

      switchingTrackRef.current = true

      try {
        appendLog(`switching to custom lens (${targetLens?.label || deviceId.slice(0, 8)})...`)

        trackRef.current = null
        oldStream?.getTracks().forEach((t) => t.stop())

        const opened = await openCameraTrack(
          hintFacing,
          presetRef.current,
          lowLatencyRef.current,
          false,
          deviceId,
        )
        const newStream = opened.stream
        const newTrack = opened.track
        if (gen !== genRef.current) {
          newStream.getTracks().forEach((t) => t.stop())
          return
        }

        newTrack.enabled = wasEnabled
        await sender.replaceTrack(newTrack)

        const nextFacing = opened.facing
        streamRef.current = newStream
        trackRef.current = newTrack
        facingRef.current = nextFacing
        activeDeviceIdRef.current = opened.deviceId ?? deviceId
        attachTrackEndedListener(newTrack, gen)

        if (previewRef.current) {
          previewRef.current.srcObject = newStream
          previewRef.current.play().catch(() => undefined)
        }

        const torchSupported = detectTorch(newTrack)
        torchSupportedRef.current = torchSupported
        torchOnRef.current = false
        if (nextFacing === 'environment') {
          ringLightRef.current = { ...ringLightRef.current, enabled: false }
        }

        setState((prev) => ({
          ...prev,
          facing: nextFacing,
          torchSupported,
          torchOn: false,
          ringLight: ringLightRef.current,
        }))
        void refreshLenses(newTrack, gen, opened.deviceId)

        const profile = QUALITY_PROFILES[presetRef.current] ?? QUALITY_PROFILES.auto
        const maxSensor = getKnownSensorBounds(activeDeviceIdRef.current, nextFacing).maxFps
        const targetFps = maxSensor ? Math.min(profile.fps, maxSensor) : profile.fps
        await applySenderEncoding(sender, profile.maxBitrate, targetFps, lowLatencyRef.current)

        const newCaps = buildCurrentCaps()
        if (getPresetLockReason(presetRef.current, newCaps) !== null) {
          pendingQualityRef.current = {
            preset: 'auto',
            lowLatency: lowLatencyRef.current,
            notifyDesktop: true,
          }
        }
      } catch (err) {
        appendLog(`lens switch failed: ${err instanceof Error ? err.message : String(err)}`, 'warn')
        if (gen === genRef.current && !trackRef.current) {
          try {
            const recovered = await openCameraTrack(
              prevFacing,
              presetRef.current,
              lowLatencyRef.current,
              false,
              prevDeviceId,
            )
            const recStream = recovered.stream
            const recTrack = recovered.track
            if (gen !== genRef.current) {
              recStream.getTracks().forEach((t) => t.stop())
              return
            }
            recTrack.enabled = wasEnabled
            await sender.replaceTrack(recTrack)
            streamRef.current = recStream
            trackRef.current = recTrack
            facingRef.current = prevFacing
            activeDeviceIdRef.current = recovered.deviceId ?? prevDeviceId
            attachTrackEndedListener(recTrack, gen)
            if (previewRef.current) {
              previewRef.current.srcObject = recStream
              previewRef.current.play().catch(() => undefined)
            }
            const torchSupported = detectTorch(recTrack)
            torchSupportedRef.current = torchSupported
            torchOnRef.current = false
            setState((prev) => ({ ...prev, facing: prevFacing, torchSupported, torchOn: false }))
            pushCapabilities()
          } catch {
            onTrackEndedRef.current?.()
          }
        }
      } finally {
        switchingTrackRef.current = false
        drainPendingRef.current()
      }
    },
    [
      appendLog,
      applySenderEncoding,
      attachTrackEndedListener,
      buildCurrentCaps,
      getKnownSensorBounds,
      openCameraTrack,
      previewRef,
      pushCapabilities,
      refreshLenses,
    ],
  )

  drainPendingRef.current = () => {
    if (switchingTrackRef.current || !senderRef.current || !trackRef.current) return
    const nextLens = pendingLensRef.current
    if (nextLens !== null) {
      pendingLensRef.current = null
      if (nextLens !== activeDeviceIdRef.current) {
        void switchLens(nextLens)
        return
      }
    }
    const nextFacing = pendingFacingRef.current
    if (nextFacing !== null) {
      pendingFacingRef.current = null
      if (nextFacing !== facingRef.current) {
        void switchFacing(nextFacing)
        return
      }
    }
    const nextQuality = pendingQualityRef.current
    if (nextQuality !== null) {
      pendingQualityRef.current = null
      void reconfigureLiveQuality(
        nextQuality.preset,
        nextQuality.lowLatency,
        nextQuality.notifyDesktop,
      )
    }
  }

  const flipCamera = useCallback(async () => {
    const nextFacing: FacingMode = facingRef.current === 'environment' ? 'user' : 'environment'
    await switchFacing(nextFacing)
  }, [switchFacing])

  const updateRingLight = useCallback(
    (patch: Partial<RingLightConfig>) => {
      const next: RingLightConfig = {
        ...ringLightRef.current,
        ...patch,
        size:
          typeof patch.size === 'number'
            ? Math.max(15, Math.min(85, Math.round(patch.size)))
            : ringLightRef.current.size,
        brightness:
          typeof patch.brightness === 'number'
            ? Math.max(25, Math.min(100, Math.round(patch.brightness)))
            : ringLightRef.current.brightness,
      }
      ringLightRef.current = next
      setState((prev) => ({ ...prev, ringLight: next }))
      pushCapabilities()
    },
    [pushCapabilities],
  )

  const setFlashEnabled = useCallback(
    async (enabled: boolean) => {
      if (facingRef.current === 'user') {
        updateRingLight({ enabled })
        return
      }

      const track = trackRef.current
      if (!track || !torchSupportedRef.current || torchBusyRef.current) return
      // Rear hardware torch cannot be toggled while the video track is paused/disabled;
      // never clear torchSupported or the button disappears on both phone and PC.
      if (pausedRef.current || !track.enabled) {
        if (!enabled && torchOnRef.current) {
          torchOnRef.current = false
          setState((prev) => ({ ...prev, torchOn: false }))
          pushCapabilities()
        }
        return
      }

      torchBusyRef.current = true
      try {
        await track.applyConstraints({ advanced: [{ torch: enabled } as TorchConstraintSet] })
        torchOnRef.current = enabled
        setState((prev) => ({ ...prev, torchOn: enabled }))
        pushCapabilities()
      } catch (err) {
        // Keep torchSupported intact on transient hardware/browser rejection so the Flash button never vanishes
        const actualSettings = track.getSettings?.() as { torch?: boolean } | undefined
        const actualOn = typeof actualSettings?.torch === 'boolean' ? actualSettings.torch : false
        torchOnRef.current = actualOn
        setState((prev) => ({ ...prev, torchOn: actualOn }))
        pushCapabilities()
        appendLog(
          `torch toggle failed: ${err instanceof Error ? err.message : String(err)}`,
          'warn',
        )
      } finally {
        torchBusyRef.current = false
      }
    },
    [appendLog, pushCapabilities, updateRingLight],
  )

  const toggleFlash = useCallback(async () => {
    const currentlyOn =
      facingRef.current === 'user' ? ringLightRef.current.enabled : torchOnRef.current
    await setFlashEnabled(!currentlyOn)
  }, [setFlashEnabled])

  const sendDesktopTransform = useCallback(
    (patch: { mirrored?: boolean; rotation?: VideoRotation; fitMode?: VideoFitMode }) => {
      setState((prev) => ({
        ...prev,
        remoteMirrored: patch.mirrored ?? prev.remoteMirrored,
        remoteRotation: patch.rotation ?? prev.remoteRotation,
        remoteFitMode: patch.fitMode ?? prev.remoteFitMode,
      }))
      if (dcRef.current?.readyState === 'open') {
        try {
          dcRef.current.send(JSON.stringify({ type: 'transform', ...patch }))
        } catch {
          // Ignore
        }
      }
    },
    [],
  )

  const setPausedState = useCallback(
    (nextPaused: boolean, notifyDesktop: boolean) => {
      const track = trackRef.current
      if (!track) return

      // Never allow unpausing while camera permission is missing or placeholder track is active
      if (!nextPaused && (cameraPermissionBlockedRef.current || usingPlaceholderTrackRef.current)) {
        pausedRef.current = true
        track.enabled = false
        setState((prev) => ({
          ...prev,
          paused: true,
          pauseHintKind: 'permission',
          pauseHintPulse: prev.pauseHintPulse + 1,
        }))
        if (dcRef.current?.readyState === 'open') {
          try {
            dcRef.current.send(JSON.stringify({ type: 'setPaused', paused: true }))
          } catch {
            // Ignore
          }
        }
        return
      }

      // Turn off rear hardware torch cleanly before disabling the track so LED & UI state stay synced
      if (nextPaused && facingRef.current === 'environment' && torchOnRef.current) {
        torchOnRef.current = false
        setState((prev) => ({ ...prev, torchOn: false }))
        void track
          .applyConstraints({ advanced: [{ torch: false } as TorchConstraintSet] })
          .catch(() => undefined)
        pushCapabilities()
      }

      pausedRef.current = nextPaused
      track.enabled = !nextPaused
      setState((prev) => ({
        ...prev,
        paused: nextPaused,
        pauseHintKind: nextPaused ? prev.pauseHintKind : null,
      }))
      if (notifyDesktop && dcRef.current?.readyState === 'open') {
        try {
          dcRef.current.send(JSON.stringify({ type: 'setPaused', paused: nextPaused }))
        } catch {
          // Ignore
        }
      }
    },
    [pushCapabilities],
  )

  const dismissPauseHint = useCallback(() => {
    setState((prev) => (prev.pauseHintKind === null ? prev : { ...prev, pauseHintKind: null }))
  }, [])

  const attachRealCamera = useCallback(
    async (gen: number, autoUnpause: boolean): Promise<boolean> => {
      if (cameraAttachInFlightRef.current) return false
      const sender = senderRef.current
      if (!sender || gen !== genRef.current) return false

      cameraAttachInFlightRef.current = true
      try {
        const facing = facingRef.current
        appendLog(`opening ${facing === 'environment' ? 'rear' : 'front'} camera...`)
        const opened = await openCameraTrack(facing, presetRef.current, lowLatencyRef.current)
        if (gen !== genRef.current) {
          opened.stream.getTracks().forEach((t) => t.stop())
          return false
        }

        const newStream = opened.stream
        const newTrack = opened.track
        const nextPaused = !autoUnpause
        newTrack.enabled = !nextPaused

        const oldStream = streamRef.current
        await sender.replaceTrack(newTrack)

        // Update refs BEFORE stopping the placeholder track so its 'ended' event never triggers disconnect.
        streamRef.current = newStream
        trackRef.current = newTrack
        usingPlaceholderTrackRef.current = false
        cameraPermissionBlockedRef.current = false
        pausedRef.current = nextPaused
        facingRef.current = opened.facing
        activeDeviceIdRef.current = opened.deviceId
        oldStream?.getTracks().forEach((t) => t.stop())
        attachTrackEndedListener(newTrack, gen)

        if (previewRef.current) {
          previewRef.current.srcObject = newStream
          previewRef.current.play().catch(() => undefined)
        }

        const torchSupported = detectTorch(newTrack)
        torchSupportedRef.current = torchSupported
        torchOnRef.current = false

        const profile = QUALITY_PROFILES[presetRef.current] ?? QUALITY_PROFILES.auto
        const maxSensor = getKnownSensorBounds(opened.deviceId, opened.facing).maxFps
        const targetFps = maxSensor ? Math.min(profile.fps, maxSensor) : profile.fps
        await applySenderEncoding(sender, profile.maxBitrate, targetFps, lowLatencyRef.current)

        setState((prev) => ({
          ...prev,
          facing: opened.facing,
          torchSupported,
          torchOn: false,
          paused: nextPaused,
          cameraPermissionBlocked: false,
          pauseHintKind: nextPaused ? 'unpause' : null,
          pauseHintPulse: nextPaused ? prev.pauseHintPulse + 1 : prev.pauseHintPulse,
        }))
        void refreshLenses(newTrack, gen, opened.deviceId)

        if (dcRef.current?.readyState === 'open') {
          try {
            dcRef.current.send(JSON.stringify({ type: 'setPaused', paused: nextPaused }))
          } catch {
            // Ignore
          }
        }
        return true
      } catch (err) {
        if (gen !== genRef.current) return false
        const classified = classifyMediaError(err)
        const isTransientAbort =
          err instanceof DOMException &&
          (err.name === 'AbortError' || /shutdown/i.test(err.message))
        if (classified.kind === 'permission_denied' || isTransientAbort) {
          appendLog(
            isTransientAbort
              ? 'camera permission request interrupted — staying connected paused'
              : 'camera permission denied — staying connected paused',
            'warn',
          )
          cameraPermissionBlockedRef.current = classified.kind === 'permission_denied'
          pausedRef.current = true
          setState((prev) => ({
            ...prev,
            paused: true,
            cameraPermissionBlocked: classified.kind === 'permission_denied',
            pauseHintKind: classified.kind === 'permission_denied' ? 'permission' : 'unpause',
            pauseHintPulse: prev.pauseHintPulse + 1,
          }))
          if (dcRef.current?.readyState === 'open') {
            try {
              dcRef.current.send(JSON.stringify({ type: 'setPaused', paused: true }))
            } catch {
              // Ignore
            }
          }
          return false
        }

        appendLog(`camera error: ${classified.message}`, 'error')
        stopAllMediaAndPeer()
        setState((prev) => ({
          ...prev,
          phase: 'error',
          reconnecting: false,
          paused: false,
          cameraPermissionBlocked: false,
          pauseHintKind: null,
          errorKind: classified.kind,
          errorMessage: classified.message,
        }))
        return false
      } finally {
        cameraAttachInFlightRef.current = false
      }
    },
    [
      appendLog,
      applySenderEncoding,
      attachTrackEndedListener,
      getKnownSensorBounds,
      openCameraTrack,
      previewRef,
      refreshLenses,
      stopAllMediaAndPeer,
    ],
  )

  const setFacing = useCallback((facing: FacingMode) => {
    facingRef.current = facing
    setState((prev) => ({ ...prev, facing }))
  }, [])

  const startStreamingInternal = useCallback(
    async (opts?: {
      facing?: FacingMode
      pairedPc?: PairedPc
      reuseStream?: boolean
      isAutoReconnect?: boolean
      startPaused?: boolean
    }) => {
      const gen = ++genRef.current
      const isAutoReconnect = Boolean(opts?.isAutoReconnect)
      const wantStartPaused = Boolean(opts?.startPaused)
      const activePaired =
        opts?.pairedPc ??
        (target.kind === 'paired' ? target.pc : activePairedPcRef.current)
      const usePairedKnock = Boolean(opts?.pairedPc || target.kind === 'paired' || isAutoReconnect)

      if (usePairedKnock && activePaired) {
        activePairedPcRef.current = activePaired
      }

      const canReuse =
        Boolean(opts?.reuseStream) &&
        !usingPlaceholderTrackRef.current &&
        Boolean(streamRef.current) &&
        Boolean(trackRef.current) &&
        trackRef.current?.readyState === 'live'

      if (canReuse) {
        closePeerOnly()
      } else {
        stopAllMediaAndPeer()
        if (!isAutoReconnect) {
          autoReconnectAttemptsRef.current = 0
        }
      }
      hasBeenLiveRef.current = false
      autoUnpauseAfterCameraRef.current = !wantStartPaused

      const facing = opts?.facing ?? facingRef.current
      facingRef.current = facing

      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setState((prev) => ({
          ...prev,
          phase: 'error',
          reconnecting: false,
          errorKind: 'insecure_context',
          errorMessage: 'Phone browsers require HTTPS to access the camera.',
        }))
        return
      }

      const permState = canReuse ? 'granted' : await queryCameraPermissionState()
      if (gen !== genRef.current) return
      const deferCameraUntilConnected = !canReuse && (wantStartPaused || permState !== 'granted')
      const initialPaused = canReuse ? pausedRef.current : deferCameraUntilConnected
      pausedRef.current = initialPaused

      setState((prev) => ({
        ...prev,
        phase: 'connecting',
        reconnecting: isAutoReconnect,
        pairedPc: activePaired ?? prev.pairedPc,
        errorKind: null,
        errorMessage: null,
        facing,
        ...(canReuse
          ? {}
          : {
              torchSupported: false,
              torchOn: false,
              ringLight: { ...ringLightRef.current, enabled: false },
              paused: initialPaused,
              cameraPermissionBlocked: false,
              pauseHintKind: null,
            }),
        stats: null,
      }))

      try {
        let stream: MediaStream
        let track: MediaStreamTrack
        if (canReuse && streamRef.current && trackRef.current) {
          stream = streamRef.current
          track = trackRef.current
        } else if (deferCameraUntilConnected) {
          const placeholder = createPausedPlaceholderStream()
          stream = placeholder.stream
          track = placeholder.track
          streamRef.current = stream
          trackRef.current = track
          usingPlaceholderTrackRef.current = true
          pausedRef.current = true
          appendLog(
            wantStartPaused
              ? 'connecting paused (camera will prompt once connected)...'
              : 'connecting paused pending camera permission...',
          )
        } else {
          appendLog(`opening ${facing === 'environment' ? 'rear' : 'front'} camera...`)
          try {
            const opened = await openCameraTrack(
              facing,
              presetRef.current,
              lowLatencyRef.current,
            )
            stream = opened.stream
            track = opened.track

            if (gen !== genRef.current) {
              stream.getTracks().forEach((t) => t.stop())
              return
            }

            streamRef.current = stream
            trackRef.current = track
            usingPlaceholderTrackRef.current = false
            activeDeviceIdRef.current = opened.deviceId

            const torchSupported = detectTorch(track)
            torchSupportedRef.current = torchSupported
            torchOnRef.current = false
            const initialCaps = buildCurrentCaps()
            setState((prev) => ({
              ...prev,
              torchSupported,
              torchOn: false,
              capabilities: initialCaps,
            }))
            void refreshLenses(track, gen)

            if (previewRef.current) {
              previewRef.current.srcObject = stream
              previewRef.current.play().catch(() => undefined)
            }
          } catch (openErr) {
            const classified = classifyMediaError(openErr)
            if (classified.kind !== 'permission_denied') throw openErr
            const placeholder = createPausedPlaceholderStream()
            stream = placeholder.stream
            track = placeholder.track
            streamRef.current = stream
            trackRef.current = track
            usingPlaceholderTrackRef.current = true
            cameraPermissionBlockedRef.current = true
            pausedRef.current = true
            setState((prev) => ({
              ...prev,
              paused: true,
              cameraPermissionBlocked: true,
            }))
            appendLog('camera permission blocked — connecting paused...', 'warn')
          }
        }

        const attemptAutoReconnect = (reason: string): boolean => {
          const savedPc = activePairedPcRef.current
          if (
            !savedPc ||
            document.visibilityState !== 'visible' ||
            autoReconnectAttemptsRef.current >= MAX_AUTO_RECONNECT_ATTEMPTS ||
            !trackRef.current ||
            trackRef.current.readyState !== 'live'
          ) {
            return false
          }
          autoReconnectAttemptsRef.current += 1
          const attemptNum = autoReconnectAttemptsRef.current
          appendLog(
            `${reason} — auto-reconnecting to ${savedPc.pcName} (${attemptNum}/${MAX_AUTO_RECONNECT_ATTEMPTS})...`,
            'warn',
          )
          closePeerOnly()
          setState((prev) => ({ ...prev, phase: 'connecting', reconnecting: true }))
          autoReconnectTimerRef.current = window.setTimeout(() => {
            autoReconnectTimerRef.current = null
            if (gen === genRef.current) {
              void startStreamFnRef.current?.({
                pairedPc: savedPc,
                reuseStream: true,
                isAutoReconnect: true,
              })
            }
          }, 900)
          return true
        }

        let activeSid: string
        let offer: string
        let networkMismatch: boolean

        if (usePairedKnock && activePaired) {
          appendLog(`knocking paired PC ${activePaired.pcName}...`)
          const knock = await knockPairedPc(activePaired)
          if (gen !== genRef.current) return

          if (!knock.ok) {
            if (knock.reason === 'revoked') {
              removePairedPc(activePaired.pairId)
              activePairedPcRef.current = null
              stopAllMediaAndPeer()
              setState((prev) => ({
                ...prev,
                phase: 'error',
                reconnecting: false,
                pairedPc: null,
                errorKind: 'pair_revoked',
                errorMessage: `${activePaired.pcName} removed this device. Scan a fresh QR code to pair again.`,
              }))
              return
            }
            if (isAutoReconnect && attemptAutoReconnect(`knock failed (${knock.reason})`)) {
              return
            }
            if (isAutoReconnect) {
              stopAllMediaAndPeer()
              setState((prev) => ({
                ...prev,
                phase: 'disconnected',
                reconnecting: false,
                torchSupported: false,
                torchOn: false,
                ringLight: ringLightRef.current,
                paused: false,
              }))
              return
            }
            stopAllMediaAndPeer()
            if (knock.reason === 'offline') {
              setState((prev) => ({
                ...prev,
                phase: 'error',
                reconnecting: false,
                errorKind: 'pc_offline',
                errorMessage: `${activePaired.pcName} appears to be offline. Make sure Webmera is running on your PC and try again.`,
              }))
              return
            }
            if (knock.reason === 'busy') {
              setState((prev) => ({
                ...prev,
                phase: 'error',
                reconnecting: false,
                errorKind: 'pc_busy',
                errorMessage: `${activePaired.pcName} is already streaming with another camera.`,
              }))
              return
            }
            if (knock.reason === 'timeout') {
              setState((prev) => ({
                ...prev,
                phase: 'error',
                reconnecting: false,
                errorKind: 'network',
                errorMessage: `${activePaired.pcName} did not respond in time. Try again.`,
              }))
              return
            }
            if (knock.reason === 'network') {
              setState((prev) => ({
                ...prev,
                phase: 'error',
                reconnecting: false,
                errorKind: 'network',
                errorMessage: 'Could not reach the signaling server.',
              }))
              return
            }
            throw new Error(`Reconnect failed (HTTP ${knock.status})`)
          }

          activeSid = knock.sid
          offer = knock.offer
          networkMismatch = knock.networkMismatch
        } else {
          if (target.kind !== 'qr') return
          const offerResult = await fetchSessionOffer(target.sid)
          if (gen !== genRef.current) return

          if (!offerResult.ok) {
            if (offerResult.reason === 'expired') {
              stopAllMediaAndPeer()
              setState((prev) => ({
                ...prev,
                phase: 'error',
                reconnecting: false,
                errorKind: 'expired',
                errorMessage: 'This QR code has expired or was already used.',
              }))
              return
            }
            if (offerResult.reason === 'http_error') {
              throw new Error(`Offer request failed (HTTP ${offerResult.status})`)
            }
            stopAllMediaAndPeer()
            setState((prev) => ({
              ...prev,
              phase: 'error',
              reconnecting: false,
              errorKind: 'network',
              errorMessage: 'Could not reach the signaling server.',
            }))
            return
          }

          activeSid = target.sid
          offer = offerResult.offer
          networkMismatch = offerResult.networkMismatch
        }

        if (networkMismatch) {
          appendLog('server detected different external networks for PC and phone', 'warn')
          stopAllMediaAndPeer()
          setState((prev) => ({
            ...prev,
            phase: 'error',
            reconnecting: false,
            errorKind: 'different_network',
            errorMessage:
              'Your phone and PC appear to be on different networks (e.g., cellular vs Wi-Fi or VPN). Connect both to the same Wi-Fi and tap Try again.',
          }))
          return
        }

        const pc = new RTCPeerConnection({ iceServers: [] })
        pcRef.current = pc

        const sender = pc.addTrack(track, stream)
        senderRef.current = sender

        const clearConnectTimeout = () => {
          if (connectTimeoutRef.current !== null) {
            window.clearTimeout(connectTimeoutRef.current)
            connectTimeoutRef.current = null
          }
        }

        const clearDisconnectGrace = () => {
          if (disconnectGraceTimerRef.current !== null) {
            window.clearTimeout(disconnectGraceTimerRef.current)
            disconnectGraceTimerRef.current = null
          }
        }

        const handleNetworkConnectFailure = (reason: string) => {
          if (gen !== genRef.current) return
          if (isAutoReconnect && attemptAutoReconnect(reason)) return
          appendLog(reason, 'warn')
          stopAllMediaAndPeer()
          if (isAutoReconnect) {
            setState((prev) => ({
              ...prev,
              phase: 'disconnected',
              reconnecting: false,
              torchSupported: false,
              torchOn: false,
              ringLight: ringLightRef.current,
              paused: false,
            }))
            return
          }
          setState((prev) => ({
            ...prev,
            phase: 'error',
            reconnecting: false,
            errorKind: 'different_network',
            errorMessage:
              'Could not connect directly to your PC over LAN. Make sure both devices are on the same Wi-Fi network (and disable VPN or guest Wi-Fi isolation), then try again.',
          }))
        }

        const handleDisconnect = (reason: string, allowAutoReconnect = false) => {
          if (gen !== genRef.current) return
          if (!hasBeenLiveRef.current) {
            handleNetworkConnectFailure(reason)
            return
          }
          if (allowAutoReconnect && attemptAutoReconnect(reason)) {
            return
          }
          appendLog(reason, 'warn')
          stopAllMediaAndPeer()
          setState((prev) => ({
            ...prev,
            phase: 'disconnected',
            reconnecting: false,
            torchSupported: false,
            torchOn: false,
            ringLight: ringLightRef.current,
            paused: false,
          }))
        }

        let postConnectCameraTriggered = false
        let answerPosted = false
        const triggerPostConnectCamera = () => {
          if (!usingPlaceholderTrackRef.current || postConnectCameraTriggered || !answerPosted) {
            return
          }
          postConnectCameraTriggered = true
          if (cameraPermissionBlockedRef.current) {
            setState((prev) => ({
              ...prev,
              paused: true,
              cameraPermissionBlocked: true,
              pauseHintKind: 'permission',
              pauseHintPulse: prev.pauseHintPulse + 1,
            }))
          } else {
            // Strip one-time ?s=... BEFORE opening the permission dialog so Chromium never aborts
            // getUserMedia() with "Failed due to shutdown" on a mid-prompt history.replaceState().
            if (window.location.search.includes('s=')) {
              window.history.replaceState(null, '', '/')
            }
            void attachRealCamera(gen, autoUnpauseAfterCameraRef.current)
          }
        }
        const markConnected = (fromConnectionState = false) => {
          clearConnectTimeout()
          clearDisconnectGrace()
          hasBeenLiveRef.current = true
          autoReconnectAttemptsRef.current = 0
          acquireWakeLock()
          setState((prev) =>
            prev.phase === 'live' && !prev.reconnecting
              ? prev
              : { ...prev, phase: 'live', reconnecting: false },
          )
          if (fromConnectionState) {
            triggerPostConnectCamera()
          }
        }

        pc.addEventListener('icegatheringstatechange', () => {
          if (gen === genRef.current) appendLog(`iceGatheringState: ${pc.iceGatheringState}`)
        })
        pc.addEventListener('iceconnectionstatechange', () => {
          if (gen !== genRef.current) return
          appendLog(`iceConnectionState: ${pc.iceConnectionState}`)
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            markConnected()
          } else if (pc.iceConnectionState === 'disconnected' && hasBeenLiveRef.current) {
            if (disconnectGraceTimerRef.current === null) {
              disconnectGraceTimerRef.current = window.setTimeout(() => {
                disconnectGraceTimerRef.current = null
                if (
                  gen === genRef.current &&
                  pc.iceConnectionState !== 'connected' &&
                  pc.iceConnectionState !== 'completed'
                ) {
                  handleDisconnect('ICE connection lost', true)
                }
              }, LIVE_DISCONNECT_GRACE_MS)
            }
          } else if (pc.iceConnectionState === 'failed') {
            handleDisconnect('ICE failed', true)
          } else if (pc.iceConnectionState === 'closed') {
            handleDisconnect('ICE closed', false)
          }
        })
        pc.addEventListener('connectionstatechange', () => {
          if (gen !== genRef.current) return
          appendLog(`connectionState: ${pc.connectionState}`)
          if (pc.connectionState === 'connected') {
            markConnected(true)
          } else if (pc.connectionState === 'disconnected' && hasBeenLiveRef.current) {
            if (disconnectGraceTimerRef.current === null) {
              disconnectGraceTimerRef.current = window.setTimeout(() => {
                disconnectGraceTimerRef.current = null
                if (gen === genRef.current && pc.connectionState !== 'connected') {
                  handleDisconnect('peer connection lost', true)
                }
              }, LIVE_DISCONNECT_GRACE_MS)
            }
          } else if (pc.connectionState === 'failed') {
            handleDisconnect('peer failed', true)
          } else if (pc.connectionState === 'closed') {
            handleDisconnect('peer closed', false)
          }
        })

        onTrackEndedRef.current = () => handleDisconnect('camera track ended by system', false)
        if (!usingPlaceholderTrackRef.current) {
          attachTrackEndedListener(track, gen)
        }

        pc.addEventListener('datachannel', (event) => {
          const channel = event.channel
          if (channel.label !== 'control') return
          dcRef.current = channel
          appendLog('control channel connected')

          const onChannelOpen = () => {
            if (gen !== genRef.current) return
            pushCapabilities()
            if (pausedRef.current) {
              try {
                channel.send(JSON.stringify({ type: 'setPaused', paused: true }))
              } catch {
                // Ignore transient channel errors
              }
            }
            void detectFriendlyDeviceNameAsync().then((deviceName) => {
              if (gen !== genRef.current || channel.readyState !== 'open') return
              try {
                channel.send(
                  JSON.stringify({
                    type: 'pairHello',
                    deviceName,
                    pairId: activePairedPcRef.current?.pairId ?? undefined,
                  }),
                )
              } catch {
                // Ignore transient channel errors
              }
            })
          }
          if (channel.readyState === 'open') {
            onChannelOpen()
          } else {
            channel.addEventListener('open', onChannelOpen)
          }

          channel.addEventListener('message', (msgEvent) => {
            if (gen !== genRef.current) return
            try {
              const msg = JSON.parse(String(msgEvent.data)) as {
                type?: string
                t?: number
                preset?: QualityPreset
                lowLatency?: boolean
                maxBitrate?: number
                facing?: FacingMode
                deviceId?: string
                enabled?: boolean
                ringLight?: Partial<RingLightConfig>
                mirrored?: boolean
                rotation?: VideoRotation
                fitMode?: VideoFitMode
                paused?: boolean
                latencyMs?: number | null
                rttMs?: number | null
                bufferMs?: number | null
                hostId?: string
                pairId?: string
                pairSecret?: string | null
                pcName?: string
              }

              if (msg.type === 'paired' && msg.hostId && msg.pairId) {
                const now = Date.now()
                const pcName =
                  typeof msg.pcName === 'string' && msg.pcName.trim()
                    ? msg.pcName.trim()
                    : activePairedPcRef.current?.pcName ?? 'Windows PC'
                if (typeof msg.pairSecret === 'string' && msg.pairSecret.length >= 16) {
                  const saved: PairedPc = {
                    hostId: msg.hostId,
                    pairId: msg.pairId,
                    pairSecret: msg.pairSecret,
                    pcName,
                    lastConnectedAt: now,
                  }
                  upsertPairedPc(saved)
                  activePairedPcRef.current = saved
                  setState((prev) => ({ ...prev, pairedPc: saved }))
                  appendLog(`saved pairing for ${pcName}`)
                } else {
                  const updated = updatePairedPcMeta(msg.pairId, { pcName, lastConnectedAt: now })
                  if (updated) {
                    activePairedPcRef.current = updated
                    setState((prev) => ({ ...prev, pairedPc: updated }))
                  }
                }
                // Strip one-time ?s=... QR token once paired (skip if a permission dialog is open so Chromium won't abort it)
                if (!cameraAttachInFlightRef.current && window.location.search.includes('s=')) {
                  window.history.replaceState(null, '', '/')
                }
                return
              }

              if (msg.type === 'ping' && typeof msg.t === 'number') {
                if (channel.readyState === 'open') {
                  channel.send(JSON.stringify({ type: 'pong', t: msg.t }))
                }
                return
              }

              if (msg.type === 'telemetry') {
                remoteTelemetryRef.current = {
                  latencyMs: typeof msg.latencyMs === 'number' ? msg.latencyMs : null,
                  rttMs: typeof msg.rttMs === 'number' ? msg.rttMs : null,
                  bufferMs: typeof msg.bufferMs === 'number' ? msg.bufferMs : null,
                }
                return
              }

              if (msg.type === 'transform') {
                setState((prev) => ({
                  ...prev,
                  remoteMirrored:
                    typeof msg.mirrored === 'boolean' ? msg.mirrored : prev.remoteMirrored,
                  remoteRotation:
                    msg.rotation === 0 ||
                    msg.rotation === 90 ||
                    msg.rotation === 180 ||
                    msg.rotation === 270
                      ? msg.rotation
                      : prev.remoteRotation,
                  remoteFitMode:
                    msg.fitMode === 'cover' || msg.fitMode === 'contain'
                      ? msg.fitMode
                      : prev.remoteFitMode,
                }))
                return
              }

              if (msg.type === 'setPaused' && typeof msg.paused === 'boolean') {
                setPausedState(msg.paused, false)
                return
              }

              if (
                msg.type === 'flipCamera' &&
                (msg.facing === 'environment' || msg.facing === 'user')
              ) {
                void switchFacing(msg.facing)
                return
              }

              if (msg.type === 'selectLens' && typeof msg.deviceId === 'string' && msg.deviceId) {
                void switchLens(msg.deviceId)
                return
              }

              if (msg.type === 'setFlash' && typeof msg.enabled === 'boolean') {
                void setFlashEnabled(msg.enabled)
                return
              }

              if (msg.type === 'setRingLight' && msg.ringLight) {
                updateRingLight(msg.ringLight)
                return
              }

              if (msg.type === 'quality' && msg.preset && VALID_PRESETS.includes(msg.preset)) {
                const nextLowLatency = msg.lowLatency ?? true
                if (msg.preset !== presetRef.current || nextLowLatency !== lowLatencyRef.current) {
                  void reconfigureLiveQuality(msg.preset, nextLowLatency, false)
                }
                return
              }

              if (
                msg.type === 'bitrateHint' &&
                typeof msg.maxBitrate === 'number' &&
                presetRef.current === 'auto' &&
                senderRef.current
              ) {
                const maxSensor = getKnownSensorBounds(
                  activeDeviceIdRef.current,
                  facingRef.current,
                ).maxFps
                const targetFps = maxSensor
                  ? Math.min(QUALITY_PROFILES.auto.fps, maxSensor)
                  : QUALITY_PROFILES.auto.fps
                void applySenderEncoding(
                  senderRef.current,
                  msg.maxBitrate,
                  targetFps,
                  lowLatencyRef.current,
                )
              }
            } catch {
              // Ignore malformed control messages
            }
          })

          channel.addEventListener('close', () => {
            if (gen === genRef.current && hasBeenLiveRef.current) {
              handleDisconnect('desktop closed session')
            }
          })
        })

        let lastSample: { t: number; bytes: number; frames: number } | null = null
        statsTimerRef.current = window.setInterval(async () => {
          if (gen !== genRef.current) return
          try {
            const report = await pc.getStats()
            let outbound: RTCOutboundRtpStreamStats | null = null
            report.forEach((entry) => {
              if (
                entry.type === 'outbound-rtp' &&
                (entry as RTCOutboundRtpStreamStats).kind === 'video'
              ) {
                outbound = entry as RTCOutboundRtpStreamStats
              }
            })

            let fps: number | null = null
            let kbps: number | null = null
            let codec: string | null = null
            let qualityLimitation: string | null = null
            const activeTrack = trackRef.current
            const tSettings = activeTrack?.getSettings()

            if (outbound) {
              const rtp = outbound as RTCOutboundRtpStreamStats & {
                framesPerSecond?: number
                framesEncoded?: number
                bytesSent?: number
                codecId?: string
                qualityLimitationReason?: string
              }
              const now = performance.now()
              if (typeof rtp.framesPerSecond === 'number') fps = rtp.framesPerSecond
              if (typeof rtp.qualityLimitationReason === 'string') {
                qualityLimitation = rtp.qualityLimitationReason
              }
              if (typeof rtp.codecId === 'string') {
                const codecEntry = report.get(rtp.codecId) as { mimeType?: string } | undefined
                if (typeof codecEntry?.mimeType === 'string' && codecEntry.mimeType.length > 0) {
                  codec = codecEntry.mimeType
                }
              }
              const bytes = rtp.bytesSent ?? 0
              const frames = rtp.framesEncoded ?? 0
              if (lastSample) {
                const dt = (now - lastSample.t) / 1000
                if (dt > 0) {
                  kbps = ((bytes - lastSample.bytes) * 8) / dt / 1000
                  if (fps === null) fps = (frames - lastSample.frames) / dt
                }
              }
              lastSample = { t: now, bytes, frames }
            }

            const telem = remoteTelemetryRef.current
            setState((prev) => ({
              ...prev,
              stats: {
                width: tSettings?.width ?? 0,
                height: tSettings?.height ?? 0,
                fps,
                captureFps: typeof tSettings?.frameRate === 'number' ? tSettings.frameRate : null,
                maxSensorFps: sensorBoundsByFacingRef.current[facingRef.current].maxFps,
                kbps,
                codec,
                latencyMs: telem.latencyMs,
                rttMs: telem.rttMs,
                bufferMs: telem.bufferMs,
                qualityLimitation,
                preset: presetRef.current,
                lowLatency: lowLatencyRef.current,
                connectionState: pc.connectionState,
                iceConnectionState: pc.iceConnectionState,
              },
            }))
          } catch {
            // Ignore stats errors during teardown
          }
        }, 1000)

        await pc.setRemoteDescription({ type: 'offer', sdp: offer })
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        await waitForIceComplete(pc)
        if (gen !== genRef.current) return

        const profile = QUALITY_PROFILES[presetRef.current]
        const maxSensor = sensorBoundsByFacingRef.current[facing].maxFps
        const targetFps = maxSensor ? Math.min(profile.fps, maxSensor) : profile.fps
        await applySenderEncoding(sender, profile.maxBitrate, targetFps, lowLatencyRef.current)

        const sdp = pc.localDescription?.sdp
        if (!sdp) throw new Error('No local SDP after ICE gathering')

        const candidates = sdp.split(/\r?\n/).filter((line) => line.startsWith('a=candidate:'))
        appendLog(
          `answer ready (${candidates.length} ICE candidate${candidates.length === 1 ? '' : 's'})`,
        )
        if (candidates.some((line) => line.includes('.local'))) {
          appendLog('warning: answer contains .local (mDNS) candidates', 'warn')
        }

        const answerResult = await postSessionAnswer(activeSid, sdp)
        if (gen !== genRef.current) return

        if (!answerResult.ok) {
          if (answerResult.reason === 'expired') {
            stopAllMediaAndPeer()
            setState((prev) => ({
              ...prev,
              phase: 'error',
              errorKind: 'expired',
              errorMessage: 'Session expired before the answer could be sent.',
            }))
            return
          }
          if (answerResult.reason === 'already_used') {
            stopAllMediaAndPeer()
            setState((prev) => ({
              ...prev,
              phase: 'error',
              errorKind: 'already_used',
              errorMessage: 'This session was already claimed by another device.',
            }))
            return
          }
          if (answerResult.reason === 'network') {
            stopAllMediaAndPeer()
            setState((prev) => ({
              ...prev,
              phase: 'error',
              errorKind: 'network',
              errorMessage: 'Could not reach the signaling server to send the connection answer.',
            }))
            return
          }
          throw new Error(`Answer upload failed (HTTP ${answerResult.status})`)
        }

        const offerSubnets = extractPrivateIpv4Subnets(offer)
        const answerSubnets = extractPrivateIpv4Subnets(sdp)
        if (
          offerSubnets.length > 0 &&
          answerSubnets.length > 0 &&
          !offerSubnets.some((sub) => answerSubnets.includes(sub))
        ) {
          appendLog(
            `warning: no shared LAN subnet (PC=${offerSubnets.join(',')} vs phone=${answerSubnets.join(',')})`,
            'warn',
          )
        }

        answerPosted = true
        appendLog('answer sent, connecting on LAN...')
        if (pc.connectionState === 'connected') {
          triggerPostConnectCamera()
        }

        // Fast LAN connect timeout — same-Wi-Fi WebRTC connects in <500ms; if 6s passes,
        // the devices are almost certainly on different networks or blocked by AP isolation.
        clearConnectTimeout()
        connectTimeoutRef.current = window.setTimeout(() => {
          connectTimeoutRef.current = null
          if (gen === genRef.current && !hasBeenLiveRef.current) {
            handleNetworkConnectFailure('LAN connection timed out after 6s')
          }
        }, LAN_CONNECT_TIMEOUT_MS)
      } catch (err) {
        if (gen !== genRef.current) return
        stopAllMediaAndPeer()
        const classified = classifyMediaError(err)
        appendLog(`error: ${classified.message}`, 'error')
        setState((prev) => ({
          ...prev,
          phase: 'error',
          reconnecting: false,
          errorKind: classified.kind,
          errorMessage: classified.message,
        }))
      }
    },
    [
      acquireWakeLock,
      appendLog,
      applySenderEncoding,
      attachRealCamera,
      attachTrackEndedListener,
      buildCurrentCaps,
      closePeerOnly,
      getKnownSensorBounds,
      openCameraTrack,
      previewRef,
      pushCapabilities,
      reconfigureLiveQuality,
      refreshLenses,
      setFlashEnabled,
      setPausedState,
      stopAllMediaAndPeer,
      switchFacing,
      switchLens,
      target,
      updateRingLight,
    ],
  )

  startStreamFnRef.current = startStreamingInternal

  const startStreaming = useCallback(
    (requestedFacing?: FacingMode) => startStreamingInternal({ facing: requestedFacing }),
    [startStreamingInternal],
  )

  const reconnectPaired = useCallback(
    (overridePc?: PairedPc) => {
      const pc = overridePc ?? activePairedPcRef.current
      if (!pc) return Promise.resolve()
      return startStreamingInternal({ pairedPc: pc })
    },
    [startStreamingInternal],
  )

  const setQuality = useCallback(
    (preset: QualityPreset, lowLatency?: boolean) => {
      const nextLowLatency = lowLatency ?? lowLatencyRef.current
      void reconfigureLiveQuality(preset, nextLowLatency, true)
    },
    [reconfigureLiveQuality],
  )

  const togglePause = useCallback(() => {
    if (cameraPermissionBlockedRef.current || usingPlaceholderTrackRef.current) {
      void queryCameraPermissionState().then((permState) => {
        if (permState === 'granted' || permState === 'prompt') {
          void attachRealCamera(genRef.current, true)
        } else {
          setState((prev) => ({
            ...prev,
            paused: true,
            cameraPermissionBlocked: true,
            pauseHintKind: 'permission',
            pauseHintPulse: prev.pauseHintPulse + 1,
          }))
        }
      })
      return
    }
    setPausedState(!pausedRef.current, true)
  }, [attachRealCamera, setPausedState])

  const disconnect = useCallback(() => {
    genRef.current += 1
    autoReconnectAttemptsRef.current = MAX_AUTO_RECONNECT_ATTEMPTS
    appendLog('disconnected by user')
    sendBye()
    stopAllMediaAndPeer()
    setState((prev) => ({
      ...prev,
      phase: 'disconnected',
      reconnecting: false,
      torchSupported: false,
      torchOn: false,
      ringLight: ringLightRef.current,
      paused: false,
    }))
  }, [appendLog, sendBye, stopAllMediaAndPeer])

  const targetKey =
    target.kind === 'paired'
      ? `paired:${target.pc.pairId}`
      : `qr:${target.sid}:${target.autoStart ? '1' : '0'}`

  useEffect(() => {
    const gen = ++genRef.current
    stopAllMediaAndPeer()
    autoReconnectAttemptsRef.current = 0

    if (target.kind === 'paired') {
      activePairedPcRef.current = target.pc
      setState((prev) => ({
        ...prev,
        pairedPc: target.pc,
        phase: 'connecting',
        reconnecting: false,
        errorKind: null,
        errorMessage: null,
        stats: null,
      }))
      void startStreamingInternal({ pairedPc: target.pc })
      return () => {
        genRef.current += 1
        stopAllMediaAndPeer()
      }
    }

    const sid = target.sid
    activePairedPcRef.current = null

    if (!isValidSid(sid)) {
      setState((prev) => ({
        ...prev,
        pairedPc: null,
        phase: 'error',
        reconnecting: false,
        errorKind: 'invalid_code',
        errorMessage: 'This session code is not valid.',
      }))
      return () => {
        genRef.current += 1
        stopAllMediaAndPeer()
      }
    }

    setState((prev) => ({
      ...prev,
      pairedPc: null,
      phase: 'checking',
      reconnecting: false,
      errorKind: null,
      errorMessage: null,
      stats: null,
    }))

    void fetchSessionOffer(sid).then((res) => {
      if (gen !== genRef.current) return
      if (!res.ok) {
        if (res.reason === 'expired') {
          setState((prev) => ({
            ...prev,
            phase: 'error',
            errorKind: 'expired',
            errorMessage: 'This QR code has expired or was already used.',
          }))
          return
        }
        if (res.reason === 'http_error') {
          setState((prev) => ({
            ...prev,
            phase: 'error',
            errorKind: 'network',
            errorMessage: `Server returned HTTP ${res.status}.`,
          }))
          return
        }
        setState((prev) => ({
          ...prev,
          phase: 'error',
          errorKind: 'network',
          errorMessage: 'Could not reach the signaling server.',
        }))
        return
      }

      if (res.networkMismatch) {
        setState((prev) => ({
          ...prev,
          phase: 'error',
          errorKind: 'different_network',
          errorMessage:
            'Your phone and PC appear to be on different networks (e.g., cellular vs Wi-Fi or VPN). Connect both to the same Wi-Fi and tap Try again.',
        }))
        return
      }

      if (target.autoStart) {
        void startStreamingInternal()
      } else {
        void startStreamingInternal({ startPaused: true })
      }
    })

    return () => {
      genRef.current += 1
      stopAllMediaAndPeer()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  useEffect(() => {
    if (
      (state.phase === 'connecting' || state.phase === 'live') &&
      previewRef.current &&
      streamRef.current
    ) {
      if (previewRef.current.srcObject !== streamRef.current) {
        previewRef.current.srcObject = streamRef.current
        previewRef.current.play().catch(() => undefined)
      }
    }
  }, [state.phase, previewRef])

  useEffect(() => {
    const onPageHide = () => {
      genRef.current += 1
      sendBye()
      stopAllMediaAndPeer()
      setState((prev) =>
        prev.phase === 'live' || prev.phase === 'connecting'
          ? {
              ...prev,
              phase: 'disconnected',
              torchSupported: false,
              torchOn: false,
              ringLight: ringLightRef.current,
              paused: false,
            }
          : prev,
      )
    }
    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted && !streamRef.current) {
        setState((prev) =>
          prev.phase === 'live' || prev.phase === 'connecting'
            ? { ...prev, phase: 'disconnected', paused: false }
            : prev,
        )
      }
    }
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('beforeunload', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('beforeunload', onPageHide)
    }
  }, [sendBye, stopAllMediaAndPeer])

  useEffect(() => {
    const md = navigator.mediaDevices
    if (!md?.addEventListener) return
    const onDeviceChange = () => {
      if (trackRef.current) {
        void refreshLenses(trackRef.current, genRef.current)
      }
    }
    md.addEventListener('devicechange', onDeviceChange)
    return () => md.removeEventListener('devicechange', onDeviceChange)
  }, [refreshLenses])

  useEffect(() => {
    if (!state.cameraPermissionBlocked || state.phase !== 'live') return
    let active = true
    let permStatus: PermissionStatus | null = null
    const onChange = () => {
      if (!active || !permStatus) return
      if (permStatus.state === 'granted' && usingPlaceholderTrackRef.current) {
        void attachRealCamera(genRef.current, autoUnpauseAfterCameraRef.current)
      }
    }
    void navigator.permissions
      ?.query?.({ name: 'camera' as PermissionName })
      .then((status) => {
        if (!active) return
        permStatus = status
        status.addEventListener('change', onChange)
      })
      .catch(() => undefined)
    return () => {
      active = false
      permStatus?.removeEventListener('change', onChange)
    }
  }, [state.cameraPermissionBlocked, state.phase, attachRealCamera])

  return {
    ...state,
    wakeLockSupported,
    wakeLockActive,
    setFacing,
    switchFacing,
    switchLens,
    setQuality,
    toggleFlash,
    setFlashEnabled,
    updateRingLight,
    sendDesktopTransform,
    acquireWakeLock,
    startStreaming,
    reconnectPaired,
    flipCamera,
    togglePause,
    dismissPauseHint,
    disconnect,
    clearLogs,
  }
}
