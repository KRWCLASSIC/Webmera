using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Win32;

namespace Webmera.App;

/// <summary>
/// Checks GitHub Releases for newer Webmera Windows installers, honors schedule &amp; auto-install
/// preferences persisted in HKCU\Software\Webmera, downloads with optional SHA-256 verification,
/// and invokes the Inno Setup installer cleanly while preserving install scope and tray state.
/// </summary>
internal sealed class UpdateService : IDisposable
{
    private const string RepoSlug = "KRWCLASSIC/Webmera";
    private const string InnoUninstallSubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{B7E4A912-3D5C-4F81-9E2A-7C6B1D04E853}_is1";

    private static readonly HttpClient Http = CreateHttpClient();

    private readonly Func<bool> _isStreamActive;
    private readonly Func<bool> _isHiddenInTray;
    private readonly Action _requestExit;
    private readonly SemaphoreSlim _opLock = new(1, 1);
    private readonly object _stateLock = new();
    private readonly CancellationTokenSource _disposeCts = new();

    private System.Threading.Timer? _startupTimer;
    private System.Threading.Timer? _periodicTimer;

    private string _schedule;
    private bool _autoInstall;
    private string _status = "idle"; // idle | checking | available | up_to_date | downloading | installing | error
    private string _availableVersion = "";
    private string _releaseNotes = "";
    private string _releaseUrl = "";
    private string _publishedAt = "";
    private string _lastCheckedAt = "";
    private string _assetName = "";
    private string _assetDownloadUrl = "";
    private string? _checksumAssetUrl;
    private long _downloadSizeBytes;
    private int _downloadProgress;
    private string _error = "";
    private bool _pendingSilentInstall;
    private bool _disposed;

    public event Action? Changed;

    public string CurrentVersion { get; }
    public bool IsPortable { get; }

    public UpdateService(
        Func<bool> isStreamActive,
        Func<bool> isHiddenInTray,
        Action requestExit)
    {
        _isStreamActive = isStreamActive;
        _isHiddenInTray = isHiddenInTray;
        _requestExit = requestExit;

        CurrentVersion = ReadCurrentVersion();
        IsPortable = !IsRunningInstalledCopy();
        _schedule = ReadSchedulePref();
        _autoInstall = ReadAutoInstallPref();
        _lastCheckedAt = ReadLastCheckedPref();

        AppLog.Info(
            $"UpdateService init: current={CurrentVersion}, portable={IsPortable}, schedule={_schedule}, " +
            $"autoInstall={_autoInstall}, lastChecked='{_lastCheckedAt}'");

        // Startup cleanup of previously downloaded installers + scheduled check shortly after launch.
        _startupTimer = new System.Threading.Timer(
            _ =>
            {
                CleanupOldInstallers(GetUpdatesDirectory());
                _ = RunScheduledCheckIfDueAsync(isStartup: true);
            },
            null,
            dueTime: 4_000,
            period: Timeout.Infinite);

        // Periodic background check (every 30 minutes) + idle check for deferred silent installs.
        _periodicTimer = new System.Threading.Timer(
            _ => _ = OnPeriodicTickAsync(),
            null,
            dueTime: TimeSpan.FromSeconds(30),
            period: TimeSpan.FromSeconds(30));
    }

    public UpdateStateDto GetSnapshot()
    {
        lock (_stateLock)
        {
            bool hasAvailable = _status is "available" or "downloading" or "installing";
            return new UpdateStateDto
            {
                CurrentVersion = CurrentVersion,
                Schedule = _schedule,
                AutoInstall = !IsPortable && _autoInstall,
                Status = _status,
                AvailableVersion = _availableVersion,
                ReleaseNotes = _releaseNotes,
                ReleaseUrl = _releaseUrl,
                PublishedAt = _publishedAt,
                LastCheckedAt = _lastCheckedAt,
                DownloadSizeBytes = _downloadSizeBytes,
                DownloadProgress = _downloadProgress,
                Error = _error,
                ShowBadge = (IsPortable || !_autoInstall) && hasAvailable,
                IsPortable = IsPortable,
            };
        }
    }

