using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace Webmera.App;

/// <summary>
/// Authenticated loopback WebSocket server streaming canonical NV12 frames FROM C# TO WebView2
/// ([int32 width][int32 height][NV12 bytes]) so the desktop preview is 1:1 identical to the
/// "Webmera" OS virtual camera output. Does zero work when WebView2 is unloaded in the tray.
/// </summary>
internal sealed class PreviewStreamServer : IDisposable
{
    private const string WsMagic = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private const int MaxNv12Bytes = 1920 * 1080 * 3 / 2;

    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly byte[] _tokenBytes;
    private readonly object _clientLock = new();
    private readonly object _pendingLock = new();
    private readonly byte[] _frameBuf = new byte[10 + 8 + MaxNv12Bytes];
    private readonly byte[] _pendingBuf = new byte[10 + 8 + MaxNv12Bytes];

    private NetworkStream? _activeStream;
    private TcpClient? _activeClient;
    private int _sending;
    private bool _hasPendingPriority;
    private int _pendingPriorityLen;

    public int Port { get; }
    public string Token { get; }
    public event Action? OnClientConnected;

    public PreviewStreamServer()
    {
        Token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        _tokenBytes = Encoding.UTF8.GetBytes(Token);

        _listener = new TcpListener(IPAddress.Loopback, 0);
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;

        _ = Task.Run(AcceptLoopAsync);
    }

    public void TryPushNv12(ReadOnlySpan<byte> nv12, int width, int height, bool priority = false)
    {
        NetworkStream? stream;
        lock (_clientLock)
        {
            stream = _activeStream;
        }
        if (stream is null) return;
        if (nv12.Length > MaxNv12Bytes) return;

        // Drop-oldest backpressure for live video; priority frames (paused/theme/rotation cards)
        // are staged into a latest-wins buffer and flushed immediately when the active write finishes.
        if (Interlocked.CompareExchange(ref _sending, 1, 0) != 0)
        {
            if (priority)
            {
                lock (_pendingLock)
                {
                    int payloadLen = 8 + nv12.Length;
                    int hdrLen = WriteServerBinaryHeader(_pendingBuf, payloadLen);
                    BinaryPrimitives.WriteInt32LittleEndian(_pendingBuf.AsSpan(hdrLen, 4), width);
                    BinaryPrimitives.WriteInt32LittleEndian(_pendingBuf.AsSpan(hdrLen + 4, 4), height);
                    nv12.CopyTo(_pendingBuf.AsSpan(hdrLen + 8));
                    _pendingPriorityLen = hdrLen + payloadLen;
                    _hasPendingPriority = true;
                }
                // Re-check in case the previous send just finished before we staged the priority frame
                if (Interlocked.CompareExchange(ref _sending, 1, 0) == 0)
                    FlushPendingPriority(stream);
            }
            return;
        }

        int framePayloadLen = 8 + nv12.Length;
        int frameHdrLen = WriteServerBinaryHeader(_frameBuf, framePayloadLen);
        BinaryPrimitives.WriteInt32LittleEndian(_frameBuf.AsSpan(frameHdrLen, 4), width);
        BinaryPrimitives.WriteInt32LittleEndian(_frameBuf.AsSpan(frameHdrLen + 4, 4), height);
        nv12.CopyTo(_frameBuf.AsSpan(frameHdrLen + 8));

        _ = SendFrameAsync(stream, frameHdrLen + framePayloadLen);
    }

    private void FlushPendingPriority(NetworkStream fallbackStream)
    {
        int nextLen = 0;
        lock (_pendingLock)
        {
            if (_hasPendingPriority)
            {
                nextLen = _pendingPriorityLen;
                Buffer.BlockCopy(_pendingBuf, 0, _frameBuf, 0, nextLen);
                _hasPendingPriority = false;
                _pendingPriorityLen = 0;
            }
        }

        if (nextLen <= 0)
        {
            Volatile.Write(ref _sending, 0);
            return;
        }

        NetworkStream? target;
        lock (_clientLock) target = _activeStream ?? fallbackStream;
        if (target is null)
        {
            Volatile.Write(ref _sending, 0);
            return;
        }
        _ = SendFrameAsync(target, nextLen);
    }

    private async Task SendFrameAsync(NetworkStream stream, int totalBytes)
    {
        try
        {
            await stream.WriteAsync(_frameBuf.AsMemory(0, totalBytes), _cts.Token);
        }
        catch
        {
            CloseActiveClient(stream);
        }

        int nextLen = 0;
        lock (_pendingLock)
        {
            if (_hasPendingPriority)
            {
                nextLen = _pendingPriorityLen;
                Buffer.BlockCopy(_pendingBuf, 0, _frameBuf, 0, nextLen);
                _hasPendingPriority = false;
                _pendingPriorityLen = 0;
            }
        }

        if (nextLen > 0)
        {
            NetworkStream? active;
            lock (_clientLock) active = _activeStream;
            if (active is not null && !_cts.IsCancellationRequested)
            {
                _ = SendFrameAsync(active, nextLen);
                return;
            }
        }

        Volatile.Write(ref _sending, 0);
    }

