using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Webmera.App;

/// <summary>
/// Captures fatal crash details and a redacted tail of webmera.log locally to
/// %LocalAppData%\Webmera\crash.log and crash-pending.json so the next launch can offer
/// an opt-in pre-filled GitHub Issue report with zero background telemetry.
/// </summary>
internal static partial class CrashReporter
{
    private const string RepoSlug = "KRWCLASSIC/Webmera";
    private const int MaxTailLines = 65;
    private const int MaxUrlLogChars = 3200;

    private static readonly object WriteLock = new();

    public static string DataDirectory { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera");

    public static string PendingCrashPath { get; } = Path.Combine(DataDirectory, "crash-pending.json");
    public static string CrashLogPath { get; } = Path.Combine(DataDirectory, "crash.log");

    public static void WriteCrashReport(string source, Exception? ex, string? fallbackMessage = null)
    {
        lock (WriteLock)
        {
            try
            {
                Directory.CreateDirectory(DataDirectory);

                string nowUtc = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
                string version = ReadAppVersion();
                string osVersion = ReadOsDescription();
                string exType = ex?.GetType().FullName ?? "FatalError";
                string rawMsg = ex?.Message ?? fallbackMessage ?? "Unhandled fatal error";
                string rawStack = ex?.ToString() ?? rawMsg;

                string safeMsg = RedactSensitive(rawMsg);
                string safeStack = RedactSensitive(rawStack);
                string safeLogTail = RedactSensitive(ReadLogTail(MaxTailLines));

                var dto = new CrashReportDto
                {
                    OccurredAtUtc = nowUtc,
                    AppVersion = version,
                    OsVersion = osVersion,
                    Source = source,
                    ExceptionType = exType,
                    Message = safeMsg,
                    StackTrace = safeStack,
                    LogTail = safeLogTail,
                    CrashLogPath = CrashLogPath,
                };

                string plainText = FormatPlainReport(dto);
                File.WriteAllText(CrashLogPath, plainText, Encoding.UTF8);

                string json = JsonSerializer.Serialize(dto, AppJsonContext.Default.CrashReportDto);
                string tmpPath = PendingCrashPath + ".tmp";
                File.WriteAllText(tmpPath, json, Encoding.UTF8);
                File.Move(tmpPath, PendingCrashPath, overwrite: true);
            }
            catch
            {
                // Never throw from a crash handler.
            }
        }
    }

    public static CrashReportDto? LoadPendingCrash(bool isPortable)
    {
        lock (WriteLock)
        {
            try
            {
                if (!File.Exists(PendingCrashPath)) return null;
                string json = File.ReadAllText(PendingCrashPath, Encoding.UTF8);
                var dto = JsonSerializer.Deserialize(json, AppJsonContext.Default.CrashReportDto);
                if (dto is null || string.IsNullOrWhiteSpace(dto.ExceptionType))
                {
                    TryDelete(PendingCrashPath);
                    return null;
                }

                dto.IsPortable = isPortable;
                dto.CrashLogPath = CrashLogPath;
                dto.IssueUrl = BuildGitHubIssueUrl(dto);
                return dto;
            }
            catch
            {
                TryDelete(PendingCrashPath);
                return null;
            }
        }
    }

    public static void ClearPendingCrash()
    {
        lock (WriteLock)
        {
            TryDelete(PendingCrashPath);
        }
    }

    public static void OpenLogsFolder()
    {
        try
        {
            Directory.CreateDirectory(DataDirectory);
            string? selectTarget = File.Exists(CrashLogPath)
                ? CrashLogPath
                : File.Exists(AppLog.LogPath)
                    ? AppLog.LogPath
                    : null;

            var psi = new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = selectTarget is not null ? $"/select,\"{selectTarget}\"" : $"\"{DataDirectory}\"",
                UseShellExecute = true,
            };
            Process.Start(psi);
        }
        catch (Exception ex)
        {
            AppLog.Warn($"OpenLogsFolder failed: {ex.Message}");
        }
    }