    public void SetPreferences(string? schedule, bool? autoInstall)
    {
        bool changed = false;
        lock (_stateLock)
        {
            if (schedule is not null)
            {
                string norm = NormalizeSchedule(schedule);
                if (!string.Equals(_schedule, norm, StringComparison.Ordinal))
                {
                    _schedule = norm;
                    SaveSchedulePref(norm);
                    changed = true;
                }
            }

            if (!IsPortable && autoInstall.HasValue && _autoInstall != autoInstall.Value)
            {
                _autoInstall = autoInstall.Value;
                SaveAutoInstallPref(_autoInstall);
                if (!_autoInstall) _pendingSilentInstall = false;
                changed = true;
            }
        }

        if (changed)
        {
            AppLog.Info($"Update prefs updated: schedule={_schedule}, autoInstall={_autoInstall}");
            RaiseChanged();
        }
    }

    public Task CheckManuallyAsync() => CheckCoreAsync(automatic: false);

    public async Task DebugPretendLatestUpdateAsync()
    {
        if (_disposed) return;
        if (!await _opLock.WaitAsync(0)) return;

        try
        {
            lock (_stateLock)
            {
                if (_status is "downloading" or "installing") return;
                _status = "checking";
                _error = "";
            }
            RaiseChanged();

            var ct = _disposeCts.Token;
            UpdateCandidate? candidate = await FetchLatestGitHubReleaseAsync(ct);

            if (candidate is null)
            {
                lock (_stateLock)
                {
                    _status = "error";
                    _error = "No published GitHub release with a Windows installer was found.";
                }
                RaiseChanged();
                return;
            }

            lock (_stateLock)
            {
                _status = "available";
                _availableVersion = candidate.Version;
                _releaseNotes = candidate.ReleaseNotes;
                _releaseUrl = candidate.ReleaseUrl;
                _publishedAt = candidate.PublishedAt;
                _assetName = candidate.AssetName;
                _assetDownloadUrl = candidate.DownloadUrl;
                _checksumAssetUrl = candidate.ChecksumUrl;
                _downloadSizeBytes = candidate.SizeBytes;
                _downloadProgress = 0;
                _error = "";
                _pendingSilentInstall = false;
            }

            AppLog.Warn($"[Debug] Simulated latest update available: v{candidate.Version} (current v{CurrentVersion})");
            RaiseChanged();
        }
        catch (OperationCanceledException)
        {
            // Shutting down
        }
        catch (Exception ex)
        {
            AppLog.Error("[Debug] pretendLatestUpdate failed", ex);
            lock (_stateLock)
            {
                _status = "error";
                _error = ex.Message;
            }
            RaiseChanged();
        }
        finally
        {
            _opLock.Release();
        }
    }

