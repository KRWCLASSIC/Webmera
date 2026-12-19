using System.Net.WebSockets;
using System.Text.Json;

namespace Webmera.App;

/// <summary>
/// Maintains a single lightweight, auto-reconnecting idle WebSocket to /api/pair/host so paired phones
/// can wake the PC and initiate a fresh LAN WebRTC session with 1 tap (even while Webmera is minimized
/// to the system tray with WebView2 completely unloaded, and across server restarts).
/// </summary>
internal sealed class PairingHostClient : IDisposable
{
    private const int MaxInboundBytes = 24 * 1024;
    private static readonly int[] BackoffMs = [1_000, 2_000, 4_000, 8_000, 15_000];

    private readonly PairingStore _store;
    private readonly Func<string, string, CancellationToken, Task<string?>> _onKnock;
    private readonly Action<string, string, string> _onSessionAssigned;
    private readonly object _lock = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    private CancellationTokenSource? _loopCts;
    private ClientWebSocket? _activeSocket;
    private string _serverUrl;
    private bool _busy;
    private string? _activePairId;
    private bool _disposed;

    public PairingHostClient(
        PairingStore store,
        string initialServerUrl,
        Func<string, string, CancellationToken, Task<string?>> onKnock,
        Action<string, string, string> onSessionAssigned)
    {
        _store = store;
        _serverUrl = SignalingClient.NormalizeServerUrl(initialServerUrl);
        _onKnock = onKnock;
        _onSessionAssigned = onSessionAssigned;
        _store.Changed += OnStoreChanged;

        if (_store.ShouldStayConnected)
            EnsureLoopStarted();
    }

    public void SetServerUrl(string serverUrl)
    {
        string normalized = SignalingClient.NormalizeServerUrl(serverUrl);
        if (string.IsNullOrEmpty(normalized)) return;

        bool restart = false;
        lock (_lock)
        {
            if (_disposed) return;
            if (!string.Equals(_serverUrl, normalized, StringComparison.OrdinalIgnoreCase))
            {
                _serverUrl = normalized;
                restart = _loopCts is not null;
            }
        }

        _store.SetLastServerUrl(normalized);

        if (restart)
            RestartLoop();
        else if (_store.ShouldStayConnected)
            EnsureLoopStarted();
    }

    public void NotifyBusyState(bool busy, string? activePairId)
    {
        ClientWebSocket? ws;
        lock (_lock)
        {
            if (_disposed) return;
            if (_busy == busy && string.Equals(_activePairId, activePairId, StringComparison.Ordinal))
                return;
            _busy = busy;
            _activePairId = activePairId;
            ws = _activeSocket;
        }

        if (ws is { State: WebSocketState.Open })
        {
            var payload = new PairWsOutbound
            {
                Type = "state",
                Busy = busy,
                ActivePairId = activePairId,
            };
            _ = TrySendAsync(ws, payload, CancellationToken.None);
        }
    }

    private void OnStoreChanged()
    {
        if (!_store.ShouldStayConnected) return;

        ClientWebSocket? ws;
        bool needStart;
        lock (_lock)
        {
            if (_disposed) return;
            ws = _activeSocket;
            needStart = _loopCts is null;
        }

        if (needStart)
        {
            EnsureLoopStarted();
            return;
        }

        if (ws is { State: WebSocketState.Open })
            _ = SendRegisterAsync(ws, CancellationToken.None);
    }

    private void EnsureLoopStarted()
    {
        CancellationTokenSource cts;
        string url;
        lock (_lock)
        {
            if (_disposed || _loopCts is not null) return;
            cts = new CancellationTokenSource();
            _loopCts = cts;
            url = _serverUrl;
        }
        _ = Task.Run(() => RunLoopAsync(url, cts.Token));
    }

    private void RestartLoop()
    {
        CancellationTokenSource? oldCts;
        CancellationTokenSource nextCts;
        string url;
        lock (_lock)
        {
            if (_disposed) return;
            oldCts = _loopCts;
            nextCts = new CancellationTokenSource();
            _loopCts = nextCts;
            url = _serverUrl;
        }

        try { oldCts?.Cancel(); } catch { }
        try { oldCts?.Dispose(); } catch { }

        if (_store.ShouldStayConnected)
            _ = Task.Run(() => RunLoopAsync(url, nextCts.Token));
    }

