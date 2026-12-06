namespace Webmera.App;

/// <summary>
/// Persists WebView2 HTML-rendered 1280x720 status card PNGs in %LocalAppData%\Webmera\cards
/// so cold-start tray mode and unloaded WebView2 always display the exact HTML-rendered cards
/// offline without starting Chromium.
/// </summary>
internal static class StatusCardCache
{
    private static readonly object IoLock = new();
    private static bool _clearedOldCardsThisRun;

    private static readonly string CacheDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera",
        "cards");

    private static string NormalizeLang(string? lang)
    {
        if (string.IsNullOrWhiteSpace(lang)) return "en";
        return lang.Trim().ToLowerInvariant() switch
        {
            "pl" => "pl",
            "es" => "es",
            "ja" => "ja",
            _ => "en",
        };
    }

    private static string GetCardPath(StatusCardKind kind, bool isDark, string lang)
    {
        string kindSlug = kind == StatusCardKind.Paused ? "paused" : "disconnected";
        string themeSlug = isDark ? "dark" : "light";
        string langSlug = NormalizeLang(lang);
        return Path.Combine(CacheDir, $"{kindSlug}_{themeSlug}_{langSlug}.png");
    }

    public static byte[]? TryLoadPng(StatusCardKind kind, bool isDark, string lang)
    {
        try
        {
            string path = GetCardPath(kind, isDark, lang);
            if (!File.Exists(path)) return null;
            byte[] data = File.ReadAllBytes(path);
            return data.Length >= 64 ? data : null;
        }
        catch
        {
            return null;
        }
    }

    public static void SavePng(StatusCardKind kind, bool isDark, string lang, byte[] pngBytes)
    {
        if (pngBytes.Length < 64) return;
        lock (IoLock)
        {
            try
            {
                Directory.CreateDirectory(CacheDir);
                if (!_clearedOldCardsThisRun)
                {
                    _clearedOldCardsThisRun = true;
                    foreach (string oldFile in Directory.EnumerateFiles(CacheDir, "*.png"))
                    {
                        try { File.Delete(oldFile); } catch { /* ignore locked old cache file */ }
                    }
                }
                string target = GetCardPath(kind, isDark, lang);
                string tmp = $"{target}.{Environment.ProcessId}.tmp";
                File.WriteAllBytes(tmp, pngBytes);
                File.Move(tmp, target, overwrite: true);
            }
            catch (Exception ex)
            {
                AppLog.Warn($"StatusCardCache.SavePng failed: {ex.Message}");
            }
        }
    }
}
