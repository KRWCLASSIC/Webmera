using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace Webmera.App;

/// <summary>
/// Slim desktop window coordinator wiring <see cref="WindowChromeInterop"/>,
/// <see cref="TrayIconController"/>, <see cref="WebViewHost"/>, <see cref="VirtualCameraService"/>,
/// <see cref="CameraCompositor"/>, and <see cref="WebRtcReceiver"/>.
/// </summary>
internal sealed class MainForm : Form
{
    private const int BaseWidth = 1040;
    private const int BaseHeight = 680;
    private const int BaseMinWidth = 740;
    private const int BaseMinHeight = 560;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr hIcon);

    private static readonly string CachedAppIconPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera",
        "app_icon.png");

    private readonly bool _startHiddenInTray;
    private readonly TrayIconController _tray;
    private readonly WebViewHost _webHost;
    private readonly VirtualCameraService _vcam;
    private readonly PreviewStreamServer _preview;
    private readonly CameraCompositor _compositor;
    private readonly PairingStore _pairings;
    private readonly WebRtcReceiver _receiver;
    private readonly UpdateService _updater;

    private bool _isDarkTheme = true;
    private bool _windowFocused;
    private bool _hasShownOnce;
    private Rectangle _savedNormalBounds;
    private bool _savedMaximized;
    private bool _closeToTray;
    private bool _allowExit;
    private bool _vcamBusy;
    private bool _vcamPromptDismissed;
    private CrashReportDto? _pendingCrash;
    private volatile bool _isHiddenInTray;
    private double _uiScale = 1.0;
    private Icon? _appIcon;
    private readonly Queue<(Icon Icon, long RetireAtTick)> _retiredIcons = new();
    private readonly System.Windows.Forms.Timer _iconCleanupTimer;

    public MainForm(
        bool isDev = false,
        bool startInTray = false,
        EventWaitHandle? wakeEvent = null,
        EventWaitHandle? quitEvent = null,
        bool enableDevTools = false)
    {
        _startHiddenInTray = startInTray;
        _isHiddenInTray = startInTray;

        AppLog.Info("MainForm ctor starting");
        var savedSettings = AppSettingsStore.GetSnapshot();
        _closeToTray = savedSettings.CloseToTray;
        _isDarkTheme = !string.Equals(savedSettings.Theme, "light", StringComparison.OrdinalIgnoreCase);
        _uiScale = savedSettings.UiScale is >= 0.8 and <= 1.5 ? savedSettings.UiScale : 1.0;
        Color? savedSurface = TryParseHexColor(savedSettings.ThemeSurfaceHex);
        Color? savedPrimary = TryParseHexColor(savedSettings.ThemePrimaryHex);

        _vcam = new VirtualCameraService();
        _preview = new PreviewStreamServer();
        _compositor = new CameraCompositor(_vcam, _preview);
        _pairings = new PairingStore();
        _receiver = new WebRtcReceiver(_compositor, _pairings);
        _updater = new UpdateService(
            isStreamActive: () => _receiver.IsLive,
            isHiddenInTray: () => _isHiddenInTray,
            requestExit: RequestExitFromAnyThread);
        _pendingCrash = CrashReporter.LoadPendingCrash(_updater.IsPortable);
        if (_pendingCrash is not null)
            AppLog.Warn($"Pending crash report detected from {_pendingCrash.OccurredAtUtc}: {_pendingCrash.ExceptionType}");
        _webHost = new WebViewHost(this, isDev, enableDevTools);
        _webHost.SetDarkTheme(_isDarkTheme, savedSurface, savedPrimary);
        _webHost.SetZoomFactor(_uiScale);

        _pairings.Changed += OnPairingsChanged;
        _updater.Changed += OnUpdaterChanged;

        if (_startHiddenInTray)
            _receiver.SetUiAttached(false);

        _webHost.MessageReceived += OnWebMessage;
        _webHost.FatalInitFailed += ExitApplication;
        _receiver.OnSessionSnapshotJson += _webHost.PostJsonSafe;
        _receiver.OnRemoteSyncJson += _webHost.PostJsonSafe;

        var initialVcam = _vcam.GetStatus();
        AppLog.Info($"Initial vcam status: {initialVcam}, previewPort={_preview.Port}");
        if (initialVcam == VcamStatus.Installed)
        {
            bool started = _vcam.StartCamera();
            AppLog.Info($"StartCamera() => {started} (err='{_vcam.LastError}')");
        }

        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;

        Text = "Webmera";
        ShowIcon = false;
        ControlBox = false;
        FormBorderStyle = FormBorderStyle.None;
        BackColor = savedSurface ?? (_isDarkTheme ? WebViewHost.DarkSurface : WebViewHost.LightSurface);

        double dpiScale = DeviceDpi / 96.0;
        var primaryWork = (Screen.PrimaryScreen ?? Screen.AllScreens[0]).WorkingArea;
        int maxLogicalW = Math.Max(520, (int)Math.Floor((primaryWork.Width - 24) / dpiScale));
        int maxLogicalH = Math.Max(420, (int)Math.Floor((primaryWork.Height - 24) / dpiScale));
        int minLogicalW = Math.Min((int)Math.Round(BaseMinWidth * Math.Max(1.0, _uiScale)), maxLogicalW);
        int minLogicalH = Math.Min((int)Math.Round(BaseMinHeight * Math.Max(1.0, _uiScale)), maxLogicalH);
        Width = Math.Clamp((int)Math.Round(BaseWidth * _uiScale), minLogicalW, maxLogicalW);
        Height = Math.Clamp((int)Math.Round(BaseHeight * _uiScale), minLogicalH, maxLogicalH);
        MinimumSize = new Size(BaseMinWidth, BaseMinHeight);
        StartPosition = FormStartPosition.CenterScreen;

        Icon? appIcon = TryLoadCachedAppIcon();
        if (appIcon is null)
        {
            try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        }
        _appIcon = appIcon;

        _tray = new TrayIconController(this, _appIcon, wakeEvent, quitEvent, RestoreFromTray, ExitApplication);

        _iconCleanupTimer = new System.Windows.Forms.Timer { Interval = 1000 };
        _iconCleanupTimer.Tick += (_, _) => DrainRetiredIcons(forceAll: false);

        if (_startHiddenInTray)
        {
            ShowInTaskbar = false;
            Opacity = 0;
        }

        Load += OnFormLoad;
        Move += (_, _) => _webHost.SyncSpinner();
        SizeChanged += (_, _) =>
        {
            _webHost.SyncSpinner();
            PushHostState();
        };
        FormClosing += OnFormClosing;
    }

    public void CleanupTrayIconSafe() => _tray.DisposeSafe();

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            WindowChromeInterop.ApplyFramelessStyles(cp);
            return cp;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        // Only cloak the very first initial handle so ShowInTaskbar handle recreation on tray restore never leaves the window invisible.
        WindowChromeInterop.ConfigureChrome(Handle, _isDarkTheme, cloak: !_hasShownOnce && !_startHiddenInTray);
        if (_appIcon is not null)
            WindowChromeInterop.ApplyWindowIcon(Handle, _appIcon.Handle);
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        _webHost.SyncSpinner();
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        _hasShownOnce = true;

        if (_startHiddenInTray && !_webHost.IsInitStarted)
        {
            Hide();
            Opacity = 1;
            return;
        }

        Update();
        _webHost.UpdateControl();
        WindowChromeInterop.Uncloak(Handle);
        _webHost.EnsureSpinnerVisible();
    }

    private void OnFormLoad(object? sender, EventArgs e)
    {
        if (_startHiddenInTray)
        {
            // Defer WebView2 creation completely until opened from the system tray.
            return;
        }

        _ = _webHost.EnsureLoadedAsync();
    }

    private void HideToTray()
    {
        _savedMaximized = WindowState == FormWindowState.Maximized;
        Rectangle normal = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (normal.Width >= 200 && normal.Height >= 200)
            _savedNormalBounds = normal;

        _webHost.StopSpinner();
        _isHiddenInTray = true;

        // Visually hide before tearing down WebView2, and ALWAYS unload WebView2 before
        // ShowInTaskbar = false triggers WinForms RecreateHandle() (destroying/recreating the
        // parent HWND while WebView2 is still attached invalidates ICoreWebView2Controller and
        // throws COMException 0x8007139F in put_IsVisible).
        Opacity = 0;
        _webHost.Unload();
        Hide();
        if (ShowInTaskbar) ShowInTaskbar = false;

        // Native C# WebRTC + H.264 + Virtual Camera keeps running independently in tray,
        // while idle QR rotation pauses until the user reopens the window.
        _receiver.SetUiAttached(false);
    }

    private void EnsureVisibleOnScreen(bool useSavedBounds)
    {
        Rectangle target = useSavedBounds && _savedNormalBounds.Width >= 200 && _savedNormalBounds.Height >= 200
            ? _savedNormalBounds
            : Bounds;

        if (target.Width < 200 || target.Height < 200)
            target = new Rectangle(target.X, target.Y, BaseWidth, BaseHeight);

        bool intersectsAny = false;
        foreach (var screen in Screen.AllScreens)
        {
            var inter = Rectangle.Intersect(screen.WorkingArea, target);
            if (inter.Width >= 100 && inter.Height >= 80)
            {
                intersectsAny = true;
                break;
            }
        }

        if (!intersectsAny)
        {
            var work = (Screen.PrimaryScreen ?? Screen.FromHandle(Handle)).WorkingArea;
            int w = Math.Min(target.Width, Math.Max(520, work.Width - 24));
            int h = Math.Min(target.Height, Math.Max(420, work.Height - 24));
            int x = work.Left + Math.Max(0, (work.Width - w) / 2);
            int y = work.Top + Math.Max(0, (work.Height - h) / 2);
            target = new Rectangle(x, y, w, h);
        }

        if (Bounds != target)
            Bounds = target;
    }

    private void RestoreFromTray()
    {
        bool wasHidden = !Visible || !ShowInTaskbar;
        bool wasMinimized = WindowState == FormWindowState.Minimized;

        _isHiddenInTray = false;
        if (!ShowInTaskbar) ShowInTaskbar = true;
        Opacity = 1;
        if (!Visible) Show();
        if (wasMinimized)
        {
            WindowChromeInterop.Restore(Handle);
            WindowState = FormWindowState.Normal;
        }

        if (wasHidden)
        {
            if (WindowState != FormWindowState.Normal)
                WindowState = FormWindowState.Normal;
            EnsureVisibleOnScreen(useSavedBounds: true);
            if (_savedMaximized)
                WindowState = FormWindowState.Maximized;
        }
        else if (WindowState == FormWindowState.Normal)
        {
            EnsureVisibleOnScreen(useSavedBounds: false);
        }

        WindowChromeInterop.Uncloak(Handle);
        Update();
        Activate();
        WindowChromeInterop.BringToForeground(Handle);
        _windowFocused = WindowChromeInterop.IsWindowActive(Handle);

        _receiver.SetUiAttached(true);

        if (!_webHost.IsLoaded)
        {
            _ = _webHost.EnsureLoadedAsync();
            _webHost.SyncSpinner();
        }
        else
        {
            PushHostState();
        }
    }

    private void ExitApplication()
    {
        _allowExit = true;
        Close();
    }

    private void RequestExitFromAnyThread()
    {
        if (IsDisposed) return;
        try
        {
            if (IsHandleCreated && InvokeRequired) BeginInvoke(ExitApplication);
            else ExitApplication();
        }
        catch { }
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_allowExit && _closeToTray && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            HideToTray();
            return;
        }

        CleanupTrayIconSafe();
        _pairings.Changed -= OnPairingsChanged;
        _updater.Changed -= OnUpdaterChanged;
        _webHost.StopSpinner();
        if (IsHandleCreated)
            WindowChromeInterop.ApplyWindowIcon(Handle, IntPtr.Zero);
        _iconCleanupTimer.Stop();
        _iconCleanupTimer.Dispose();
        DrainRetiredIcons(forceAll: true);
        try { _appIcon?.Dispose(); _appIcon = null; } catch { }
        try { _updater.Dispose(); } catch { }
        try { _receiver.Dispose(); } catch { }
        try { _preview.Dispose(); } catch { }
        try { _vcam.Dispose(); } catch { }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WindowChromeInterop.WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
        {
            WindowChromeInterop.HandleNcCalcSize(Handle, DeviceDpi, ref m);
            return;
        }

        if (m.Msg == WindowChromeInterop.WM_GETMINMAXINFO)
        {
            base.WndProc(ref m);
            WindowChromeInterop.ApplyMinMaxInfo(Handle, DeviceDpi, _uiScale, BaseMinWidth, BaseMinHeight, ref m);
            return;
        }

        if (m.Msg == WindowChromeInterop.WM_GETICON && _appIcon is not null)
        {
            m.Result = _appIcon.Handle;
            return;
        }

        if (m.Msg == WindowChromeInterop.WM_ACTIVATE)
        {
            int wp = unchecked((int)m.WParam.ToInt64());
            bool active = (wp & 0xFFFF) != 0 && ((wp >> 16) & 0xFFFF) == 0;
            if (_windowFocused != active)
            {
                _windowFocused = active;
                PushWindowFocus(active);
            }
        }

        base.WndProc(ref m);
    }

    private void OnWebMessage(string raw)
    {
        if (raw.StartsWith('{'))
        {
            HandleUiCommandJson(raw);
            return;
        }

        if (raw.StartsWith("scale:", StringComparison.Ordinal))
        {
            if (double.TryParse(raw.AsSpan(6), NumberStyles.Float, CultureInfo.InvariantCulture, out double nextScale))
                ApplyWindowScale(Math.Clamp(nextScale, 0.8, 1.5));
            return;
        }

        if (raw.StartsWith("autostart:", StringComparison.Ordinal))
        {
            string mode = raw[10..];
            bool enabled = mode is "on" or "tray";
            bool tray = mode == "tray";
            StartupService.Apply(enabled, tray);
            PushHostState();
            return;
        }

        if (raw.StartsWith("closetotray:", StringComparison.Ordinal))
        {
            bool enabled = string.Equals(raw[12..], "on", StringComparison.Ordinal);
            _closeToTray = StartupService.SetCloseToTray(enabled);
            PushHostState();
            return;
        }

        if (raw.StartsWith("theme_dark", StringComparison.Ordinal))
        {
            ApplyThemePayload(true, raw.Length > 11 && raw[10] == ':' ? raw[11..] : null);
            return;
        }

        if (raw.StartsWith("theme_light", StringComparison.Ordinal))
        {
            ApplyThemePayload(false, raw.Length > 12 && raw[11] == ':' ? raw[12..] : null);
            return;
        }

        if (raw.StartsWith("lang:", StringComparison.Ordinal))
        {
            _compositor.SetLanguage(raw[5..]);
            return;
        }

        switch (raw)
        {
            case "ready":
                AppLog.Info("WebMessage: ready");
                _webHost.MarkReady();
                _receiver.SetUiAttached(true);
                PushHostState();
                _webHost.PostJsonSafe(_receiver.BuildSnapshotJson());
                return;
            case "painted":
                AppLog.Info("WebMessage: painted -> RevealWebView");
                _webHost.Reveal();
                _windowFocused = WindowChromeInterop.IsWindowActive(Handle);
                PushWindowFocus(_windowFocused);
                return;
            case "drag":
                WindowChromeInterop.BeginDrag(Handle);
                return;
            case "minimize":
                WindowChromeInterop.Minimize(Handle);
                return;
            case "maximize":
                WindowChromeInterop.MaximizeOrRestore(Handle, WindowState == FormWindowState.Maximized);
                return;
            case "close":
                Close();
                return;
            case "hide_to_tray":
                HideToTray();
                return;
            case "vcam:install":
                _ = HandleVcamInstallAsync();
                return;
            case "vcam:uninstall":
                _ = HandleVcamUninstallAsync();
                return;
            case "vcam:enable":
                _ = HandleVcamToggleAsync(enable: true);
                return;
            case "vcam:disable":
                _ = HandleVcamToggleAsync(enable: false);
                return;
            case "vcam:dismiss":
                _vcamPromptDismissed = true;
                PushHostState();
                return;
            case "update:check":
                _ = _updater.CheckManuallyAsync();
                return;
            case "update:install":
                _ = _updater.InstallAvailableAsync();
                return;
            case "resize_left":
                StartResize(10);
                return;
            case "resize_right":
                StartResize(11);
                return;
            case "resize_top":
                StartResize(12);
                return;
            case "resize_topleft":
                StartResize(13);
                return;
            case "resize_topright":
                StartResize(14);
                return;
            case "resize_bottom":
                StartResize(15);
                return;
            case "resize_bottomleft":
                StartResize(16);
                return;
            case "resize_bottomright":
                StartResize(17);
                return;
        }
    }

    private void ApplyWindowScale(double nextScale)
    {
        double prevScale = _uiScale;
        _uiScale = nextScale;
        _webHost.SetZoomFactor(nextScale);
        if (Math.Abs(nextScale - prevScale) < 0.005 || WindowState != FormWindowState.Normal) return;

        double ratio = nextScale / prevScale;
        double dpiScale = DeviceDpi / 96.0;
        var work = Screen.FromHandle(Handle).WorkingArea;

        int maxW = Math.Max(520, work.Width - 24);
        int maxH = Math.Max(420, work.Height - 24);
        int minW = Math.Min((int)Math.Round(BaseMinWidth * dpiScale * Math.Max(1.0, nextScale)), maxW);
        int minH = Math.Min((int)Math.Round(BaseMinHeight * dpiScale * Math.Max(1.0, nextScale)), maxH);

        int targetW = Math.Clamp((int)Math.Round(Width * ratio), minW, maxW);
        int targetH = Math.Clamp((int)Math.Round(Height * ratio), minH, maxH);

        int centerX = Left + Width / 2;
        int centerY = Top + Height / 2;
        int newLeft = Math.Clamp(centerX - targetW / 2, work.Left, Math.Max(work.Left, work.Right - targetW));
        int newTop = Math.Clamp(centerY - targetH / 2, work.Top, Math.Max(work.Top, work.Bottom - targetH));

        Bounds = new Rectangle(newLeft, newTop, targetW, targetH);
    }

    private void HandleUiCommandJson(string raw)
    {
        try
        {
            var cmd = JsonSerializer.Deserialize(raw, AppJsonContext.Default.UiCommandDto);
            if (cmd?.Cmd is null) return;

            switch (cmd.Cmd)
            {
                case "ensureStarted":
                    _receiver.EnsureStarted(cmd.ServerUrl);
                    return;
                case "startSession":
                    if (!string.IsNullOrWhiteSpace(cmd.ServerUrl))
                        _receiver.SetServerUrl(cmd.ServerUrl);
                    else
                        _receiver.RestartSession();
                    return;
                case "setServer":
                    if (!string.IsNullOrWhiteSpace(cmd.ServerUrl))
                        _receiver.SetServerUrl(cmd.ServerUrl);
                    return;
                case "applySettings":
                    _receiver.ApplySettings(cmd.Preset, cmd.LowLatency, cmd.Mirrored, cmd.Rotation, cmd.FitMode);
                    return;
                case "flipCamera":
                    if (!string.IsNullOrEmpty(cmd.Facing))
                        _receiver.SendFlipCamera(cmd.Facing);
                    return;
                case "selectLens":
                    if (!string.IsNullOrEmpty(cmd.DeviceId))
                        _receiver.SendSelectLens(cmd.DeviceId);
                    return;
                case "setFlash":
                    if (cmd.Enabled.HasValue)
                        _receiver.SendSetFlash(cmd.Enabled.Value);
                    return;
                case "setRingLight":
                    if (cmd.RingLight is not null)
                        _receiver.SendSetRingLight(cmd.RingLight);
                    return;
                case "setPaused":
                    if (cmd.Paused.HasValue)
                        _receiver.SendSetPaused(cmd.Paused.Value);
                    return;
                case "updateStatusCard":
                    if (!string.IsNullOrEmpty(cmd.PngBase64) && cmd.PngBase64.Length <= 3_000_000)
                    {
                        var kind = string.Equals(cmd.Kind, "paused", StringComparison.OrdinalIgnoreCase)
                            ? StatusCardKind.Paused
                            : StatusCardKind.Disconnected;
                        bool isDark = !string.Equals(cmd.Theme, "light", StringComparison.OrdinalIgnoreCase);
                        string lang = string.IsNullOrWhiteSpace(cmd.Lang) ? "en" : cmd.Lang;
                        byte[] pngBytes = Convert.FromBase64String(cmd.PngBase64);
                        _compositor.UpdateHtmlStatusCard(kind, isDark, lang, pngBytes);
                        AppLog.Info($"Updated HTML status card: kind={kind}, theme={(isDark ? "dark" : "light")}, lang={lang}, bytes={pngBytes.Length}");
                    }
                    return;
                case "updateAppIcon":
                    if (!string.IsNullOrEmpty(cmd.PngBase64) && cmd.PngBase64.Length <= 500_000)
                    {
                        ApplyAppIconPng(Convert.FromBase64String(cmd.PngBase64));
                    }
                    return;
                case "renamePc":
                    _receiver.RenamePc(cmd.Name);
                    return;
                case "renamePairedDevice":
                    if (!string.IsNullOrWhiteSpace(cmd.PairId))
                        _receiver.RenamePairedDevice(cmd.PairId, cmd.Name);
                    return;
                case "forgetPairedDevice":
                    if (!string.IsNullOrWhiteSpace(cmd.PairId))
                        _receiver.ForgetPairedDevice(cmd.PairId);
                    return;
                case "forgetAllPairedDevices":
                    _receiver.ForgetAllPairedDevices();
                    return;
                case "clearLogs":
                    _receiver.ClearLogs();
                    return;
                case "setUpdatePrefs":
                    _updater.SetPreferences(cmd.Schedule, cmd.AutoInstall);
                    return;
                case "saveSettings":
                    if (cmd.Settings is not null)
                        AppSettingsStore.ApplyUiSettings(cmd.Settings);
                    return;
                case "openUrl":
                    OpenExternalUrlSafe(cmd.Url);
                    return;
                case "dismissCrash":
                    _pendingCrash = null;
                    CrashReporter.ClearPendingCrash();
                    PushHostState();
                    return;
                case "openLogsFolder":
                    CrashReporter.OpenLogsFolder();
                    return;
                case "debugCrash":
                    {
                        string reason = string.IsNullOrWhiteSpace(cmd.Reason)
                            ? "Simulated crash triggered from console via crash()."
                            : cmd.Reason.Trim();
                        AppLog.Warn($"[Debug] Triggering simulated crash: {reason}");
                        // Run on an unguarded thread so the real AppDomain.UnhandledException path fires,
                        // writes crash.log + crash-pending.json, cleans up the tray icon, and terminates.
                        var crashThread = new Thread(() => throw new InvalidOperationException(reason))
                        {
                            Name = "Webmera.SimulatedCrash",
                            IsBackground = false,
                        };
                        crashThread.Start();
                    }
                    return;
                case "debugPretendLatestUpdate":
                    AppLog.Warn("[Debug] Triggering pretendLatestUpdate()...");
                    _ = _updater.DebugPretendLatestUpdateAsync();
                    return;
                case "debugPretendWhatsNew":
                    AppLog.Warn($"[Debug] Triggering pretendWhatsNew({cmd.Version ?? "latest"})...");
                    _ = HandleFetchChangelogAsync(
                        version: cmd.Version,
                        latest: string.IsNullOrWhiteSpace(cmd.Version),
                        mode: "whats_new",
                        simulated: true,
                        silent: false);
                    return;
                case "fetchChangelog":
                    if (cmd.All == true)
                    {
                        _ = HandleFetchAllReleasesAsync();
                    }
                    else
                    {
                        _ = HandleFetchChangelogAsync(
                            version: cmd.Version,
                            latest: cmd.Latest == true,
                            mode: string.Equals(cmd.Mode, "whats_new", StringComparison.OrdinalIgnoreCase)
                                ? "whats_new"
                                : "changelog",
                            simulated: false,
                            silent: cmd.Silent == true);
                    }
                    return;
            }
        }
        catch (Exception ex)
        {
            AppLog.Error("HandleUiCommandJson failed", ex);
        }
    }

    private void ApplyThemePayload(bool isDark, string? payload)
    {
        string? surfaceHex = null;
        string? primaryHex = null;
        if (!string.IsNullOrWhiteSpace(payload))
        {
            string[] parts = payload.Split('|', 2, StringSplitOptions.TrimEntries);
            surfaceHex = parts.Length > 0 ? parts[0] : null;
            primaryHex = parts.Length > 1 ? parts[1] : null;
        }
        ApplyTheme(isDark, surfaceHex, primaryHex);
    }

    private void ApplyTheme(bool isDark, string? surfaceHex = null, string? primaryHex = null)
    {
        _isDarkTheme = isDark;
        _compositor.SetTheme(isDark);
        Color? parsedSurface = TryParseHexColor(surfaceHex);
        Color? parsedPrimary = TryParseHexColor(primaryHex);
        BackColor = parsedSurface ?? (isDark ? WebViewHost.DarkSurface : WebViewHost.LightSurface);
        _webHost.SetDarkTheme(isDark, parsedSurface, parsedPrimary);

        AppSettingsStore.Update(s =>
        {
            s.ThemeSurfaceHex = parsedSurface.HasValue ? surfaceHex! : "";
            s.ThemePrimaryHex = parsedPrimary.HasValue ? primaryHex! : "";
        });

        if (IsHandleCreated)
            WindowChromeInterop.ApplyDarkChrome(Handle, isDark);
    }

    private void ApplyAppIconPng(byte[] pngBytes)
    {
        Icon? nextIcon = CreateIconFromPng(pngBytes);
        if (nextIcon is null) return;

        try
        {
            string? dir = Path.GetDirectoryName(CachedAppIconPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            string tmp = $"{CachedAppIconPath}.{Environment.ProcessId}.tmp";
            File.WriteAllBytes(tmp, pngBytes);
            File.Move(tmp, CachedAppIconPath, overwrite: true);
        }
        catch { }

        var prevIcon = _appIcon;
        _appIcon = nextIcon;
        if (IsHandleCreated)
            WindowChromeInterop.ApplyWindowIcon(Handle, nextIcon.Handle);
        _tray.SetIcon(nextIcon);
        AppLog.Info($"Applied themed app icon ({pngBytes.Length} bytes)");

        // Defer destroying the previous HICON so Windows Explorer (which processes WM_SETICON asynchronously)
        // never reads an already-freed handle during rapid theme changes.
        if (prevIcon is not null)
        {
            _retiredIcons.Enqueue((prevIcon, Environment.TickCount64 + 2500));
            if (!_iconCleanupTimer.Enabled)
                _iconCleanupTimer.Start();
        }
    }

    private void DrainRetiredIcons(bool forceAll)
    {
        long now = Environment.TickCount64;
        while (_retiredIcons.Count > 0)
        {
            var (icon, retireAt) = _retiredIcons.Peek();
            if (!forceAll && now < retireAt) break;
            _retiredIcons.Dequeue();
            try { icon.Dispose(); } catch { }
        }
        if (_retiredIcons.Count == 0 && _iconCleanupTimer.Enabled)
            _iconCleanupTimer.Stop();
    }

    private static Icon? TryLoadCachedAppIcon()
    {
        try
        {
            if (!File.Exists(CachedAppIconPath)) return null;
            byte[] bytes = File.ReadAllBytes(CachedAppIconPath);
            return CreateIconFromPng(bytes);
        }
        catch
        {
            return null;
        }
    }

    private static Icon? CreateIconFromPng(byte[] pngBytes)
    {
        if (pngBytes.Length < 64) return null;
        try
        {
            using var ms = new MemoryStream(pngBytes, writable: false);
            using var bmp = new Bitmap(ms);
            IntPtr hIcon = bmp.GetHicon();
            try
            {
                using var temp = Icon.FromHandle(hIcon);
                return (Icon)temp.Clone();
            }
            finally
            {
                DestroyIcon(hIcon);
            }
        }
        catch
        {
            return null;
        }
    }

    private static Color? TryParseHexColor(string? hex)
    {
        if (string.IsNullOrWhiteSpace(hex)) return null;
        string s = hex.Trim();
        if (s.Length == 7 && s[0] == '#' &&
            byte.TryParse(s.AsSpan(1, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out byte r) &&
            byte.TryParse(s.AsSpan(3, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out byte g) &&
            byte.TryParse(s.AsSpan(5, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out byte b))
        {
            return Color.FromArgb(r, g, b);
        }
        return null;
    }

    private async Task HandleVcamToggleAsync(bool enable)
    {
        if (_vcamBusy) return;
        _vcamBusy = true;
        PushHostState();
        try
        {
            await Task.Run(() =>
            {
                if (enable) _vcam.StartCamera();
                else _vcam.StopCamera();
            });
        }
        finally
        {
            _vcamBusy = false;
            if (!IsDisposed) PushHostState();
        }
    }

    private async Task HandleVcamInstallAsync()
    {
        if (_vcamBusy) return;
        _vcamBusy = true;
        PushHostState();
        try
        {
            await _vcam.LaunchElevatedInstallAsync();
        }
        finally
        {
            _vcamBusy = false;
            if (!IsDisposed) PushHostState();
        }
    }

    private async Task HandleVcamUninstallAsync()
    {
        if (_vcamBusy) return;
        _vcamBusy = true;
        PushHostState();
        try
        {
            await _vcam.LaunchElevatedUninstallAsync();
        }
        finally
        {
            _vcamBusy = false;
            if (!IsDisposed) PushHostState();
        }
    }

    private void OnPairingsChanged()
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            if (InvokeRequired) BeginInvoke(PushHostState);
            else PushHostState();
        }
        catch { }
    }

    private void OnUpdaterChanged()
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            if (InvokeRequired) BeginInvoke(PushHostState);
            else PushHostState();
        }
        catch { }
    }

    private async Task HandleFetchChangelogAsync(
        string? version,
        bool latest,
        string mode,
        bool simulated,
        bool silent)
    {
        try
        {
            var summary = await _updater.FetchReleaseNotesAsync(version, latest);
            if (IsDisposed) return;

            var entry = new ReleaseEntryDto
            {
                Version = summary.Version,
                Title = summary.Title,
                Body = summary.Body,
                ReleaseUrl = summary.ReleaseUrl,
                PublishedAt = summary.PublishedAt,
            };
            var dto = new ReleaseNotesEventDto
            {
                Mode = mode,
                Simulated = simulated,
                Silent = silent,
                Version = summary.Version,
                Title = summary.Title,
                Body = summary.Body,
                ReleaseUrl = summary.ReleaseUrl,
                PublishedAt = summary.PublishedAt,
                Entries = [entry],
                Error = "",
            };
            PushReleaseNotesEvent(dto);
        }
        catch (OperationCanceledException)
        {
            // Shutting down
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            AppLog.Warn($"FetchChangelog failed (version='{version ?? ""}', latest={latest}): {ex.Message}");

            var dto = new ReleaseNotesEventDto
            {
                Mode = mode,
                Simulated = simulated,
                Silent = silent,
                Version = (version ?? "").Trim().TrimStart('v', 'V'),
                Error = ex.Message,
            };
            PushReleaseNotesEvent(dto);
        }
    }

    private async Task HandleFetchAllReleasesAsync()
    {
        try
        {
            var releases = await _updater.FetchAllReleasesAsync();
            if (IsDisposed) return;

            var entries = new List<ReleaseEntryDto>(releases.Count);
            foreach (var r in releases)
            {
                entries.Add(new ReleaseEntryDto
                {
                    Version = r.Version,
                    Title = r.Title,
                    Body = r.Body,
                    ReleaseUrl = r.ReleaseUrl,
                    PublishedAt = r.PublishedAt,
                });
            }

            var dto = new ReleaseNotesEventDto
            {
                Mode = "changelog",
                Simulated = false,
                Silent = false,
                Version = _updater.CurrentVersion,
                ReleaseUrl = "https://github.com/KRWCLASSIC/Webmera/releases",
                Entries = entries,
                Error = "",
            };
            PushReleaseNotesEvent(dto);
        }
        catch (OperationCanceledException)
        {
            // Shutting down
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            AppLog.Warn($"FetchAllReleases failed: {ex.Message}");

            PushReleaseNotesEvent(new ReleaseNotesEventDto
            {
                Mode = "changelog",
                Version = _updater.CurrentVersion,
                ReleaseUrl = "https://github.com/KRWCLASSIC/Webmera/releases",
                Error = ex.Message,
            });
        }
    }

    private void PushReleaseNotesEvent(ReleaseNotesEventDto dto)
    {
        if (IsDisposed || !IsHandleCreated) return;
        void Send()
        {
            if (!_webHost.IsReady) return;
            string json = JsonSerializer.Serialize(dto, AppJsonContext.Default.ReleaseNotesEventDto);
            _webHost.PostJsonSafe(json);
        }
        try
        {
            if (InvokeRequired) BeginInvoke(Send);
            else Send();
        }
        catch { }
    }

    private void PushWindowFocus(bool focused)
    {
        if (!_webHost.IsReady) return;
        _webHost.PostJsonSafe(focused
            ? """{"type":"focus","focused":true}"""
            : """{"type":"focus","focused":false}""");
    }

    private void PushHostState()
    {
        if (!_webHost.IsReady || WindowState == FormWindowState.Minimized) return;
        _windowFocused = WindowChromeInterop.IsWindowActive(Handle);
        var auto = StartupService.ReadState();
        var dto = new HostStateDto
        {
            Maximized = WindowState == FormWindowState.Maximized,
            Focused = _windowFocused,
            AutoStart = auto.Enabled,
            StartInTray = auto.StartInTray,
            CloseToTray = _closeToTray,
            VcamStatus = VirtualCameraService.ToWireString(_vcam.GetStatus()),
            VcamBusy = _vcamBusy,
            VcamError = _vcam.LastError,
            VcamPromptDismissed = _vcamPromptDismissed,
            PreviewPort = _preview.Port,
            PreviewToken = _preview.Token,
            PcName = _pairings.PcName,
            DefaultPcName = _pairings.DefaultPcName,
            PairedDevices = _pairings.GetUiDevices(),
            Update = _updater.GetSnapshot(),
            PendingCrash = _pendingCrash,
            Settings = AppSettingsStore.GetSnapshot(),
        };
        string json = JsonSerializer.Serialize(dto, AppJsonContext.Default.HostStateDto);
        _webHost.PostJsonSafe(json);
    }

    private void StartResize(int hitTest)
    {
        if (WindowState == FormWindowState.Maximized) return;
        WindowChromeInterop.BeginResize(Handle, hitTest);
    }

    private static void OpenExternalUrlSafe(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl)) return;
        if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var uri)) return;
        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)) return;
        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = uri.AbsoluteUri,
                UseShellExecute = true,
            });
        }
        catch (Exception ex)
        {
            AppLog.Error($"OpenExternalUrlSafe failed for '{uri.AbsoluteUri}'", ex);
        }
    }
}
