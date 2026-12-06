namespace Webmera.App;

/// <summary>
/// Manages Webmera's system tray icon, context menu, and single-instance wake listener
/// with idempotent, crash-safe disposal so ghost tray icons are never left behind.
/// </summary>
internal sealed class TrayIconController : IDisposable
{
    private readonly Control _owner;
    private readonly NotifyIcon _trayIcon;
    private readonly ContextMenuStrip _trayMenu;
    private readonly CancellationTokenSource _wakeCts = new();
    private bool _disposed;

    public TrayIconController(
        Control owner,
        Icon? appIcon,
        EventWaitHandle? wakeEvent,
        EventWaitHandle? quitEvent,
        Action onOpenRequested,
        Action onExitRequested)
    {
        _owner = owner;

        _trayMenu = new ContextMenuStrip();
        var openItem = new ToolStripMenuItem("Open Webmera");
        openItem.Click += (_, _) => onOpenRequested();

        var exitItem = new ToolStripMenuItem("Exit");
        exitItem.Click += (_, _) => onExitRequested();

        _trayMenu.Items.Add(openItem);
        _trayMenu.Items.Add(new ToolStripSeparator());
        _trayMenu.Items.Add(exitItem);

        _trayIcon = new NotifyIcon
        {
            Icon = appIcon ?? SystemIcons.Application,
            Text = "Webmera",
            ContextMenuStrip = _trayMenu,
            Visible = true,
        };
        _trayIcon.MouseClick += (_, args) =>
        {
            if (args.Button == MouseButtons.Left) onOpenRequested();
        };
        _trayIcon.DoubleClick += (_, _) => onOpenRequested();

        if (wakeEvent is not null || quitEvent is not null)
        {
            StartSignalListener(wakeEvent, quitEvent, onOpenRequested, onExitRequested, _wakeCts.Token);
        }
    }

    public void SetIcon(Icon icon)
    {
        if (_disposed) return;
        try
        {
            _trayIcon.Icon = icon;
        }
        catch { }
    }

    private void StartSignalListener(
        EventWaitHandle? wakeEvent,
        EventWaitHandle? quitEvent,
        Action onOpenRequested,
        Action onExitRequested,
        CancellationToken ct)
    {
        var thread = new Thread(() =>
        {
            var handles = new List<WaitHandle>();
            int wakeIdx = -1;
            int quitIdx = -1;
            if (wakeEvent is not null)
            {
                wakeIdx = handles.Count;
                handles.Add(wakeEvent);
            }
            if (quitEvent is not null)
            {
                quitIdx = handles.Count;
                handles.Add(quitEvent);
            }
            handles.Add(ct.WaitHandle);
            WaitHandle[] arr = handles.ToArray();

            while (!ct.IsCancellationRequested)
            {
                try
                {
                    int idx = WaitHandle.WaitAny(arr);
                    if (idx == wakeIdx)
                    {
                        if (!_owner.IsDisposed && _owner.IsHandleCreated)
                            _owner.BeginInvoke(onOpenRequested);
                    }
                    else if (idx == quitIdx)
                    {
                        if (!_owner.IsDisposed && _owner.IsHandleCreated)
                            _owner.BeginInvoke(onExitRequested);
                        break;
                    }
                    else
                    {
                        break;
                    }
                }
                catch
                {
                    break;
                }
            }
        })
        {
            IsBackground = true,
            Name = "WebmeraSignalListener",
        };
        thread.Start();
    }

    public void DisposeSafe()
    {
        if (_disposed) return;
        _disposed = true;
        try { _wakeCts.Cancel(); } catch { }
        try { _trayIcon.Visible = false; } catch { }
        try { _trayIcon.Dispose(); } catch { }
        try { _trayMenu.Dispose(); } catch { }
        try { _wakeCts.Dispose(); } catch { }
    }

    public void Dispose() => DisposeSafe();
}