    private static int WriteServerBinaryHeader(byte[] buf, int payloadLen)
    {
        buf[0] = 0x82; // FIN + Binary opcode (server frames are unmasked per RFC 6455)
        if (payloadLen <= 125)
        {
            buf[1] = (byte)payloadLen;
            return 2;
        }
        if (payloadLen <= 65535)
        {
            buf[1] = 126;
            BinaryPrimitives.WriteUInt16BigEndian(buf.AsSpan(2, 2), (ushort)payloadLen);
            return 4;
        }
        buf[1] = 127;
        BinaryPrimitives.WriteUInt64BigEndian(buf.AsSpan(2, 8), (ulong)payloadLen);
        return 10;
    }

    private async Task AcceptLoopAsync()
    {
        while (!_cts.IsCancellationRequested)
        {
            TcpClient? client = null;
            try
            {
                client = await _listener.AcceptTcpClientAsync(_cts.Token);
                client.NoDelay = true;
                client.SendBufferSize = 4 * 1024 * 1024;
                _ = Task.Run(() => HandleClientAsync(client));
            }
            catch (OperationCanceledException)
            {
                client?.Dispose();
                break;
            }
            catch
            {
                client?.Dispose();
            }
        }
    }

    private async Task HandleClientAsync(TcpClient client)
    {
        NetworkStream? stream = null;
        try
        {
            stream = client.GetStream();
            if (!await PerformHandshakeAsync(stream, _cts.Token))
            {
                client.Dispose();
                return;
            }

            lock (_clientLock)
            {
                var prev = _activeClient;
                _activeClient = client;
                _activeStream = stream;
                try { prev?.Dispose(); } catch { }
            }

            try { OnClientConnected?.Invoke(); } catch { }

            // Drain incoming close/ping frames until client disconnects
            var drain = new byte[256];
            while (!_cts.IsCancellationRequested)
            {
                int n = await stream.ReadAsync(drain, _cts.Token);
                if (n <= 0) break;
                if ((drain[0] & 0x0F) == 0x8) break; // Close
            }
        }
        catch
        {
            // Disconnected
        }
        finally
        {
            if (stream is not null) CloseActiveClient(stream);
            try { client.Dispose(); } catch { }
        }
    }

    private void CloseActiveClient(NetworkStream stream)
    {
        lock (_clientLock)
        {
            if (_activeStream == stream)
            {
                _activeStream = null;
                try { _activeClient?.Dispose(); } catch { }
                _activeClient = null;
            }
        }
    }

    private async Task<bool> PerformHandshakeAsync(NetworkStream stream, CancellationToken ct)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(5));
        CancellationToken handshakeCt = timeoutCts.Token;

        var reqBuf = new byte[4096];
        int total = 0;
        while (total < reqBuf.Length)
        {
            int n = await stream.ReadAsync(reqBuf.AsMemory(total, reqBuf.Length - total), handshakeCt);
            if (n <= 0) return false;
            total += n;
            if (reqBuf.AsSpan(0, total).IndexOf("\r\n\r\n"u8) >= 0)
                break;
        }

        string reqText = Encoding.ASCII.GetString(reqBuf, 0, total);
        string[] lines = reqText.Split("\r\n", StringSplitOptions.RemoveEmptyEntries);
        if (lines.Length == 0) return false;

        string[] parts = lines[0].Split(' ');
        if (parts.Length < 2 || !string.Equals(parts[0], "GET", StringComparison.Ordinal))
            return false;

        string target = parts[1];
        int qIdx = target.IndexOf("token=", StringComparison.Ordinal);
        if (qIdx < 0) return false;
        string providedToken = target[(qIdx + 6)..];
        int ampIdx = providedToken.IndexOf('&');
        if (ampIdx >= 0) providedToken = providedToken[..ampIdx];

        byte[] providedBytes = Encoding.UTF8.GetBytes(providedToken);
        if (providedBytes.Length != _tokenBytes.Length ||
            !CryptographicOperations.FixedTimeEquals(providedBytes, _tokenBytes))
        {
            await stream.WriteAsync("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"u8.ToArray(), ct);
            return false;
        }

        string? wsKey = null;
        for (int i = 1; i < lines.Length; i++)
        {
            int colon = lines[i].IndexOf(':');
            if (colon <= 0) continue;
            if (lines[i].AsSpan(0, colon).Equals("Sec-WebSocket-Key", StringComparison.OrdinalIgnoreCase))
            {
                wsKey = lines[i][(colon + 1)..].Trim();
                break;
            }
        }

        if (string.IsNullOrEmpty(wsKey)) return false;

        string accept = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(wsKey + WsMagic)));
        string response =
            "HTTP/1.1 101 Switching Protocols\r\n" +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            $"Sec-WebSocket-Accept: {accept}\r\n\r\n";

        await stream.WriteAsync(Encoding.ASCII.GetBytes(response), ct);
        return true;
    }

    public void Dispose()
    {
        _cts.Cancel();
        lock (_clientLock)
        {
            _activeStream = null;
            try { _activeClient?.Dispose(); } catch { }
            _activeClient = null;
        }
        try { _listener.Stop(); } catch { }
        _cts.Dispose();
    }
}
