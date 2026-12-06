export interface Translations {
  // Titlebar & window controls
  close: string
  minimize: string
  maximize: string
  restore: string
  diagnostics: string
  quickSettings: string
  settings: string
  back: string
  dismiss: string

  // Pairing & connection states
  connectPhoneTitle: string
  connectingTitle: string
  errorTitle: string
  preparingShort: string
  connectingShort: string
  serverUnreachable: string
  step1: string
  step2: string
  step3: string
  codeRefreshesIn: (seconds: number) => string
  errorFallback: string
  errorHint: string
  copyLink: string
  copied: string
  refresh: string
  refreshIn: (seconds: number) => string
  retry: string
  retryIn: (seconds: number) => string
  cooldownTitle: string
  cooldownShort: string
  cooldownMessage: (seconds: number) => string
  serverBtn: string

  // Live video controls
  mirror: string
  rotate: string
  fit: string
  fill: string
  pause: string
  resume: string
  end: string
  flipLens: string
  flash: string
  ringLight: string
  backLens: string
  frontLens: string
  cameraLens: string
  backCamera: string
  frontCamera: string
  moreLenses: string
  ringGradient: string
  ringHard: string
  ringFull: string
  ringCoverage: string
  ringStrength: string
  lockedBySensorRes: (maxP: number) => string
  lockedBySensorFps: (maxFps: number) => string
  cameraDisconnected: string
  cameraDisconnectedDesc: string
  connectionTimedOutTitle: string
  connectionTimedOutDesc: string
  reconnectingTitle: string
  reconnectingHint: string
  differentNetworkTitle: string
  differentNetworkDesc: string
  backToHome: string
  disconnectPairedHint: string

  // Settings popup
  appearance: string
  theme: string
  light: string
  dark: string
  accentColor: string
  customColor: string
  hue: string
  saturation: string
  hexCode: string
  language: string
  uiScale: string
  reset: string
  quality: string
  qualityAuto: string
  lowLatency: string
  camera: string
  windowControls: string
  styleMac: string
  styleWinLike: string
  macGlyphs: string
  windowsGlyphs: string
  left: string
  right: string

  // Full settings page
  tabCameraSub: string
  tabDevicesSub: string
  tabStartupSub: string
  networkTab: string
  tabNetworkSub: string
  startupSection: string
  startWithWindows: string
  startWithWindowsDesc: string
  startInTray: string
  startInTrayDesc: string
  closeToTray: string
  closeToTrayDesc: string
  signalingServer: string
  signalingServerDesc: string
  resetDefault: string
  applyReconnect: string

  // Virtual camera setup & management
  vcamSetupTitle: string
  vcamSetupDesc: string
  vcamUpdateTitle: string
  vcamUpdateDesc: string
  vcamInstallAction: string
  vcamUpdateAction: string
  vcamInstalling: string
  vcamNotNow: string
  vcamBadgeSetup: string
  vcamBadgeUpdate: string
  vcamSection: string
  vcamToggle: string
  vcamToggleDesc: string
  vcamDriverTitle: string
  vcamDriverNotInstalledTitle: string
  vcamDriverUpdateTitle: string
  vcamDriverInstalledDesc: string
  vcamDriverNotInstalledDesc: string
  vcamDriverUpdateDesc: string
  vcamUnsupportedDesc: string
  vcamStatusUnsupported: string
  vcamUninstall: string

  // Diagnostics
  resolution: string
  frameRate: string
  bitrate: string
  codec: string
  peerState: string
  latency: string
  jitter: string
  sessionLog: string
  copy: string
  copyFailed: string
  clear: string
  noEvents: string

  // Virtual camera status cards (rendered as HTML -> NV12)
  cardDisconnectedTitle: string
  cardDisconnectedHint: string
  cardPausedTitle: string
  cardPausedHint: string

  // Persistent paired devices
  pairedHint: string
  pairedSection: string
  pairedSectionDesc: string
  thisPcName: string
  thisPcNameDesc: string
  save: string
  cancel: string
  renameDevice: string
  pairedEmpty: string
  pairedConnected: string
  pairedLastUsed: (when: string) => string
  forgetDevice: string
  forgetAllDevices: string

  // App updates
  updatesTab: string
  tabUpdatesSub: string
  updatesSection: string
  currentVersionLabel: (ver: string) => string
  updateCheckBtn: string
  updateChecking: string
  updateUpToDate: string
  updateLastChecked: (when: string) => string
  updateNeverChecked: string
  updateAvailableTitle: (ver: string) => string
  updateAvailableDesc: string
  updateInstallBtn: string
  updateDownloading: (pct: number) => string
  updateInstalling: string
  updateCheckFailed: string
  updateScheduleTitle: string
  updateScheduleDesc: string
  updateScheduleOff: string
  updateScheduleStartup: string
  updateScheduleDaily: string
  updateScheduleWeekly: string
  updateAutoInstallTitle: string
  updateAutoInstallDesc: string
  updatePortableHint: string

  // About tab
  aboutTab: string
  tabAboutSub: string
  aboutTagline: string
  aboutAuthor: string
  aboutCopyVersion: string
  aboutSourceCode: string
  aboutReleases: string
  aboutReportIssue: string
  aboutBuiltWith: string
  aboutCreditSharpCam: string
  aboutCreditNative2WebForms: string
  aboutCreditSipSorcery: string
  aboutCreditReactVite: string
  aboutCreditMaterialSymbols: string
  aboutCreditInnoSetup: string

  // Crash reporter modal
  crashTitle: string
  crashDesc: string
  crashDetailsLabel: string
  crashOpenLogs: string
  crashReportGitHub: string

  // First-boot onboarding
  onboardingTitle: string
  onboardingSubtitle: string
  onboardingWindowTitle: string
  onboardingGetStarted: string

  // Changelog & What's new
  changelogTitle: string
  whatsNewTitle: string
  whatsNewGotIt: string
  changelogBtn: string
  changelogReleaseNotes: string
  changelogLoading: string
  changelogEmpty: string
  changelogViewOnGitHub: string
  changelogCurrentBadge: string
}
