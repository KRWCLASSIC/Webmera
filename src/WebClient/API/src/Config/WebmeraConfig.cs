using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Webmera.Api;

/// <summary>An unusable webmera.json. The message is printed to the operator as is.</summary>
internal sealed class WebmeraConfigException(string message) : Exception(message);

/// <summary>Shape of webmera.json. Every key is optional; unknown keys are rejected so typos do not pass silently.</summary>
internal sealed class WebmeraConfigFile
{
    public string? Listen { get; init; }
    public string[]? TrustedProxies { get; init; }
}

[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    PropertyNameCaseInsensitive = true,
    ReadCommentHandling = JsonCommentHandling.Skip,
    AllowTrailingCommas = true,
    UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow)]
[JsonSerializable(typeof(WebmeraConfigFile))]
internal sealed partial class ConfigJson : JsonSerializerContext;

/// <summary>
/// The only settings of the API, read from <c>webmera.json</c> next to the executable (docs/hosting.md).
/// A missing file means the built-in defaults; a file that is present but wrong stops the server with a message.
/// </summary>
internal sealed class WebmeraConfig
{
    public const string FileName = "webmera.json";
    public const string DefaultListen = "http://127.0.0.1:5080";

    /// <summary>The file the settings came from, null when there is none and the defaults apply.</summary>
    public string? SourcePath { get; private init; }

    /// <summary>Normalized <c>http://host:port</c> handed to Kestrel.</summary>
    public string ListenUrl { get; private init; } = DefaultListen;

    /// <summary>Extra proxies (other machines) whose X-Forwarded-* headers are believed. A proxy on this machine always is.</summary>
    public IReadOnlyList<IPAddress> TrustedProxyAddresses { get; private init; } = [];

    public IReadOnlyList<IPNetwork> TrustedProxyNetworks { get; private init; } = [];

    /// <summary>Human readable trust list for the startup log.</summary>
    public string TrustedProxyText { get; private init; } = "this machine only";

    public static WebmeraConfig Load()
    {
        string path = Path.Combine(AppContext.BaseDirectory, FileName);
        if (!File.Exists(path)) return new WebmeraConfig();

        WebmeraConfigFile? file;
        try
        {
            file = JsonSerializer.Deserialize(File.ReadAllText(path), ConfigJson.Default.WebmeraConfigFile);
        }
        catch (JsonException ex)
        {
            // Spell out the known keys instead of leaking the internal type name of the framework's message.
            string reason = ex.Message.Replace(
                $"could not be mapped to any .NET member contained in type '{typeof(WebmeraConfigFile).FullName}'.",
                "is not a known setting (known: \"listen\", \"trustedProxies\").");
            throw new WebmeraConfigException($"{path} is not valid: {reason}");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new WebmeraConfigException($"{path} cannot be read: {ex.Message}");
        }

        if (file is null) throw new WebmeraConfigException($"{path} must contain a JSON object, for example {{ \"listen\": \"{DefaultListen}\" }}.");

        string listen = ParseListen(path, file.Listen);
        var (addresses, networks, entries) = ParseTrustedProxies(path, file.TrustedProxies);

        return new WebmeraConfig
        {
            SourcePath = path,
            ListenUrl = listen,
            TrustedProxyAddresses = addresses,
            TrustedProxyNetworks = networks,
            TrustedProxyText = entries.Count == 0 ? "this machine only" : $"this machine + {string.Join(", ", entries)}",
        };
    }

    private static string ParseListen(string path, string? text)
    {
        if (text is null) return DefaultListen;

        string trimmed = text.Trim();
        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out Uri? uri)
            || uri.Scheme != Uri.UriSchemeHttp
            || uri.UserInfo.Length != 0
            || uri.Query.Length != 0
            || uri.Fragment.Length != 0
            || uri.AbsolutePath != "/")
        {
            throw new WebmeraConfigException(
                $"{path}: \"listen\" must be an http address like {DefaultListen} (got \"{text}\"). Only http is supported, TLS belongs on the reverse proxy.");
        }

        bool isAddress = uri.HostNameType is UriHostNameType.IPv4 or UriHostNameType.IPv6;
        if (!isAddress && !string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase))
        {
            throw new WebmeraConfigException(
                $"{path}: \"listen\" host must be an IP address or localhost (got \"{uri.Host}\"). Use http://0.0.0.0:{uri.Port} for every IPv4 interface.");
        }

        return $"http://{uri.Host}:{uri.Port}";
    }

    private static (List<IPAddress> Addresses, List<IPNetwork> Networks, List<string> Entries) ParseTrustedProxies(string path, string[]? values)
    {
        var addresses = new List<IPAddress>();
        var networks = new List<IPNetwork>();
        var entries = new List<string>();

        foreach (string? value in values ?? [])
        {
            string entry = value?.Trim() ?? "";
            if (entry.Length == 0)
                throw new WebmeraConfigException($"{path}: \"trustedProxies\" must not contain empty entries.");

            if (entry.Contains('/'))
            {
                if (!IPNetwork.TryParse(entry, out IPNetwork network))
                {
                    throw new WebmeraConfigException(
                        $"{path}: \"trustedProxies\" entry \"{entry}\" is not a valid CIDR range, for example 172.17.0.0/16.");
                }
                networks.Add(network);
            }
            else if (IPAddress.TryParse(entry, out IPAddress? address))
            {
                addresses.Add(address);
            }
            else
            {
                throw new WebmeraConfigException(
                    $"{path}: \"trustedProxies\" entry \"{entry}\" is not an IP address or CIDR range (host names are not supported).");
            }

            entries.Add(entry);
        }

        return (addresses, networks, entries);
    }
}