    public static string BuildGitHubIssueUrl(CrashReportDto dto)
    {
        string shortEx = dto.ExceptionType.Contains('.')
            ? dto.ExceptionType[(dto.ExceptionType.LastIndexOf('.') + 1)..]
            : dto.ExceptionType;
        string shortMsg = dto.Message.Replace('\r', ' ').Replace('\n', ' ').Trim();
        if (shortMsg.Length > 72) shortMsg = shortMsg[..69] + "...";

        string title = $"[Crash] {shortEx}: {shortMsg}";
        string versionField = string.IsNullOrWhiteSpace(dto.AppVersion)
            ? (dto.IsPortable ? "portable" : "installed")
            : $"v{dto.AppVersion} ({(dto.IsPortable ? "portable" : "installed")})";

        string whatHappened =
            $"Webmera closed unexpectedly ({dto.Source}) at {dto.OccurredAtUtc}.\n" +
            "Steps right before the crash:\n1. ";

        var logsBuilder = new StringBuilder();
        logsBuilder.AppendLine(dto.StackTrace.Trim());
        if (!string.IsNullOrWhiteSpace(dto.LogTail))
        {
            logsBuilder.AppendLine();
            logsBuilder.AppendLine("--- Recent webmera.log ---");
            logsBuilder.Append(dto.LogTail.Trim());
        }

        string logsField = logsBuilder.ToString();
        if (logsField.Length > MaxUrlLogChars)
        {
            logsField = logsField[..MaxUrlLogChars] + "\n... (truncated for URL — attach crash.log if needed)";
        }

        return
            $"https://github.com/{RepoSlug}/issues/new" +
            $"?template=bug_report.yml" +
            $"&labels=bug,crash" +
            $"&title={Uri.EscapeDataString(title)}" +
            $"&version={Uri.EscapeDataString(versionField)}" +
            $"&os={Uri.EscapeDataString(dto.OsVersion)}" +
            $"&what_happened={Uri.EscapeDataString(whatHappened)}" +
            $"&logs={Uri.EscapeDataString(logsField)}";
    }

    private static string FormatPlainReport(CrashReportDto dto)
    {
        var sb = new StringBuilder();
        sb.AppendLine("=== Webmera Crash Report ===");
        sb.AppendLine($"Time (UTC):  {dto.OccurredAtUtc}");
        sb.AppendLine($"Version:     v{dto.AppVersion}");
        sb.AppendLine($"OS:          {dto.OsVersion}");
        sb.AppendLine($"Source:      {dto.Source}");
        sb.AppendLine($"Exception:   {dto.ExceptionType}");
        sb.AppendLine($"Message:     {dto.Message}");
        sb.AppendLine();
        sb.AppendLine("--- Stack Trace ---");
        sb.AppendLine(dto.StackTrace);
        if (!string.IsNullOrWhiteSpace(dto.LogTail))
        {
            sb.AppendLine();
            sb.AppendLine("--- Recent Session Log ---");
            sb.AppendLine(dto.LogTail);
        }
        return sb.ToString();
    }

    private static string ReadLogTail(int maxLines)
    {
        try
        {
            string path = File.Exists(AppLog.LogPath) ? AppLog.LogPath : AppLog.PrevLogPath;
            if (!File.Exists(path)) return string.Empty;

            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var reader = new StreamReader(fs, Encoding.UTF8);
            var ring = new Queue<string>(maxLines + 1);
            while (reader.ReadLine() is { } line)
            {
                if (ring.Count >= maxLines) ring.Dequeue();
                ring.Enqueue(line);
            }
            return string.Join(Environment.NewLine, ring);
        }
        catch
        {
            return string.Empty;
        }
    }

    internal static string RedactSensitive(string input)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        string s = input;

        string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (!string.IsNullOrWhiteSpace(userProfile))
        {
            s = s.Replace(userProfile, @"C:\Users\<user>", StringComparison.OrdinalIgnoreCase);
        }

        s = UsersPathRegex().Replace(s, @"$1\Users\<user>");
        s = SecretParamRegex().Replace(s, "$1<redacted>");
        return s;
    }

    private static string ReadAppVersion()
    {
        var asm = typeof(CrashReporter).Assembly;
        string? info = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrWhiteSpace(info))
        {
            int plusIdx = info.IndexOf('+');
            return (plusIdx >= 0 ? info[..plusIdx] : info).Trim().TrimStart('v', 'V');
        }
        var v = asm.GetName().Version;
        return v is not null ? $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}" : "unknown";
    }

    private static string ReadOsDescription()
    {
        var v = Environment.OSVersion.Version;
        string winName = v.Major >= 10 && v.Build >= 22000 ? "Windows 11" : $"Windows {v.Major}.{v.Minor}";
        return $"{winName} (Build {v.Build}, {(Environment.Is64BitOperatingSystem ? "x64" : "x86")})";
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch { }
    }

    [GeneratedRegex(@"([A-Za-z]:)\\Users\\[^\\\s""']+", RegexOptions.IgnoreCase)]
    private static partial Regex UsersPathRegex();

    [GeneratedRegex(@"((?:token|pairSecret|secretHash|hostAuthHash|hostToken|auth)\s*[=:]\s*[""']?)[^&\s""',}]+", RegexOptions.IgnoreCase)]
    private static partial Regex SecretParamRegex();
}
