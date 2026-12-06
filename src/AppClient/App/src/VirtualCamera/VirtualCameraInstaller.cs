using System.ComponentModel;
using System.Diagnostics;
using SharpCam;

namespace Webmera.App;

/// <summary>
/// Manages elevated installation/uninstallation of the Webmera virtual camera via SharpCam.
/// Install runs in a short-lived elevated helper process; the main Webmera process stays unelevated.
/// </summary>
internal static class VirtualCameraInstaller
{
    public static int RunElevatedInstall()
    {
        try
        {
            VirtualCamera.Install(
                VirtualCameraService.Device,
                VirtualCameraService.InstallOptions,
                SharpCamBackend.Auto);
            return 0;
        }
        catch (SharpCamException ex)
        {
            return ex.Result == SharpCamResult.AccessDenied ? 3 : 1;
        }
        catch
        {
            return 1;
        }
    }

    public static int RunElevatedUninstall()
    {
        try
        {
            VirtualCamera.Uninstall(VirtualCameraService.Device, SharpCamBackend.Auto);
            return 0;
        }
        catch (SharpCamException ex)
        {
            return ex.Result == SharpCamResult.AccessDenied ? 3 : 1;
        }
        catch
        {
            return 1;
        }
    }

    public static async Task<(bool Ok, string Error)> LaunchUacActionAsync(string flag)
    {
        string? exePath = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(exePath))
            exePath = Application.ExecutablePath;

        string arguments = flag;
        string? loadedDll = SharpCamRuntime.NativeLibraryPath;
        if (!string.IsNullOrEmpty(loadedDll) && File.Exists(loadedDll))
            arguments = $"{flag} --sharpcam-dll \"{loadedDll}\"";

        try
        {
            using var proc = Process.Start(new ProcessStartInfo
            {
                FileName = exePath,
                Arguments = arguments,
                UseShellExecute = true,
                Verb = "runas",
                WindowStyle = ProcessWindowStyle.Hidden,
            });
            if (proc is null) return (false, "Could not launch elevated installer.");
            await proc.WaitForExitAsync();
            return proc.ExitCode switch
            {
                0 => (true, string.Empty),
                3 => (false, "Administrator permission is required to install or remove the virtual camera."),
                _ => (false, $"Installer exited with code {proc.ExitCode}."),
            };
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223) // ERROR_CANCELLED (user clicked No on UAC)
        {
            return (false, string.Empty);
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }
}
