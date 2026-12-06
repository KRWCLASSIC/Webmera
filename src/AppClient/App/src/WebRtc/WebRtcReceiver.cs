using System.Text.Json;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace Webmera.App;

/// <summary>
/// Pure-C# WebRTC receiver orchestrator (SIPSorcery + Windows MF H.264 MFT).
/// Runs completely independently of WebView2 so live streaming continues seamlessly when
/// WebView2 is unloaded in the system tray, while pausing idle QR code rotation when hidden.
/// </summary>
internal sealed class WebRtcReceiver : IDisposable
{
    private const int SessionTtlSeconds = 60;
    private const int LanConnectTimeoutMs = 10_000;
    private const int ReconnectGraceMs = 12_000;

    private const string DefaultServerUrl = "https://webmera.krwclassic.com";

    private readonly CameraCompositor _compositor;
    private readonly PairingStore _pairings;
    private readonly PairingHostClient _pairingClient;
    private readonly MfH264Decoder _decoder = new();
    private readonly RtcpFeedbackController _rtcp = new();
    private readonly ControlChannelBridge _control = new();
    private readonly object _stateLock = new();
    private readonly List<LogEntryDto> _logs = [];

    private sealed record PendingKnockSession(
        string ReqId,
        int Gen,
        string PairId,
        RTCPeerConnection Pc,
        string ServerUrl,
        CancellationTokenSource Cts);

    private PendingKnockSession? _pendingKnock;
    private string? _activePairId;

    private RTCPeerConnection? _pc;
    private CancellationTokenSource? _sessionCts;
    private System.Threading.Timer? _statsTimer;
    private System.Threading.Timer? _countdownTimer;
    private System.Threading.Timer? _cooldownTimer;
    private System.Threading.Timer? _reconnectTimer;
    private System.Threading.Timer? _lanTimeoutTimer;

    private int _generation;
    private int _logSeq;
    private bool _disposed;
    private bool _decoderReady;
    private bool _decoderInitFailed;
    private bool _hasBeenLive;
    private bool _sessionStartedOnce;
    private bool _uiAttached = true;
    private bool _pausedIdleInTray;
    private bool _hasSyncedSettings;

    // Session state
    private string _serverUrl = DefaultServerUrl;
    private string _phase = "creating";
    private string _phoneUrl = "";
    private int _secondsLeft = SessionTtlSeconds;
    private int _reconnectSecondsLeft;
    private int _cooldownSecondsLeft;
    private long _cooldownUntilMs;
    private bool _isRateLimited;
    private string _errorMessage = "";
    private string? _disconnectReason;
    private bool _paused;
    private PhoneCapsDto? _phoneCaps;
    private StreamStatsDto _stats = new();

    // Active settings synced with phone
    private string _qualityPreset = "auto";
    private bool _lowLatency = true;
    private bool _mirrored;
    private int _rotation;
    private bool _cover;
    private string? _pendingFacing;

    // Runtime video telemetry
    private long _rxBytes;
    private long _rxFrames;
    private int _lastWidth;
    private int _lastHeight;
    private double? _lastRttMs;
    private long _lastStatsBytes;
    private long _lastStatsFrames;
    private long _lastStatsTickMs;
    private volatile bool _needKeyFrame = true;

    public event Action<string>? OnSessionSnapshotJson;
    public event Action<string>? OnRemoteSyncJson;

    public bool IsLive
    {
        get { lock (_stateLock) return _phase is "live" or "reconnecting"; }
    }

    public WebRtcReceiver(CameraCompositor compositor, PairingStore pairings)
    {
        _compositor = compositor;
        _pairings = pairings;

        var saved = AppSettingsStore.GetSnapshot();
        _qualityPreset = saved.QualityPreset;
        _lowLatency = saved.LowLatency;
        _mirrored = saved.Mirrored;
        _rotation = saved.Rotation;
        _cover = string.Equals(saved.FitMode, "cover", StringComparison.OrdinalIgnoreCase);
        _compositor.SetTransform(_mirrored, _rotation, _cover);

        string? savedServer = !string.IsNullOrWhiteSpace(saved.ServerUrl)
            ? saved.ServerUrl
            : pairings.LastServerUrl;
        if (!string.IsNullOrWhiteSpace(savedServer))
            _serverUrl = SignalingClient.NormalizeServerUrl(savedServer);

        _pairingClient = new PairingHostClient(
            _pairings,
            _serverUrl,
            HandlePairedKnockAsync,
            HandlePairedSessionAssigned);
    }

    public void RenamePc(string? name)
    {
        if (!_pairings.RenamePc(name)) return;
        string? activePair;
        lock (_stateLock)
            activePair = _activePairId;
        if (!string.IsNullOrWhiteSpace(activePair) && IsLive)
            _control.SendPaired(_pairings.HostId, activePair, null, _pairings.PcName);
    }

    public void RenamePairedDevice(string pairId, string? name)
    {
        if (string.IsNullOrWhiteSpace(pairId)) return;
        _pairings.RenameDevice(pairId, name);
    }

    public void ForgetPairedDevice(string pairId)
    {
        if (string.IsNullOrWhiteSpace(pairId)) return;
        if (!_pairings.Forget(pairId)) return;
        bool wasActive = false;
        string? snap = null;
        lock (_stateLock)
        {
            if (string.Equals(_activePairId, pairId, StringComparison.Ordinal))
            {
                _activePairId = null;
                wasActive = true;
                snap = SerializeSnapshotLocked();
            }
        }
        if (wasActive)
            _pairingClient.NotifyBusyState(IsLive, null);
        if (snap is not null)
            DispatchSnapshot(snap);
    }

    public void ForgetAllPairedDevices()
    {
        if (!_pairings.ForgetAll()) return;
        bool hadActive;
        string? snap = null;
        lock (_stateLock)
        {
            hadActive = _activePairId is not null;
            _activePairId = null;
            if (hadActive)
                snap = SerializeSnapshotLocked();
        }
        if (hadActive)
            _pairingClient.NotifyBusyState(IsLive, null);
        if (snap is not null)
            DispatchSnapshot(snap);
    }

