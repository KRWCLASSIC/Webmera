using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Webmera.App;

/// <summary>
/// Manages WebView2 creation, embedded asset serving, navigation/process/JS error logging,
/// spinner overlay coordination, and clean unload/reload when hiding to or restoring from tray.
/// </summary>
internal sealed class WebViewHost
{
    private const string PageHost = "https://webmera.example/";

    public static readonly Color DarkSurface = Color.FromArgb(18, 19, 24);
    public static readonly Color LightSurface = Color.FromArgb(248, 249, 252);

    private readonly Form _owner;
    private readonly bool _isDev;
    private readonly bool _enableDevTools;

    private WebView2? _web;
    private SpinnerOverlay? _spinnerOverlay;
    private bool _webReady;
    private bool _webRevealed;
    private bool _webInitStarted;
    private bool _isDarkTheme = true;
    private double _zoomFactor = 1.0;
    private Color? _surfaceOverride;
    private Color? _accentOverride;

    public bool IsReady => _webReady;
    public bool IsLoaded => _web is not null;
    public bool IsInitStarted => _webInitStarted;

    public event Action<string>? MessageReceived;
    public event Action? FatalInitFailed;

    public WebViewHost(Form owner, bool isDev, bool enableDevTools)
    {
        _owner = owner;
        _isDev = isDev;
        _enableDevTools = enableDevTools || isDev;
    }

    public void SetDarkTheme(bool isDark, Color? surfaceOverride = null, Color? accentOverride = null)
    {
        _isDarkTheme = isDark;
        _surfaceOverride = surfaceOverride;
        _accentOverride = accentOverride;
        var surface = surfaceOverride ?? (isDark ? DarkSurface : LightSurface);
        if (_web is not null)
        {
            _web.BackColor = surface;
            _web.DefaultBackgroundColor = surface;
        }
        if (_spinnerOverlay is not null)
        {
            _spinnerOverlay.SetAccentColor(ResolveSpinnerAccent());
        }
    }

    public void SetZoomFactor(double zoomFactor)
    {
        _zoomFactor = Math.Clamp(zoomFactor, 0.8, 1.5);
        if (_web is not null && !_web.IsDisposed)
        {
            _web.ZoomFactor = _zoomFactor;
        }
    }

    private Color ResolveSpinnerAccent() =>
        _accentOverride ?? (_isDarkTheme ? Color.FromArgb(168, 199, 250) : Color.FromArgb(11, 87, 208));

    public void UpdateControl() => _web?.Update();

    public void EnsureSpinnerVisible()
    {
        if (!_webRevealed && _owner.Visible && _owner.WindowState != FormWindowState.Minimized && _spinnerOverlay is null)
        {
            _spinnerOverlay = new SpinnerOverlay(_owner, ResolveSpinnerAccent());
            _spinnerOverlay.ShowOverOwner();
        }
    }

    public void SyncSpinner()
    {
        _spinnerOverlay?.SyncToOwner();
        SyncHiddenWebBounds();
    }

    private void SyncHiddenWebBounds()
    {
        if (_webRevealed || _web is null || _web.IsDisposed || _owner.IsDisposed) return;
        var client = _owner.ClientSize;
        if (client.Width <= 0 || client.Height <= 0) return;
        _web.Bounds = new Rectangle(client.Width + 100, 0, client.Width, client.Height);
    }

    public void StopSpinner()
    {
        if (_spinnerOverlay is not null)
        {
            var overlay = _spinnerOverlay;
            _spinnerOverlay = null;
            if (!overlay.IsDisposed)
            {
                overlay.Close();
                overlay.Dispose();
            }
        }
    }

    public void MarkReady() => _webReady = true;

    public void Reveal()
    {
        if (_webRevealed)
        {
            if (_web?.CoreWebView2 is not null)
            {
                _web.CoreWebView2.PostWebMessageAsString("""{"type":"revealed"}""");
            }
            return;
        }
        _webRevealed = true;
        if (_web is not null && !_web.IsDisposed)
        {
            _web.Bounds = new Rectangle(Point.Empty, _owner.ClientSize);
            _web.Dock = DockStyle.Fill;
        }
        StopSpinner();
        if (_web?.CoreWebView2 is not null)
        {
            _web.CoreWebView2.PostWebMessageAsString("""{"type":"revealed"}""");
        }
        if (_web is not null && _web.IsHandleCreated && WindowChromeInterop.IsWindowActive(_owner.Handle))
            _web.Focus();
    }

    public async Task EnsureLoadedAsync()
    {
        if (_webInitStarted && _web is not null) return;
        _webInitStarted = true;
        _webReady = false;
        _webRevealed = false;

        var surface = _surfaceOverride ?? (_isDarkTheme ? DarkSurface : LightSurface);
        var client = _owner.ClientSize;
        int initW = Math.Max(1, client.Width);
        int initH = Math.Max(1, client.Height);
        // Keep WebView2 hardware-clipped past the parent's right edge while initializing so Chromium's
        // temporary gray GPU swapchain frame never flashes before the app's first painted frame is ready.
        var web = new WebView2
        {
            Dock = DockStyle.None,
            Bounds = new Rectangle(initW + 100, 0, initW, initH),
            BackColor = surface,
            DefaultBackgroundColor = surface,
            ZoomFactor = _zoomFactor,
        };
        _web = web;
        _owner.Controls.Add(web);

        EnsureSpinnerVisible();

        try
        {
            AppLog.Info("WebViewHost.EnsureLoadedAsync: calling CoreWebView2Environment.CreateAsync");
            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Webmera",
                "WebView2");
            Directory.CreateDirectory(userDataDir);
            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir, null);
            AppLog.Info("WebViewHost.EnsureLoadedAsync: environment created");
            if (_owner.IsDisposed || _web != web) return;

