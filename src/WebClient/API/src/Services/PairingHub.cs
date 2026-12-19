using System.Buffers.Text;
using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Webmera.Api;

internal enum PairKnockOutcome
{
    Ok,
    Offline,
    Revoked,
    Busy,
    Timeout,
    Cancelled,
    ServerFull,
    Error,
}

internal enum HostSocketAcquireResult
{
    Ok,
    IpLimitReached,
    ServerFull,
}

internal readonly record struct PairKnockResult(
    PairKnockOutcome Outcome,
    string? Sid = null,
    string? Offer = null,
    bool NetworkMismatch = false);

/// <summary>
/// Stateless in-memory pairing rendezvous hub.
/// Holds zero persistent state on disk: PCs connect a single idle WebSocket, register their
/// DPAPI-stored (pairId, sha256(secret)) pairs, and automatically re-register after any server restart.
/// </summary>
internal sealed class PairingHub
{
    private const int MaxHosts = 500;
    private const int MaxActiveSockets = 600;
    private const int MaxSocketsPerIp = 10;
    private const int MaxPairsPerHost = 32;
    private const int MaxWsMessageBytes = 24 * 1024;
    private const int MaxSdpChars = 15_000;
    private static readonly TimeSpan KnockTimeout = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan RegisterTimeout = TimeSpan.FromSeconds(10);

    private enum PendingKnockState
    {
        Offer,
        Busy,
        HostDisconnected,
        Revoked,
    }

    private readonly record struct PendingKnockResolution(PendingKnockState State, string? Offer = null);

    private readonly record struct PendingKnockEntry(
        string PairId,
        TaskCompletionSource<PendingKnockResolution> Tcs);

    private sealed class HostConnection
    {
        public required string HostId { get; init; }
        public required string HostAuthHash { get; init; }
        public required string HostIp { get; init; }
        public required WebSocket Socket { get; init; }
        public SemaphoreSlim SendLock { get; } = new(1, 1);
        public object StateGate { get; } = new();
        public Dictionary<string, string> Pairs { get; set; } = new(StringComparer.Ordinal);
        public bool Busy { get; set; }
        public string? ActivePairId { get; set; }
        public ConcurrentDictionary<string, PendingKnockEntry> PendingKnocks { get; } = new(StringComparer.Ordinal);

        public void FailAllPending(PendingKnockState reason)
        {
            foreach (var (reqId, _) in PendingKnocks)
            {
                if (PendingKnocks.TryRemove(reqId, out var entry))
                    entry.Tcs.TrySetResult(new PendingKnockResolution(reason));
            }
        }

        public void RevokeRemovedPairs(IReadOnlyDictionary<string, string> activePairs)
        {
            foreach (var (reqId, entry) in PendingKnocks)
            {
                if (!activePairs.ContainsKey(entry.PairId) && PendingKnocks.TryRemove(reqId, out var removed))
                    removed.Tcs.TrySetResult(new PendingKnockResolution(PendingKnockState.Revoked));
            }
        }
    }

    private readonly ConcurrentDictionary<string, HostConnection> _hosts = new(StringComparer.Ordinal);
    private readonly object _registerGate = new();
    private readonly object _socketCountGate = new();
    private readonly Dictionary<string, int> _socketsPerIp = new(StringComparer.Ordinal);
    private int _activeSockets;

    public HostSocketAcquireResult TryAcquireSocketSlot(string hostIp)
    {
        lock (_socketCountGate)
        {
            if (_activeSockets >= MaxActiveSockets)
                return HostSocketAcquireResult.ServerFull;

            _socketsPerIp.TryGetValue(hostIp, out int ipCount);
            if (ipCount >= MaxSocketsPerIp)
                return HostSocketAcquireResult.IpLimitReached;

            _activeSockets++;
            _socketsPerIp[hostIp] = ipCount + 1;
            return HostSocketAcquireResult.Ok;
        }
    }

    public void ReleaseSocketSlot(string hostIp)
    {
        lock (_socketCountGate)
        {
            if (_activeSockets > 0) _activeSockets--;
            if (_socketsPerIp.TryGetValue(hostIp, out int ipCount))
            {
                if (ipCount <= 1) _socketsPerIp.Remove(hostIp);
                else _socketsPerIp[hostIp] = ipCount - 1;
            }
        }
    }

    public static bool IsValidToken(string? s)
    {
        if (s is not { Length: >= 16 and <= 128 }) return false;
        foreach (char c in s)
        {
            bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c is '-' or '_';
            if (!ok) return false;
        }
        return true;
    }

