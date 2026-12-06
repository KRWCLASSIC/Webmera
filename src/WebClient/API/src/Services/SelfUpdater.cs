using System.Formats.Tar;
using System.Globalization;
using System.IO.Compression;
using System.Net.Http.Headers;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;

namespace Webmera.Api;

/// <summary>
/// Cross-platform, zero-dependency self-updater for Webmera.Api (Linux &amp; Windows).
/// Invoked via CLI flags (--update, --check-update, --version, --help) before server boot,
/// making PufferPanel Install-button and systemd updates a single command while preserving webmera.json.
/// </summary>
internal static class SelfUpdater
{
    private const string RepoSlug = "KRWCLASSIC/Webmera";
    private const string StageDirPrefix = ".webmera-update-";

    public static string CurrentVersion { get; } = ReadCurrentVersion();

    /// <summary>
    /// Removes leftover .old executables (from Windows in-place swap) and stale .webmera-update-* folders.
    /// Safe to call unconditionally at startup.
    /// </summary>
    public static void CleanupStaleArtifacts()
    {
        try
        {
            string? processPath = Environment.ProcessPath;
            if (!string.IsNullOrWhiteSpace(processPath))
            {
                string oldExe = processPath + ".old";
                if (File.Exists(oldExe))
                {
                    try { File.Delete(oldExe); } catch { }
                }
            }

            string installDir = ResolveInstallDirectory();
            if (Directory.Exists(installDir))
            {
                foreach (string dir in Directory.GetDirectories(installDir, StageDirPrefix + "*"))
                {
                    try { Directory.Delete(dir, recursive: true); } catch { }
                }
            }
        }
        catch
        {
            // Never block normal startup on cleanup errors
        }
    }

    /// <summary>
    /// Inspects CLI arguments for updater/meta commands.
    /// Returns an exit code (0 or non-zero) if handled, or null to continue normal server boot.
    /// </summary>
    public static async Task<int?> TryHandleCliAsync(string[] args)
    {
        if (args.Length == 0) return null;

        bool wantsHelp = false;
        bool wantsVersion = false;
        bool wantsUpdate = false;
        bool wantsCheck = false;
        bool force = false;
        bool includePrerelease = false;

        foreach (string raw in args)
        {
            switch (raw.Trim().ToLowerInvariant())
            {
                case "-h":
                case "--help":
                    wantsHelp = true;
                    break;
                case "-v":
                case "--version":
                    wantsVersion = true;
                    break;
                case "--update":
                case "update":
                    wantsUpdate = true;
                    break;
                case "--check-update":
                case "--check-updates":
                    wantsCheck = true;
                    break;
                case "-f":
                case "--force":
                    force = true;
                    break;
                case "--prerelease":
                case "--pre":
                    includePrerelease = true;
                    break;
            }
        }

        if (!wantsHelp && !wantsVersion && !wantsUpdate && !wantsCheck)
            return null;

        if (wantsHelp)
        {
            PrintHelp();
            return 0;
        }

        if (wantsVersion && !wantsUpdate && !wantsCheck)
        {
            string rid = TryGetPlatform(out var plat) ? plat.Rid : RuntimeInformation.RuntimeIdentifier;
            Console.WriteLine($"Webmera API v{CurrentVersion} ({rid})");
            return 0;
        }

        CleanupStaleArtifacts();

        if (!TryGetPlatform(out var platform))
        {
            Console.Error.WriteLine(
                $"[Webmera Updater] Unsupported platform: {RuntimeInformation.OSDescription} / {RuntimeInformation.ProcessArchitecture}. " +
                "Supported server releases: linux-x64, win-x64.");
            return 1;
        }

        using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            try { cts.Cancel(); } catch { }
        };

