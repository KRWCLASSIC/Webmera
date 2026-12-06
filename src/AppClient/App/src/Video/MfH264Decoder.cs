using System.Runtime.InteropServices;
using static Webmera.App.MfNativeInterop;

namespace Webmera.App;

/// <summary>
/// Zero-dependency hardware/inbox H.264 Annex-B decoder using Windows Media Foundation
/// (CLSID_CMSH264DecoderMFT) in low-latency mode, outputting native NV12 frames.
/// </summary>
internal sealed unsafe class MfH264Decoder : IDisposable
{
    private readonly object _lock = new();
    private nint _mft;
    private bool _mfStarted;
    private bool _disposed;

    private int _planeWidth = 1280;
    private int _planeHeight = 720;
    private int _displayWidth = 1280;
    private int _displayHeight = 720;
    private int _stride = 1280;
    private bool _isFullRange;
    private uint _yuvMatrix;
    private bool _mftProvidesSamples;
    private uint _outputBufferSize;
    private long _sampleIndex;

    public bool IsFullRange => Volatile.Read(ref _isFullRange);

    public bool Initialize(out string error)
    {
        error = string.Empty;
        lock (_lock)
        {
            if (_disposed)
            {
                error = "Decoder disposed.";
                return false;
            }
            if (_mft != 0) return true;

            try
            {
                if (!_mfStarted)
                {
                    int mfHr = MFStartup(MF_VERSION, 0);
                    if (mfHr < 0)
                    {
                        error = $"MFStartup failed (0x{mfHr:X8})";
                        return false;
                    }
                    _mfStarted = true;
                }

                int hr = CoCreateInstance(in CLSID_CMSH264DecoderMFT, 0, CLSCTX_INPROC_SERVER, in IID_IMFTransform, out nint mft);
                if (hr < 0 || mft == 0)
                {
                    error = $"Windows H.264 decoder is unavailable (0x{hr:X8}). On Windows N/KN editions, install the Media Feature Pack.";
                    return false;
                }
                _mft = mft;

                // Enable low-latency decoding (no B-frame reordering delay)
                if (Mft_GetAttributes(_mft, out nint attrs) >= 0 && attrs != 0)
                {
                    Attr_SetUINT32(attrs, in CODECAPI_AVLowLatencyMode, 1);
                    Marshal.Release(attrs);
                }

                hr = MFCreateMediaType(out nint inType);
                if (hr < 0)
                {
                    error = $"MFCreateMediaType failed (0x{hr:X8})";
                    ReleaseMftLocked();
                    return false;
                }
                try
                {
                    Attr_SetGUID(inType, in MF_MT_MAJOR_TYPE, in MFMediaType_Video);
                    Attr_SetGUID(inType, in MF_MT_SUBTYPE, in MFVideoFormat_H264);
                    hr = Mft_SetInputType(_mft, 0, inType, 0);
                    if (hr < 0)
                    {
                        error = $"H.264 MFT SetInputType failed (0x{hr:X8})";
                        ReleaseMftLocked();
                        return false;
                    }
                }
                finally
                {
                    Marshal.Release(inType);
                }

                if (!NegotiateOutputNv12Locked(out error))
                {
                    ReleaseMftLocked();
                    return false;
                }

                Mft_ProcessMessage(_mft, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0);
                Mft_ProcessMessage(_mft, MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);
                return true;
            }
            catch (DllNotFoundException)
            {
                ReleaseMftLocked();
                error = "Windows Media Foundation (mfplat.dll) is missing. Install the Windows Media Feature Pack.";
                return false;
            }
            catch (Exception ex)
            {
                ReleaseMftLocked();
                error = $"H.264 decoder initialization failed: {ex.Message}";
                return false;
            }
        }
    }

    private void ReleaseMftLocked()
    {
        if (_mft != 0)
        {
            Marshal.Release(_mft);
            _mft = 0;
        }
    }

