using System.Runtime.InteropServices;

namespace Webmera.App;

/// <summary>
/// Win32 / DWM / UxTheme interop for Webmera's frameless Windows 11 chrome
/// (rounded corners, immersive dark titlebar, Aero Snap, DPI-aware maximize inset, and custom drag/resize).
/// </summary>
internal static class WindowChromeInterop
{
    public const int WM_ACTIVATE = 0x0006;
    public const int WM_GETICON = 0x007F;
    public const int WM_NCCALCSIZE = 0x0083;
    public const int WM_GETMINMAXINFO = 0x0024;

    private const int WM_SETICON = 0x0080;
    private const int ICON_SMALL = 0;
    private const int ICON_BIG = 1;
    private const int WM_NCLBUTTONDOWN = 0x00A1;
    private const int SM_CXSIZEFRAME = 32;
    private const int SM_CYSIZEFRAME = 33;
    private const int SM_CXPADDEDBORDER = 92;
    private const uint MONITOR_DEFAULTTONEAREST = 0x00000002;
    private const int MDT_EFFECTIVE_DPI = 0;

    private const int HT_CAPTION = 0x2;
    private const int SW_MINIMIZE = 6;
    private const int SW_MAXIMIZE = 3;
    private const int SW_RESTORE = 9;

    private const int DWMWA_CLOAK = 13;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE_OLD = 19;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    private const int DWMWCP_ROUND = 2;