    public async Task<ReleaseSummary> FetchReleaseNotesAsync(string? version, bool latest)
    {
        var ct = _disposeCts.Token;
        string cleanVersion = (version ?? "").Trim().TrimStart('v', 'V');
        bool useLatest = latest || string.IsNullOrWhiteSpace(cleanVersion);
        string url = useLatest
            ? $"https://api.github.com/repos/{RepoSlug}/releases/latest"
            : $"https://api.github.com/repos/{RepoSlug}/releases/tags/v{Uri.EscapeDataString(cleanVersion)}";

        using var response = await Http.GetAsync(url, ct);

        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            throw new InvalidOperationException(useLatest
                ? "No published GitHub releases were found."
                : $"Release v{cleanVersion} has not been published on GitHub yet.");
        }

        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"GitHub Releases returned HTTP {(int)response.StatusCode}.");
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        var release = await JsonSerializer.DeserializeAsync(stream, AppJsonContext.Default.GitHubReleaseDto, ct);
        if (release is null || string.IsNullOrWhiteSpace(release.TagName))
        {
            throw new InvalidOperationException("GitHub returned an empty release payload.");
        }

        string resolvedVersion = release.TagName.Trim().TrimStart('v', 'V');
        return new ReleaseSummary(
            Version: resolvedVersion,
            Title: (release.Name ?? "").Trim(),
            Body: (release.Body ?? "").Trim(),
            ReleaseUrl: release.HtmlUrl ?? $"https://github.com/{RepoSlug}/releases/tag/{Uri.EscapeDataString(release.TagName.Trim())}",
            PublishedAt: release.PublishedAt ?? "");
    }

    public async Task<List<ReleaseSummary>> FetchAllReleasesAsync(int limit = 30)
    {
        var ct = _disposeCts.Token;
        int perPage = Math.Clamp(limit, 1, 50);
        string url = $"https://api.github.com/repos/{RepoSlug}/releases?per_page={perPage}";

        using var response = await Http.GetAsync(url, ct);

        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            return [];
        }

        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"GitHub Releases returned HTTP {(int)response.StatusCode}.");
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        var releases = await JsonSerializer.DeserializeAsync(stream, AppJsonContext.Default.ListGitHubReleaseDto, ct);
        if (releases is null || releases.Count == 0)
            return [];

        var result = new List<ReleaseSummary>(releases.Count);
        foreach (var r in releases)
        {
            if (r is null || r.Draft || r.Prerelease || string.IsNullOrWhiteSpace(r.TagName))
                continue;
            string resolvedVersion = r.TagName.Trim().TrimStart('v', 'V');
            result.Add(new ReleaseSummary(
                Version: resolvedVersion,
                Title: (r.Name ?? "").Trim(),
                Body: (r.Body ?? "").Trim(),
                ReleaseUrl: r.HtmlUrl ?? $"https://github.com/{RepoSlug}/releases/tag/{Uri.EscapeDataString(r.TagName.Trim())}",
                PublishedAt: r.PublishedAt ?? ""));
        }
        return result;
    }

    public async Task InstallAvailableAsync()
    {
        if (_disposed || IsPortable) return;
        if (!await _opLock.WaitAsync(0)) return;
        try
        {
            await DownloadAndInstallLockedAsync(silentAuto: false);
        }
        finally
        {
            _opLock.Release();
        }
    }

    private async Task OnPeriodicTickAsync()
    {
        if (_disposed) return;

        bool shouldRunPending = false;
        lock (_stateLock)
        {
            if (!IsPortable && _pendingSilentInstall && _autoInstall && _status == "available" && !_isStreamActive())
                shouldRunPending = true;
        }

        if (shouldRunPending)
        {
            if (await _opLock.WaitAsync(0))
            {
                try
                {
                    if (_pendingSilentInstall && _autoInstall && _status == "available" && !_isStreamActive())
                    {
                        _pendingSilentInstall = false;
                        await DownloadAndInstallLockedAsync(silentAuto: true);
                    }
                }
                finally
                {
                    _opLock.Release();
                }
            }
            return;
        }

        await RunScheduledCheckIfDueAsync(isStartup: false);
    }

    private async Task RunScheduledCheckIfDueAsync(bool isStartup)
    {
        if (_disposed) return;

        bool due;
        lock (_stateLock)
        {
            if (_schedule == "off")
            {
                due = false;
            }
            else if (_schedule == "startup")
            {
                due = isStartup;
            }
            else
            {
                TimeSpan interval = _schedule == "weekly" ? TimeSpan.FromDays(7) : TimeSpan.FromDays(1);
                if (DateTimeOffset.TryParse(_lastCheckedAt, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var last))
                {
                    due = DateTimeOffset.UtcNow - last >= interval;
                }
                else
                {
                    due = true;
                }
            }
        }

        if (!due) return;
        await CheckCoreAsync(automatic: true);
    }

    private async Task CheckCoreAsync(bool automatic)
    {
        if (_disposed) return;
        if (!await _opLock.WaitAsync(0)) return;

        try
        {
            lock (_stateLock)
            {
                if (_status is "downloading" or "installing") return;
                _status = "checking";
                _error = "";
            }
            RaiseChanged();

            var ct = _disposeCts.Token;
            UpdateCandidate? candidate = await FetchLatestGitHubReleaseAsync(ct);

            string checkedIso = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
            SaveLastCheckedPref(checkedIso);

            if (candidate is null || CompareSemVer(candidate.Version, CurrentVersion) <= 0)
            {
                lock (_stateLock)
                {
                    _lastCheckedAt = checkedIso;
                    _status = automatic ? "idle" : "up_to_date";
                    _availableVersion = "";
                    _releaseNotes = "";
                    _releaseUrl = "";
                    _publishedAt = "";
                    _assetName = "";
                    _assetDownloadUrl = "";
                    _checksumAssetUrl = null;
                    _downloadSizeBytes = 0;
                    _downloadProgress = 0;
                    _error = "";
                    _pendingSilentInstall = false;
                }
                AppLog.Info($"Update check ({(automatic ? "auto" : "manual")}): up to date (current={CurrentVersion}).");
                RaiseChanged();
                return;
            }

            bool shouldAutoInstall;
            lock (_stateLock)
            {
                _lastCheckedAt = checkedIso;
                _status = "available";
                _availableVersion = candidate.Version;
                _releaseNotes = candidate.ReleaseNotes;
                _releaseUrl = candidate.ReleaseUrl;
                _publishedAt = candidate.PublishedAt;
                _assetName = candidate.AssetName;
                _assetDownloadUrl = candidate.DownloadUrl;
                _checksumAssetUrl = candidate.ChecksumUrl;
                _downloadSizeBytes = candidate.SizeBytes;
                _downloadProgress = 0;
                _error = "";
                shouldAutoInstall = !IsPortable && automatic && _autoInstall;
            }

            AppLog.Info(
                $"Update found ({(automatic ? "auto" : "manual")}): v{candidate.Version} (current v{CurrentVersion}), " +
                $"autoInstall={shouldAutoInstall}, streamActive={_isStreamActive()}");
            RaiseChanged();

            if (shouldAutoInstall)
            {
                if (_isStreamActive())
                {
                    lock (_stateLock) { _pendingSilentInstall = true; }
                    AppLog.Info("Deferring silent auto-update until active camera stream ends.");
                }
                else
                {
                    await DownloadAndInstallLockedAsync(silentAuto: true);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Shutting down
        }
        catch (Exception ex)
        {
            AppLog.Error($"Update check ({(automatic ? "auto" : "manual")}) failed", ex);
            lock (_stateLock)
            {
                // Avoid turning background scheduled failures into noisy banners unless user checked manually
                _status = automatic ? "idle" : "error";
                _error = automatic ? "" : ex.Message;
            }
            RaiseChanged();
        }
        finally
        {
            _opLock.Release();
        }
    }

    private async Task DownloadAndInstallLockedAsync(bool silentAuto)
    {
        if (IsPortable) return;
        string version;
        string assetName;
        string downloadUrl;
        string? checksumUrl;
        lock (_stateLock)
        {
            if (string.IsNullOrWhiteSpace(_availableVersion)) return;
            version = _availableVersion;
            assetName = _assetName;
            downloadUrl = _assetDownloadUrl;
            checksumUrl = _checksumAssetUrl;
            _status = "downloading";
            _downloadProgress = 0;
            _error = "";
        }
        RaiseChanged();

        var ct = _disposeCts.Token;

        try
        {
            string updatesDir = GetUpdatesDirectory();
            Directory.CreateDirectory(updatesDir);
            CleanupOldInstallers(updatesDir);

            string safeName = string.IsNullOrWhiteSpace(assetName)
                ? $"Webmera-v{version}-win-x64-Setup.exe"
                : Path.GetFileName(assetName);
            string targetPath = Path.Combine(updatesDir, safeName);
            string tempPath = targetPath + ".part";

            if (string.IsNullOrWhiteSpace(downloadUrl))
                throw new InvalidOperationException("No Windows setup installer asset was found on the latest release.");

            if (string.IsNullOrWhiteSpace(checksumUrl))
                throw new InvalidOperationException("Release is missing SHA256SUMS.txt; refusing to install unverified update.");

            await DownloadFileWithProgressAsync(downloadUrl, tempPath, ct);
            await VerifySha256Async(tempPath, safeName, checksumUrl, ct);

            File.Move(tempPath, targetPath, overwrite: true);

            LaunchInstallerAndExit(targetPath, silentAuto);
        }
        catch (OperationCanceledException)
        {
            // Shutting down
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223) // ERROR_CANCELLED (UAC cancelled)
        {
            AppLog.Info("Update installer elevation cancelled by user.");
            lock (_stateLock)
            {
                _status = "available";
                _downloadProgress = 0;
                _error = "";
            }
            RaiseChanged();
        }
        catch (Exception ex)
        {
            AppLog.Error("Update download/install failed", ex);
            lock (_stateLock)
            {
                _status = "error";
                _downloadProgress = 0;
                _error = ex.Message;
            }
            RaiseChanged();
        }
    }

    private void LaunchInstallerAndExit(string installerPath, bool silentAuto)
    {
        bool isAllUsers = IsAllUsersInstall();
        bool relaunchInTray = silentAuto && _isHiddenInTray();

        string scopeFlag = isAllUsers ? "/ALLUSERS" : "/CURRENTUSER";
        string relaunchFlag = relaunchInTray ? "/RELAUNCHTRAY" : "/RELAUNCH";
        string args = $"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS {scopeFlag} {relaunchFlag}";

        AppLog.Info($"Launching update installer: \"{installerPath}\" {args}");

        lock (_stateLock)
        {
            _status = "installing";
            _downloadProgress = 100;
            _error = "";
        }
        RaiseChanged();

        var psi = new ProcessStartInfo
        {
            FileName = installerPath,
            Arguments = args,
            UseShellExecute = true,
        };
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("Failed to start the update installer.");

        _requestExit();
    }

    private async Task DownloadFileWithProgressAsync(string url, string destPath, CancellationToken ct)
    {
        using var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
        response.EnsureSuccessStatusCode();

        long? totalBytes = response.Content.Headers.ContentLength;
        await using var source = await response.Content.ReadAsStreamAsync(ct);
        await using var dest = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);

        byte[] buffer = new byte[81920];
        long downloaded = 0;
        int lastReportedPct = -1;

        while (true)
        {
            int read = await source.ReadAsync(buffer, ct);
            if (read == 0) break;
            await dest.WriteAsync(buffer.AsMemory(0, read), ct);
            downloaded += read;

            if (totalBytes is > 0)
            {
                int pct = (int)Math.Clamp((downloaded * 100L) / totalBytes.Value, 0, 100);
                if (pct != lastReportedPct && (pct == 100 || pct - lastReportedPct >= 2))
                {
                    lastReportedPct = pct;
                    UpdateProgress(pct);
                }
            }
        }

        UpdateProgress(100);
    }

    private static async Task VerifySha256Async(string filePath, string assetName, string checksumUrl, CancellationToken ct)
    {
        string sumsText;
        try
        {
            sumsText = await Http.GetStringAsync(checksumUrl, ct);
        }
        catch
        {
            try { File.Delete(filePath); } catch { }
            throw;
        }

        string? expectedHex = null;
        foreach (string rawLine in sumsText.Split('\n'))
        {
            string line = rawLine.Trim();
            if (line.Length < 65) continue;
            string[] parts = line.Split([' ', '\t'], StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 2) continue;
            string fileToken = parts[^1].TrimStart('*');
            if (string.Equals(Path.GetFileName(fileToken), assetName, StringComparison.OrdinalIgnoreCase))
            {
                expectedHex = parts[0].Trim();
                break;
            }
        }

        if (expectedHex is null || !IsValidSha256Hex(expectedHex))
        {
            try { File.Delete(filePath); } catch { }
            throw new InvalidOperationException($"Missing or malformed SHA-256 checksum for '{assetName}' in SHA256SUMS.txt.");
        }

        await using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        byte[] hash = await SHA256.HashDataAsync(fs, ct);
        string actualHex = Convert.ToHexString(hash);
        if (!string.Equals(actualHex, expectedHex, StringComparison.OrdinalIgnoreCase))
        {
            try { File.Delete(filePath); } catch { }
            throw new InvalidOperationException("Downloaded installer failed SHA-256 verification.");
        }
    }

    private static bool IsValidSha256Hex(string value)
    {
        if (value.Length != 64) return false;
        foreach (char c in value)
        {
            if (!Uri.IsHexDigit(c)) return false;
        }
        return true;
    }

    private async Task<UpdateCandidate?> FetchLatestGitHubReleaseAsync(CancellationToken ct)
    {
        string url = $"https://api.github.com/repos/{RepoSlug}/releases/latest";
        using var response = await Http.GetAsync(url, ct);

        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            // No published GitHub release yet -> treat cleanly as up to date
            return null;
        }

        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"GitHub Releases returned HTTP {(int)response.StatusCode}.");
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        var release = await JsonSerializer.DeserializeAsync(stream, AppJsonContext.Default.GitHubReleaseDto, ct);
        if (release is null || release.Draft || release.Prerelease || string.IsNullOrWhiteSpace(release.TagName))
            return null;

        string version = release.TagName.Trim().TrimStart('v', 'V');
        var assets = release.Assets ?? [];

        GitHubAssetDto? setupAsset =
            assets.FirstOrDefault(a =>
                !string.IsNullOrWhiteSpace(a.Name) &&
                a.Name.Contains("win-x64", StringComparison.OrdinalIgnoreCase) &&
                !a.Name.Contains("debug", StringComparison.OrdinalIgnoreCase) &&
                a.Name.EndsWith("Setup.exe", StringComparison.OrdinalIgnoreCase))
            ?? assets.FirstOrDefault(a =>
                !string.IsNullOrWhiteSpace(a.Name) &&
                !a.Name.Contains("debug", StringComparison.OrdinalIgnoreCase) &&
                a.Name.EndsWith("Setup.exe", StringComparison.OrdinalIgnoreCase));

        if (setupAsset is null || string.IsNullOrWhiteSpace(setupAsset.BrowserDownloadUrl))
            return null;

        GitHubAssetDto? checksumAsset = assets.FirstOrDefault(a =>
            string.Equals(a.Name, "SHA256SUMS.txt", StringComparison.OrdinalIgnoreCase));

        return new UpdateCandidate(
            Version: version,
            ReleaseNotes: (release.Body ?? string.Empty).Trim(),
            ReleaseUrl: release.HtmlUrl ?? $"https://github.com/{RepoSlug}/releases/latest",
            PublishedAt: release.PublishedAt ?? "",
            AssetName: setupAsset.Name ?? $"Webmera-v{version}-win-x64-Setup.exe",
            DownloadUrl: setupAsset.BrowserDownloadUrl,
            ChecksumUrl: checksumAsset?.BrowserDownloadUrl,
            SizeBytes: setupAsset.Size);
    }

    private void UpdateProgress(int pct)
    {
        lock (_stateLock)
        {
            if (_downloadProgress == pct) return;
            _downloadProgress = pct;
        }
        RaiseChanged();
    }

    private void RaiseChanged()
    {
        try { Changed?.Invoke(); } catch { }
    }

    private static bool IsRunningInstalledCopy()
    {
        try
        {
            string exePath = Environment.ProcessPath ?? Application.ExecutablePath;
            string? exeDir = Path.GetDirectoryName(exePath);
            if (string.IsNullOrWhiteSpace(exeDir)) return false;
            string normExeDir = Path.GetFullPath(exeDir).TrimEnd('\\', '/');

            foreach (var root in new[] { Registry.LocalMachine, Registry.CurrentUser })
            {
                using var key = root.OpenSubKey(InnoUninstallSubKey, writable: false);
                if (key is null) continue;
                string? installLoc = key.GetValue("InstallLocation") as string;
                if (string.IsNullOrWhiteSpace(installLoc)) continue;
                string normInstall = Path.GetFullPath(installLoc).TrimEnd('\\', '/');
                if (string.Equals(normExeDir, normInstall, StringComparison.OrdinalIgnoreCase))
                    return true;
            }
        }
        catch { }

        return false;
    }

    private static bool IsAllUsersInstall()
    {
        try
        {
            string exePath = Environment.ProcessPath ?? Application.ExecutablePath;
            string? exeDir = Path.GetDirectoryName(exePath);
            string? normExeDir = !string.IsNullOrWhiteSpace(exeDir)
                ? Path.GetFullPath(exeDir).TrimEnd('\\', '/')
                : null;

            bool hklmExists = false;
            bool hkcuExists = false;

            using (var hklm = Registry.LocalMachine.OpenSubKey(InnoUninstallSubKey, writable: false))
            {
                if (hklm is not null)
                {
                    hklmExists = true;
                    string? loc = hklm.GetValue("InstallLocation") as string;
                    if (normExeDir is not null && !string.IsNullOrWhiteSpace(loc) &&
                        string.Equals(normExeDir, Path.GetFullPath(loc).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase))
                        return true;
                }
            }

            using (var hkcu = Registry.CurrentUser.OpenSubKey(InnoUninstallSubKey, writable: false))
            {
                if (hkcu is not null)
                {
                    hkcuExists = true;
                    string? loc = hkcu.GetValue("InstallLocation") as string;
                    if (normExeDir is not null && !string.IsNullOrWhiteSpace(loc) &&
                        string.Equals(normExeDir, Path.GetFullPath(loc).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase))
                        return false;
                }
            }

            if (hklmExists) return true;
            if (hkcuExists) return false;
        }
        catch { }

        string fallbackPath = Environment.ProcessPath ?? Application.ExecutablePath;
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        if (!string.IsNullOrEmpty(pf) && fallbackPath.StartsWith(pf, StringComparison.OrdinalIgnoreCase))
            return true;

        return false;
    }

    private static string GetUpdatesDirectory() =>
        Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Webmera",
            "updates");

    private static void CleanupOldInstallers(string dir)
    {
        if (!Directory.Exists(dir)) return;
        try
        {
            foreach (string pattern in new[] { "*.part", "*.exe" })
            {
                foreach (string f in Directory.GetFiles(dir, pattern))
                {
                    try { File.Delete(f); } catch { }
                }
            }
        }
        catch { }
    }

    private static HttpClient CreateHttpClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        client.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("Webmera", ReadCurrentVersion()));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        return client;
    }

    private static string ReadCurrentVersion()
    {
        var asm = typeof(UpdateService).Assembly;
        string? info = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrWhiteSpace(info))
        {
            int plusIdx = info.IndexOf('+');
            return (plusIdx >= 0 ? info[..plusIdx] : info).Trim().TrimStart('v', 'V');
        }

        var v = asm.GetName().Version;
        return v is not null ? $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}" : "";
    }

    internal static int CompareSemVer(string left, string right)
    {
        var a = ParseSemVer(left);
        var b = ParseSemVer(right);

        int cmp = a.Major.CompareTo(b.Major);
        if (cmp != 0) return cmp;
        cmp = a.Minor.CompareTo(b.Minor);
        if (cmp != 0) return cmp;
        cmp = a.Patch.CompareTo(b.Patch);
        if (cmp != 0) return cmp;

        // Release > prerelease (e.g., 1.1.0 > 1.1.0-beta.1)
        if (string.IsNullOrEmpty(a.Pre) && !string.IsNullOrEmpty(b.Pre)) return 1;
        if (!string.IsNullOrEmpty(a.Pre) && string.IsNullOrEmpty(b.Pre)) return -1;
        return string.Compare(a.Pre, b.Pre, StringComparison.OrdinalIgnoreCase);
    }

    private static (int Major, int Minor, int Patch, string Pre) ParseSemVer(string raw)
    {
        string s = raw.Trim().TrimStart('v', 'V');
        int plus = s.IndexOf('+');
        if (plus >= 0) s = s[..plus];

        string pre = "";
        int dash = s.IndexOf('-');
        if (dash >= 0)
        {
            pre = s[(dash + 1)..];
            s = s[..dash];
        }

        string[] parts = s.Split('.');
        int major = parts.Length > 0 && int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m0) ? m0 : 0;
        int minor = parts.Length > 1 && int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m1) ? m1 : 0;
        int patch = parts.Length > 2 && int.TryParse(parts[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m2) ? m2 : 0;
        return (major, minor, patch, pre);
    }

    private static string NormalizeSchedule(string? raw) =>
        raw?.Trim().ToLowerInvariant() switch
        {
            "off" => "off",
            "startup" => "startup",
            "daily" => "daily",
            "weekly" => "weekly",
            _ => "daily",
        };

    private static string ReadSchedulePref() => NormalizeSchedule(AppSettingsStore.GetSnapshot().UpdateSchedule);

    private static void SaveSchedulePref(string schedule) => AppSettingsStore.Update(s => s.UpdateSchedule = schedule);

    private static bool ReadAutoInstallPref() => AppSettingsStore.GetSnapshot().AutoInstallUpdates;

    private static void SaveAutoInstallPref(bool enabled) => AppSettingsStore.Update(s => s.AutoInstallUpdates = enabled);

    private static string ReadLastCheckedPref() => AppSettingsStore.GetSnapshot().LastUpdateCheckUtc;

    private static void SaveLastCheckedPref(string isoUtc) => AppSettingsStore.Update(s => s.LastUpdateCheckUtc = isoUtc);

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try { _startupTimer?.Dispose(); } catch { }
        try { _periodicTimer?.Dispose(); } catch { }
        try { _disposeCts.Cancel(); } catch { }
        try { _disposeCts.Dispose(); } catch { }
        try { _opLock.Dispose(); } catch { }
    }

    internal sealed record ReleaseSummary(
        string Version,
        string Title,
        string Body,
        string ReleaseUrl,
        string PublishedAt);

    private sealed record UpdateCandidate(
        string Version,
        string ReleaseNotes,
        string ReleaseUrl,
        string PublishedAt,
        string AssetName,
        string DownloadUrl,
        string? ChecksumUrl,
        long SizeBytes);
}