    public void Flush()
    {
        lock (_lock)
        {
            if (_mft != 0)
                Mft_ProcessMessage(_mft, MFT_MESSAGE_COMMAND_FLUSH, 0);
        }
    }

    public void DecodeAccessUnit(
        ReadOnlySpan<byte> annexB,
        Action<ReadOnlySpan<byte>, int, int, int, int> onNv12Frame)
    {
        if (annexB.Length < 4) return;

        lock (_lock)
        {
            if (_disposed || _mft == 0) return;

            if (MFCreateSample(out nint inSample) < 0) return;
            try
            {
                if (MFCreateMemoryBuffer((uint)annexB.Length, out nint inBuf) < 0) return;
                try
                {
                    if (Buffer_Lock(inBuf, out byte* dst, out _, out _) < 0) return;
                    try
                    {
                        fixed (byte* src = annexB)
                            Buffer.MemoryCopy(src, dst, annexB.Length, annexB.Length);
                    }
                    finally
                    {
                        Buffer_Unlock(inBuf);
                    }
                    Buffer_SetCurrentLength(inBuf, (uint)annexB.Length);
                    Sample_AddBuffer(inSample, inBuf);
                }
                finally
                {
                    Marshal.Release(inBuf);
                }

                long pts = (_sampleIndex++) * 166_667L;
                Sample_SetSampleTime(inSample, pts);
                Sample_SetSampleDuration(inSample, 166_667L);

                int hr = Mft_ProcessInput(_mft, 0, inSample, 0);
                if (hr < 0)
                {
                    // Drain any pending outputs first, then retry input once
                    DrainOutputsLocked(onNv12Frame);
                    Mft_ProcessInput(_mft, 0, inSample, 0);
                }
            }
            finally
            {
                Marshal.Release(inSample);
            }

            DrainOutputsLocked(onNv12Frame);
        }
    }

    private void DrainOutputsLocked(Action<ReadOnlySpan<byte>, int, int, int, int> onNv12Frame)
    {
        for (int iter = 0; iter < 16; iter++)
        {
            nint outSample = 0;
            if (!_mftProvidesSamples)
            {
                uint allocSize = Math.Max(_outputBufferSize, (uint)(_stride * _planeHeight * 3 / 2));
                if (MFCreateSample(out outSample) < 0) return;
                if (MFCreateMemoryBuffer(allocSize, out nint outBuf) < 0)
                {
                    Marshal.Release(outSample);
                    return;
                }
                Sample_AddBuffer(outSample, outBuf);
                Marshal.Release(outBuf);
            }

            var outData = new MFT_OUTPUT_DATA_BUFFER
            {
                dwStreamID = 0,
                pSample = outSample,
                dwStatus = 0,
                pEvents = 0,
            };

            int hr = Mft_ProcessOutput(_mft, 0, 1, ref outData, out _);

            if (outData.pEvents != 0)
                Marshal.Release(outData.pEvents);

            if (hr == MF_E_TRANSFORM_STREAM_CHANGE)
            {
                if (outSample != 0) Marshal.Release(outSample);
                if (!NegotiateOutputNv12Locked(out _))
                    return;
                continue;
            }

            if (hr == MF_E_TRANSFORM_NEED_MORE_INPUT || hr < 0)
            {
                if (outSample != 0) Marshal.Release(outSample);
                return;
            }

            nint produced = outData.pSample;
            if (produced != 0)
            {
                try
                {
                    if (Sample_ConvertToContiguousBuffer(produced, out nint buf) >= 0 && buf != 0)
                    {
                        try
                        {
                            if (Buffer_Lock(buf, out byte* data, out _, out uint curLen) >= 0 && data is not null)
                            {
                                try
                                {
                                    int minNeeded = _stride * _planeHeight + _stride * (_displayHeight / 2);
                                    if (curLen >= minNeeded && _displayWidth > 0 && _displayHeight > 0)
                                    {
                                        onNv12Frame(
                                            new ReadOnlySpan<byte>(data, (int)curLen),
                                            _displayWidth,
                                            _displayHeight,
                                            _stride,
                                            _planeHeight);
                                    }
                                }
                                finally
                                {
                                    Buffer_Unlock(buf);
                                }
                            }
                        }
                        finally
                        {
                            Marshal.Release(buf);
                        }
                    }
                }
                finally
                {
                    Marshal.Release(produced);
                }
            }
        }
    }

