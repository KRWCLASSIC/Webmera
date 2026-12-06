using System.Text;
using System.Text.Json;

namespace Webmera.App;

/// <summary>
/// Single canonical JSON settings store persisted at %LocalAppData%\Webmera\settings.json.
/// Holds all non-secret desktop preferences (UI appearance, camera transforms/quality,
/// startup/tray prefs, and updater schedule/state) with atomic writes.
/// </summary>
internal static class AppSettingsStore
{
    public const string DefaultServerUrl = "https://webmera.krwclassic.com";

    private static readonly object LockObj = new();

    private static readonly string StoreDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera");

    private static readonly string StorePath = Path.Combine(StoreDir, "settings.json");

    private static AppSettingsDto _current = LoadFromDisk();

    public static AppSettingsDto GetSnapshot()
    {
        lock (LockObj)
            return Clone(_current);
    }

    public static string SerializeCompactJson()
    {
        lock (LockObj)
            return JsonSerializer.Serialize(_current, AppJsonContext.Default.AppSettingsDto);
    }

    public static void Update(Action<AppSettingsDto> mutator)
    {
        lock (LockObj)
        {
            string before = JsonSerializer.Serialize(_current, AppJsonContext.Default.AppSettingsDto);
            mutator(_current);
            Normalize(_current);
            string after = JsonSerializer.Serialize(_current, AppJsonContext.Default.AppSettingsDto);
            if (!string.Equals(before, after, StringComparison.Ordinal))
                SaveLocked(_current);
        }
    }

    public static void ApplyUiSettings(AppSettingsDto incoming)
    {
        Update(s =>
        {
            s.ServerUrl = incoming.ServerUrl;
            s.Theme = incoming.Theme;
            s.AccentColor = incoming.AccentColor;
            s.Language = incoming.Language;
            s.LangHintDismissed = incoming.LangHintDismissed;
            s.OnboardingCompleted = incoming.OnboardingCompleted;
            s.LastSeenVersion = incoming.LastSeenVersion;
            s.WindowControlsSide = incoming.WindowControlsSide;
            s.WindowButtonStyle = incoming.WindowButtonStyle;
            s.WindowGlyphStyle = incoming.WindowGlyphStyle;
            s.UiScale = incoming.UiScale;
            s.Mirrored = incoming.Mirrored;
            s.Rotation = incoming.Rotation;
            s.FitMode = incoming.FitMode;
            s.QualityPreset = incoming.QualityPreset;
            s.LowLatency = incoming.LowLatency;
            s.PreferredFacing = incoming.PreferredFacing;
        });
    }

    private static AppSettingsDto LoadFromDisk()
    {
        try
        {
            if (File.Exists(StorePath))
            {
                string raw = File.ReadAllText(StorePath, Encoding.UTF8);
                var parsed = JsonSerializer.Deserialize(raw, AppSettingsPrettyJsonContext.Default.AppSettingsDto);
                if (parsed is not null)
                {
                    Normalize(parsed);
                    return parsed;
                }
            }
        }
        catch (Exception ex)
        {
            AppLog.Warn($"AppSettingsStore.LoadFromDisk failed: {ex.Message}");
        }

        var defaults = new AppSettingsDto();
        Normalize(defaults);
        if (!File.Exists(StorePath))
            SaveLocked(defaults);
        return defaults;
    }

