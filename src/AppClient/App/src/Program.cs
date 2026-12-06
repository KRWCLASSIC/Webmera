namespace Webmera.App;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        VirtualCameraService.ConfigureRuntimePaths(args);

        if (args.Any(a => string.Equals(a, "--install-camera", StringComparison.OrdinalIgnoreCase)))
            return VirtualCameraInstaller.RunElevatedInstall();

        if (args.Any(a => string.Equals(a, "--uninstall-camera", StringComparison.OrdinalIgnoreCase)))
            return VirtualCameraInstaller.RunElevatedUninstall();

        if (args.Any(a => string.Equals(a, "--quit", StringComparison.OrdinalIgnoreCase)))
        {
            SingleInstanceGuard.SignalQuitExistingInstance();
            return 0;
        }

        using var guard = SingleInstanceGuard.Acquire();
        if (!guard.IsPrimaryInstance)
        {
            // Another instance is already running — wake/focus it and exit cleanly without stacking tray icons.
            AppLog.Info("Second instance detected -> signaling wakeEvent and exiting.");
            guard.SignalExistingInstance();
            return 0;
        }

        AppLog.InitFresh();
        AppLog.Info($"Args: [{string.Join(", ", args)}] Elevated={Environment.IsPrivilegedProcess}");

        bool isDev = args.Any(a => string.Equals(a, "--dev", StringComparison.OrdinalIgnoreCase));
        bool enableDevTools = isDev || args.Any(a => string.Equals(a, "--devtools", StringComparison.OrdinalIgnoreCase));
        bool startInTray = args.Any(a => string.Equals(a, "--tray", StringComparison.OrdinalIgnoreCase));

        // Decouple runtime taskbar identity from Start Menu .lnk shortcuts so Windows 11
        // honors live WM_SETICON updates instead of locking the taskbar button to the static shortcut icon.
        WindowChromeInterop.SetAppUserModelId("KRWCLASSIC.Webmera.Desktop");

        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        ApplicationConfiguration.Initialize();

        try
        {
            using var mainForm = new MainForm(
                isDev,
                startInTray,
                guard.WakeEvent,
                guard.QuitEvent,
                enableDevTools);
            AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            {
                var ex = e.ExceptionObject as Exception;
                AppLog.Error("AppDomain.UnhandledException", ex);
                CrashReporter.WriteCrashReport("UnhandledException", ex, e.ExceptionObject?.ToString());
                mainForm.CleanupTrayIconSafe();
            };
            Application.ThreadException += (_, e) =>
            {
                AppLog.Error("Application.ThreadException", e.Exception);
                CrashReporter.WriteCrashReport("UIThreadException", e.Exception);
            };
            TaskScheduler.UnobservedTaskException += (_, e) =>
            {
                AppLog.Error("TaskScheduler.UnobservedTaskException", e.Exception);
                e.SetObserved();
            };

            AppLog.Info("Entering Application.Run(mainForm)");
            Application.Run(mainForm);
            AppLog.Info("Application.Run exited cleanly.");
            return 0;
        }
        catch (Exception ex)
        {
            AppLog.Error("Fatal startup exception", ex);
            CrashReporter.WriteCrashReport("FatalStartup", ex);
            return 1;
        }
    }
}
