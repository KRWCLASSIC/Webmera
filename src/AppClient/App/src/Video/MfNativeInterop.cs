using System.Runtime.InteropServices;

namespace Webmera.App;

/// <summary>
/// Media Foundation GUIDs, native structs, P/Invokes, and COM vtable helpers
/// used by <see cref="MfH264Decoder"/> for zero-dependency NativeAOT H.264 decoding.
/// </summary>
internal static unsafe class MfNativeInterop
{
    public const uint CLSCTX_INPROC_SERVER = 0x1;
    public const uint MF_VERSION = 0x00020070;

    public const int MF_E_TRANSFORM_STREAM_CHANGE = unchecked((int)0xC00D6D61);
    public const int MF_E_TRANSFORM_NEED_MORE_INPUT = unchecked((int)0xC00D6D72);
    public const int MF_E_NO_MORE_TYPES = unchecked((int)0xC00D36B9);

    public const uint MFT_MESSAGE_COMMAND_FLUSH = 0x0;
    public const uint MFT_MESSAGE_NOTIFY_BEGIN_STREAMING = 0x10000000;
    public const uint MFT_MESSAGE_NOTIFY_START_OF_STREAM = 0x10000003;
    public const uint MFT_OUTPUT_STREAM_PROVIDES_SAMPLES = 0x100;

    public static readonly Guid CLSID_CMSH264DecoderMFT = new("62CE7E72-4C71-4D20-B15D-452831A87D9D");
    public static readonly Guid IID_IMFTransform = new("BF94C121-5B05-4E6F-8000-BA598961414D");

    public static readonly Guid MFMediaType_Video = new(0x73646976, 0x0000, 0x0010, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71);
    public static readonly Guid MFVideoFormat_H264 = new(0x34363248, 0x0000, 0x0010, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71);
    public static readonly Guid MFVideoFormat_NV12 = new(0x3231564E, 0x0000, 0x0010, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71);

    public static readonly Guid MF_MT_MAJOR_TYPE = new(0x48eba18e, 0xf8c9, 0x4687, 0xbf, 0x11, 0x0a, 0x74, 0xc9, 0xf9, 0x6a, 0x8f);
    public static readonly Guid MF_MT_SUBTYPE = new(0xf7e34c9a, 0x42e8, 0x4714, 0xb7, 0x4b, 0xcb, 0x29, 0xd7, 0x2c, 0x35, 0xe5);
    public static readonly Guid MF_MT_FRAME_SIZE = new(0x1652c33d, 0xd6b2, 0x4012, 0xb8, 0x34, 0x72, 0x03, 0x08, 0x49, 0xa3, 0x7d);
    public static readonly Guid MF_MT_DEFAULT_STRIDE = new(0x644b4e48, 0x1e02, 0x4516, 0xb0, 0xeb, 0xc0, 0x1c, 0xa9, 0xd4, 0x9a, 0xc6);
    public static readonly Guid MF_MT_MINIMUM_DISPLAY_APERTURE = new(0xd7388766, 0x18fe, 0x48c6, 0xa1, 0x77, 0xee, 0x89, 0x48, 0x67, 0xc8, 0xc4);
    public static readonly Guid MF_MT_VIDEO_NOMINAL_RANGE = new("c21b8ee5-b956-4071-8daf-325edf5cab11");
    public static readonly Guid MF_MT_YUV_MATRIX = new("3e23d450-2c75-4d25-a00e-b91670d12327");
    public static readonly Guid CODECAPI_AVLowLatencyMode = new("9C27891A-ED7A-40E1-88E8-B22727A024EE");

    public const uint MFNominalRange_0_255 = 1;
    public const uint MFNominalRange_16_235 = 2;

