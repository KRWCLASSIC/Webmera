namespace Webmera.App;

/// <summary>
/// High-performance 8-bit fixed-point bilinear NV12 scaler & transformer supporting
/// 0/90/180/270-degree rotation, horizontal mirror, Fit/Cover aspect mapping, and
/// exact lossless row-copy fast paths for unscaled 16:9 frames (including 1088-padded 1080p).
/// </summary>
internal static unsafe class Nv12Scaler
{
    private static readonly byte[] FullToLimitedY = BuildLut(16.0, 219.0);
    private static readonly byte[] FullToLimitedUv = BuildLut(16.0, 224.0);

    private static byte[] BuildLut(double offset, double span)
    {
        var lut = new byte[256];
        for (int i = 0; i < 256; i++)
            lut[i] = (byte)Math.Clamp((int)Math.Round(offset + i * span / 255.0), 0, 255);
        return lut;
    }

    /// <summary>
    /// Converts a tightly packed full-range (0..255) NV12 frame in-place to studio limited-range
    /// (Y: 16..235, UV: 16..240) so Windows virtual camera consumers and the PC preview don't crush blacks.
    /// </summary>
    public static void ConvertFullToLimitedInPlace(byte* nv12, int width, int height)
    {
        int yBytes = width * height;
        int uvBytes = yBytes >> 1;

        fixed (byte* yLut = FullToLimitedY)
        fixed (byte* uvLut = FullToLimitedUv)
        {
            for (int i = 0; i < yBytes; i++)
                nv12[i] = yLut[nv12[i]];

            byte* uv = nv12 + yBytes;
            for (int i = 0; i < uvBytes; i++)
                uv[i] = uvLut[uv[i]];
        }
    }

    private struct BilinearTap
    {
        public int I0;
        public int I1;
        public int W0;
        public int W1;
    }

    /// <summary>
    /// Fast lossless row copy when dimensions match and no mirror/rotation is applied
    /// (handles padded decoder stride or macroblock plane height such as 1920x1088 -> 1920x1080).
    /// </summary>
    public static void CopyTight(
        byte* src, int width, int height, int srcStride, int srcPlaneH,
        byte* dst)
    {
        int yBytes = width * height;
        byte* srcUv = src + srcStride * srcPlaneH;
        byte* dstUv = dst + yBytes;
        int uvRows = height >> 1;

        if (srcStride == width)
        {
            Buffer.MemoryCopy(src, dst, yBytes, yBytes);
            int uvBytes = width * uvRows;
            Buffer.MemoryCopy(srcUv, dstUv, uvBytes, uvBytes);
            return;
        }

        for (int y = 0; y < height; y++)
            Buffer.MemoryCopy(src + y * srcStride, dst + y * width, width, width);

        for (int y = 0; y < uvRows; y++)
            Buffer.MemoryCopy(srcUv + y * srcStride, dstUv + y * width, width, width);
    }

