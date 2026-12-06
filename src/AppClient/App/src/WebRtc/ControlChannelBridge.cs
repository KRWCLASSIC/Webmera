using System.Text.Json;
using SIPSorcery.Net;

namespace Webmera.App;

/// <summary>
/// Bidirectional JSON control DataChannel bridge between desktop receiver and phone sender
/// using source-generated NativeAOT JSON serialization.
/// </summary>
internal sealed class ControlChannelBridge
{
    private readonly object _lock = new();
    private RTCDataChannel? _dc;

    public bool IsOpen
    {
        get
        {
            lock (_lock)
                return _dc is not null && _dc.readyState == RTCDataChannelState.open;
        }
    }

    public void Attach(
        RTCDataChannel dc,
        Func<bool> isCurrentGeneration,
        Action onOpen,
        Action onClose,
        Action<ControlMsgDto> onMessage)
    {
        lock (_lock) _dc = dc;

        dc.onopen += () =>
        {
            if (!isCurrentGeneration()) return;
            try
            {
                onOpen();
            }
            catch (Exception ex)
            {
                AppLog.Error("[ControlChannel] onopen callback failed", ex);
            }
        };

        dc.onclose += () =>
        {
            if (!isCurrentGeneration()) return;
            try
            {
                onClose();
            }
            catch (Exception ex)
            {
                AppLog.Error("[ControlChannel] onclose callback failed", ex);
            }
        };

        dc.onmessage += (_, _, data) =>
        {
            if (!isCurrentGeneration() || data is null || data.Length == 0) return;
            try
            {
                var msg = JsonSerializer.Deserialize(data, AppJsonContext.Default.ControlMsgDto);
                if (msg?.Type is not null)
                    onMessage(msg);
            }
            catch (Exception ex)
            {
                AppLog.Warn($"[ControlChannel] onmessage error: {ex.Message}");
            }
        };
    }

    public void Detach(bool deferClose = false)
    {
        RTCDataChannel? old;
        lock (_lock)
        {
            old = _dc;
            _dc = null;
        }
        if (old is null) return;
        if (deferClose)
        {
            _ = Task.Run(() =>
            {
                try { old.close(); } catch { }
            });
            return;
        }
        try { old.close(); } catch { }
    }

    public bool SendQuality(string preset, bool lowLatency) =>
        TrySend(new ControlMsgDto { Type = "quality", Preset = preset, LowLatency = lowLatency });

    public bool SendTransform(bool mirrored, int rotation, string fitMode) =>
        TrySend(new ControlMsgDto { Type = "transform", Mirrored = mirrored, Rotation = rotation, FitMode = fitMode });

    public bool SendFlipCamera(string facing) =>
        TrySend(new ControlMsgDto { Type = "flipCamera", Facing = facing });

    public bool SendSelectLens(string deviceId) =>
        TrySend(new ControlMsgDto { Type = "selectLens", DeviceId = deviceId });

    public bool SendSetFlash(bool enabled) =>
        TrySend(new ControlMsgDto { Type = "setFlash", Enabled = enabled });

    public bool SendSetRingLight(RingLightDto patch) =>
        TrySend(new ControlMsgDto { Type = "setRingLight", RingLight = patch });

    public bool SendSetPaused(bool paused) =>
        TrySend(new ControlMsgDto { Type = "setPaused", Paused = paused });

    public bool SendPing(long timestampMs) =>
        TrySend(new ControlMsgDto { Type = "ping", T = timestampMs });

    public bool SendTelemetry(double rttMs, double latencyMs) =>
        TrySend(new ControlMsgDto { Type = "telemetry", RttMs = rttMs, LatencyMs = latencyMs });

    public bool SendPaired(string hostId, string pairId, string? pairSecret, string pcName) =>
        TrySend(new ControlMsgDto
        {
            Type = "paired",
            HostId = hostId,
            PairId = pairId,
            PairSecret = pairSecret,
            PcName = pcName,
        });

    private bool TrySend(ControlMsgDto msg)
    {
        RTCDataChannel? dc;
        lock (_lock) dc = _dc;
        if (dc is null || dc.readyState != RTCDataChannelState.open) return false;

        try
        {
            string json = JsonSerializer.Serialize(msg, AppJsonContext.Default.ControlMsgDto);
            dc.send(json);
            return true;
        }
        catch
        {
            return false;
        }
    }
}