    private async Task RunLoopAsync(string serverUrl, CancellationToken ct)
    {
        Uri? wsUri = BuildPairWsUri(serverUrl);
        if (wsUri is null) return;

        int attempt = 0;
        var buf = new byte[4096];
        using var ms = new MemoryStream(4096);

        while (!ct.IsCancellationRequested)
        {
            using var ws = new ClientWebSocket();
            ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(25);
            ws.Options.KeepAliveTimeout = TimeSpan.FromSeconds(15);

            try
            {
                using var connectCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                connectCts.CancelAfter(TimeSpan.FromSeconds(10));
                await ws.ConnectAsync(wsUri, connectCts.Token);

                lock (_lock) _activeSocket = ws;
                attempt = 0;

                if (!await SendRegisterAsync(ws, ct))
                    continue;

                AppLog.Info($"[Pairing] Connected to {wsUri.Host} ({_store.GetRegistrationItems().Count} paired device(s))");

                while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
                {
                    ms.SetLength(0);
                    WebSocketReceiveResult res;
                    do
                    {
                        res = await ws.ReceiveAsync(buf, ct);
                        if (res.MessageType == WebSocketMessageType.Close)
                            break;
                        if (ms.Length + res.Count > MaxInboundBytes)
                            break;
                        if (res.Count > 0)
                            ms.Write(buf, 0, res.Count);
                    }
                    while (!res.EndOfMessage);

                    if (res.MessageType == WebSocketMessageType.Close)
                        break;
                    if (res.MessageType != WebSocketMessageType.Text || ms.Length == 0)
                        continue;

                    PairWsInbound? msg;
                    try
                    {
                        msg = JsonSerializer.Deserialize(
                            ms.GetBuffer().AsSpan(0, (int)ms.Length),
                            AppJsonContext.Default.PairWsInbound);
                    }
                    catch
                    {
                        continue;
                    }

                    if (msg?.Type == "knock" && !string.IsNullOrEmpty(msg.ReqId) && !string.IsNullOrEmpty(msg.PairId))
                    {
                        string reqId = msg.ReqId;
                        string pairId = msg.PairId;
                        _ = Task.Run(() => HandleKnockAsync(ws, reqId, pairId, ct), ct);
                    }
                    else if (msg?.Type == "session" &&
                             !string.IsNullOrEmpty(msg.ReqId) &&
                             !string.IsNullOrEmpty(msg.Sid) &&
                             !string.IsNullOrEmpty(msg.HostToken))
                    {
                        try { _onSessionAssigned(msg.ReqId, msg.Sid, msg.HostToken); }
                        catch (Exception ex) { AppLog.Error("[Pairing] onSessionAssigned failed", ex); }
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                if (attempt == 0)
                    AppLog.Warn($"[Pairing] Host socket disconnected ({ex.Message}); reconnecting...");
            }
            finally
            {
                lock (_lock)
                {
                    if (ReferenceEquals(_activeSocket, ws))
                        _activeSocket = null;
                }
            }

            if (ct.IsCancellationRequested) break;
            int baseDelay = BackoffMs[Math.Min(attempt, BackoffMs.Length - 1)];
            attempt++;
            int jitter = Random.Shared.Next(0, 450);
            try { await Task.Delay(baseDelay + jitter, ct); }
            catch (OperationCanceledException) { break; }
        }
    }

    private async Task HandleKnockAsync(ClientWebSocket ws, string reqId, string pairId, CancellationToken ct)
    {
        try
        {
            string? offer = await _onKnock(reqId, pairId, ct);
            if (string.IsNullOrEmpty(offer))
            {
                await TrySendAsync(ws, new PairWsOutbound { Type = "busy", ReqId = reqId }, ct);
            }
            else
            {
                await TrySendAsync(ws, new PairWsOutbound { Type = "offer", ReqId = reqId, Offer = offer }, ct);
            }
        }
        catch (OperationCanceledException)
        {
            // Disconnected or cancelled
        }
        catch (Exception ex)
        {
            AppLog.Warn($"[Pairing] Knock handling failed: {ex.Message}");
            await TrySendAsync(ws, new PairWsOutbound { Type = "busy", ReqId = reqId }, CancellationToken.None);
        }
    }

    private Task<bool> SendRegisterAsync(ClientWebSocket ws, CancellationToken ct)
    {
        bool busy;
        string? activePairId;
        lock (_lock)
        {
            busy = _busy;
            activePairId = _activePairId;
        }

        var msg = new PairWsOutbound
        {
            Type = "register",
            HostId = _store.HostId,
            HostAuthHash = _store.HostAuthHash,
            Busy = busy,
            ActivePairId = activePairId,
            Pairs = _store.GetRegistrationItems(),
        };
        return TrySendAsync(ws, msg, ct);
    }

    private async Task<bool> TrySendAsync(ClientWebSocket ws, PairWsOutbound msg, CancellationToken ct)
    {
        byte[] bytes = JsonSerializer.SerializeToUtf8Bytes(msg, AppJsonContext.Default.PairWsOutbound);
        try
        {
            await _sendLock.WaitAsync(ct);
            try
            {
                if (ws.State != WebSocketState.Open) return false;
                await ws.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, ct);
                return true;
            }
            finally
            {
                _sendLock.Release();
            }
        }
        catch
        {
            return false;
        }
    }

    private static Uri? BuildPairWsUri(string serverUrl)
    {
        if (!Uri.TryCreate(serverUrl, UriKind.Absolute, out var httpUri))
            return null;
        string scheme = string.Equals(httpUri.Scheme, "https", StringComparison.OrdinalIgnoreCase) ? "wss" : "ws";
        var ub = new UriBuilder(httpUri)
        {
            Scheme = scheme,
            Path = "/api/pair/host",
            Query = "",
            Fragment = "",
        };
        if ((scheme == "wss" && httpUri.Port == 443) || (scheme == "ws" && httpUri.Port == 80))
            ub.Port = -1;
        return ub.Uri;
    }

    public void Dispose()
    {
        CancellationTokenSource? cts;
        lock (_lock)
        {
            if (_disposed) return;
            _disposed = true;
            cts = _loopCts;
            _loopCts = null;
        }

        _store.Changed -= OnStoreChanged;
        try { cts?.Cancel(); } catch { }
        try { cts?.Dispose(); } catch { }
        _sendLock.Dispose();
    }
}