            await web.EnsureCoreWebView2Async(env);
            AppLog.Info("WebViewHost.EnsureLoadedAsync: CoreWebView2 ready");
            if (_owner.IsDisposed || _web != web) return;

            var core = web.CoreWebView2!;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = _enableDevTools;
#if !DEBUG
            if (!_enableDevTools)
            {
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
            }
#else
            core.Settings.AreBrowserAcceleratorKeysEnabled = true;
#endif
            core.WebMessageReceived += OnWebMessageReceived;
            core.ProcessFailed += (_, pfArgs) =>
            {
                AppLog.Error($"WebView2 ProcessFailed: {pfArgs.ProcessFailedKind}");
            };
            web.NavigationStarting += (_, navArgs) =>
            {
                AppLog.Info($"WebView2 NavigationStarting: {navArgs.Uri}");
            };
            web.NavigationCompleted += (_, navArgs) =>
            {
                AppLog.Info($"WebView2 NavigationCompleted: success={navArgs.IsSuccess}, status={navArgs.WebErrorStatus}");
                if (!navArgs.IsSuccess) Reveal();
            };

            if (_isDev)
            {
                const string devSettingsUrl = "http://localhost:5175/__settings.js";
                core.AddWebResourceRequestedFilter(devSettingsUrl, CoreWebView2WebResourceContext.All);
                core.WebResourceRequested += (_, req) =>
                {
                    if (string.Equals(req.Request.Uri, devSettingsUrl, StringComparison.OrdinalIgnoreCase))
                    {
                        ServeBootSettingsScript(env, req);
                    }
                };
                web.Source = new Uri("http://localhost:5175/");
            }
            else
            {
                core.AddWebResourceRequestedFilter(PageHost + "*", CoreWebView2WebResourceContext.All);
                core.WebResourceRequested += (_, req) =>
                {
                    if (string.Equals(req.Request.Uri, PageHost + "__settings.js", StringComparison.OrdinalIgnoreCase))
                    {
                        ServeBootSettingsScript(env, req);
                        return;
                    }

                    if (EmbeddedAssets.TryOpen(req.Request.Uri, out var stream, out string mime) && stream is not null)
                    {
                        AppLog.Info($"Asset 200: {req.Request.Uri} ({mime})");
                        using (stream)
                        {
                            req.Response = env.CreateWebResourceResponse(
                                stream, 200, "OK", $"Content-Type: {mime}\r\nCache-Control: no-store");
                        }
                    }
                    else
                    {
                        AppLog.Warn($"Asset 404: {req.Request.Uri}");
                        req.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain");
                    }
                };

                web.Source = new Uri(PageHost + "index.html");
            }
        }
        catch (Exception ex)
        {
            AppLog.Error("WebViewHost.EnsureLoadedAsync failed", ex);
            StopSpinner();
            if (!_owner.IsDisposed)
            {
                MessageBox.Show(
                    ex.Message + "\n\nMake sure the Microsoft Edge WebView2 Runtime is installed.",
                    "Webmera: WebView2 failed to start",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                FatalInitFailed?.Invoke();
            }
        }
    }

    public void Unload()
    {
        StopSpinner();
        _webReady = false;
        _webRevealed = false;
        _webInitStarted = false;

        if (_web is not null)
        {
            var old = _web;
            _web = null;
            _owner.Controls.Remove(old);
            try
            {
                old.Dispose();
            }
            catch (Exception ex)
            {
                AppLog.Warn($"WebViewHost.Unload dispose warning: {ex.Message}");
            }
        }
    }

    public void PostJsonSafe(string json)
    {
        if (_owner.IsDisposed || !_webReady || _web is null) return;
        try
        {
            if (_owner.InvokeRequired)
            {
                _owner.BeginInvoke(() => PostJsonSafe(json));
                return;
            }
            if (!_owner.IsDisposed && _webReady && _web?.CoreWebView2 is not null)
                _web.CoreWebView2.PostWebMessageAsString(json);
        }
        catch (Exception ex)
        {
            AppLog.Error("PostJsonSafe failed", ex);
        }
    }

    private static void ServeBootSettingsScript(CoreWebView2Environment env, CoreWebView2WebResourceRequestedEventArgs req)
    {
        string json = AppSettingsStore.SerializeCompactJson();
        string script =
            $"window.__WEBMERA_SETTINGS__={json};" +
            "if(window.__WEBMERA_SETTINGS__.theme==='light')document.documentElement.dataset.theme='light';" +
            "if(window.__WEBMERA_SETTINGS__.themeSurfaceHex)document.documentElement.style.setProperty('--md-sys-color-surface',window.__WEBMERA_SETTINGS__.themeSurfaceHex);";
        using var ms = new MemoryStream(Encoding.UTF8.GetBytes(script));
        req.Response = env.CreateWebResourceResponse(
            ms,
            200,
            "OK",
            "Content-Type: application/javascript; charset=utf-8\r\nCache-Control: no-store");
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string? raw;
        try { raw = e.TryGetWebMessageAsString(); } catch { return; }
        if (string.IsNullOrEmpty(raw)) return;

        if (raw.StartsWith("jserror:", StringComparison.Ordinal))
        {
            AppLog.Error($"[JS] {raw[8..]}");
            return;
        }

        MessageReceived?.Invoke(raw);
    }
}
