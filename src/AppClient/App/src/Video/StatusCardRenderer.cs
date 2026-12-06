using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;

namespace Webmera.App;

internal enum StatusCardKind
{
    Disconnected,
    Paused,
}

/// <summary>
/// Renders a crisp 1280x720 flat Material Design 3 status card (Disconnected or Paused) in NV12 format
/// matching the user's active theme (Dark / Light), language, mirror, and rotation settings.
/// </summary>
internal static unsafe class StatusCardRenderer
{
    public const int Width = 1280;
    public const int Height = 720;

    /// <summary>
    /// Converts a WebView2 HTML-rendered 1280x720 PNG into a tightly packed studio limited-range NV12 frame,
    /// applying mirror and 0/90/180/270-degree rotation seamlessly around the canvas center.
    /// </summary>
    public static byte[]? RenderFromPngToNv12(byte[] pngBytes, bool mirrored = false, int rotation = 0)
    {
        if (pngBytes.Length < 64) return null;
        int normRot = ((rotation % 360) + 360) % 360;
        if (normRot is not (0 or 90 or 180 or 270)) normRot = 0;

        try
        {
            using var ms = new MemoryStream(pngBytes, writable: false);
            using var rawImg = Image.FromStream(ms, useEmbeddedColorManagement: false, validateImageData: false);

            // Fast lossless path: exact dimensions, unmirrored, unrotated
            if (!mirrored && normRot == 0 && rawImg.Width == Width && rawImg.Height == Height &&
                rawImg is Bitmap directBmp && directBmp.PixelFormat == PixelFormat.Format32bppArgb)
            {
                return BitmapToNv12(directBmp);
            }

            using var dst = new Bitmap(Width, Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(dst))
            {
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;

                // Sample corner surface color so 90/270-degree rotation fills edges seamlessly with zero black bars
                Color edgeBg = rawImg is Bitmap srcBmp
                    ? srcBmp.GetPixel(0, 0)
                    : Color.FromArgb(17, 19, 24);
                g.Clear(edgeBg);

                g.TranslateTransform(Width / 2f, Height / 2f);
                if (mirrored) g.ScaleTransform(-1f, 1f);
                if (normRot != 0) g.RotateTransform(normRot);

                g.DrawImage(rawImg, new RectangleF(-Width / 2f, -Height / 2f, Width, Height));
            }

            return BitmapToNv12(dst);
        }
        catch (Exception ex)
        {
            AppLog.Warn($"RenderFromPngToNv12 failed: {ex.Message}");
            return null;
        }
    }