    private const int WTA_NONCLIENT = 1;
    private const uint WTNCA_NODRAWCAPTION = 0x00000001;
    private const uint WTNCA_NODRAWICON = 0x00000002;
    private const uint WTNCA_NOSYSMENU = 0x00000004;
    private const uint WTNCA_NOMIRRORHELP = 0x00000008;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MINMAXINFO
    {
        public POINT PtReserved;
        public POINT PtMaxSize;
        public POINT PtMaxPosition;
        public POINT PtMinTrackSize;
        public POINT PtMaxTrackSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO
    {
        public uint CbSize;
        public RECT RcMonitor;
        public RECT RcWork;
        public uint DwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WTA_OPTIONS
    {
        public uint Flags;
        public uint Mask;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MARGINS
    {
        public int Left;
        public int Right;
        public int Top;
        public int Bottom;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS pMarInset);

    [DllImport("dwmapi.dll")]
    private static extern int DwmFlush();

    [DllImport("uxtheme.dll")]
    private static extern int SetWindowThemeAttribute(IntPtr hwnd, int eAttribute, ref WTA_OPTIONS pvAttribute, uint cbAttribute);

    [DllImport("user32.dll")]
    private static extern int SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    private static extern IntPtr SendMessagePtr(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetricsForDpi(int nIndex, uint dpi);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromRect(ref RECT lprc, uint dwFlags);

    [DllImport("user32.dll", EntryPoint = "GetMonitorInfoW")]
    private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

    public static void SetAppUserModelId(string appId)
    {
        try { _ = SetCurrentProcessExplicitAppUserModelID(appId); } catch { }
    }

    public static void ApplyFramelessStyles(CreateParams cp)
    {
        cp.Style |= 0x00C00000;  // WS_CAPTION (native Win11 animations, Aero Snap, shadow)
        cp.Style |= 0x00040000;  // WS_THICKFRAME
        cp.Style |= 0x00020000;  // WS_MINIMIZEBOX
        cp.Style |= 0x00010000;  // WS_MAXIMIZEBOX
        cp.Style &= ~0x00080000; // Strip WS_SYSMENU so DWM never draws native caption buttons
    }

    public static void ConfigureChrome(IntPtr handle, bool isDark, bool cloak)
    {
        var wta = new WTA_OPTIONS
        {
            Flags = WTNCA_NODRAWCAPTION | WTNCA_NODRAWICON | WTNCA_NOSYSMENU | WTNCA_NOMIRRORHELP,
            Mask = WTNCA_NODRAWCAPTION | WTNCA_NODRAWICON | WTNCA_NOSYSMENU | WTNCA_NOMIRRORHELP,
        };
        SetWindowThemeAttribute(handle, WTA_NONCLIENT, ref wta, (uint)Marshal.SizeOf<WTA_OPTIONS>());

        int round = DWMWCP_ROUND;
        DwmSetWindowAttribute(handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref round, sizeof(int));

        // On Windows 10 (build < 22000), WM_NCCALCSIZE strips DWM drop shadow unless a 1px frame margin is extended
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000))
        {
            var margins = new MARGINS { Left = 1, Right = 1, Top = 1, Bottom = 1 };
            DwmExtendFrameIntoClientArea(handle, ref margins);
        }

        ApplyDarkChrome(handle, isDark);

        if (cloak)
        {
            int cloakVal = 1;
            DwmSetWindowAttribute(handle, DWMWA_CLOAK, ref cloakVal, sizeof(int));
        }
    }

    public static void ApplyDarkChrome(IntPtr handle, bool isDark)
    {
        int darkVal = isDark ? 1 : 0;
        DwmSetWindowAttribute(handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkVal, sizeof(int));
        DwmSetWindowAttribute(handle, DWMWA_USE_IMMERSIVE_DARK_MODE_OLD, ref darkVal, sizeof(int));
    }

    public static void ApplyWindowIcon(IntPtr handle, IntPtr hIcon)
    {
        // WinForms skips WM_SETICON whenever ShowIcon or ControlBox is false (sending 0 instead),
        // so send ICON_BIG / ICON_SMALL directly to update the Windows taskbar and Alt+Tab icon.
        SendMessagePtr(handle, WM_SETICON, (IntPtr)ICON_BIG, hIcon);
        SendMessagePtr(handle, WM_SETICON, (IntPtr)ICON_SMALL, hIcon);
    }

    public static void Uncloak(IntPtr handle)
    {
        DwmFlush();
        int uncloak = 0;
        DwmSetWindowAttribute(handle, DWMWA_CLOAK, ref uncloak, sizeof(int));
    }

    public static void HandleNcCalcSize(IntPtr handle, int deviceDpi, ref Message m)
    {
        var rect = Marshal.PtrToStructure<RECT>(m.LParam);
        IntPtr hMonitor = MonitorFromRect(ref rect, MONITOR_DEFAULTTONEAREST);
        uint dpi = (uint)deviceDpi;
        if (hMonitor != IntPtr.Zero &&
            GetDpiForMonitor(hMonitor, MDT_EFFECTIVE_DPI, out uint monDpiX, out _) == 0 &&
            monDpiX > 0)
        {
            dpi = monDpiX;
        }

        int pad = GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
        int frameX = GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi) + pad;
        int frameY = GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + pad;

        // Preserve Windows' standard invisible sizing frame on left/right/bottom so DWM keeps
        // the stock 1px border, shadow, and native Aero Snap / vertical-maximize alignment,
        // while keeping Top flush (except when maximized) to strip the native titlebar.
        rect.Left += frameX;
        rect.Right -= frameX;
        rect.Bottom -= frameY;

        if (IsZoomed(handle))
        {
            rect.Top += frameY;

            var mi = new MONITORINFO { CbSize = (uint)Marshal.SizeOf<MONITORINFO>() };
            if (hMonitor != IntPtr.Zero && GetMonitorInfo(hMonitor, ref mi))
            {
                if (rect.Left < mi.RcWork.Left) rect.Left = mi.RcWork.Left;
                if (rect.Top < mi.RcWork.Top) rect.Top = mi.RcWork.Top;
                if (rect.Right > mi.RcWork.Right) rect.Right = mi.RcWork.Right;
                if (rect.Bottom > mi.RcWork.Bottom) rect.Bottom = mi.RcWork.Bottom;
            }
        }

        Marshal.StructureToPtr(rect, m.LParam, false);
        m.Result = IntPtr.Zero;
    }

    public static void ApplyMinMaxInfo(
        IntPtr handle,
        int deviceDpi,
        double uiScale,
        int baseMinWidth,
        int baseMinHeight,
        ref Message m)
    {
        var mmi = Marshal.PtrToStructure<MINMAXINFO>(m.LParam);
        double dpiScale = deviceDpi / 96.0;
        double effectiveScale = Math.Max(1.0, uiScale);
        var work = Screen.FromHandle(handle).WorkingArea;

        int minW = Math.Min((int)Math.Round(baseMinWidth * dpiScale * effectiveScale), work.Width - 24);
        int minH = Math.Min((int)Math.Round(baseMinHeight * dpiScale * effectiveScale), work.Height - 24);
        mmi.PtMinTrackSize.X = Math.Max(520, minW);
        mmi.PtMinTrackSize.Y = Math.Max(420, minH);
        Marshal.StructureToPtr(mmi, m.LParam, false);
        m.Result = IntPtr.Zero;
    }

    public static void BeginDrag(IntPtr handle)
    {
        ReleaseCapture();
        SendMessage(handle, WM_NCLBUTTONDOWN, HT_CAPTION, 0);
    }

    public static void BeginResize(IntPtr handle, int hitTest)
    {
        ReleaseCapture();
        SendMessage(handle, WM_NCLBUTTONDOWN, hitTest, 0);
    }

    public static bool IsWindowActive(IntPtr handle) => handle != IntPtr.Zero && GetForegroundWindow() == handle;
    public static void BringToForeground(IntPtr handle)
    {
        if (handle != IntPtr.Zero) SetForegroundWindow(handle);
    }
    public static void Minimize(IntPtr handle) => ShowWindow(handle, SW_MINIMIZE);
    public static void MaximizeOrRestore(IntPtr handle, bool isMaximized) => ShowWindow(handle, isMaximized ? SW_RESTORE : SW_MAXIMIZE);
    public static void Restore(IntPtr handle) => ShowWindow(handle, SW_RESTORE);
}
