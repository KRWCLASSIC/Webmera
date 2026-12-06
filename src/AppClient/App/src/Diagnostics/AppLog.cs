namespace Webmera.App;

/// <summary>
/// Lightweight thread-safe file logger writing to %LocalAppData%\Webmera\webmera.log
/// so startup, WebView2, JS, virtual camera, and WebRTC issues are immediately diagnosable.
/// </summary>
internal static class AppLog
{
    private static readonly object LockObj = new();

    public static string LogPath { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera",
        "webmera.log");

    public static string PrevLogPath { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Webmera",
        "webmera.prev.log");

    public static void InitFresh()
    {
        lock (LockObj)
        {
            try
            {
                string? dir = Path.GetDirectoryName(LogPath);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                if (File.Exists(LogPath))
                {
                    try { File.Copy(LogPath, PrevLogPath, overwrite: true); } catch { }
                }
                File.WriteAllText(LogPath, $"=== Webmera session started {DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} (PID {Environment.ProcessId}) ==={Environment.NewLine}");
            }
            catch { }
        }
    }

    public static void Info(string message) => Write("INFO", message);
    public static void Warn(string message) => Write("WARN", message);
    public static void Error(string message, Exception? ex = null) =>
        Write("ERR ", ex is null ? message : $"{message}: {ex}");

    private static void Write(string level, string message)
    {
        lock (LockObj)
        {
            try
            {
                string? dir = Path.GetDirectoryName(LogPath);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.AppendAllText(LogPath, $"{DateTime.Now:HH:mm:ss.fff} [{level}] {message}{Environment.NewLine}");
            }
            catch { }
        }
    }
}