    /// <summary>
    /// Notifies the receiver whether the desktop WebView2 UI is attached.
    /// When unloaded in the system tray, idle 60s QR rotation pauses to avoid background signaling churn,
    /// while active live/reconnecting streaming continues completely uninterrupted.
    /// </summary>
    public void SetUiAttached(bool attached)
    {
        bool shouldPauseIdle = false;
        bool shouldResumeIdle = false;
        string serverUrl;

        lock (_stateLock)
        {
            if (_disposed) return;
            _uiAttached = attached;
            serverUrl = _serverUrl;

            if (!attached)
            {
                if (_phase is "creating" or "pairing" or "error")
                {
                    _pausedIdleInTray = true;
                    shouldPauseIdle = true;
                }
            }
            else if (_pausedIdleInTray && _sessionStartedOnce && _phase is not ("live" or "reconnecting" or "connecting"))
            {
                _pausedIdleInTray = false;
                shouldResumeIdle = true;
            }
        }

        if (shouldPauseIdle)
        {
            AppLog.Info("[WebRTC] UI hidden to tray while idle -> pausing QR rotation.");
            Interlocked.Increment(ref _generation);
            TeardownSession();
            _pairingClient.NotifyBusyState(false, null);
        }
        else if (shouldResumeIdle)
        {
            AppLog.Info("[WebRTC] UI restored from tray -> resuming QR pairing session.");
            _ = StartSessionAsync(serverUrl);
        }
    }

    public void EnsureStarted(string? serverUrl = null)
    {
        if (!string.IsNullOrWhiteSpace(serverUrl))
            _serverUrl = SignalingClient.NormalizeServerUrl(serverUrl);

        _pairingClient.SetServerUrl(_serverUrl);

        bool shouldStart = false;
        string? snap = null;
        lock (_stateLock)
        {
            _uiAttached = true;
            if (_phase is "live" or "reconnecting" or "connecting")
            {
                // Already woke up in tray via paired phone knock — just sync current snapshot to WebView2
                _sessionStartedOnce = true;
                _pausedIdleInTray = false;
                snap = SerializeSnapshotLocked();
            }
            else if (!_sessionStartedOnce || _pausedIdleInTray)
            {
                _sessionStartedOnce = true;
                _pausedIdleInTray = false;
                shouldStart = true;
            }
            else
            {
                snap = SerializeSnapshotLocked();
            }
        }

        DispatchSnapshot(snap);
        if (shouldStart)
            _ = StartSessionAsync(_serverUrl);
    }

    public void SetServerUrl(string serverUrl)
    {
        string normalized = SignalingClient.NormalizeServerUrl(serverUrl);
        if (string.IsNullOrEmpty(normalized)) return;

        bool changed;
        lock (_stateLock)
        {
            changed = !string.Equals(_serverUrl, normalized, StringComparison.OrdinalIgnoreCase);
            _serverUrl = normalized;
            if (changed) _pausedIdleInTray = false;
        }

        _pairingClient.SetServerUrl(normalized);
        if (changed) _ = StartSessionAsync(normalized);
    }

    public void RestartSession()
    {
        string serverUrl;
        lock (_stateLock)
        {
            _pausedIdleInTray = false;
            serverUrl = _serverUrl;
        }
        _ = StartSessionAsync(serverUrl);
    }

    public void ApplySettings(string? preset, bool? lowLatency, bool? mirrored, int? rotation, string? fitMode)
    {
        bool qualityChanged = false;
        bool transformChanged = false;

        lock (_stateLock)
        {
            if (!string.IsNullOrEmpty(preset) && preset != _qualityPreset)
            {
                _qualityPreset = preset;
                qualityChanged = true;
            }
            if (lowLatency.HasValue && lowLatency.Value != _lowLatency)
            {
                _lowLatency = lowLatency.Value;
                qualityChanged = true;
            }
            if (mirrored.HasValue && mirrored.Value != _mirrored)
            {
                _mirrored = mirrored.Value;
                transformChanged = true;
            }
            if (rotation.HasValue)
            {
                int norm = ((rotation.Value % 360) + 360) % 360;
                if (norm is 0 or 90 or 180 or 270 && norm != _rotation)
                {
                    _rotation = norm;
                    transformChanged = true;
                }
            }
            if (!string.IsNullOrEmpty(fitMode))
            {
                bool nextCover = string.Equals(fitMode, "cover", StringComparison.OrdinalIgnoreCase);
                if (nextCover != _cover)
                {
                    _cover = nextCover;
                    transformChanged = true;
                }
            }

            _hasSyncedSettings = true;
            _compositor.SetTransform(_mirrored, _rotation, _cover);
        }

        if (qualityChanged) SendQualityToPhone();
        if (transformChanged) SendTransformToPhone();
    }

    public void SendFlipCamera(string facing)
    {
        if (facing is not ("environment" or "user")) return;

        if (!_control.IsOpen)
        {
            lock (_stateLock) _pendingFacing = facing;
            return;
        }

        lock (_stateLock) _pendingFacing = null;
        if (_control.SendFlipCamera(facing))
            AppendLog($"lens -> {facing}");
    }

