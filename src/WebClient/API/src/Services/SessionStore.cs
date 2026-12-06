using System.Buffers.Text;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace Webmera.Api;

internal sealed class Session
{
    public required string Sid { get; init; }
    public required string HostToken { get; init; }
    public required long ExpiresAtMs { get; init; }
    public string? HostIp { get; init; }

    /// <summary>Guards <see cref="Offer"/> and <see cref="Answer"/>.</summary>
    public object Gate { get; } = new();

    public string? Offer { get; set; }
    public string? Answer { get; set; }
}

internal enum AnswerWriteResult { Stored, AlreadyAnswered }

/// <summary>In-memory sessions: hard cap, strict TTL, write-once answer, deleted when the host collects the answer.</summary>
internal sealed class SessionStore
{
    public const int MaxSessions = 500;
    public static readonly long TtlMs = 60_000;

    private readonly ConcurrentDictionary<string, Session> _sessions = new();
    private readonly object _createGate = new();

    /// <summary>Returns null when the session cap is reached.</summary>
    public Session? TryCreate(string offer, string? hostIp)
    {
        lock (_createGate)
        {
            if (_sessions.Count >= MaxSessions)
            {
                RemoveExpired();
                if (_sessions.Count >= MaxSessions) return null;
            }

            var session = new Session
            {
                Sid = NewToken(),
                HostToken = NewToken(),
                ExpiresAtMs = Environment.TickCount64 + TtlMs,
                HostIp = hostIp,
                Offer = offer,
            };
            // 256-bit random: a collision is not a realistic event, but never overwrite a live session.
            return _sessions.TryAdd(session.Sid, session) ? session : null;
        }
    }

    /// <summary>The live session, or null when unknown or expired (an expired one is removed).</summary>
    public Session? Get(string sid)
    {
        if (!_sessions.TryGetValue(sid, out var session)) return null;
        if (Environment.TickCount64 >= session.ExpiresAtMs)
        {
            _sessions.TryRemove(sid, out _);
            return null;
        }
        return session;
    }

    /// <summary>The offer while no answer has been written yet; null afterwards.</summary>
    public string? GetOffer(Session session)
    {
        lock (session.Gate) return session.Answer is null ? session.Offer : null;
    }

    public AnswerWriteResult WriteAnswer(Session session, string answer)
    {
        lock (session.Gate)
        {
            if (session.Answer is not null) return AnswerWriteResult.AlreadyAnswered;
            session.Answer = answer;
            session.Offer = null; // no longer needed once answered
            return AnswerWriteResult.Stored;
        }
    }

    /// <summary>The answer if written (the session is deleted), otherwise null.</summary>
    public string? TakeAnswer(Session session)
    {
        lock (session.Gate)
        {
            if (session.Answer is null) return null;
            _sessions.TryRemove(session.Sid, out _);
            return session.Answer;
        }
    }

    public void RemoveExpired()
    {
        long now = Environment.TickCount64;
        foreach (var (sid, session) in _sessions)
        {
            if (now >= session.ExpiresAtMs) _sessions.TryRemove(sid, out _);
        }
    }

    public static bool TokenEquals(string expected, string? provided)
    {
        if (provided is null) return false;
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(provided));
    }

    /// <summary>
    /// Detects when the PC and phone almost certainly come from different external networks
    /// (e.g., phone on cellular/VPN vs PC on home Wi-Fi), while allowing dual-stack IPv4/IPv6
    /// devices on the same router and shared IPv6 /64 prefixes without false positives.
    /// </summary>
    public static bool AreLikelyDifferentNetworks(string? ipA, string? ipB)
    {
        if (string.IsNullOrWhiteSpace(ipA) || string.IsNullOrWhiteSpace(ipB)) return false;
        if (!IPAddress.TryParse(ipA, out var a) || !IPAddress.TryParse(ipB, out var b)) return false;

        if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
        if (b.IsIPv4MappedToIPv6) b = b.MapToIPv4();

        if (IPAddress.IsLoopback(a) || IPAddress.IsLoopback(b)) return false;
        // Self-hosted LAN deployments see distinct private/link-local/ULA client IPs on the same network
        if (IsPrivateOrLocalIp(a) && IsPrivateOrLocalIp(b)) return false;
        if (a.AddressFamily != b.AddressFamily) return false;

        if (a.AddressFamily == AddressFamily.InterNetwork)
            return !a.Equals(b);

        if (a.AddressFamily == AddressFamily.InterNetworkV6)
        {
            Span<byte> bytesA = stackalloc byte[16];
            Span<byte> bytesB = stackalloc byte[16];
            if (a.TryWriteBytes(bytesA, out int lenA) && b.TryWriteBytes(bytesB, out int lenB) && lenA == 16 && lenB == 16)
            {
                return !bytesA[..8].SequenceEqual(bytesB[..8]);
            }
        }

        return false;
    }

    private static bool IsPrivateOrLocalIp(IPAddress ip)
    {
        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            Span<byte> b = stackalloc byte[4];
            if (!ip.TryWriteBytes(b, out int len) || len != 4) return false;
            return b[0] == 10
                || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
                || (b[0] == 192 && b[1] == 168)
                || (b[0] == 169 && b[1] == 254);
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            Span<byte> b = stackalloc byte[16];
            if (!ip.TryWriteBytes(b, out int len) || len != 16) return false;
            // Unique Local Address (fc00::/7) or link-local (fe80::/10)
            return (b[0] & 0xFE) == 0xFC || (b[0] == 0xFE && (b[1] & 0xC0) == 0x80);
        }

        return false;
    }

    private static string NewToken() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
}