        try
        {
            if (wantsUpdate)
            {
                return await RunUpdateAsync(platform, force, includePrerelease, cts.Token);
            }
            return await RunCheckAsync(platform, includePrerelease, cts.Token);
        }
        catch (OperationCanceledException)
        {
            Console.Error.WriteLine("[Webmera Updater] Operation cancelled or timed out.");
            return 1;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Webmera Updater] Error: {ex.Message}");
            return 1;
        }
    }

    private static void PrintHelp()
    {
        string exeName = Path.GetFileName(Environment.ProcessPath)
            ?? (OperatingSystem.IsWindows() ? "Webmera.Api.exe" : "Webmera.Api.elf");
        Console.WriteLine($"Webmera API v{CurrentVersion}");
        Console.WriteLine();
        Console.WriteLine("Usage:");
        Console.WriteLine($"  {exeName}                   Start the signaling server (configured via webmera.json)");
        Console.WriteLine($"  {exeName} --update          Download and install the latest server release in-place");
        Console.WriteLine($"  {exeName} --update --force  Re-download and replace even if already on the latest version");
        Console.WriteLine($"  {exeName} --check-update    Check GitHub Releases without modifying files");
        Console.WriteLine($"  {exeName} --version         Print server version and platform");
        Console.WriteLine("  --prerelease                Include pre-releases when used with --update or --check-update");
    }

    private static async Task<int> RunCheckAsync(PlatformTarget platform, bool includePrerelease, CancellationToken ct)
    {
        Console.WriteLine($"[Webmera Updater] Current version: v{CurrentVersion} ({platform.Rid})");
        Console.WriteLine($"[Webmera Updater] Checking GitHub Releases ({RepoSlug})...");

        using var http = CreateHttpClient();
        var candidate = await FetchReleaseCandidateAsync(http, platform, includePrerelease, ct);
        if (candidate is null)
        {
            Console.WriteLine($"[Webmera Updater] No published {platform.Rid} server release found on GitHub.");
            return 0;
        }

        int cmp = CompareSemVer(candidate.Version, CurrentVersion);
        if (cmp > 0)
        {
            Console.WriteLine(
                $"[Webmera Updater] Update available: v{CurrentVersion} -> v{candidate.Version} " +
                $"({candidate.AssetName}, {FormatBytes(candidate.SizeBytes)})");
            Console.WriteLine($"[Webmera Updater] Release URL: {candidate.ReleaseUrl}");
        }
        else
        {
            Console.WriteLine($"[Webmera Updater] Already up to date (v{CurrentVersion}, latest published is v{candidate.Version}).");
        }
        return 0;
    }

    private static async Task<int> RunUpdateAsync(
        PlatformTarget platform,
        bool force,
        bool includePrerelease,
        CancellationToken ct)
    {
        string currentExePath = Environment.ProcessPath
            ?? throw new InvalidOperationException("Unable to determine the running executable path.");
        string installDir = Path.GetDirectoryName(currentExePath)
            ?? throw new InvalidOperationException("Unable to determine the installation directory.");

        Console.WriteLine($"[Webmera Updater] Current version: v{CurrentVersion} ({platform.Rid})");
        Console.WriteLine($"[Webmera Updater] Target directory: {installDir}");
        Console.WriteLine($"[Webmera Updater] Checking GitHub Releases ({RepoSlug})...");

        using var http = CreateHttpClient();
        var candidate = await FetchReleaseCandidateAsync(http, platform, includePrerelease, ct);
        if (candidate is null)
        {
            throw new InvalidOperationException($"No published {platform.Rid} server release was found on GitHub.");
        }

        int cmp = CompareSemVer(candidate.Version, CurrentVersion);
        if (cmp <= 0 && !force)
        {
            Console.WriteLine($"[Webmera Updater] Already up to date (v{CurrentVersion}, latest published is v{candidate.Version}).");
            Console.WriteLine("[Webmera Updater] Pass --force to reinstall the latest release anyway.");
            return 0;
        }

        if (string.IsNullOrWhiteSpace(candidate.ChecksumUrl))
        {
            throw new InvalidOperationException(
                $"Release v{candidate.Version} is missing SHA256SUMS.txt; refusing unverified update.");
        }

        string stageDir = Path.Combine(installDir, $"{StageDirPrefix}{Environment.ProcessId}");
        Directory.CreateDirectory(stageDir);

        try
        {
            string archivePath = Path.Combine(stageDir, candidate.AssetName);
            Console.WriteLine(
                $"[Webmera Updater] Downloading {candidate.AssetName} ({FormatBytes(candidate.SizeBytes)})...");
            await DownloadFileAsync(http, candidate.DownloadUrl, archivePath, candidate.SizeBytes, ct);

            Console.Write("[Webmera Updater] Verifying SHA-256 checksum... ");
            await VerifySha256Async(http, archivePath, candidate.AssetName, candidate.ChecksumUrl, ct);
            Console.WriteLine("OK");

            string extractDir = Path.Combine(stageDir, "extracted");
            Directory.CreateDirectory(extractDir);
            Console.WriteLine("[Webmera Updater] Extracting archive...");

            if (platform.IsTarGz)
            {
                await ExtractTarGzSafeAsync(archivePath, extractDir, ct);
            }
            else
            {
                ExtractZipSafe(archivePath, extractDir);
            }

            string payloadRoot = ResolvePayloadRoot(extractDir, platform.BinaryName);
            string stagedBinary = Path.Combine(payloadRoot, platform.BinaryName);
            string stagedWwwroot = Path.Combine(payloadRoot, "wwwroot");

            if (!File.Exists(stagedBinary))
            {
                throw new InvalidOperationException(
                    $"Extracted archive is missing expected binary '{platform.BinaryName}'.");
            }
            if (!Directory.Exists(stagedWwwroot) || !File.Exists(Path.Combine(stagedWwwroot, "index.html")))
            {
                throw new InvalidOperationException(
                    "Extracted archive is missing expected 'wwwroot/index.html'.");
            }

            Console.WriteLine("[Webmera Updater] Applying update in-place (preserving webmera.json)...");
            ApplyStagedPayload(installDir, stageDir, payloadRoot, stagedBinary, stagedWwwroot, currentExePath);

            Console.WriteLine(
                $"[Webmera Updater] Updated Webmera API: v{CurrentVersion} -> v{candidate.Version} ({platform.Rid})");
            return 0;
        }
        finally
        {
            try
            {
                if (Directory.Exists(stageDir))
                    Directory.Delete(stageDir, recursive: true);
            }
            catch
            {
                // Cleaned up on next launch
            }
        }
    }

    private static void ApplyStagedPayload(
        string installDir,
        string stageDir,
        string payloadRoot,
        string stagedBinary,
        string stagedWwwroot,
        string currentExePath)
    {
        // 1. Swap wwwroot cleanly so stale hashed Vite bundles never accumulate.
        string targetWwwroot = Path.Combine(installDir, "wwwroot");
        string backupWwwroot = Path.Combine(stageDir, "wwwroot.bak");
        bool hadExistingWwwroot = Directory.Exists(targetWwwroot);

        if (hadExistingWwwroot)
        {
            Directory.Move(targetWwwroot, backupWwwroot);
        }

        try
        {
            Directory.Move(stagedWwwroot, targetWwwroot);
        }
        catch
        {
            if (hadExistingWwwroot && Directory.Exists(backupWwwroot) && !Directory.Exists(targetWwwroot))
            {
                try { Directory.Move(backupWwwroot, targetWwwroot); } catch { }
            }
            throw;
        }

        // 2. Copy auxiliary top-level files (e.g. LICENSE), never touching webmera.json or the binary yet.
        string binaryFileName = Path.GetFileName(stagedBinary);
        foreach (string file in Directory.GetFiles(payloadRoot))
        {
            string name = Path.GetFileName(file);
            if (string.Equals(name, binaryFileName, StringComparison.OrdinalIgnoreCase)) continue;
            if (string.Equals(name, "webmera.json", StringComparison.OrdinalIgnoreCase)) continue;
            File.Copy(file, Path.Combine(installDir, name), overwrite: true);
        }

        // 3. Replace the executable atomically.
        if (OperatingSystem.IsLinux())
        {
            File.SetUnixFileMode(
                stagedBinary,
                UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute |
                UnixFileMode.GroupRead | UnixFileMode.GroupExecute |
                UnixFileMode.OtherRead | UnixFileMode.OtherExecute);

            // POSIX rename(2) atomically replaces the directory entry while this process holds the old inode.
            File.Move(stagedBinary, currentExePath, overwrite: true);
        }
        else if (OperatingSystem.IsWindows())
        {
            string backupExe = currentExePath + ".old";
            if (File.Exists(backupExe))
            {
                try { File.Delete(backupExe); } catch { }
            }

            // Windows permits renaming a running executable, then moving the new one into its original path.
            File.Move(currentExePath, backupExe, overwrite: true);
            try
            {
                File.Move(stagedBinary, currentExePath, overwrite: true);
            }
            catch
            {
                if (File.Exists(backupExe) && !File.Exists(currentExePath))
                {
                    try { File.Move(backupExe, currentExePath, overwrite: true); } catch { }
                }
                throw;
            }
        }
        else
        {
            File.Move(stagedBinary, currentExePath, overwrite: true);
        }
    }

    private static async Task<ServerReleaseCandidate?> FetchReleaseCandidateAsync(
        HttpClient http,
        PlatformTarget platform,
        bool includePrerelease,
        CancellationToken ct)
    {
        GitHubReleaseDto? release;
        if (includePrerelease)
        {
            using var res = await http.GetAsync($"https://api.github.com/repos/{RepoSlug}/releases?per_page=10", ct);
            if (res.StatusCode == System.Net.HttpStatusCode.NotFound) return null;
            if (!res.IsSuccessStatusCode)
                throw new HttpRequestException($"GitHub Releases returned HTTP {(int)res.StatusCode}.");

            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            var list = await JsonSerializer.DeserializeAsync(stream, ApiJson.Default.ListGitHubReleaseDto, ct);
            release = list?.FirstOrDefault(r => r is not null && !r.Draft && !string.IsNullOrWhiteSpace(r.TagName));
        }
        else
        {
            using var res = await http.GetAsync($"https://api.github.com/repos/{RepoSlug}/releases/latest", ct);
            if (res.StatusCode == System.Net.HttpStatusCode.NotFound) return null;
            if (!res.IsSuccessStatusCode)
                throw new HttpRequestException($"GitHub Releases returned HTTP {(int)res.StatusCode}.");

            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            release = await JsonSerializer.DeserializeAsync(stream, ApiJson.Default.GitHubReleaseDto, ct);
            if (release is null || release.Draft || release.Prerelease) return null;
        }

        if (release is null || string.IsNullOrWhiteSpace(release.TagName))
            return null;

        string version = release.TagName.Trim().TrimStart('v', 'V');
        var assets = release.Assets ?? [];

        GitHubAssetDto? serverAsset = assets.FirstOrDefault(a =>
            !string.IsNullOrWhiteSpace(a.Name) &&
            a.Name.Contains("server", StringComparison.OrdinalIgnoreCase) &&
            a.Name.EndsWith(platform.ArchiveSuffix, StringComparison.OrdinalIgnoreCase));

        if (serverAsset is null || string.IsNullOrWhiteSpace(serverAsset.BrowserDownloadUrl))
            return null;

        GitHubAssetDto? checksumAsset = assets.FirstOrDefault(a =>
            string.Equals(a.Name, "SHA256SUMS.txt", StringComparison.OrdinalIgnoreCase));

        return new ServerReleaseCandidate(
            Version: version,
            ReleaseUrl: release.HtmlUrl ?? $"https://github.com/{RepoSlug}/releases/tag/{Uri.EscapeDataString(release.TagName.Trim())}",
            AssetName: serverAsset.Name!,
            DownloadUrl: serverAsset.BrowserDownloadUrl,
            ChecksumUrl: checksumAsset?.BrowserDownloadUrl,
            SizeBytes: serverAsset.Size);
    }

    private static async Task DownloadFileAsync(
        HttpClient http,
        string url,
        string destPath,
        long expectedBytes,
        CancellationToken ct)
    {
        using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"Asset download failed with HTTP {(int)response.StatusCode}.");
        }

        long totalBytes = response.Content.Headers.ContentLength ?? expectedBytes;
        await using var src = await response.Content.ReadAsStreamAsync(ct);
        await using var dst = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);

        byte[] buffer = new byte[81920];
        long downloaded = 0;
        int lastBucket = -1;
        int read;
        while ((read = await src.ReadAsync(buffer, ct)) > 0)
        {
            await dst.WriteAsync(buffer.AsMemory(0, read), ct);
            downloaded += read;

            if (totalBytes > 0)
            {
                int pct = (int)Math.Clamp(downloaded * 100L / totalBytes, 0, 100);
                int bucket = pct / 25;
                if (bucket > lastBucket && bucket > 0 && bucket < 4)
                {
                    lastBucket = bucket;
                    Console.WriteLine($"[Webmera Updater] Download progress: {bucket * 25}%");
                }
            }
        }
    }

    private static async Task VerifySha256Async(
        HttpClient http,
        string filePath,
        string assetName,
        string checksumUrl,
        CancellationToken ct)
    {
        string sumsText = await http.GetStringAsync(checksumUrl, ct);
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

        if (expectedHex is null || expectedHex.Length != 64 || !expectedHex.All(Uri.IsHexDigit))
        {
            throw new InvalidOperationException(
                $"Missing or malformed SHA-256 entry for '{assetName}' in SHA256SUMS.txt.");
        }

        await using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        byte[] hash = await SHA256.HashDataAsync(fs, ct);
        string actualHex = Convert.ToHexString(hash);
        if (!string.Equals(actualHex, expectedHex, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                $"SHA-256 verification failed for '{assetName}' (expected {expectedHex}, got {actualHex}).");
        }
    }

    private static async Task ExtractTarGzSafeAsync(string archivePath, string destDir, CancellationToken ct)
    {
        string fullRoot = EnsureTrailingSeparator(Path.GetFullPath(destDir));
        StringComparison pathComparison = OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase
            : StringComparison.Ordinal;

        await using var fs = new FileStream(archivePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        await using var gz = new GZipStream(fs, CompressionMode.Decompress);
        await using var tar = new TarReader(gz);

        TarEntry? entry;
        while ((entry = await tar.GetNextEntryAsync(copyData: false, ct)) is not null)
        {
            string normalized = NormalizeArchivePath(entry.Name);
            if (string.IsNullOrEmpty(normalized)) continue;

            string destPath = Path.GetFullPath(Path.Combine(destDir, normalized));
            if (!destPath.StartsWith(fullRoot, pathComparison))
            {
                throw new InvalidOperationException($"Refusing unsafe tar entry path: '{entry.Name}'.");
            }

            if (entry.EntryType == TarEntryType.Directory)
            {
                Directory.CreateDirectory(destPath);
            }
            else if (entry.EntryType is TarEntryType.RegularFile or TarEntryType.V7RegularFile)
            {
                string? parent = Path.GetDirectoryName(destPath);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                if (entry.DataStream is not null)
                {
                    await using var outFile = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);
                    await entry.DataStream.CopyToAsync(outFile, ct);
                }
                else
                {
                    await File.WriteAllBytesAsync(destPath, [], ct);
                }
            }
        }
    }

    private static void ExtractZipSafe(string archivePath, string destDir)
    {
        string fullRoot = EnsureTrailingSeparator(Path.GetFullPath(destDir));
        StringComparison pathComparison = OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase
            : StringComparison.Ordinal;

        using var zip = ZipFile.OpenRead(archivePath);
        foreach (var entry in zip.Entries)
        {
            string normalized = NormalizeArchivePath(entry.FullName);
            if (string.IsNullOrEmpty(normalized)) continue;

            string destPath = Path.GetFullPath(Path.Combine(destDir, normalized));
            if (!destPath.StartsWith(fullRoot, pathComparison))
            {
                throw new InvalidOperationException($"Refusing unsafe zip entry path: '{entry.FullName}'.");
            }

            if (entry.FullName.EndsWith('/') || entry.FullName.EndsWith('\\'))
            {
                Directory.CreateDirectory(destPath);
                continue;
            }

            string? parent = Path.GetDirectoryName(destPath);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            entry.ExtractToFile(destPath, overwrite: true);
        }
    }

    private static string ResolvePayloadRoot(string extractDir, string binaryName)
    {
        if (File.Exists(Path.Combine(extractDir, binaryName)))
            return extractDir;

        string[] subDirs = Directory.GetDirectories(extractDir);
        if (subDirs.Length == 1 && File.Exists(Path.Combine(subDirs[0], binaryName)))
            return subDirs[0];

        return extractDir;
    }

    private static string NormalizeArchivePath(string rawPath)
    {
        string trimmed = rawPath.Replace('\\', '/').TrimStart('/');
        string[] rawParts = trimmed.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var clean = new List<string>(rawParts.Length);
        foreach (string part in rawParts)
        {
            if (part == ".") continue;
            if (part == "..")
                throw new InvalidOperationException($"Refusing relative traversal archive path: '{rawPath}'.");
            clean.Add(part);
        }
        return clean.Count == 0 ? "" : Path.Combine([.. clean]);
    }

    private static string EnsureTrailingSeparator(string path) =>
        path.EndsWith(Path.DirectorySeparatorChar) ? path : path + Path.DirectorySeparatorChar;

    private static string ResolveInstallDirectory()
    {
        string? processPath = Environment.ProcessPath;
        if (!string.IsNullOrWhiteSpace(processPath))
        {
            string? dir = Path.GetDirectoryName(processPath);
            if (!string.IsNullOrEmpty(dir)) return dir;
        }
        return AppContext.BaseDirectory;
    }

    private static bool TryGetPlatform(out PlatformTarget target)
    {
        if (OperatingSystem.IsLinux() && RuntimeInformation.ProcessArchitecture == Architecture.X64)
        {
            target = new PlatformTarget("linux-x64", "-linux-x64.tar.gz", "Webmera.Api.elf", IsTarGz: true);
            return true;
        }
        if (OperatingSystem.IsWindows() && RuntimeInformation.ProcessArchitecture == Architecture.X64)
        {
            target = new PlatformTarget("win-x64", "-win-x64.zip", "Webmera.Api.exe", IsTarGz: false);
            return true;
        }
        target = default!;
        return false;
    }

    private static HttpClient CreateHttpClient()
    {
        var handler = new SocketsHttpHandler
        {
            AutomaticDecompression = System.Net.DecompressionMethods.GZip | System.Net.DecompressionMethods.Deflate,
            ConnectTimeout = TimeSpan.FromSeconds(15),
        };
        var client = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(5) };
        client.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("Webmera-Server", CurrentVersion));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        return client;
    }

    private static string ReadCurrentVersion()
    {
        var asm = typeof(SelfUpdater).Assembly;
        string? info = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrWhiteSpace(info))
        {
            int plus = info.IndexOf('+');
            string clean = (plus >= 0 ? info[..plus] : info).Trim().TrimStart('v', 'V');
            if (!string.IsNullOrWhiteSpace(clean)) return clean;
        }
        var v = asm.GetName().Version;
        return v is null ? "0.0.0" : $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}";
    }

    private static int CompareSemVer(string a, string b)
    {
        (int majA, int minA, int patA, string preA) = ParseSemVer(a);
        (int majB, int minB, int patB, string preB) = ParseSemVer(b);
        int cmp = majA.CompareTo(majB);
        if (cmp != 0) return cmp;
        cmp = minA.CompareTo(minB);
        if (cmp != 0) return cmp;
        cmp = patA.CompareTo(patB);
        if (cmp != 0) return cmp;
        if (string.IsNullOrEmpty(preA) && !string.IsNullOrEmpty(preB)) return 1;
        if (!string.IsNullOrEmpty(preA) && string.IsNullOrEmpty(preB)) return -1;
        return string.Compare(preA, preB, StringComparison.OrdinalIgnoreCase);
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
        int maj = parts.Length > 0 && int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m0) ? m0 : 0;
        int min = parts.Length > 1 && int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m1) ? m1 : 0;
        int pat = parts.Length > 2 && int.TryParse(parts[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m2) ? m2 : 0;
        return (maj, min, pat, pre);
    }

    private static string FormatBytes(long bytes)
    {
        if (bytes <= 0) return "unknown size";
        double mb = bytes / (1024.0 * 1024.0);
        return mb >= 1.0
            ? $"{mb.ToString("0.0", CultureInfo.InvariantCulture)} MB"
            : $"{Math.Max(1, (int)Math.Round(bytes / 1024.0))} KB";
    }

    private sealed record PlatformTarget(string Rid, string ArchiveSuffix, string BinaryName, bool IsTarGz);

    private sealed record ServerReleaseCandidate(
        string Version,
        string ReleaseUrl,
        string AssetName,
        string DownloadUrl,
        string? ChecksumUrl,
        long SizeBytes);
}
