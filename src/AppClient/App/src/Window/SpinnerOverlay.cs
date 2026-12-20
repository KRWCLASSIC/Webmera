using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace Webmera.App;

/// <summary>
/// Per-pixel-alpha layered window that displays a rotating arc spinner centered over MainForm
/// until WebView2 finishes painting its first frame.
/// </summary>
internal sealed class SpinnerOverlay : Form
{
    private const int WS_EX_LAYERED = 0x00080000;
    private const int WS_EX_TRANSPARENT = 0x00000020;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_NOACTIVATE = 0x08000000;

    private const int ULW_ALPHA = 0x00000002;
    private const byte AC_SRC_OVER = 0x00;
    private const byte AC_SRC_ALPHA = 0x01;
    private const int SW_SHOWNOACTIVATE = 4;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SIZE
    {
        public int CX;
        public int CY;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct BLENDFUNCTION
    {
        public byte BlendOp;
        public byte BlendFlags;
        public byte SourceConstantAlpha;
        public byte AlphaFormat;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UpdateLayeredWindow(
        IntPtr hwnd,
        IntPtr hdcDst,
        ref POINT pptDst,
        ref SIZE psize,
        IntPtr hdcSrc,
        ref POINT pptSrc,
        int crKey,
        ref BLENDFUNCTION pblend,
        int dwFlags);

    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateCompatibleDC(IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteDC(IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    private readonly Form _ownerForm;
    private readonly System.Windows.Forms.Timer _timer;
    private readonly Bitmap _bitmap;
    private readonly int _canvasSize;
    private readonly float _spinnerDiameter;
    private readonly float _strokeWidth;
    private Color _accentColor;
    private float _angle;

    public SpinnerOverlay(Form ownerForm, Color? accentColor = null)
    {
        _ownerForm = ownerForm;
        _accentColor = accentColor ?? Color.FromArgb(168, 199, 250);
        float scale = Math.Max(1f, ownerForm.DeviceDpi / 96f);
        _canvasSize = (int)Math.Round(52f * scale);
        _spinnerDiameter = 34f * scale;
        _strokeWidth = 3.5f * scale;

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Size = new Size(_canvasSize, _canvasSize);

        _bitmap = new Bitmap(_canvasSize, _canvasSize, PixelFormat.Format32bppArgb);

        _timer = new System.Windows.Forms.Timer { Interval = 16 };
        _timer.Tick += (_, _) =>
        {
            _angle = (_angle + 10f) % 360f;
            RenderFrame();
        };
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
            return cp;
        }
    }

    public void ShowOverOwner()
    {
        if (IsDisposed || _ownerForm.IsDisposed || !_ownerForm.IsHandleCreated) return;
        Owner = _ownerForm;
        CreateHandle();
        RenderFrame();
        ShowWindow(Handle, SW_SHOWNOACTIVATE);
        _timer.Start();
    }

    public void SetAccentColor(Color accentColor)
    {
        if (_accentColor == accentColor) return;
        _accentColor = accentColor;
        if (!IsDisposed && IsHandleCreated && Visible)
            RenderFrame();
    }

    public void SyncToOwner()
    {
        if (IsDisposed || !IsHandleCreated || _ownerForm.IsDisposed) return;

        if (_ownerForm.WindowState == FormWindowState.Minimized || !_ownerForm.Visible)
        {
            Visible = false;
            return;
        }

        if (!Visible) ShowWindow(Handle, SW_SHOWNOACTIVATE);
        RenderFrame();
    }

    private void RenderFrame()
    {
        if (IsDisposed || !IsHandleCreated || _ownerForm.IsDisposed) return;

        using (var g = Graphics.FromImage(_bitmap))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.AntiAlias;

            float offset = (_canvasSize - _spinnerDiameter) / 2f;
            var rect = new RectangleF(offset, offset, _spinnerDiameter, _spinnerDiameter);

            using (var bgPen = new Pen(Color.FromArgb(60, _accentColor.R, _accentColor.G, _accentColor.B), _strokeWidth))
            {
                g.DrawArc(bgPen, rect, 0f, 360f);
            }

            using (var fgPen = new Pen(Color.FromArgb(240, _accentColor.R, _accentColor.G, _accentColor.B), _strokeWidth)
            {
                StartCap = LineCap.Round,
                EndCap = LineCap.Round,
            })
            {
                g.DrawArc(fgPen, rect, _angle, 100f);
            }
        }

        var clientOrigin = _ownerForm.PointToScreen(Point.Empty);
        var clientSize = _ownerForm.ClientSize;
        var dstPt = new POINT
        {
            X = clientOrigin.X + (clientSize.Width - _canvasSize) / 2,
            Y = clientOrigin.Y + (clientSize.Height - _canvasSize) / 2,
        };
        var size = new SIZE { CX = _canvasSize, CY = _canvasSize };
        var srcPt = new POINT { X = 0, Y = 0 };
        var blend = new BLENDFUNCTION
        {
            BlendOp = AC_SRC_OVER,
            BlendFlags = 0,
            SourceConstantAlpha = 255,
            AlphaFormat = AC_SRC_ALPHA,
        };

        IntPtr screenDc = GetDC(IntPtr.Zero);
        IntPtr memDc = CreateCompatibleDC(screenDc);
        IntPtr hBitmap = IntPtr.Zero;
        IntPtr oldBitmap = IntPtr.Zero;

        try
        {
            hBitmap = _bitmap.GetHbitmap(Color.FromArgb(0));
            oldBitmap = SelectObject(memDc, hBitmap);
            UpdateLayeredWindow(Handle, screenDc, ref dstPt, ref size, memDc, ref srcPt, 0, ref blend, ULW_ALPHA);
        }
        finally
        {
            if (oldBitmap != IntPtr.Zero) SelectObject(memDc, oldBitmap);
            if (hBitmap != IntPtr.Zero) DeleteObject(hBitmap);
            DeleteDC(memDc);
            ReleaseDC(IntPtr.Zero, screenDc);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _timer.Stop();
            _timer.Dispose();
            _bitmap.Dispose();
        }
        base.Dispose(disposing);
    }
}
