using SharpCam;

namespace Webmera.App;

internal enum VcamStatus
{
    Unsupported,
    NotInstalled,
    UpdateRequired,
    Installed,
    Active,
}

/// <summary>
/// Manages the "Webmera" virtual camera lifecycle, status reporting, UAC installer launching,
/// and latched disconnected/live NV12 frame publishing via <see cref="SharpCam.VirtualCamera"/>.
/// </summary>
internal sealed class VirtualCameraService : IDisposable
{
    public const int MaxWidth = 1920;
    public const int MaxHeight = 1080;
    public const int MaxNv12Bytes = MaxWidth * MaxHeight * 3 / 2;

    public static readonly SharpCamDevice Device = new(
        Guid.Parse("B7E4A912-3D5C-4F81-9E2A-7C6B1D04E853"),
        "Webmera",
        "Webmera");

    private static string ProgramDataRoot =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Webmera");

    public static SharpCamInstallOptions InstallOptions => new(
        InstallDirectory: Path.Combine(ProgramDataRoot, "driver"),
        TransportDirectory: Path.Combine(ProgramDataRoot, "transport"));

    public static void ConfigureRuntimePaths(string[]? args = null)
    {
        if (args is not null)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], "--sharpcam-dll", StringComparison.OrdinalIgnoreCase))
                {
                    string candidate = args[i + 1];
                    if (!string.IsNullOrWhiteSpace(candidate) && File.Exists(candidate))
                    {
                        SharpCamRuntime.SetNativeLibraryPath(candidate);
                        return;
                    }
                }
            }
        }

        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrEmpty(local))
            SharpCamRuntime.SetCacheDirectory(Path.Combine(local, "Webmera", "camera"));
    }

    private static readonly SharpCamOptions CameraOptions = new(
        Width: 1280,
        Height: 720,
        FpsNumerator: 60,
        FpsDenominator: 1,
        MaxWidth: MaxWidth,
        MaxHeight: MaxHeight);

    private readonly object _lock = new();
    private readonly Dictionary<(StatusCardKind Kind, bool IsDark, string Lang), byte[]> _htmlCardPngs = new();

    private VirtualCamera? _camera;
    private bool _started;
    private bool _isDark = true;
    private string _lang = "en";
    private bool _mirrored;
    private int _rotation;
    private bool _paused;
    private bool _isLive;
    private byte[] _disconnectedNv12;
    private bool _disposed;

    public string LastError { get; private set; } = string.Empty;

    public VirtualCameraService()
    {
        var saved = AppSettingsStore.GetSnapshot();
        _isDark = !string.Equals(saved.Theme, "light", StringComparison.OrdinalIgnoreCase);
        _lang = NormalizeLang(saved.Language);
        _mirrored = saved.Mirrored;
        _rotation = saved.Rotation;

        _disconnectedNv12 = RenderCurrentCardLocked();
    }

    private static string NormalizeLang(string? lang) => (lang ?? "en").Trim().ToLowerInvariant() switch
    {
        "pl" => "pl",
        "es" => "es",
        "ja" => "ja",
        _ => "en",
    };

    private byte[] RenderCurrentCardLocked() =>
        RenderCardLocked(_paused ? StatusCardKind.Paused : StatusCardKind.Disconnected);

    private byte[] RenderCardLocked(StatusCardKind kind)
    {
        string normLang = NormalizeLang(_lang);
        var key = (kind, _isDark, normLang);

        if (!_htmlCardPngs.TryGetValue(key, out byte[]? png))
        {
            png = StatusCardCache.TryLoadPng(kind, _isDark, normLang);
            if (png is not null)
                _htmlCardPngs[key] = png;
        }

        if (png is not null)
        {
            byte[]? fromHtml = StatusCardRenderer.RenderFromPngToNv12(png, _mirrored, _rotation);
            if (fromHtml is not null)
                return fromHtml;
        }

        // Only used on first-ever cold boot before WebView2 finishes rendering the initial HTML card PNG
        return StatusCardRenderer.RenderNv12(_isDark, normLang, _mirrored, _rotation, kind);
    }

    public bool UpdateHtmlCardPng(StatusCardKind kind, bool isDark, string lang, byte[] pngBytes)
    {
        if (pngBytes.Length < 64) return false;
        string normLang = NormalizeLang(lang);
        StatusCardCache.SavePng(kind, isDark, normLang, pngBytes);

        lock (_lock)
        {
            _htmlCardPngs[(kind, isDark, normLang)] = pngBytes;

            var activeKind = _paused ? StatusCardKind.Paused : StatusCardKind.Disconnected;
            if (activeKind == kind && _isDark == isDark && string.Equals(NormalizeLang(_lang), normLang, StringComparison.Ordinal))
            {
                _disconnectedNv12 = RenderCurrentCardLocked();
                if (!_isLive || _paused)
                    TryWriteDisconnectedLocked();
                return true;
            }
            return false;
        }
    }

    public VcamStatus GetStatus()
    {
        lock (_lock)
        {
            if (_camera is not null && _started)
                return VcamStatus.Active;
        }

        try
        {
            SharpCamInfo info = VirtualCamera.Probe(Device, SharpCamBackend.Auto);
            return info.Result switch
            {
                SharpCamResult.Ok => VcamStatus.Installed,
                SharpCamResult.UpdateRequired => VcamStatus.UpdateRequired,
                SharpCamResult.NotInstalled => VcamStatus.NotInstalled,
                _ => VcamStatus.Unsupported,
            };
        }
        catch
        {
            return VcamStatus.Unsupported;
        }
    }

    public static string ToWireString(VcamStatus status) => status switch
    {
        VcamStatus.Unsupported => "unsupported",
        VcamStatus.NotInstalled => "not_installed",
        VcamStatus.UpdateRequired => "update_required",
        VcamStatus.Installed => "installed",
        VcamStatus.Active => "active",
        _ => "unsupported",
    };

    public async Task<bool> LaunchElevatedInstallAsync()
    {
        LastError = string.Empty;
        StopCamera(destroy: true);
        var (ok, error) = await VirtualCameraInstaller.LaunchUacActionAsync("--install-camera");
        AppLog.Info($"Elevated install exited: ok={ok} err='{error}'");
        if (!ok)
        {
            LastError = error;
            return false;
        }
        bool started = StartCamera();
        AppLog.Info($"StartCamera() after install => {started} (err='{LastError}')");
        if (!started && string.IsNullOrEmpty(LastError))
            LastError = "Camera installed, but Windows failed to start the virtual camera.";
        return true;
    }

    public async Task<bool> LaunchElevatedUninstallAsync()
    {
        LastError = string.Empty;
        StopCamera(destroy: true);
        var (ok, error) = await VirtualCameraInstaller.LaunchUacActionAsync("--uninstall-camera");
        if (!ok) LastError = error;
        return ok;
    }

    public bool StartCamera()
    {
        LastError = string.Empty;

        lock (_lock)
        {
            if (_disposed) return false;
            if (_camera is not null && _started) return true;

            bool createdHere = false;
            VirtualCamera? cam = _camera;
            try
            {
                if (cam is null)
                {
                    cam = VirtualCamera.Create(Device, CameraOptions, SharpCamBackend.Auto);
                    createdHere = true;
                }
                if (!_isLive || _paused)
                    cam.PushNv12(_disconnectedNv12, StatusCardRenderer.Width, StatusCardRenderer.Height);
                cam.Start();
                _camera = cam;
                _started = true;
                return true;
            }
            catch (SharpCamException ex)
            {
                if (createdHere) cam?.Dispose();
                LastError = ex.Message;
                return false;
            }
            catch (Exception ex)
            {
                if (createdHere) cam?.Dispose();
                LastError = ex.Message;
                return false;
            }
        }
    }

    public void StopCamera(bool destroy = false)
    {
        lock (_lock)
        {
            if (_camera is null) return;
            if (_started)
            {
                // On Windows 10 (DirectShow), Stop() leaves the filter registered; publish the
                // disconnected placeholder card before stopping so consumers never freeze on a live frame.
                byte[] stopCard = _paused ? RenderCardLocked(StatusCardKind.Disconnected) : _disconnectedNv12;
                try { _camera.TryPushNv12(stopCard, StatusCardRenderer.Width, StatusCardRenderer.Height, out _); } catch { }
                _started = false;
                try { _camera.Stop(); } catch { }
            }
            if (destroy)
            {
                VirtualCamera cam = _camera;
                _camera = null;
                try { cam.Dispose(); } catch { }
            }
        }
    }

    public void SetTheme(bool isDark)
    {
        lock (_lock)
        {
            if (_isDark == isDark) return;
            _isDark = isDark;
            _disconnectedNv12 = RenderCurrentCardLocked();
            if (!_isLive || _paused)
                TryWriteDisconnectedLocked();
        }
    }

    public void SetLanguage(string lang)
    {
        if (string.IsNullOrWhiteSpace(lang)) return;
        string norm = NormalizeLang(lang);
        lock (_lock)
        {
            if (string.Equals(_lang, norm, StringComparison.OrdinalIgnoreCase)) return;
            _lang = norm;
            _disconnectedNv12 = RenderCurrentCardLocked();
            if (!_isLive || _paused)
                TryWriteDisconnectedLocked();
        }
    }

    public void SetMirrored(bool mirrored)
    {
        lock (_lock)
        {
            if (_mirrored == mirrored) return;
            _mirrored = mirrored;
            _disconnectedNv12 = RenderCurrentCardLocked();
            if (!_isLive || _paused)
                TryWriteDisconnectedLocked();
        }
    }

    public void SetRotation(int rotation)
    {
        int norm = ((rotation % 360) + 360) % 360;
        if (norm is not (0 or 90 or 180 or 270)) norm = 0;
        lock (_lock)
        {
            if (_rotation == norm) return;
            _rotation = norm;
            _disconnectedNv12 = RenderCurrentCardLocked();
            if (!_isLive || _paused)
                TryWriteDisconnectedLocked();
        }
    }

    public byte[] SetPaused(bool paused)
    {
        lock (_lock)
        {
            if (_paused != paused)
            {
                _paused = paused;
                if (_paused)
                {
                    _disconnectedNv12 = RenderCurrentCardLocked();
                    _isLive = false;
                    TryWriteDisconnectedLocked();
                }
                else
                {
                    _isLive = true;
                    _disconnectedNv12 = RenderCurrentCardLocked();
                }
            }
            else if (_paused)
            {
                _isLive = false;
                TryWriteDisconnectedLocked();
            }
            return _disconnectedNv12;
        }
    }

    public byte[] GetCurrentStatusCardNv12()
    {
        lock (_lock) return _disconnectedNv12;
    }

    public void SetStreamLive(bool isLive, bool keepPaused = false)
    {
        lock (_lock)
        {
            if (!isLive && _paused && !keepPaused)
            {
                _paused = false;
                try
                {
                    _disconnectedNv12 = RenderCurrentCardLocked();
                }
                catch (Exception ex)
                {
                    AppLog.Warn($"RenderCurrentCardLocked failed on stream state change: {ex.Message}");
                }
            }
            _isLive = isLive && !_paused;
            if (!_isLive)
                TryWriteDisconnectedLocked();
        }
    }

    public void WriteLiveNv12Frame(ReadOnlySpan<byte> nv12, int width, int height)
    {
        if (width <= 0 || height <= 0 || width > MaxWidth || height > MaxHeight) return;
        if ((width & 1) != 0 || (height & 1) != 0) return;
        int expected = width * height * 3 / 2;
        if (nv12.Length != expected || expected > MaxNv12Bytes) return;

        lock (_lock)
        {
            if (_disposed || _camera is null || !_started) return;
            _isLive = true;
            try
            {
                _camera.TryPushNv12(nv12, width, height, out _);
            }
            catch (Exception ex)
            {
                AppLog.Warn($"WriteLiveNv12Frame failed: {ex.Message}");
            }
        }
    }

    private void TryWriteDisconnectedLocked()
    {
        if (_camera is null || !_started) return;
        try
        {
            _camera.TryPushNv12(_disconnectedNv12, StatusCardRenderer.Width, StatusCardRenderer.Height, out _);
        }
        catch (Exception ex)
        {
            AppLog.Warn($"TryWriteDisconnectedLocked failed: {ex.Message}");
        }
    }

    public void Dispose()
    {
        lock (_lock)
        {
            if (_disposed) return;
            _disposed = true;
        }

        StopCamera(destroy: true);
    }
}