    private bool NegotiateOutputNv12Locked(out string error)
    {
        error = string.Empty;
        for (uint idx = 0; idx < 32; idx++)
        {
            int hr = Mft_GetOutputAvailableType(_mft, 0, idx, out nint mt);
            if (hr == MF_E_NO_MORE_TYPES || hr < 0) break;

            try
            {
                if (Attr_GetGUID(mt, in MF_MT_SUBTYPE, out Guid subtype) >= 0 && subtype == MFVideoFormat_NV12)
                {
                    hr = Mft_SetOutputType(_mft, 0, mt, 0);
                    if (hr < 0)
                    {
                        error = $"H.264 MFT SetOutputType(NV12) failed (0x{hr:X8})";
                        return false;
                    }

                    ReadOutputFormatLocked(mt);
                    if (Mft_GetOutputStreamInfo(_mft, 0, out MFT_OUTPUT_STREAM_INFO info) >= 0)
                    {
                        _mftProvidesSamples = (info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES) != 0;
                        _outputBufferSize = info.cbSize;
                    }
                    return true;
                }
            }
            finally
            {
                Marshal.Release(mt);
            }
        }

        error = "Windows H.264 MFT did not offer NV12 output.";
        return false;
    }

    private void ReadOutputFormatLocked(nint mt)
    {
        if (Attr_GetUINT64(mt, in MF_MT_FRAME_SIZE, out ulong packedSize) >= 0)
        {
            int w = (int)(packedSize >> 32);
            int h = (int)(packedSize & 0xFFFFFFFF);
            if (w > 0 && h > 0)
            {
                _planeWidth = w;
                _planeHeight = h;
                _displayWidth = w;
                _displayHeight = h;
                _stride = w;
            }
        }

        if (Attr_GetUINT32(mt, in MF_MT_DEFAULT_STRIDE, out uint strideU) >= 0)
        {
            int stride = unchecked((int)strideU);
            if (stride > 0) _stride = stride;
        }

        // Handle 1080p streams decoded as 1088 macroblock height
        MFVideoArea area = default;
        if (Attr_GetBlob(mt, in MF_MT_MINIMUM_DISPLAY_APERTURE, (byte*)&area, (uint)sizeof(MFVideoArea)) >= 0)
        {
            if (area.AreaWidth > 0 && area.AreaWidth <= _planeWidth &&
                area.AreaHeight > 0 && area.AreaHeight <= _planeHeight)
            {
                _displayWidth = area.AreaWidth;
                _displayHeight = area.AreaHeight;
            }
        }

        uint nominalRange = 0;
        Attr_GetUINT32(mt, in MF_MT_VIDEO_NOMINAL_RANGE, out nominalRange);
        Attr_GetUINT32(mt, in MF_MT_YUV_MATRIX, out uint matrix);
        Volatile.Write(ref _isFullRange, nominalRange == MFNominalRange_0_255);
        _yuvMatrix = matrix;

        AppLog.Info(
            $"[H264] output format: {_displayWidth}x{_displayHeight} (plane {_planeWidth}x{_planeHeight}, stride {_stride}, range={nominalRange}, matrix={_yuvMatrix})");
    }

    public void Dispose()
    {
        lock (_lock)
        {
            if (_disposed) return;
            _disposed = true;
            if (_mft != 0)
            {
                Marshal.Release(_mft);
                _mft = 0;
            }
            if (_mfStarted)
            {
                _mfStarted = false;
                try { MFShutdown(); } catch { }
            }
        }
    }
}