    public static bool IsValidSha256Hex(string? s)
    {
        if (s is not { Length: 64 }) return false;
        foreach (char c in s)
        {
            bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
            if (!ok) return false;
        }
        return true;
    }

    public static string ComputeSha256Hex(string value)
    {
        byte[] hash = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static bool HashEquals(string expectedHexLower, string providedHex)
    {
        if (expectedHexLower.Length != 64 || providedHex.Length != 64) return false;
        string normProvided = providedHex.ToLowerInvariant();
        return CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(expectedHexLower),
            Encoding.ASCII.GetBytes(normProvided));
    }

    public async Task HandleHostWebSocketAsync(WebSocket ws, string hostIp, CancellationToken ct)
    {
        HostConnection? current = null;
        var buffer = new byte[4096];
        using var msgStream = new MemoryStream(4096);
        long registerDeadlineTicks = Environment.TickCount64 + (long)RegisterTimeout.TotalMilliseconds;

        try
        {
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                CancellationTokenSource? regCts = null;
                CancellationToken readCt = ct;
                if (current is null)
                {
                    long remainingMs = registerDeadlineTicks - Environment.TickCount64;
                    if (remainingMs <= 0)
                    {
                        await TryCloseAsync(ws, WebSocketCloseStatus.PolicyViolation, "Registration timeout");
                        return;
                    }
                    regCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    regCts.CancelAfter((int)remainingMs);
                    readCt = regCts.Token;
                }

                msgStream.SetLength(0);
                WebSocketReceiveResult result;
                try
                {
                    do
                    {
                        result = await ws.ReceiveAsync(buffer, readCt);
                        if (result.MessageType == WebSocketMessageType.Close)
                            return;

                        if (msgStream.Length + result.Count > MaxWsMessageBytes)
                        {
                            await TryCloseAsync(ws, WebSocketCloseStatus.MessageTooBig, "Message too large");
                            return;
                        }

                        if (result.Count > 0)
                            msgStream.Write(buffer, 0, result.Count);
                    }
                    while (!result.EndOfMessage);
                }
                catch (OperationCanceledException) when (regCts is not null && !ct.IsCancellationRequested)
                {
                    await TryCloseAsync(ws, WebSocketCloseStatus.PolicyViolation, "Registration timeout");
                    return;
                }
                finally
                {
                    regCts?.Dispose();
                }

                if (result.MessageType != WebSocketMessageType.Text || msgStream.Length == 0)
                    continue;

                PairHostWsMessage? msg;
                try
                {
                    msg = JsonSerializer.Deserialize(
                        msgStream.GetBuffer().AsSpan(0, (int)msgStream.Length),
                        ApiJson.Default.PairHostWsMessage);
                }
                catch
                {
                    continue;
                }

                if (msg?.Type is null) continue;

                switch (msg.Type)
                {
                    case "register":
                        if (!TryRegister(ws, hostIp, msg, ref current))
                        {
                            await TryCloseAsync(ws, WebSocketCloseStatus.PolicyViolation, "Registration rejected");
                            return;
                        }
                        break;

                    case "state":
                        if (current is not null)
                        {
                            lock (current.StateGate)
                            {
                                if (msg.Busy.HasValue) current.Busy = msg.Busy.Value;
                                current.ActivePairId = string.IsNullOrEmpty(msg.ActivePairId) ? null : msg.ActivePairId;
                            }
                        }
                        break;

                    case "offer":
                        if (current is not null && !string.IsNullOrEmpty(msg.ReqId) &&
                            msg.Offer is { Length: > 0 and <= MaxSdpChars } &&
                            msg.Offer.StartsWith("v=0", StringComparison.Ordinal) &&
                            current.PendingKnocks.TryRemove(msg.ReqId, out var offerEntry))
                        {
                            offerEntry.Tcs.TrySetResult(new PendingKnockResolution(PendingKnockState.Offer, msg.Offer));
                        }
                        break;

                    case "busy":
                        if (current is not null && !string.IsNullOrEmpty(msg.ReqId) &&
                            current.PendingKnocks.TryRemove(msg.ReqId, out var busyEntry))
                        {
                            busyEntry.Tcs.TrySetResult(new PendingKnockResolution(PendingKnockState.Busy));
                        }
                        break;
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Server shutting down or client aborted
        }
        catch (WebSocketException)
        {
            // Normal network disconnect
        }
        finally
        {
            if (current is not null)
            {
                current.FailAllPending(PendingKnockState.HostDisconnected);
                _hosts.TryRemove(new KeyValuePair<string, HostConnection>(current.HostId, current));
            }
            if (ct.IsCancellationRequested)
                ws.Abort();
            else
                await TryCloseAsync(ws, WebSocketCloseStatus.NormalClosure, "Bye");
        }
    }

    private bool TryRegister(WebSocket ws, string hostIp, PairHostWsMessage msg, ref HostConnection? current)
    {
        if (!IsValidToken(msg.HostId) || !IsValidSha256Hex(msg.HostAuthHash))
            return false;

        string hostId = msg.HostId!;
        string authHash = msg.HostAuthHash!.ToLowerInvariant();

        var sanitizedPairs = new Dictionary<string, string>(StringComparer.Ordinal);
        if (msg.Pairs is not null)
        {
            int count = 0;
            foreach (var item in msg.Pairs)
            {
                if (count >= MaxPairsPerHost) break;
                if (IsValidToken(item.PairId) && IsValidSha256Hex(item.SecretHash))
                {
                    sanitizedPairs[item.PairId!] = item.SecretHash!.ToLowerInvariant();
                    count++;
                }
            }
        }

        if (current is not null)
        {
            if (!string.Equals(current.HostId, hostId, StringComparison.Ordinal) ||
                !HashEquals(current.HostAuthHash, authHash))
            {
                return false;
            }
            lock (current.StateGate)
            {
                current.Pairs = sanitizedPairs;
                if (msg.Busy.HasValue) current.Busy = msg.Busy.Value;
                current.ActivePairId = string.IsNullOrEmpty(msg.ActivePairId) ? null : msg.ActivePairId;
            }
            current.RevokeRemovedPairs(sanitizedPairs);
            return true;
        }

        HostConnection? replaced = null;
        lock (_registerGate)
        {
            if (_hosts.TryGetValue(hostId, out var existing))
            {
                // Require matching hostAuthHash so a paired phone knowing hostId cannot hijack a live PC socket
                if (!HashEquals(existing.HostAuthHash, authHash))
                    return false;
                replaced = existing;
            }
            else if (_hosts.Count >= MaxHosts)
            {
                return false;
            }

            var next = new HostConnection
            {
                HostId = hostId,
                HostAuthHash = authHash,
                HostIp = hostIp,
                Socket = ws,
                Pairs = sanitizedPairs,
                Busy = msg.Busy ?? false,
                ActivePairId = string.IsNullOrEmpty(msg.ActivePairId) ? null : msg.ActivePairId,
            };

            _hosts[hostId] = next;
            current = next;
        }

        if (replaced is not null)
        {
            replaced.FailAllPending(PendingKnockState.HostDisconnected);
            _ = TryCloseAsync(replaced.Socket, WebSocketCloseStatus.NormalClosure, "Replaced");
        }

        return true;
    }

    public Dictionary<string, string> QueryStatuses(IEnumerable<PairStatusQueryItem> items)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        int checkedCount = 0;
        foreach (var item in items)
        {
            if (checkedCount >= 20) break;
            if (!IsValidToken(item.HostId) || !IsValidToken(item.PairId) || !IsValidSha256Hex(item.SecretHash))
                continue;
            checkedCount++;

            string pairId = item.PairId!;
            if (!_hosts.TryGetValue(item.HostId!, out var host) || host.Socket.State != WebSocketState.Open)
            {
                result[pairId] = "offline";
                continue;
            }

            lock (host.StateGate)
            {
                if (!host.Pairs.TryGetValue(pairId, out string? expectedHash) ||
                    !HashEquals(expectedHash, item.SecretHash!))
                {
                    result[pairId] = "revoked";
                }
                else if (host.Busy && !string.Equals(host.ActivePairId, pairId, StringComparison.Ordinal))
                {
                    result[pairId] = "busy";
                }
                else
                {
                    result[pairId] = "online";
                }
            }
        }
        return result;
    }