    /// <summary>
    /// Scales, rotates (0/90/180/270), mirrors, and letterboxes/crops a source NV12 frame
    /// into a tightly packed canonical NV12 output buffer using 8-bit fixed-point bilinear interpolation.
    /// </summary>
    public static void Composite(
        byte* src, int srcW, int srcH, int srcStride, int srcPlaneH,
        byte* dst, int outW, int outH,
        bool mirrored, int rotation, bool cover, bool isFullRange = false)
    {
        if (outW <= 0 || outH <= 0 || outW > 3840 || outH > 2160)
            return;

        if (!mirrored && rotation == 0 && srcW == outW && srcH == outH)
        {
            CopyTight(src, outW, outH, srcStride, srcPlaneH, dst);
            return;
        }

        int effW = (rotation == 90 || rotation == 270) ? srcH : srcW;
        int effH = (rotation == 90 || rotation == 270) ? srcW : srcH;

        double outAspect = (double)outW / outH;
        double srcAspect = (double)effW / effH;

        double scaleX = 1.0;
        double scaleY = 1.0;
        if (cover)
        {
            if (srcAspect > outAspect) scaleX = outAspect / srcAspect;
            else scaleY = srcAspect / outAspect;
        }
        else
        {
            if (srcAspect > outAspect) scaleY = srcAspect / outAspect;
            else scaleX = outAspect / srcAspect;
        }

        int yCount = outW * outH;
        byte* srcUv = src + srcStride * srcPlaneH;
        byte* dstUv = dst + yCount;

        // Clear to black for letterbox/pillarbox regions (0 if full-range will be remapped to 16)
        new Span<byte>(dst, yCount).Fill(isFullRange ? (byte)0 : (byte)16);
        new Span<byte>(dstUv, yCount >> 1).Fill(128);

        // Compute active output bounding box in [0..outW), [0..outH) so we skip black bars entirely
        double halfActiveW = 0.5 / scaleX;
        double halfActiveH = 0.5 / scaleY;
        int minX = Math.Clamp((int)Math.Floor((0.5 - halfActiveW) * outW), 0, outW);
        int maxX = Math.Clamp((int)Math.Ceiling((0.5 + halfActiveW) * outW), 0, outW);
        int minY = Math.Clamp((int)Math.Floor((0.5 - halfActiveH) * outH), 0, outH);
        int maxY = Math.Clamp((int)Math.Ceiling((0.5 + halfActiveH) * outH), 0, outH);

        // Make bounds even for clean UV alignment
        minX &= ~1;
        minY &= ~1;
        maxX = Math.Min(outW, (maxX + 1) & ~1);
        maxY = Math.Min(outH, (maxY + 1) & ~1);

        int uvOutW = outW >> 1;
        int uvOutH = outH >> 1;
        int uvSrcW = srcW >> 1;
        int uvSrcH = srcH >> 1;
        int uvMinX = minX >> 1;
        int uvMaxX = maxX >> 1;
        int uvMinY = minY >> 1;
        int uvMaxY = maxY >> 1;

        BilinearTap* xTaps = stackalloc BilinearTap[outW];
        BilinearTap* yTaps = stackalloc BilinearTap[outH];
        BilinearTap* uvXTaps = stackalloc BilinearTap[uvOutW];
        BilinearTap* uvYTaps = stackalloc BilinearTap[uvOutH];

        if (rotation == 0 || rotation == 180)
        {
            bool flipX = mirrored ^ (rotation == 180);
            bool flipY = rotation == 180;

            FillTaps(xTaps, minX, maxX, outW, srcW, scaleX, flipX);
            FillTaps(yTaps, minY, maxY, outH, srcH, scaleY, flipY);

            // Y plane (8-bit fixed-point bilinear)
            for (int y = minY; y < maxY; y++)
            {
                BilinearTap yt = yTaps[y];
                if (yt.I0 < 0) continue;

                byte* sRow0 = src + yt.I0 * srcStride;
                byte* sRow1 = src + yt.I1 * srcStride;
                byte* dRow = dst + y * outW;
                int wy0 = yt.W0;
                int wy1 = yt.W1;

                for (int x = minX; x < maxX; x++)
                {
                    BilinearTap xt = xTaps[x];
                    if (xt.I0 < 0) continue;

                    int y00 = sRow0[xt.I0];
                    int y10 = sRow0[xt.I1];
                    int y01 = sRow1[xt.I0];
                    int y11 = sRow1[xt.I1];

                    int val = (y00 * xt.W0 * wy0 + y10 * xt.W1 * wy0 + y01 * xt.W0 * wy1 + y11 * xt.W1 * wy1 + 32768) >> 16;
                    dRow[x] = (byte)val;
                }
            }

            // UV plane (8-bit fixed-point bilinear on interleaved U/V pairs)
            if (uvSrcW > 0 && uvSrcH > 0)
            {
                FillTaps(uvXTaps, uvMinX, uvMaxX, uvOutW, uvSrcW, scaleX, flipX);
                FillTaps(uvYTaps, uvMinY, uvMaxY, uvOutH, uvSrcH, scaleY, flipY);

                for (int cy = uvMinY; cy < uvMaxY; cy++)
                {
                    BilinearTap yt = uvYTaps[cy];
                    if (yt.I0 < 0) continue;

                    byte* sRow0 = srcUv + yt.I0 * srcStride;
                    byte* sRow1 = srcUv + yt.I1 * srcStride;
                    byte* dRow = dstUv + cy * outW;
                    int wy0 = yt.W0;
                    int wy1 = yt.W1;

                    for (int cx = uvMinX; cx < uvMaxX; cx++)
                    {
                        BilinearTap xt = uvXTaps[cx];
                        if (xt.I0 < 0) continue;

                        int o0 = xt.I0 << 1;
                        int o1 = xt.I1 << 1;
                        int wx0 = xt.W0;
                        int wx1 = xt.W1;

                        int uTop = sRow0[o0] * wx0 + sRow0[o1] * wx1;
                        int uBot = sRow1[o0] * wx0 + sRow1[o1] * wx1;
                        int vTop = sRow0[o0 + 1] * wx0 + sRow0[o1 + 1] * wx1;
                        int vBot = sRow1[o0 + 1] * wx0 + sRow1[o1 + 1] * wx1;

                        int dstOff = cx << 1;
                        dRow[dstOff] = (byte)((uTop * wy0 + uBot * wy1 + 32768) >> 16);
                        dRow[dstOff + 1] = (byte)((vTop * wy0 + vBot * wy1 + 32768) >> 16);
                    }
                }
            }
        }
        else
        {
            // 90 or 270 deg: output X maps to source Y, output Y maps to source X
            // Matches CSS: scaleX(-1) rotate(deg)
            bool flipXToSrcY = mirrored ^ (rotation == 90);
            bool flipYToSrcX = rotation == 270;

            FillTaps(xTaps, minX, maxX, outW, srcH, scaleX, flipXToSrcY);
            FillTaps(yTaps, minY, maxY, outH, srcW, scaleY, flipYToSrcX);

            // Y plane (8-bit fixed-point bilinear)
            for (int y = minY; y < maxY; y++)
            {
                BilinearTap sxTap = yTaps[y];
                if (sxTap.I0 < 0) continue;

                int sx0 = sxTap.I0;
                int sx1 = sxTap.I1;
                int wx0 = sxTap.W0;
                int wx1 = sxTap.W1;
                byte* dRow = dst + y * outW;

                for (int x = minX; x < maxX; x++)
                {
                    BilinearTap syTap = xTaps[x];
                    if (syTap.I0 < 0) continue;

                    byte* sRow0 = src + syTap.I0 * srcStride;
                    byte* sRow1 = src + syTap.I1 * srcStride;

                    int y00 = sRow0[sx0];
                    int y10 = sRow0[sx1];
                    int y01 = sRow1[sx0];
                    int y11 = sRow1[sx1];

                    int val = (y00 * wx0 * syTap.W0 + y10 * wx1 * syTap.W0 + y01 * wx0 * syTap.W1 + y11 * wx1 * syTap.W1 + 32768) >> 16;
                    dRow[x] = (byte)val;
                }
            }

            // UV plane (8-bit fixed-point bilinear on interleaved U/V pairs)
            if (uvSrcW > 0 && uvSrcH > 0)
            {
                FillTaps(uvXTaps, uvMinX, uvMaxX, uvOutW, uvSrcH, scaleX, flipXToSrcY);
                FillTaps(uvYTaps, uvMinY, uvMaxY, uvOutH, uvSrcW, scaleY, flipYToSrcX);

                for (int cy = uvMinY; cy < uvMaxY; cy++)
                {
                    BilinearTap sxTap = uvYTaps[cy];
                    if (sxTap.I0 < 0) continue;

                    int o0 = sxTap.I0 << 1;
                    int o1 = sxTap.I1 << 1;
                    int wx0 = sxTap.W0;
                    int wx1 = sxTap.W1;
                    byte* dRow = dstUv + cy * outW;

                    for (int cx = uvMinX; cx < uvMaxX; cx++)
                    {
                        BilinearTap syTap = uvXTaps[cx];
                        if (syTap.I0 < 0) continue;

                        byte* sRow0 = srcUv + syTap.I0 * srcStride;
                        byte* sRow1 = srcUv + syTap.I1 * srcStride;
                        int wy0 = syTap.W0;
                        int wy1 = syTap.W1;

                        int uTop = sRow0[o0] * wx0 + sRow0[o1] * wx1;
                        int uBot = sRow1[o0] * wx0 + sRow1[o1] * wx1;
                        int vTop = sRow0[o0 + 1] * wx0 + sRow0[o1 + 1] * wx1;
                        int vBot = sRow1[o0 + 1] * wx0 + sRow1[o1 + 1] * wx1;

                        int dstOff = cx << 1;
                        dRow[dstOff] = (byte)((uTop * wy0 + uBot * wy1 + 32768) >> 16);
                        dRow[dstOff + 1] = (byte)((vTop * wy0 + vBot * wy1 + 32768) >> 16);
                    }
                }
            }
        }
    }

    private static void FillTaps(
        BilinearTap* taps,
        int minOut,
        int maxOut,
        int outDim,
        int srcDim,
        double scale,
        bool flip)
    {
        int maxIdx = srcDim - 1;
        int maxFp = maxIdx << 8;

        for (int i = minOut; i < maxOut; i++)
        {
            double n = (i + 0.5) / outDim;
            if (flip) n = 1.0 - n;
            double sc = ((n - 0.5) * scale + 0.5) * srcDim;

            if (sc < 0.0 || sc >= srcDim)
            {
                taps[i].I0 = -1;
                continue;
            }

            double fc = sc - 0.5;
            if (fc < 0.0) fc = 0.0;
            else if (fc > maxIdx) fc = maxIdx;

            int fp = (int)Math.Round(fc * 256.0);
            if (fp < 0) fp = 0;
            else if (fp > maxFp) fp = maxFp;

            int i0 = fp >> 8;
            int w1 = fp & 255;
            taps[i] = new BilinearTap
            {
                I0 = i0,
                I1 = i0 < maxIdx ? i0 + 1 : i0,
                W0 = 256 - w1,
                W1 = w1,
            };
        }
    }
}