    [StructLayout(LayoutKind.Sequential)]
    public struct MFT_OUTPUT_STREAM_INFO
    {
        public uint dwFlags;
        public uint cbSize;
        public uint cbAlignment;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MFT_OUTPUT_DATA_BUFFER
    {
        public uint dwStreamID;
        public nint pSample;
        public uint dwStatus;
        public nint pEvents;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MFVideoArea
    {
        public short OffsetXFract;
        public short OffsetXVal;
        public short OffsetYFract;
        public short OffsetYVal;
        public int AreaWidth;
        public int AreaHeight;
    }

    [DllImport("ole32.dll")]
    public static extern int CoCreateInstance(in Guid rclsid, nint pUnkOuter, uint dwClsContext, in Guid riid, out nint ppv);

    [DllImport("mfplat.dll")]
    public static extern int MFStartup(uint version, uint dwFlags);

    [DllImport("mfplat.dll")]
    public static extern int MFShutdown();

    [DllImport("mfplat.dll")]
    public static extern int MFCreateMediaType(out nint ppMFType);

    [DllImport("mfplat.dll")]
    public static extern int MFCreateSample(out nint ppIMFSample);

    [DllImport("mfplat.dll")]
    public static extern int MFCreateMemoryBuffer(uint cbMaxLength, out nint ppBuffer);

    // Direct COM vtable helpers (verified from Windows SDK 10.0.22621.0 headers)
    public static int Mft_GetOutputStreamInfo(nint mft, uint id, out MFT_OUTPUT_STREAM_INFO info)
    {
        fixed (MFT_OUTPUT_STREAM_INFO* p = &info)
            return ((delegate* unmanaged[Stdcall]<nint, uint, MFT_OUTPUT_STREAM_INFO*, int>)(*(void***)mft)[7])(mft, id, p);
    }

    public static int Mft_GetAttributes(nint mft, out nint attrs)
    {
        fixed (nint* p = &attrs)
            return ((delegate* unmanaged[Stdcall]<nint, nint*, int>)(*(void***)mft)[8])(mft, p);
    }

    public static int Mft_GetOutputAvailableType(nint mft, uint id, uint typeIndex, out nint mt)
    {
        fixed (nint* p = &mt)
            return ((delegate* unmanaged[Stdcall]<nint, uint, uint, nint*, int>)(*(void***)mft)[14])(mft, id, typeIndex, p);
    }

    public static int Mft_SetInputType(nint mft, uint id, nint mt, uint flags) =>
        ((delegate* unmanaged[Stdcall]<nint, uint, nint, uint, int>)(*(void***)mft)[15])(mft, id, mt, flags);

    public static int Mft_SetOutputType(nint mft, uint id, nint mt, uint flags) =>
        ((delegate* unmanaged[Stdcall]<nint, uint, nint, uint, int>)(*(void***)mft)[16])(mft, id, mt, flags);

    public static int Mft_ProcessMessage(nint mft, uint msg, nuint param) =>
        ((delegate* unmanaged[Stdcall]<nint, uint, nuint, int>)(*(void***)mft)[23])(mft, msg, param);

    public static int Mft_ProcessInput(nint mft, uint id, nint sample, uint flags) =>
        ((delegate* unmanaged[Stdcall]<nint, uint, nint, uint, int>)(*(void***)mft)[24])(mft, id, sample, flags);

    public static int Mft_ProcessOutput(nint mft, uint flags, uint count, ref MFT_OUTPUT_DATA_BUFFER buffers, out uint status)
    {
        fixed (MFT_OUTPUT_DATA_BUFFER* pBuf = &buffers)
        fixed (uint* pStatus = &status)
            return ((delegate* unmanaged[Stdcall]<nint, uint, uint, MFT_OUTPUT_DATA_BUFFER*, uint*, int>)(*(void***)mft)[25])(mft, flags, count, pBuf, pStatus);
    }

    public static int Attr_GetUINT32(nint attrs, in Guid key, out uint val)
    {
        fixed (Guid* k = &key) fixed (uint* v = &val)
            return ((delegate* unmanaged[Stdcall]<nint, Guid*, uint*, int>)(*(void***)attrs)[7])(attrs, k, v);
    }

    public static int Attr_GetUINT64(nint attrs, in Guid key, out ulong val)
    {
        fixed (Guid* k = &key) fixed (ulong* v = &val)
            return ((delegate* unmanaged[Stdcall]<nint, Guid*, ulong*, int>)(*(void***)attrs)[8])(attrs, k, v);
    }

    public static int Attr_GetGUID(nint attrs, in Guid key, out Guid val)
    {
        fixed (Guid* k = &key) fixed (Guid* v = &val)
            return ((delegate* unmanaged[Stdcall]<nint, Guid*, Guid*, int>)(*(void***)attrs)[10])(attrs, k, v);
    }

    public static int Attr_GetBlob(nint attrs, in Guid key, byte* buf, uint size)
    {
        fixed (Guid* k = &key)
            return ((delegate* unmanaged[Stdcall]<nint, Guid*, byte*, uint, nint, int>)(*(void***)attrs)[15])(attrs, k, buf, size, 0);
    }

    public static int Attr_SetUINT32(nint attrs, in Guid key, uint val)
    {
        fixed (Guid* k = &key)
            return ((delegate* unmanaged[Stdcall]<nint, Guid*, uint, int>)(*(void***)attrs)[21])(attrs, k, val);
    }

    public static int Attr_SetGUID(nint attrs, in Guid key, in Guid val)
    {
        fixed (Guid* k = &key) fixed (Guid* v = &val)
            return ((delegate* unmanaged[Stdcall]<nint, Guid*, Guid*, int>)(*(void***)attrs)[24])(attrs, k, v);
    }

    public static int Sample_SetSampleTime(nint sample, long hns) =>
        ((delegate* unmanaged[Stdcall]<nint, long, int>)(*(void***)sample)[36])(sample, hns);

    public static int Sample_SetSampleDuration(nint sample, long hns) =>
        ((delegate* unmanaged[Stdcall]<nint, long, int>)(*(void***)sample)[38])(sample, hns);

    public static int Sample_ConvertToContiguousBuffer(nint sample, out nint buf)
    {
        fixed (nint* p = &buf)
            return ((delegate* unmanaged[Stdcall]<nint, nint*, int>)(*(void***)sample)[41])(sample, p);
    }

    public static int Sample_AddBuffer(nint sample, nint buf) =>
        ((delegate* unmanaged[Stdcall]<nint, nint, int>)(*(void***)sample)[42])(sample, buf);

    public static int Buffer_Lock(nint buf, out byte* data, out uint maxLen, out uint curLen)
    {
        fixed (byte** d = &data) fixed (uint* m = &maxLen) fixed (uint* c = &curLen)
            return ((delegate* unmanaged[Stdcall]<nint, byte**, uint*, uint*, int>)(*(void***)buf)[3])(buf, d, m, c);
    }

    public static int Buffer_Unlock(nint buf) =>
        ((delegate* unmanaged[Stdcall]<nint, int>)(*(void***)buf)[4])(buf);

    public static int Buffer_SetCurrentLength(nint buf, uint len) =>
        ((delegate* unmanaged[Stdcall]<nint, uint, int>)(*(void***)buf)[6])(buf, len);
}