    public void SendSelectLens(string deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId) || deviceId.Length > 256) return;
        if (!_control.IsOpen) return;

        lock (_stateLock) _pendingFacing = null;
        if (_control.SendSelectLens(deviceId))
            AppendLog($"lens -> device {deviceId[..Math.Min(8, deviceId.Length)]}");
    }

    public void SendSetFlash(bool enabled)
    {
        if (_control.SendSetFlash(enabled))
            AppendLog($"flash -> {(enabled ? "on" : "off")}");
    }

    public void SendSetRingLight(RingLightDto patch)
    {
        string? snap = null;
        lock (_stateLock)
        {
            if (_phoneCaps is not null)
            {
                _phoneCaps.RingLight = new RingLightDto
                {
                    Enabled = patch.Enabled,
                    Mode = patch.Mode is "hard" or "full" ? patch.Mode : "gradient",
                    Size = Math.Clamp(patch.Size, 15, 85),
                    Brightness = Math.Clamp(patch.Brightness, 25, 100),
                };
                snap = SerializeSnapshotLocked();
            }
        }
        DispatchSnapshot(snap);
        _control.SendSetRingLight(patch);
    }

    public void SendSetPaused(bool paused)
    {
        string? snap;
        lock (_stateLock)
        {
            if (_paused == paused) return;
            _paused = paused;
            snap = SerializeSnapshotLocked();
        }
        DispatchSnapshot(snap);
        _compositor.SetPaused(paused);
        _control.SendSetPaused(paused);
        AppendLog(paused ? "camera paused" : "camera resumed");
    }

    public void ClearLogs()
    {
        string? snap;
        lock (_stateLock)
        {
            _logs.Clear();
            snap = SerializeSnapshotLocked();
        }
        DispatchSnapshot(snap);
    }

    public string BuildSnapshotJson()
    {
        lock (_stateLock)
            return SerializeSnapshotLocked();
    }

    private bool EnsureDecoderInitialized()
    {
        if (_decoderReady) return true;
        if (_decoderInitFailed) return false;
        if (_decoder.Initialize(out string err))
        {
            _decoderReady = true;
            return true;
        }
        _decoderInitFailed = true;
        AppendLog($"H.264 decoder init failed: {err}", "error");
        AppLog.Error($"H.264 decoder init failed: {err}");
        return false;
    }

    private async Task StartSessionAsync(string serverUrl)
    {
        int gen = Interlocked.Increment(ref _generation);
        TeardownSession();
        if (_disposed) return;

        var cts = new CancellationTokenSource();
        CancellationToken ct = cts.Token;

        string? startSnap;
        lock (_stateLock)
        {
            if (!_uiAttached)
            {
                _pausedIdleInTray = true;
                cts.Dispose();
                return;
            }

            _sessionCts = cts;
            _hasBeenLive = false;
            _activePairId = null;
            _phase = "creating";
            _phoneUrl = "";
            _secondsLeft = SessionTtlSeconds;
            _reconnectSecondsLeft = 0;
            _isRateLimited = false;
            _errorMessage = "";
            _disconnectReason = null;
            _paused = false;
            _phoneCaps = null;
            _stats = new StreamStatsDto();
            _rxBytes = 0;
            _rxFrames = 0;
            _lastWidth = 0;
            _lastHeight = 0;
            _lastRttMs = null;
            _needKeyFrame = true;
            _compositor.SetLive(false);
            startSnap = SerializeSnapshotLocked();
        }
        _pairingClient.NotifyBusyState(false, null);
        DispatchSnapshot(startSnap);

        _rtcp.Reset();
        _decoder.Flush();
        AppendLog($"creating native WebRTC session on {serverUrl}");

        try
        {
            var built = await CreatePeerAndOfferAsync(gen, ct);
            if (built is null) return;
            var (pc, offerSdp) = built.Value;

            var created = await SignalingClient.CreateSessionAsync(serverUrl, offerSdp, ct);
            if (gen != _generation || ct.IsCancellationRequested) return;

            if (created.IsRateLimited)
            {
                int retrySec = Math.Max(1, (int)Math.Ceiling(created.RetryAfterMs / 1000.0));
                AppendLog($"rate limited: wait {retrySec}s (penalty #{created.Violations})", "warn");
                StartCooldown(created.RetryAfterMs);
                string rlSnap;
                lock (_stateLock)
                {
                    _phase = "error";
                    _isRateLimited = true;
                    _errorMessage = $"Wait {retrySec}s";
                    rlSnap = SerializeSnapshotLocked();
                }
                DispatchSnapshot(rlSnap);

                // Always wait the full server cooldown + buffer so auto-retry never fires early and escalates penalties
                int delayMs = (int)Math.Clamp(created.RetryAfterMs + 250L, 1_000L, int.MaxValue);
                await Task.Delay(delayMs, ct);
                if (gen == _generation && !ct.IsCancellationRequested)
                    _ = StartSessionAsync(serverUrl);
                return;
            }

            StartCooldown(created.CooldownMs);

            string sid = created.Sid!;
            string hostToken = created.HostToken!;
            string phoneUrl = $"{serverUrl}/?s={Uri.EscapeDataString(sid)}";
            long expiresAtMs = Environment.TickCount64 + SessionTtlSeconds * 1000L;

            AppendLog("session created, waiting for phone");
            string pairSnap;
            lock (_stateLock)
            {
                _phase = "pairing";
                _phoneUrl = phoneUrl;
                _secondsLeft = SessionTtlSeconds;
                pairSnap = SerializeSnapshotLocked();
            }
            DispatchSnapshot(pairSnap);

            StartPairingCountdown(gen, expiresAtMs);

            string? answerSdp = await SignalingClient.PollAnswerAsync(
                serverUrl, sid, hostToken, expiresAtMs, () => gen == _generation, ct);

            ReplaceTimer(ref _countdownTimer, null);

            if (gen != _generation || ct.IsCancellationRequested) return;

            if (string.IsNullOrEmpty(answerSdp))
            {
                bool uiAttached;
                lock (_stateLock) uiAttached = _uiAttached;
                if (!uiAttached)
                {
                    lock (_stateLock) _pausedIdleInTray = true;
                    return;
                }
                AppendLog("pairing code expired, rotating...");
                _ = StartSessionAsync(serverUrl);
                return;
            }

            if (SdpBitrateHelper.IsVideoRejectedInAnswer(answerSdp))
                throw new InvalidOperationException("Phone browser does not support H.264 video encoding.");

            AppendLog("phone answered, establishing LAN WebRTC...");
            string connSnap;
            lock (_stateLock)
            {
                _phase = "connecting";
                connSnap = SerializeSnapshotLocked();
            }
            _pairingClient.NotifyBusyState(true, null);
            DispatchSnapshot(connSnap);

            var setResult = pc.setRemoteDescription(new RTCSessionDescriptionInit
            {
                type = RTCSdpType.answer,
                sdp = answerSdp,
            });
            if (setResult != SetDescriptionResultEnum.OK)
                throw new InvalidOperationException($"setRemoteDescription failed: {setResult}");

            // LAN connect timeout (10s)
            ReplaceTimer(ref _lanTimeoutTimer, new System.Threading.Timer(_ =>
            {
                if (gen != _generation) return;
                bool notLive;
                lock (_stateLock) notLive = !_hasBeenLive;
                if (notLive)
                    FinishDisconnect(gen, "different_network", "LAN connection timed out (10s)");
            }, null, LanConnectTimeoutMs, Timeout.Infinite));
        }
        catch (OperationCanceledException)
        {
            // Session restarted, paused in tray, or disposed
        }
        catch (Exception ex)
        {
            if (gen != _generation || _disposed) return;
            AppendLog($"session error: {ex.Message}", "error");
            string errSnap;
            lock (_stateLock)
            {
                _phase = "error";
                _errorMessage = ex.Message;
                errSnap = SerializeSnapshotLocked();
            }
            DispatchSnapshot(errSnap);
        }
    }

    private void WirePeerEvents(RTCPeerConnection pc, RTCDataChannel dc, int gen)
    {
        pc.onicegatheringstatechange += state =>
        {
            if (gen != _generation) return;
            try
            {
                string snap;
                lock (_stateLock)
                {
                    _stats.IceGatheringState = state.ToString();
                    snap = SerializeSnapshotLocked();
                }
                DispatchSnapshot(snap);
            }
            catch (Exception ex)
            {
                AppLog.Error("[WebRTC] onicegatheringstatechange failed", ex);
            }
        };

        pc.oniceconnectionstatechange += state =>
        {
            if (gen != _generation) return;
            try
            {
                AppendLog($"iceConnectionState: {state}");
                string snap;
                lock (_stateLock)
                {
                    _stats.IceConnectionState = state.ToString();
                    snap = SerializeSnapshotLocked();
                }
                DispatchSnapshot(snap);

                if (state == RTCIceConnectionState.connected)
                {
                    MarkLive(gen);
                    _rtcp.RequestPli(pc);
                }
                else if (state == RTCIceConnectionState.disconnected)
                {
                    BeginReconnectGrace(gen);
                }
                else if (state == RTCIceConnectionState.failed)
                {
                    bool wasLive;
                    lock (_stateLock) wasLive = _hasBeenLive;
                    FinishDisconnect(gen, wasLive ? "timeout" : "different_network", "ICE connection failed");
                }
            }
            catch (Exception ex)
            {
                AppLog.Error("[WebRTC] oniceconnectionstatechange failed", ex);
            }
        };

        pc.onconnectionstatechange += state =>
        {
            if (gen != _generation) return;
            try
            {
                AppendLog($"connectionState: {state}");
                string snap;
                lock (_stateLock)
                {
                    _stats.ConnectionState = state.ToString();
                    snap = SerializeSnapshotLocked();
                }
                DispatchSnapshot(snap);

                if (state == RTCPeerConnectionState.connected)
                {
                    MarkLive(gen);
                    _rtcp.RequestPli(pc);
                }
                else if (state == RTCPeerConnectionState.disconnected)
                {
                    BeginReconnectGrace(gen);
                }
                else if (state == RTCPeerConnectionState.failed)
                {
                    bool wasLive;
                    lock (_stateLock) wasLive = _hasBeenLive;
                    FinishDisconnect(gen, wasLive ? "timeout" : "different_network", "peer connection failed");
                }
                else if (state == RTCPeerConnectionState.closed)
                {
                    bool wasLive;
                    lock (_stateLock) wasLive = _hasBeenLive;
                    if (wasLive) FinishDisconnect(gen, "ended", "peer closed");
                }
            }
            catch (Exception ex)
            {
                AppLog.Error("[WebRTC] onconnectionstatechange failed", ex);
            }
        };

        pc.OnRtpPacketReceived += (_, mediaType, pkt) =>
        {
            if (gen != _generation) return;
            try
            {
                _rtcp.HandleRtpPacket(pc, mediaType, pkt, () => _needKeyFrame = true);
            }
            catch (Exception ex)
            {
                AppLog.Warn($"[WebRTC] OnRtpPacketReceived failed: {ex.Message}");
            }
        };

        pc.OnVideoFrameReceived += (_, _, frame, _) =>
        {
            if (gen != _generation || frame is null || frame.Length < 4) return;
            try
            {
                Interlocked.Add(ref _rxBytes, frame.Length);

                if (_needKeyFrame)
                {
                    if (ContainsKeyFrameOrSps(frame))
                        _needKeyFrame = false;
                    else
                        _rtcp.RequestPli(pc, minIntervalMs: 500);
                }

                if (!EnsureDecoderInitialized()) return;

                _decoder.DecodeAccessUnit(frame, (nv12, w, h, stride, planeH) =>
                {
                    Interlocked.Increment(ref _rxFrames);
                    Volatile.Write(ref _lastWidth, w);
                    Volatile.Write(ref _lastHeight, h);
                    _compositor.PushDecodedNv12(nv12, w, h, stride, planeH, _decoder.IsFullRange);
                });
            }
            catch (Exception ex)
            {
                AppLog.Warn($"[WebRTC] OnVideoFrameReceived failed: {ex.Message}");
            }
        };

        _control.Attach(
            dc,
            isCurrentGeneration: () => gen == _generation,
            onOpen: () =>
            {
                AppendLog("control channel open");
                MarkLive(gen);
                SendQualityToPhone();
                SendTransformToPhone();

                string? desiredFacing;
                lock (_stateLock)
                {
                    desiredFacing = _pendingFacing;
                    _pendingFacing = null;
                }
                if (desiredFacing is not null)
                    SendFlipCamera(desiredFacing);
            },
            onClose: () =>
            {
                bool wasLive;
                lock (_stateLock) wasLive = _hasBeenLive;
                if (wasLive) FinishDisconnect(gen, "ended", "control channel closed");
            },
            onMessage: msg => HandleControlMessage(gen, msg));
    }

    private void HandleControlMessage(int gen, ControlMsgDto msg)
    {
        switch (msg.Type)
        {
            case "bye":
                FinishDisconnect(gen, "ended", "phone ended session");
                return;

            case "pong":
                if (msg.T.HasValue)
                {
                    long nowMs = Environment.TickCount64;
                    double rtt = Math.Max(0, nowMs - msg.T.Value);
                    if (rtt < 30_000)
                        lock (_stateLock) _lastRttMs = rtt;
                }
                return;

            case "capabilities":
                string capsSnap;
                lock (_stateLock)
                {
                    var sanitizedLenses = new List<CameraLensDto>();
                    if (msg.Lenses is not null)
                    {
                        foreach (var l in msg.Lenses)
                        {
                            if (string.IsNullOrWhiteSpace(l.Id) || l.Id.Length > 256) continue;
                            sanitizedLenses.Add(new CameraLensDto
                            {
                                Id = l.Id,
                                Label = (l.Label ?? "").Length > 128 ? l.Label![..128] : (l.Label ?? ""),
                                Facing = l.Facing is "user" or "environment" ? l.Facing : null,
                            });
                            if (sanitizedLenses.Count >= 16) break;
                        }
                    }

                    _phoneCaps = new PhoneCapsDto
                    {
                        MaxLongSide = msg.MaxLongSide,
                        MaxShortSide = msg.MaxShortSide,
                        MaxFps = msg.MaxFps,
                        Facing = msg.Facing == "user" ? "user" : "environment",
                        ActiveDeviceId = string.IsNullOrWhiteSpace(msg.ActiveDeviceId) ? null : msg.ActiveDeviceId,
                        Lenses = sanitizedLenses,
                        TorchSupported = msg.TorchSupported ?? false,
                        TorchOn = msg.TorchOn ?? false,
                        RingLight = msg.RingLight ?? new RingLightDto(),
                    };
                    capsSnap = SerializeSnapshotLocked();
                }
                DispatchSnapshot(capsSnap);
                return;

            case "quality":
                if (!string.IsNullOrEmpty(msg.Preset))
                {
                    bool ll = msg.LowLatency ?? true;
                    lock (_stateLock)
                    {
                        _qualityPreset = msg.Preset;
                        _lowLatency = ll;
                        _hasSyncedSettings = true;
                    }
                    AppSettingsStore.Update(s =>
                    {
                        s.QualityPreset = msg.Preset;
                        s.LowLatency = ll;
                    });
                    string syncJson = JsonSerializer.Serialize(
                        new RemoteSyncEventDto { QualityPreset = msg.Preset, LowLatency = ll },
                        AppJsonContext.Default.RemoteSyncEventDto);
                    OnRemoteSyncJson?.Invoke(syncJson);
                }
                return;

            case "transform":
                string? syncedFit = null;
                bool nextMirrored;
                int nextRotation;
                bool nextCover;
                lock (_stateLock)
                {
                    if (msg.Mirrored.HasValue) _mirrored = msg.Mirrored.Value;
                    if (msg.Rotation is 0 or 90 or 180 or 270) _rotation = msg.Rotation.Value;
                    if (msg.FitMode is "cover" or "contain")
                    {
                        _cover = msg.FitMode == "cover";
                        syncedFit = msg.FitMode;
                    }
                    _hasSyncedSettings = true;
                    nextMirrored = _mirrored;
                    nextRotation = _rotation;
                    nextCover = _cover;
                    _compositor.SetTransform(_mirrored, _rotation, _cover);
                }
                AppSettingsStore.Update(s =>
                {
                    s.Mirrored = nextMirrored;
                    s.Rotation = nextRotation;
                    s.FitMode = nextCover ? "cover" : "contain";
                });
                string tfJson = JsonSerializer.Serialize(
                    new RemoteSyncEventDto { Mirrored = msg.Mirrored, Rotation = msg.Rotation, FitMode = syncedFit },
                    AppJsonContext.Default.RemoteSyncEventDto);
                OnRemoteSyncJson?.Invoke(tfJson);
                return;

            case "setPaused":
                if (msg.Paused.HasValue)
                {
                    bool nextPaused = msg.Paused.Value;
                    string pauseSnap;
                    lock (_stateLock)
                    {
                        _paused = nextPaused;
                        pauseSnap = SerializeSnapshotLocked();
                    }
                    DispatchSnapshot(pauseSnap);
                    _compositor.SetPaused(nextPaused);
                    AppendLog(nextPaused ? "camera paused by phone" : "camera resumed by phone");
                }
                return;

            case "pairHello":
                {
                    string? activePair;
                    string serverUrl;
                    lock (_stateLock)
                    {
                        activePair = _activePairId;
                        serverUrl = _serverUrl;
                    }
                    string? candidatePairId = !string.IsNullOrWhiteSpace(msg.PairId) ? msg.PairId : activePair;
                    var (hostId, pairId, rawSecret, isNew, persisted) = _pairings.EnsurePairedDevice(
                        msg.DeviceName,
                        candidatePairId,
                        serverUrl);

                    if (!persisted && isNew)
                    {
                        AppendLog("failed to persist new paired device to disk");
                        return;
                    }

                    string pairSnap;
                    lock (_stateLock)
                    {
                        _activePairId = pairId;
                        pairSnap = SerializeSnapshotLocked();
                    }
                    DispatchSnapshot(pairSnap);
                    _pairingClient.NotifyBusyState(true, pairId);

                    _control.SendPaired(hostId, pairId, rawSecret, _pairings.PcName);
                    if (isNew)
                        AppendLog($"paired device saved: {(string.IsNullOrWhiteSpace(msg.DeviceName) ? "Phone" : msg.DeviceName)}");
                }
                return;
        }
    }

    private async Task<(RTCPeerConnection Pc, string OfferSdp)?> CreatePeerAndOfferAsync(int gen, CancellationToken ct)
    {
        var config = new RTCConfiguration
        {
            iceServers = [],
            bundlePolicy = RTCBundlePolicy.max_bundle,
            rtcpMuxPolicy = RTCRtcpMuxPolicy.require,
            X_ICEIncludeAllInterfaceAddresses = true,
            X_UseRtpFeedbackProfile = true,
            X_GatherTimeoutMs = 4000,
        };

        var pc = new RTCPeerConnection(config);
        _rtcp.ConfigureSocket(pc);

        lock (_stateLock)
        {
            if (gen != _generation || _disposed)
            {
                pc.close();
                return null;
            }
            _pc = pc;
        }

        // Prefer H.264 High Profile Level 4.2 (CABAC, 1080p60), then Constrained Baseline 4.2, then 3.1 fallback
        var h264Formats = new List<VideoFormat>
        {
            new(VideoCodecsEnum.H264, 96, 90000, "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=64002a"),
            new(VideoCodecsEnum.H264, 97, 90000, "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e02a"),
            new(VideoCodecsEnum.H264, 98, 90000, "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f"),
        };
        var videoTrack = new MediaStreamTrack(h264Formats, MediaStreamStatusEnum.RecvOnly);
        pc.addTrack(videoTrack);

        var dc = await pc.createDataChannel("control", new RTCDataChannelInit { ordered = true });
        WirePeerEvents(pc, dc, gen);

        var offerInit = pc.createOffer();
        await pc.setLocalDescription(offerInit);
        _rtcp.ConfigureSocket(pc);

        await WaitForIceGatheringAsync(pc, ct);
        if (gen != _generation || ct.IsCancellationRequested)
            return null;

        string rawOfferSdp = pc.localDescription?.sdp?.ToString() ?? offerInit.sdp ?? "";
        string offerSdp = SdpBitrateHelper.EnhanceOfferSdp(rawOfferSdp);
        int candCount = offerSdp.Split('\n').Count(l => l.StartsWith("a=candidate:", StringComparison.Ordinal));
        AppendLog($"offer ready ({candCount} LAN ICE candidate{(candCount == 1 ? "" : "s")})");
        return (pc, offerSdp);
    }

    private async Task<string?> HandlePairedKnockAsync(string reqId, string pairId, CancellationToken wsCt)
    {
        if (!_pairings.HasPair(pairId))
            return null;

        string serverUrl;
        bool preservePaused;
        lock (_stateLock)
        {
            if (_disposed) return null;
            bool busyWithOther = (_phase is "live" or "connecting") &&
                                 !string.Equals(_activePairId, pairId, StringComparison.Ordinal);
            if (busyWithOther)
                return null;

            preservePaused = _paused &&
                             _phase == "reconnecting" &&
                             string.Equals(_activePairId, pairId, StringComparison.Ordinal);
            serverUrl = _serverUrl;
        }

        int gen = Interlocked.Increment(ref _generation);
        TeardownSession();
        if (_disposed) return null;

        var cts = CancellationTokenSource.CreateLinkedTokenSource(wsCt);
        string snap;
        lock (_stateLock)
        {
            _sessionCts = cts;
            _sessionStartedOnce = true;
            _pausedIdleInTray = false;
            _hasBeenLive = false;
            _activePairId = pairId;
            _phase = "connecting";
            _phoneUrl = "";
            _secondsLeft = 0;
            _reconnectSecondsLeft = 0;
            _isRateLimited = false;
            _errorMessage = "";
            _disconnectReason = null;
            _paused = preservePaused;
            _phoneCaps = null;
            _stats = new StreamStatsDto();
            _rxBytes = 0;
            _rxFrames = 0;
            _lastWidth = 0;
            _lastHeight = 0;
            _lastRttMs = null;
            _needKeyFrame = true;
            _compositor.SetLive(false, keepPaused: preservePaused);
            snap = SerializeSnapshotLocked();
        }
        _pairingClient.NotifyBusyState(true, pairId);
        DispatchSnapshot(snap);

        _rtcp.Reset();
        _decoder.Flush();
        AppendLog("paired phone knocked -> creating direct LAN WebRTC offer");

        try
        {
            var built = await CreatePeerAndOfferAsync(gen, cts.Token);
            if (built is null)
                return null;

            var (pc, offerSdp) = built.Value;
            lock (_stateLock)
            {
                if (gen != _generation || _disposed) return null;
                _pendingKnock = new PendingKnockSession(reqId, gen, pairId, pc, serverUrl, cts);
            }

            // Safety timeout if HTTP knock caller disconnects before server confirms session assignment
            ReplaceTimer(ref _lanTimeoutTimer, new System.Threading.Timer(_ =>
            {
                bool stale;
                lock (_stateLock) stale = gen == _generation && _pendingKnock?.ReqId == reqId;
                if (stale)
                    FinishDisconnect(gen, "timeout", "paired reconnect timed out waiting for server handoff");
            }, null, 12_000, Timeout.Infinite));

            return offerSdp;
        }
        catch (OperationCanceledException)
        {
            return null;
        }
        catch (Exception ex)
        {
            AppLog.Warn($"[Pairing] Failed to build offer for knock: {ex.Message}");
            FinishDisconnect(gen, "timeout", $"paired knock error: {ex.Message}");
            return null;
        }
    }

    private void HandlePairedSessionAssigned(string reqId, string sid, string hostToken)
    {
        PendingKnockSession? pending = null;
        lock (_stateLock)
        {
            if (_pendingKnock is not null && string.Equals(_pendingKnock.ReqId, reqId, StringComparison.Ordinal))
            {
                pending = _pendingKnock;
                _pendingKnock = null;
            }
        }
        if (pending is null) return;

        _ = CompletePairedAnswerFlowAsync(pending, sid, hostToken);
    }

    private async Task CompletePairedAnswerFlowAsync(PendingKnockSession pending, string sid, string hostToken)
    {
        int gen = pending.Gen;
        CancellationToken ct = pending.Cts.Token;
        try
        {
            long expiresAtMs = Environment.TickCount64 + 25_000L;
            string? answerSdp = await SignalingClient.PollAnswerAsync(
                pending.ServerUrl, sid, hostToken, expiresAtMs, () => gen == _generation, ct);

            if (gen != _generation || ct.IsCancellationRequested) return;
            if (string.IsNullOrEmpty(answerSdp))
            {
                FinishDisconnect(gen, "timeout", "paired phone did not send answer in time");
                return;
            }

            if (SdpBitrateHelper.IsVideoRejectedInAnswer(answerSdp))
                throw new InvalidOperationException("Phone browser does not support H.264 video encoding.");

            AppendLog("paired phone answered, establishing LAN WebRTC...");
            var setResult = pending.Pc.setRemoteDescription(new RTCSessionDescriptionInit
            {
                type = RTCSdpType.answer,
                sdp = answerSdp,
            });
            if (setResult != SetDescriptionResultEnum.OK)
                throw new InvalidOperationException($"setRemoteDescription failed: {setResult}");

            ReplaceTimer(ref _lanTimeoutTimer, new System.Threading.Timer(_ =>
            {
                if (gen != _generation) return;
                bool notLive;
                lock (_stateLock) notLive = !_hasBeenLive;
                if (notLive)
                    FinishDisconnect(gen, "different_network", "LAN connection timed out (10s)");
            }, null, LanConnectTimeoutMs, Timeout.Infinite));
        }
        catch (OperationCanceledException)
        {
            // Cancelled / replaced
        }
        catch (Exception ex)
        {
            if (gen != _generation || _disposed) return;
            FinishDisconnect(gen, "timeout", $"paired connect error: {ex.Message}");
        }
    }

    private void StartPairingCountdown(int gen, long expiresAtMs)
    {
        ReplaceTimer(ref _countdownTimer, new System.Threading.Timer(_ =>
        {
            if (gen != _generation) return;
            int rem = Math.Max(0, (int)Math.Ceiling((expiresAtMs - Environment.TickCount64) / 1000.0));
            string? snap = null;
            lock (_stateLock)
            {
                if (_phase != "pairing") return;
                if (_secondsLeft != rem)
                {
                    _secondsLeft = rem;
                    snap = SerializeSnapshotLocked();
                }
            }
            DispatchSnapshot(snap);
        }, null, 250, 250));
    }

    private void MarkLive(int gen)
    {
        ReplaceTimer(ref _lanTimeoutTimer, null);
        ReplaceTimer(ref _reconnectTimer, null);

        bool transitioned;
        bool isPaused;
        string? activePair;
        string? snap = null;
        lock (_stateLock)
        {
            if (gen != _generation) return;
            transitioned = _phase != "live";
            isPaused = _paused;
            activePair = _activePairId;
            _hasBeenLive = true;
            _phase = "live";
            _reconnectSecondsLeft = 0;
            _disconnectReason = null;
            if (transitioned) snap = SerializeSnapshotLocked();
        }
        try { _compositor.SetLive(true, keepPaused: isPaused); }
        catch (Exception ex) { AppLog.Warn($"[WebRTC] compositor SetLive(true) failed: {ex.Message}"); }
        _pairingClient.NotifyBusyState(true, activePair);
        DispatchSnapshot(snap);

        if (isPaused)
            _compositor.SetPaused(true);

        if (transitioned)
        {
            if (!string.IsNullOrEmpty(activePair))
                _pairings.TouchLastSeen(activePair);
            AppendLog("stream live (native C# H.264 -> NV12)");
            StartStatsTimer(gen);
        }
    }

    private void BeginReconnectGrace(int gen)
    {
        string snap;
        lock (_stateLock)
        {
            if (gen != _generation || !_hasBeenLive || _phase == "disconnected") return;
            if (_phase == "reconnecting") return;
            _phase = "reconnecting";
            _reconnectSecondsLeft = ReconnectGraceMs / 1000;
            snap = SerializeSnapshotLocked();
        }
        try { _compositor.SetLive(false, keepPaused: true); }
        catch (Exception ex) { AppLog.Warn($"[WebRTC] compositor SetLive(false, keepPaused) failed: {ex.Message}"); }
        DispatchSnapshot(snap);

        AppendLog("signal lost, waiting up to 12s to reconnect...", "warn");
        long deadline = Environment.TickCount64 + ReconnectGraceMs;
        ReplaceTimer(ref _reconnectTimer, new System.Threading.Timer(_ =>
        {
            if (gen != _generation) return;
            try
            {
                int rem = Math.Max(0, (int)Math.Ceiling((deadline - Environment.TickCount64) / 1000.0));
                string? tickSnap = null;
                lock (_stateLock)
                {
                    if (_phase != "reconnecting") return;
                    if (_reconnectSecondsLeft != rem)
                    {
                        _reconnectSecondsLeft = rem;
                        tickSnap = SerializeSnapshotLocked();
                    }
                }
                DispatchSnapshot(tickSnap);
                if (rem <= 0)
                    FinishDisconnect(gen, "timeout", "reconnect timed out");
            }
            catch (Exception ex)
            {
                AppLog.Error("[WebRTC] reconnect timer tick failed", ex);
            }
        }, null, 250, 250));
    }

    private void FinishDisconnect(int gen, string reason, string logMessage)
    {
        lock (_stateLock)
        {
            if (gen != _generation || _phase == "disconnected") return;
            _phase = "disconnected";
            _disconnectReason = reason;
            _paused = false;
            _activePairId = null;
            _reconnectSecondsLeft = 0;
            _phoneCaps = null;
        }

        // Push disconnected card outside _stateLock so virtual camera / GDI+ never nests inside WebRTC state lock.
        try { _compositor.SetLive(false); }
        catch (Exception ex) { AppLog.Warn($"[WebRTC] compositor SetLive(false) failed: {ex.Message}"); }

        try { _pairingClient.NotifyBusyState(false, null); }
        catch (Exception ex) { AppLog.Warn($"[WebRTC] NotifyBusyState(false) failed: {ex.Message}"); }

        AppendLog(logMessage, "warn");
        // Defer SIPSorcery dc.close()/pc.close() onto ThreadPool so closing never runs synchronously
        // inside SIPSorcery's own SCTP/DTLS/ICE receive callbacks (which can throw on background threads).
        TeardownSession(deferPeerClose: true);
        string snap;
        lock (_stateLock) snap = SerializeSnapshotLocked();
        DispatchSnapshot(snap);
    }

    private void StartStatsTimer(int gen)
    {
        _lastStatsBytes = Interlocked.Read(ref _rxBytes);
        _lastStatsFrames = Interlocked.Read(ref _rxFrames);
        _lastStatsTickMs = Environment.TickCount64;

        ReplaceTimer(ref _statsTimer, new System.Threading.Timer(_ =>
        {
            if (gen != _generation) return;
            try
            {
                long nowMs = Environment.TickCount64;
                double dt = Math.Max(0.1, (nowMs - _lastStatsTickMs) / 1000.0);
                long curBytes = Interlocked.Read(ref _rxBytes);
                long curFrames = Interlocked.Read(ref _rxFrames);

                double kbps = ((curBytes - _lastStatsBytes) * 8.0) / dt / 1000.0;
                double fps = (curFrames - _lastStatsFrames) / dt;

                _lastStatsBytes = curBytes;
                _lastStatsFrames = curFrames;
                _lastStatsTickMs = nowMs;

                RTCPeerConnection? pc;
                double? rtt;
                bool isLive;
                string snap;
                lock (_stateLock)
                {
                    pc = _pc;
                    rtt = _lastRttMs;
                    isLive = _phase == "live";
                    _stats.Width = Volatile.Read(ref _lastWidth);
                    _stats.Height = Volatile.Read(ref _lastHeight);
                    _stats.Fps = Math.Round(fps, 1);
                    _stats.Kbps = Math.Round(kbps);
                    _stats.Codec = "H264";
                    _stats.PacketsLost = _rtcp.PacketsLost;
                    _stats.JitterMs = _rtcp.JitterMs;
                    _stats.RttMs = rtt.HasValue ? Math.Round(rtt.Value, 1) : null;
                    _stats.LatencyMs = rtt.HasValue ? Math.Round(rtt.Value / 2.0, 1) : null;
                    snap = SerializeSnapshotLocked();
                }
                DispatchSnapshot(snap);

                if (isLive && pc is not null)
                    _rtcp.SendRemb(pc);

                if (_control.IsOpen)
                {
                    _control.SendPing(Environment.TickCount64);
                    if (rtt.HasValue)
                        _control.SendTelemetry(Math.Round(rtt.Value, 1), Math.Round(rtt.Value / 2.0, 1));
                }
            }
            catch (Exception ex)
            {
                AppLog.Warn($"[WebRTC] stats timer tick failed: {ex.Message}");
            }
        }, null, 1000, 1000));
    }

    private void StartCooldown(long durationMs)
    {
        long until = Environment.TickCount64 + Math.Max(0, durationMs);
        lock (_stateLock)
            _cooldownUntilMs = Math.Max(_cooldownUntilMs, until);

        System.Threading.Timer? createdTimer = null;
        createdTimer = new System.Threading.Timer(_ =>
        {
            int rem;
            string? snap = null;
            System.Threading.Timer? toDispose = null;
            lock (_stateLock)
            {
                rem = Math.Max(0, (int)Math.Ceiling((_cooldownUntilMs - Environment.TickCount64) / 1000.0));
                if (_cooldownSecondsLeft != rem)
                {
                    _cooldownSecondsLeft = rem;
                    snap = SerializeSnapshotLocked();
                }
                if (rem == 0 && ReferenceEquals(_cooldownTimer, createdTimer))
                {
                    toDispose = _cooldownTimer;
                    _cooldownTimer = null;
                }
            }
            DispatchSnapshot(snap);
            try { toDispose?.Dispose(); } catch { }
        }, null, 0, 250);

        ReplaceTimer(ref _cooldownTimer, createdTimer);
    }

    private static bool ContainsKeyFrameOrSps(byte[] data)
    {
        for (int i = 0; i + 4 < data.Length; i++)
        {
            if (data[i] == 0 && data[i + 1] == 0)
            {
                int naluIdx = -1;
                if (data[i + 2] == 1) naluIdx = i + 3;
                else if (data[i + 2] == 0 && data[i + 3] == 1 && i + 4 < data.Length) naluIdx = i + 4;
                if (naluIdx > 0)
                {
                    int naluType = data[naluIdx] & 0x1F;
                    if (naluType is 5 or 7) return true; // IDR or SPS
                }
            }
        }
        return false;
    }

    private static async Task WaitForIceGatheringAsync(RTCPeerConnection pc, CancellationToken ct)
    {
        if (pc.iceGatheringState == RTCIceGatheringState.complete) return;

        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void Handler(RTCIceGatheringState state)
        {
            if (state == RTCIceGatheringState.complete) tcs.TrySetResult();
        }
        pc.onicegatheringstatechange += Handler;
        try
        {
            using var reg = ct.Register(() => tcs.TrySetCanceled(ct));
            await Task.WhenAny(tcs.Task, Task.Delay(3500, ct));
        }
        finally
        {
            pc.onicegatheringstatechange -= Handler;
        }
    }

    private void SendQualityToPhone()
    {
        string preset;
        bool ll;
        lock (_stateLock)
        {
            preset = _qualityPreset;
            ll = _lowLatency;
        }
        _control.SendQuality(preset, ll);
    }

    private void SendTransformToPhone()
    {
        bool mir;
        int rot;
        string fitMode;
        lock (_stateLock)
        {
            mir = _mirrored;
            rot = _rotation;
            fitMode = _cover ? "cover" : "contain";
        }
        _control.SendTransform(mir, rot, fitMode);
    }

    private void AppendLog(string message, string level = "info")
    {
        if (level == "error") AppLog.Error($"[WebRTC] {message}");
        else if (level == "warn") AppLog.Warn($"[WebRTC] {message}");
        else AppLog.Info($"[WebRTC] {message}");

        string snap;
        lock (_stateLock)
        {
            _logs.Add(new LogEntryDto
            {
                Id = ++_logSeq,
                Time = DateTime.UtcNow.ToString("HH:mm:ss.fff"),
                Message = message,
                Level = level,
            });
            if (_logs.Count > 150) _logs.RemoveAt(0);
            snap = SerializeSnapshotLocked();
        }
        DispatchSnapshot(snap);
    }

    private void DispatchSnapshot(string? json)
    {
        if (json is null) return;
        OnSessionSnapshotJson?.Invoke(json);
    }

    private void ReplaceTimer(ref System.Threading.Timer? slot, System.Threading.Timer? next)
    {
        System.Threading.Timer? old;
        lock (_stateLock)
        {
            if (_disposed && next is not null)
            {
                try { next.Dispose(); } catch { }
                return;
            }
            old = slot;
            slot = next;
        }
        try { old?.Dispose(); } catch { }
    }

    private string SerializeSnapshotLocked()
    {
        var snap = new SessionSnapshotDto
        {
            Phase = _phase,
            PhoneUrl = _phoneUrl,
            SecondsLeft = _secondsLeft,
            ReconnectSecondsLeft = _reconnectSecondsLeft,
            CooldownSecondsLeft = _cooldownSecondsLeft,
            IsRateLimited = _isRateLimited,
            ErrorMessage = _errorMessage,
            DisconnectReason = _disconnectReason,
            ActivePairId = (_phase == "live" || _phase == "reconnecting") ? _activePairId : null,
            Paused = _paused,
            HasSyncedSettings = _hasSyncedSettings,
            ActiveQualityPreset = _qualityPreset,
            ActiveLowLatency = _lowLatency,
            ActiveMirrored = _mirrored,
            ActiveRotation = _rotation,
            ActiveFitMode = _cover ? "cover" : "contain",
            PhoneCaps = _phoneCaps,
            Stats = _stats,
            Logs = [.. _logs],
        };
        return JsonSerializer.Serialize(snap, AppJsonContext.Default.SessionSnapshotDto);
    }

    private void TeardownSession(bool deferPeerClose = false)
    {
        System.Threading.Timer? tStats;
        System.Threading.Timer? tCount;
        System.Threading.Timer? tReconn;
        System.Threading.Timer? tLan;
        CancellationTokenSource? oldCts;
        RTCPeerConnection? oldPc;

        lock (_stateLock)
        {
            tStats = _statsTimer; _statsTimer = null;
            tCount = _countdownTimer; _countdownTimer = null;
            tReconn = _reconnectTimer; _reconnectTimer = null;
            tLan = _lanTimeoutTimer; _lanTimeoutTimer = null;
            _pendingKnock = null;
            oldCts = _sessionCts; _sessionCts = null;
            oldPc = _pc; _pc = null;
        }

        try { tStats?.Dispose(); } catch { }
        try { tCount?.Dispose(); } catch { }
        try { tReconn?.Dispose(); } catch { }
        try { tLan?.Dispose(); } catch { }

        _control.Detach(deferClose: deferPeerClose);
        try { oldCts?.Cancel(); } catch { }
        try { oldCts?.Dispose(); } catch { }

        if (oldPc is not null)
        {
            if (deferPeerClose)
            {
                _ = Task.Run(() =>
                {
                    try { oldPc.close(); } catch { }
                });
            }
            else
            {
                try { oldPc.close(); } catch { }
            }
        }
    }

    public void Dispose()
    {
        System.Threading.Timer? tCooldown;
        lock (_stateLock)
        {
            if (_disposed) return;
            _disposed = true;
            tCooldown = _cooldownTimer;
            _cooldownTimer = null;
        }
        Interlocked.Increment(ref _generation);
        try { tCooldown?.Dispose(); } catch { }
        _pairingClient.Dispose();
        TeardownSession();
        _decoder.Dispose();
    }
}