    public async Task<PairKnockResult> KnockAsync(
        string hostId,
        string pairId,
        string pairSecret,
        string phoneIp,
        SessionStore sessionStore,
        CancellationToken ct)
    {
        if (!_hosts.TryGetValue(hostId, out var host) || host.Socket.State != WebSocketState.Open)
            return new PairKnockResult(PairKnockOutcome.Offline);

        string providedHash = ComputeSha256Hex(pairSecret);
        bool authorized;
        bool busyOther;
        lock (host.StateGate)
        {
            authorized = host.Pairs.TryGetValue(pairId, out string? expectedHash) &&
                         HashEquals(expectedHash, providedHash);
            busyOther = host.Busy && !string.Equals(host.ActivePairId, pairId, StringComparison.Ordinal);
        }

        if (!authorized)
            return new PairKnockResult(PairKnockOutcome.Revoked);

        // Compute as a diagnostic hint rather than a hard block: split-tunnel VPNs, CGNAT,
        // iCloud Private Relay, or hairpin NAT can cause external IPs to differ even when direct
        // LAN WebRTC succeeds. Let ICE attempt LAN connectivity first.
        bool networkMismatch = SessionStore.AreLikelyDifferentNetworks(host.HostIp, phoneIp);

        if (busyOther)
            return new PairKnockResult(PairKnockOutcome.Busy);

        string reqId = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16));
        var tcs = new TaskCompletionSource<PendingKnockResolution>(TaskCreationOptions.RunContinuationsAsynchronously);
        host.PendingKnocks[reqId] = new PendingKnockEntry(pairId, tcs);

        using var timeoutCts = new CancellationTokenSource(KnockTimeout);
        try
        {
            byte[] knockPayload = JsonSerializer.SerializeToUtf8Bytes(
                new PairServerWsKnock("knock", reqId, pairId),
                ApiJson.Default.PairServerWsKnock);

            if (!await SendWsTextAsync(host, knockPayload, ct))
                return new PairKnockResult(ct.IsCancellationRequested ? PairKnockOutcome.Cancelled : PairKnockOutcome.Offline);

            using var regTimeout = timeoutCts.Token.Register(() => tcs.TrySetCanceled(timeoutCts.Token));
            using var regCaller = ct.Register(() => tcs.TrySetCanceled(ct));

            var resolution = await tcs.Task;
            switch (resolution.State)
            {
                case PendingKnockState.Busy:
                    return new PairKnockResult(PairKnockOutcome.Busy);
                case PendingKnockState.Revoked:
                    return new PairKnockResult(PairKnockOutcome.Revoked);
                case PendingKnockState.HostDisconnected:
                    return new PairKnockResult(PairKnockOutcome.Offline);
                case PendingKnockState.Offer:
                    if (string.IsNullOrEmpty(resolution.Offer))
                        return new PairKnockResult(PairKnockOutcome.Error);
                    break;
                default:
                    return new PairKnockResult(PairKnockOutcome.Error);
            }

            string offer = resolution.Offer!;
            var session = sessionStore.TryCreate(offer, host.HostIp);
            if (session is null)
                return new PairKnockResult(PairKnockOutcome.ServerFull);

            byte[] sessionPayload = JsonSerializer.SerializeToUtf8Bytes(
                new PairServerWsSession("session", reqId, session.Sid, session.HostToken),
                ApiJson.Default.PairServerWsSession);

            if (!await SendWsTextAsync(host, sessionPayload, ct))
                return new PairKnockResult(ct.IsCancellationRequested ? PairKnockOutcome.Cancelled : PairKnockOutcome.Offline);

            return new PairKnockResult(PairKnockOutcome.Ok, session.Sid, offer, networkMismatch);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            return new PairKnockResult(PairKnockOutcome.Cancelled);
        }
        catch (OperationCanceledException) when (timeoutCts.IsCancellationRequested)
        {
            return new PairKnockResult(PairKnockOutcome.Timeout);
        }
        catch (OperationCanceledException)
        {
            return new PairKnockResult(PairKnockOutcome.Offline);
        }
        catch
        {
            return new PairKnockResult(PairKnockOutcome.Error);
        }
        finally
        {
            host.PendingKnocks.TryRemove(reqId, out _);
        }
    }

    private static async Task<bool> SendWsTextAsync(HostConnection host, byte[] utf8Json, CancellationToken ct)
    {
        try
        {
            await host.SendLock.WaitAsync(ct);
            try
            {
                if (host.Socket.State != WebSocketState.Open) return false;
                await host.Socket.SendAsync(utf8Json, WebSocketMessageType.Text, endOfMessage: true, ct);
                return true;
            }
            finally
            {
                host.SendLock.Release();
            }
        }
        catch
        {
            return false;
        }
    }

    private static async Task TryCloseAsync(WebSocket ws, WebSocketCloseStatus status, string reason)
    {
        try
        {
            if (ws.State is WebSocketState.Open or WebSocketState.CloseReceived)
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(1));
                await ws.CloseAsync(status, reason, cts.Token);
            }
        }
        catch
        {
            // Ignore close failures on already-broken sockets
        }
    }
}
