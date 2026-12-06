using Microsoft.Win32;

namespace Webmera.App;

internal readonly record struct AutoStartState(bool Enabled, bool StartInTray);

/// <summary>
/// Manages per-user Windows auto-startup via HKCU\Software\Microsoft\Windows\CurrentVersion\Run,
/// storing tray preferences in <see cref="AppSettingsStore"/> (settings.json).
/// </summary>
internal static class StartupService
{
    private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string ValueName = "Webmera";

    public static bool ReadStartInTrayPref() => AppSettingsStore.GetSnapshot().StartInTray;

    public static bool ReadCloseToTray() => AppSettingsStore.GetSnapshot().CloseToTray;

    public static bool SetCloseToTray(bool enabled)
    {
        AppSettingsStore.Update(s => s.CloseToTray = enabled);
        return enabled;
    }

    public static AutoStartState ReadState()
    {
        bool savedTray = ReadStartInTrayPref();
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, writable: false);
            string? value = key?.GetValue(ValueName) as string;
            if (string.IsNullOrWhiteSpace(value))
                return new AutoStartState(false, savedTray);

            bool startInTray = value.Contains("--tray", StringComparison.OrdinalIgnoreCase);
            return new AutoStartState(true, startInTray);
        }
        catch
        {
            return new AutoStartState(false, savedTray);
        }
    }

    public static AutoStartState Apply(bool enabled, bool startInTray)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, writable: true);
            if (key is null) return ReadState();

            if (!enabled)
            {
                if (key.GetValue(ValueName) is not null)
                    key.DeleteValue(ValueName, throwOnMissingValue: false);
                return new AutoStartState(false, ReadStartInTrayPref());
            }

            AppSettingsStore.Update(s => s.StartInTray = startInTray);

            string? exePath = Environment.ProcessPath;
            if (string.IsNullOrWhiteSpace(exePath))
                exePath = Application.ExecutablePath;

            string cmd = startInTray
                ? $"\"{exePath}\" --autostart --tray"
                : $"\"{exePath}\" --autostart";

            key.SetValue(ValueName, cmd, RegistryValueKind.String);
            return new AutoStartState(true, startInTray);
        }
        catch
        {
            return ReadState();
        }
    }
}