    public static byte[] RenderNv12(
        bool isDark,
        string lang,
        bool mirrored = false,
        int rotation = 0,
        StatusCardKind kind = StatusCardKind.Disconnected)
    {
        int normRot = ((rotation % 360) + 360) % 360;
        if (normRot is not (0 or 90 or 180 or 270)) normRot = 0;

        using var bmp = new Bitmap(Width, Height, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;

            // Flat Material Design 3 color tokens matching AppClient/UI styles.css (no glow)
            Color bg = isDark ? Color.FromArgb(18, 19, 24) : Color.FromArgb(248, 249, 252);
            Color cardBg = isDark ? Color.FromArgb(26, 29, 38) : Color.FromArgb(233, 238, 246);
            Color logoBg = isDark ? Color.FromArgb(168, 199, 250) : Color.FromArgb(11, 87, 208);
            Color logoFg = isDark ? Color.FromArgb(6, 46, 111) : Color.FromArgb(255, 255, 255);
            Color textPrimary = isDark ? Color.FromArgb(228, 231, 239) : Color.FromArgb(24, 28, 36);
            Color textSecondary = isDark ? Color.FromArgb(162, 169, 186) : Color.FromArgb(86, 95, 113);
            Color pillBg = isDark ? Color.FromArgb(39, 43, 54) : Color.FromArgb(221, 228, 240);

            g.Clear(bg);

            // Apply camera transforms centered on the 16:9 canvas (matches CSS: scaleX(-1) rotate(deg))
            g.TranslateTransform(Width / 2f, Height / 2f);
            if (mirrored) g.ScaleTransform(-1f, 1f);
            if (normRot != 0) g.RotateTransform(normRot);

            // Centered flat M3 card (600x324 fits comfortably at 0/90/180/270 inside 1280x720)
            const float cardW = 600f;
            const float cardH = 324f;
            float cardX = -cardW / 2f;
            float cardY = -cardH / 2f;

            using (var cardPath = CreateRoundedRect(cardX, cardY, cardW, cardH, 28f))
            using (var fill = new SolidBrush(cardBg))
            {
                g.FillPath(fill, cardPath);
            }

            // Webmera brand mark (80x80 rounded square)
            const float logoSize = 80f;
            float logoX = -logoSize / 2f;
            float logoY = cardY + 40f;
            DrawWebmeraMark(g, logoX, logoY, logoSize, logoBg, logoFg);

            // Brand title
            using var titleFont = new Font("Segoe UI Semibold", 28f, FontStyle.Regular, GraphicsUnit.Pixel);
            using var titleBrush = new SolidBrush(textPrimary);
            using var centerFmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            g.DrawString("Webmera", titleFont, titleBrush, new RectangleF(cardX, logoY + logoSize + 16f, cardW, 36f), centerFmt);

            // Flat tonal status pill (no dot, no border)
            (string statusText, string hintText) = GetLocalizedCopy(lang, kind);
            using var pillFont = new Font("Segoe UI Semibold", 15f, FontStyle.Regular, GraphicsUnit.Pixel);
            SizeF statusMeasure = g.MeasureString(statusText, pillFont);
            float pillW = statusMeasure.Width + 32f;
            float pillH = 34f;
            float pillX = -pillW / 2f;
            float pillY = logoY + logoSize + 68f;

            using (var pillPath = CreateRoundedRect(pillX, pillY, pillW, pillH, pillH / 2f))
            using (var pFill = new SolidBrush(pillBg))
            {
                g.FillPath(pFill, pillPath);
            }

            using (var pillTextBrush = new SolidBrush(textPrimary))
            {
                g.DrawString(statusText, pillFont, pillTextBrush, new RectangleF(pillX, pillY, pillW, pillH), centerFmt);
            }

            // Subtitle / hint
            using var hintFont = new Font("Segoe UI", 15.5f, FontStyle.Regular, GraphicsUnit.Pixel);
            using var hintBrush = new SolidBrush(textSecondary);
            g.DrawString(hintText, hintFont, hintBrush, new RectangleF(cardX + 32f, pillY + pillH + 18f, cardW - 64f, 36f), centerFmt);
        }

        return BitmapToNv12(bmp);
    }

    private static (string Status, string Hint) GetLocalizedCopy(string lang, StatusCardKind kind)
    {
        if (kind == StatusCardKind.Paused)
        {
            return (lang ?? "en").ToLowerInvariant() switch
            {
                "pl" => ("Kamera wstrzymana", "Wznów na telefonie lub w aplikacji Webmera"),
                "es" => ("Cámara en pausa", "Reanuda desde tu teléfono o Webmera"),
                "ja" => ("カメラ一時停止中", "スマホまたは Webmera から再開してください"),
                _ => ("Camera paused", "Resume from your phone or Webmera"),
            };
        }

        return (lang ?? "en").ToLowerInvariant() switch
        {
            "pl" => ("Telefon niepodłączony", "Otwórz Webmerę i zeskanuj kod QR, aby rozpocząć"),
            "es" => ("Teléfono desconectado", "Abre Webmera y escanea el código QR para transmitir"),
            "ja" => ("スマートフォン未接続", "Webmera を開いて QR コードをスキャンしてください"),
            _ => ("No phone connected", "Open Webmera and scan the QR code to start streaming"),
        };
    }

