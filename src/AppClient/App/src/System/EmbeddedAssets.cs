using System.Reflection;

namespace Webmera.App;

/// <summary>Serves the Vite-built desktop UI directly from resources embedded in the exe.</summary>
internal static class EmbeddedAssets
{
    private const string Prefix = "ui/";

    private static readonly Dictionary<string, string> ResourceMap = BuildResourceMap();

    private static Dictionary<string, string> BuildResourceMap()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string name in Assembly.GetExecutingAssembly().GetManifestResourceNames())
        {
            string normalized = name.Replace('\\', '/');
            if (!normalized.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) continue;
            string relPath = normalized[Prefix.Length..].TrimStart('/');
            map[relPath] = name;
        }
        return map;
    }

    public static bool TryOpen(string requestUri, out Stream? stream, out string contentType)
    {
        stream = null;
        contentType = "application/octet-stream";

        if (!Uri.TryCreate(requestUri, UriKind.Absolute, out var uri)) return false;

        string path = Uri.UnescapeDataString(uri.AbsolutePath).TrimStart('/');
        if (path.Length == 0) path = "index.html";

        if (!ResourceMap.TryGetValue(path, out string? resourceName)) return false;

        stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resourceName);
        if (stream is null) return false;

        contentType = Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" or ".mjs" => "application/javascript; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".woff2" => "font/woff2",
            ".woff" => "font/woff",
            ".ttf" => "font/ttf",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".json" => "application/json; charset=utf-8",
            ".ico" => "image/x-icon",
            _ => "application/octet-stream",
        };
        return true;
    }
}
