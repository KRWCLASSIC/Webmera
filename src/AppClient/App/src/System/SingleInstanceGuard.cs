namespace Webmera.App;

/// <summary>
/// Enforces a single running instance of Webmera per user session via a named mutex
/// and wakes the existing instance via a named EventWaitHandle when launched again.
/// </summary>
internal sealed class SingleInstanceGuard : IDisposable
{
    private const string SingleInstanceMutexName = @"Local\Webmera_SingleInstance_v1";
    private const string WakeEventName = @"Local\Webmera_WakeEvent_v1";
    private const string QuitEventName = @"Local\Webmera_QuitEvent_v1";

    private readonly Mutex _instanceMutex;
    private readonly EventWaitHandle _wakeEvent;
    private readonly EventWaitHandle _quitEvent;

    public bool IsPrimaryInstance { get; }
    public EventWaitHandle WakeEvent => _wakeEvent;
    public EventWaitHandle QuitEvent => _quitEvent;

    private SingleInstanceGuard(Mutex instanceMutex, EventWaitHandle wakeEvent, EventWaitHandle quitEvent, bool isPrimaryInstance)
    {
        _instanceMutex = instanceMutex;
        _wakeEvent = wakeEvent;
        _quitEvent = quitEvent;
        IsPrimaryInstance = isPrimaryInstance;
    }

    public static SingleInstanceGuard Acquire()
    {
        var mutex = new Mutex(initiallyOwned: true, SingleInstanceMutexName, out bool createdNew);
        var wakeEvent = new EventWaitHandle(false, EventResetMode.AutoReset, WakeEventName);
        var quitEvent = new EventWaitHandle(false, EventResetMode.AutoReset, QuitEventName);
        return new SingleInstanceGuard(mutex, wakeEvent, quitEvent, createdNew);
    }

    public static void SignalQuitExistingInstance()
    {
        try
        {
            using var quitEvent = new EventWaitHandle(false, EventResetMode.AutoReset, QuitEventName);
            quitEvent.Set();
        }
        catch { }
    }

    public void SignalExistingInstance()
    {
        try
        {
            _wakeEvent.Set();
        }
        catch { }
    }

    public void Dispose()
    {
        _quitEvent.Dispose();
        _wakeEvent.Dispose();
        _instanceMutex.Dispose();
    }
}