    private static void DrawWebmeraMark(Graphics g, float x, float y, float size, Color bg, Color fg)
    {
        float s = size / 40f;
        var state = g.Save();
        g.TranslateTransform(x, y);
        g.ScaleTransform(s, s);

        using var bgBrush = new SolidBrush(bg);
        using var fgBrush = new SolidBrush(fg);
        using var fgPen = new Pen(fg, 1.85f);

        using (var badge = CreateRoundedRect(0, 0, 40, 40, 6.5f))
            g.FillPath(bgBrush, badge);

        var globeState = g.Save();
        g.SetClip(new RectangleF(1.5f, 1.5f, 19.2f, 37f));
        g.DrawEllipse(fgPen, 3f, 3f, 34f, 34f);
        g.DrawEllipse(fgPen, 9.5f, 3f, 21f, 34f);
        g.DrawLine(fgPen, 3f, 11.5f, 20.5f, 11.5f);
        g.DrawLine(fgPen, 2.5f, 20f, 20.5f, 20f);
        g.DrawLine(fgPen, 3f, 28.5f, 20.5f, 28.5f);
        g.DrawLine(fgPen, 20f, 2.5f, 20f, 37.5f);
        g.Restore(globeState);

        using (var body = CreateRoundedRect(19.6f, 11.8f, 18.4f, 16.4f, 3.2f))
            g.FillPath(fgBrush, body);
        using (var topBump = CreateRoundedRect(21.4f, 10.2f, 4.6f, 2.4f, 0.8f))
            g.FillPath(fgBrush, topBump);
        g.FillEllipse(bgBrush, 22.7f, 13.85f, 12.2f, 12.3f);
        g.FillEllipse(fgBrush, 23.9f, 15.08f, 9.8f, 9.84f);
        g.FillEllipse(bgBrush, 25.75f, 16.92f, 6.1f, 6.16f);
        g.FillEllipse(bgBrush, 34.9f, 13.2f, 1.9f, 1.9f);
        using (var bar = CreateRoundedRect(18.5f, 13.2f, 4.8f, 1.85f, 0.9f))
            g.FillPath(bgBrush, bar);

        g.Restore(state);
    }

    private static GraphicsPath CreateRoundedRect(float x, float y, float w, float h, float r)
    {
        float d = r * 2f;
        var path = new GraphicsPath();
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + w - d, y, d, d, 270, 90);
        path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
        path.AddArc(x, y + h - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static byte[] BitmapToNv12(Bitmap bmp)
    {
        int w = bmp.Width;
        int h = bmp.Height;
        var nv12 = new byte[w * h * 3 / 2];

        var rect = new Rectangle(0, 0, w, h);
        BitmapData data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            byte* scan0 = (byte*)data.Scan0;
            int stride = data.Stride;
            int uvOffset = w * h;

            fixed (byte* dst = nv12)
            {
                for (int y = 0; y < h; y++)
                {
                    byte* row = scan0 + y * stride;
                    byte* yDst = dst + y * w;
                    for (int x = 0; x < w; x++)
                    {
                        int b = row[x * 4];
                        int g = row[x * 4 + 1];
                        int r = row[x * 4 + 2];
                        int yVal = ((47 * r + 157 * g + 16 * b + 128) >> 8) + 16;
                        yDst[x] = (byte)Math.Clamp(yVal, 16, 235);
                    }
                }

                byte* uvDst = dst + uvOffset;
                for (int y = 0; y < h; y += 2)
                {
                    byte* row0 = scan0 + y * stride;
                    byte* row1 = scan0 + (y + 1) * stride;
                    byte* uvRow = uvDst + (y >> 1) * w;

                    for (int x = 0; x < w; x += 2)
                    {
                        int i0 = x * 4;
                        int i1 = (x + 1) * 4;

                        int b = (row0[i0] + row0[i1] + row1[i0] + row1[i1] + 2) >> 2;
                        int g = (row0[i0 + 1] + row0[i1 + 1] + row1[i0 + 1] + row1[i1 + 1] + 2) >> 2;
                        int r = (row0[i0 + 2] + row0[i1 + 2] + row1[i0 + 2] + row1[i1 + 2] + 2) >> 2;

                        int u = ((-26 * r - 87 * g + 112 * b + 128) >> 8) + 128;
                        int v = ((112 * r - 102 * g - 10 * b + 128) >> 8) + 128;

                        uvRow[x] = (byte)Math.Clamp(u, 16, 240);
                        uvRow[x + 1] = (byte)Math.Clamp(v, 16, 240);
                    }
                }
            }
        }
        finally
        {
            bmp.UnlockBits(data);
        }

        return nv12;
    }
}
