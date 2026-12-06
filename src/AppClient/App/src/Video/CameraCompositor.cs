namespace Webmera.App;

/// <summary>
/// Single canonical 16:9 NV12 frame producer for Webmera.
/// Applies Mirror, Rotation (0/90/180/270), and Fit/Cover ONCE via <see cref="Nv12Scaler"/>
/// and delivers the exact same canonical NV12 frame to BOTH the Windows "Webmera" virtual camera
/// AND the desktop preview server.
/// </summary>
internal sealed class CameraCompositor
{
    private readonly VirtualCameraService _vcam;
    private readonly PreviewStreamServer _preview;
    private readonly object _lock = new();

    private readonly byte[] _outBuf = new byte[1920 * 1080 * 3 / 2];
    private bool _mirrored;
    private int _rotation;
    private bool _cover;
    private bool _paused;

    public CameraCompositor(VirtualCameraService vcam, PreviewStreamServer preview)
    {
        _vcam = vcam;
        _preview = preview;
        _preview.OnClientConnected += PushPausedCardIfPaused;
    }

    public void SetTransform(bool mirrored, int rotation, bool cover)
    {
        int normRot = ((rotation % 360) + 360) % 360;
        if (normRot is not (0 or 90 or 180 or 270)) normRot = 0;

        bool paused;
        lock (_lock)
        {
            _mirrored = mirrored;
            _rotation = normRot;
            _cover = cover;
            paused = _paused;
        }

        _vcam.SetMirrored(mirrored);
        _vcam.SetRotation(normRot);
        if (paused) PushPausedCardToPreview();
    }

    public void SetTheme(bool isDark)
    {
        _vcam.SetTheme(isDark);
        bool paused;
        lock (_lock) paused = _paused;
        if (paused) PushPausedCardToPreview();
    }

    public void SetLanguage(string lang)
    {
        _vcam.SetLanguage(lang);
        bool paused;
        lock (_lock) paused = _paused;
        if (paused) PushPausedCardToPreview();
    }

    public void UpdateHtmlStatusCard(StatusCardKind kind, bool isDark, string lang, byte[] pngBytes)
    {
        bool updatedActive = _vcam.UpdateHtmlCardPng(kind, isDark, lang, pngBytes);
        bool paused;
        lock (_lock) paused = _paused;
        if (paused && (updatedActive || kind == StatusCardKind.Paused))
            PushPausedCardToPreview();
    }

    public void SetLive(bool isLive, bool keepPaused = false)
    {
        bool paused;
        lock (_lock)
        {
            if (!isLive && !keepPaused) _paused = false;
            paused = _paused;
        }
        _vcam.SetStreamLive(isLive, keepPaused);
        if (paused) PushPausedCardToPreview();
    }

    public void SetPaused(bool paused)
    {
        lock (_lock) _paused = paused;
        byte[] card = _vcam.SetPaused(paused);
        if (paused)
        {
            _preview.TryPushNv12(card, StatusCardRenderer.Width, StatusCardRenderer.Height, priority: true);
        }
    }

    public void PushPausedCardIfPaused()
    {
        bool paused;
        lock (_lock) paused = _paused;
        if (paused) PushPausedCardToPreview();
    }

    private void PushPausedCardToPreview()
    {
        byte[] card = _vcam.GetCurrentStatusCardNv12();
        _preview.TryPushNv12(card, StatusCardRenderer.Width, StatusCardRenderer.Height, priority: true);
    }

    public unsafe void PushDecodedNv12(
        ReadOnlySpan<byte> srcNv12,
        int srcW,
        int srcH,
        int srcStride,
        int srcPlaneH,
        bool isFullRange = false)
    {
        if (srcW <= 0 || srcH <= 0 || srcStride < srcW || srcPlaneH < srcH)
            return;

        // Canonical 16:9 output: 1920x1080 when source long side >= 1600, otherwise 1280x720
        int longSide = Math.Max(srcW, srcH);
        int outW = longSide >= 1600 ? 1920 : 1280;
        int outH = longSide >= 1600 ? 1080 : 720;
        int outBytes = outW * outH * 3 / 2;

        lock (_lock)
        {
            // While paused, keep displaying the M3 "Camera paused" card instead of black disabled-track frames
            if (_paused)
            {
                PushPausedCardToPreview();
                return;
            }
            // Direct zero-copy fast path when already canonical 16:9 limited-range with tight stride & no transform
            if (!isFullRange && !_mirrored && _rotation == 0 && srcW == outW && srcH == outH && srcStride == outW && srcPlaneH == outH)
            {
                ReadOnlySpan<byte> direct = srcNv12[..outBytes];
                _vcam.WriteLiveNv12Frame(direct, outW, outH);
                _preview.TryPushNv12(direct, outW, outH);
                return;
            }

            fixed (byte* srcPtr = srcNv12)
            fixed (byte* dstPtr = _outBuf)
            {
                Nv12Scaler.Composite(
                    srcPtr, srcW, srcH, srcStride, srcPlaneH,
                    dstPtr, outW, outH,
                    _mirrored, _rotation, _cover, isFullRange);

                if (isFullRange)
                    Nv12Scaler.ConvertFullToLimitedInPlace(dstPtr, outW, outH);
            }

            ReadOnlySpan<byte> canonical = _outBuf.AsSpan(0, outBytes);
            _vcam.WriteLiveNv12Frame(canonical, outW, outH);
            _preview.TryPushNv12(canonical, outW, outH);
        }
    }
}