    private static void SaveLocked(AppSettingsDto data)
    {
        try
        {
            Directory.CreateDirectory(StoreDir);
            string json = JsonSerializer.Serialize(data, AppSettingsPrettyJsonContext.Default.AppSettingsDto);
            string tmp = $"{StorePath}.{Environment.ProcessId}.tmp";
            File.WriteAllText(tmp, json, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            File.Move(tmp, StorePath, overwrite: true);
        }
        catch (Exception ex)
        {
            AppLog.Warn($"AppSettingsStore.SaveLocked failed: {ex.Message}");
        }
    }

    private static void Normalize(AppSettingsDto s)
    {
        s.ServerUrl = string.IsNullOrWhiteSpace(s.ServerUrl) ? DefaultServerUrl : s.ServerUrl.Trim().TrimEnd('/');
        s.Theme = string.Equals(s.Theme, "light", StringComparison.OrdinalIgnoreCase) ? "light" : "dark";
        s.AccentColor = NormalizeHexColor(s.AccentColor);
        s.ThemeSurfaceHex = NormalizeHexColor(s.ThemeSurfaceHex);
        s.ThemePrimaryHex = NormalizeHexColor(s.ThemePrimaryHex);
        s.Language = (s.Language ?? "en").Trim().ToLowerInvariant() switch
        {
            "pl" => "pl",
            "es" => "es",
            "ja" => "ja",
            _ => "en",
        };
        s.WindowControlsSide = string.Equals(s.WindowControlsSide, "left", StringComparison.OrdinalIgnoreCase) ? "left" : "right";
        s.WindowButtonStyle = string.Equals(s.WindowButtonStyle, "windows", StringComparison.OrdinalIgnoreCase) ? "windows" : "mac";
        s.WindowGlyphStyle = string.Equals(s.WindowGlyphStyle, "mac", StringComparison.OrdinalIgnoreCase) ? "mac" : "windows";
        s.UiScale = double.IsFinite(s.UiScale) ? Math.Round(Math.Clamp(s.UiScale, 0.8, 1.5), 2) : 1.0;
        s.Rotation = s.Rotation is 90 or 180 or 270 ? s.Rotation : 0;
        s.FitMode = string.Equals(s.FitMode, "cover", StringComparison.OrdinalIgnoreCase) ? "cover" : "contain";
        s.QualityPreset = (s.QualityPreset ?? "auto").Trim().ToLowerInvariant() switch
        {
            "1080p60" => "1080p60",
            "1080p30" => "1080p30",
            "720p60" => "720p60",
            "720p30" => "720p30",
            "480p30" => "480p30",
            _ => "auto",
        };
        s.PreferredFacing = string.Equals(s.PreferredFacing, "user", StringComparison.OrdinalIgnoreCase) ? "user" : "environment";
        s.UpdateSchedule = (s.UpdateSchedule ?? "daily").Trim().ToLowerInvariant() switch
        {
            "off" => "off",
            "startup" => "startup",
            "weekly" => "weekly",
            _ => "daily",
        };
        s.LastSeenVersion = (s.LastSeenVersion ?? "").Trim().TrimStart('v', 'V');
        s.LastUpdateCheckUtc ??= "";
    }

    private static string NormalizeHexColor(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "";
        string s = raw.Trim().ToLowerInvariant();
        if (s.Length == 6 && s.All(Uri.IsHexDigit)) return "#" + s;
        if (s.Length == 7 && s[0] == '#' && s.AsSpan(1).ToArray().All(Uri.IsHexDigit)) return s;
        if (s.Length == 4 && s[0] == '#' && s.AsSpan(1).ToArray().All(Uri.IsHexDigit))
            return $"#{s[1]}{s[1]}{s[2]}{s[2]}{s[3]}{s[3]}";
        return "";
    }

    private static AppSettingsDto Clone(AppSettingsDto s) => new()
    {
        ServerUrl = s.ServerUrl,
        Theme = s.Theme,
        AccentColor = s.AccentColor,
        ThemeSurfaceHex = s.ThemeSurfaceHex,
        ThemePrimaryHex = s.ThemePrimaryHex,
        Language = s.Language,
        LangHintDismissed = s.LangHintDismissed,
        OnboardingCompleted = s.OnboardingCompleted,
        LastSeenVersion = s.LastSeenVersion,
        WindowControlsSide = s.WindowControlsSide,
        WindowButtonStyle = s.WindowButtonStyle,
        WindowGlyphStyle = s.WindowGlyphStyle,
        UiScale = s.UiScale,
        Mirrored = s.Mirrored,
        Rotation = s.Rotation,
        FitMode = s.FitMode,
        QualityPreset = s.QualityPreset,
        LowLatency = s.LowLatency,
        PreferredFacing = s.PreferredFacing,
        StartInTray = s.StartInTray,
        CloseToTray = s.CloseToTray,
        UpdateSchedule = s.UpdateSchedule,
        AutoInstallUpdates = s.AutoInstallUpdates,
        LastUpdateCheckUtc = s.LastUpdateCheckUtc,
    };
}
