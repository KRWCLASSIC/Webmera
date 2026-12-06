export interface WebTranslations {
  // Common & header
  language: string
  appearance: string
  theme: string
  light: string
  dark: string
  accentColor: string
  customColor: string
  hue: string
  vibrance: string
  hexCode: string
  uiScale: string
  reset: string
  close: string
  back: string
  dismiss: string
  copyLink: string
  copiedLink: string
  open: string

  // Device override footer
  miscategorized: string
  deviceAuto: (detectedLabel: string) => string
  deviceMobile: string
  deviceWindows: string
  deviceLinux: string
  deviceOther: string

  // Desktop PC homepage
  pcHeroTitle: string
  pcHeroLead: string
  downloadForWindows: string
  viewOnGitHub: string
  linuxComingSoon: string
  availableForWindows: string
  desktopMeta: string
  downloadNotePrefix: string
  howItWorks: string
  pcStep1Title: string
  pcStep1Desc: string
  pcStep2Title: string
  pcStep2DescPrefix: string
  pcStep2DescSuffix: string
  pcStep3Title: string
  pcStep3DescPrefix: string
  pcStep3DescSuffix: string

  // Mobile homepage
  revokedNotice: (names: string) => string
  yourPcsTitle: string
  yourPcsSubtitle: string
  refreshStatus: string
  statusOnline: string
  statusInUse: string
  statusChecking: string
  statusOffline: string
  connect: string
  busy: string
  forgetPc: (name: string) => string
  pairAnotherPc: string
  mobileHeroTitle: string
  mobileHeroSubtitle: string
  scanQrCode: string
  mobileStep1Prefix: string
  mobileStep1Strong: string
  mobileStep1Suffix: string
  mobileStep2Prefix: string
  mobileStep2Strong: string
  mobileStep2Suffix: string
  mobileStep3: string
  desktopAppTitle: string
  desktopAppDesc: string
  visitOnPcPrefix: string
  visitOnPcSuffix: string

  // QR scanner
  scannerTitle: string
  cameraUnavailable: string
  goBack: string
  scannerHint: string
  scannerHttpsError: string
  scannerPermissionError: string
  scannerOpenError: string
  scannerOtherServer: (host: string) => string
  scannerInvalidQr: string

  // Session state cards & viewfinder pills
  reconnectingTo: (pcName: string) => string
  reconnecting: string
  connectingTo: (pcName: string) => string
  connectingToPc: string
  connectingShort: string
  videoPaused: string
  checkingSession: string
  checkingSessionDesc: string
  readyTitle: string
  readyDesc: string
  cameraLens: string
  backCamera: string
  frontCamera: string
  startCamera: string
  scanDifferentQr: string
  disconnectedTitle: string
  disconnectedDesc: string
  reconnectTo: (pcName: string) => string
  scanNewQr: string
  backToHome: string
  tryAgain: string

  // Session errors
  errInvalidTitle: string
  errInvalidDesc: string
  errExpiredTitle: string
  errExpiredDesc: string
  errUsedTitle: string
  errUsedDesc: string
  errDiffNetTitle: string
  errDiffNetDesc: string
  errOfflineTitle: string
  errOfflineDesc: string
  errBusyTitle: string
  errBusyDesc: string
  errRevokedTitle: string
  errRevokedDesc: string
  errPermTitle: string
  errPermDesc: string
  errNoCamTitle: string
  errNoCamDesc: string
  errHttpsTitle: string
  errHttpsDesc: string
  errNetworkTitle: string
  errNetworkDesc: string
  errUnknownTitle: string
  errUnknownDesc: string

  // Live viewfinder top bar & dock
  streamDiagnostics: string
  streamDiagnosticsTip: string
  hideInterface: string
  hideInterfaceTip: string
  tapToShowControls: string
  forceLandscape: string
  unlockOrientation: string
  fullscreen: string
  exitFullscreen: string
  fullscreenUnsupported: string
  orientationUnsupported: string
  orientationLockFailed: string
  flip: string
  flipTip: string
  quickSettings: string
  quickSettingsTip: string
  pauseVideo: string
  resumeVideo: string
  pauseCameraTip: string
  resumeCameraTip: string
  unpauseHint: string
  cameraPermissionHint: string
  disconnect: string
  endSessionTip: string
  end: string

  // Quick settings bottom sheet
  camera: string
  backLens: string
  frontLens: string
  backLensNamed: string
  frontLensNamed: string
  moreLenses: string
  flash: string
  ringLight: string
  ringGradient: string
  ringHard: string
  ringFull: string
  ringCoverage: string
  ringStrength: string
  mirror: string
  fit: string
  fill: string
  rotate: string
  quality: string
  qualityAuto: string
  lowLatency: string
  optionUnavailableAria: string
  lockedBySensorRes: (maxP: number) => string
  lockedBySensorFps: (maxFps: number) => string
  display: string
  showStatsPill: string
  diagnostics: string

  // Diagnostics bottom sheet
  resolution: string
  encodeCapture: string
  latency: string
  bitrate: string
  codec: string
  presetCap: string
  maxShort: (fps: number) => string
  limiter: string
  limiterNone: string
  wakeLock: string
  wakeLockUnsupported: string
  wakeLockActive: string
  wakeLockInactive: string
  sessionLog: string
  copy: string
  copied: string
  copyFailed: string
  copyLogsFailedToast: string
  clear: string
  noEvents: string
}
