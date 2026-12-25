using Microsoft.Win32;
using System;
using System.IO;
using System.Reflection;
using System.Security.Principal;

namespace Softech.Updates;

public static class UninstallRegistration
{
    public const string Tool = "SoftechUninstall.exe";
    private const string Base = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\SoftechGameClub.";
    private static string Key(bool server) => Base + (server ? "Server" : "Client");
    public static string Title(bool server) => server ? "Softech Game Club Server" : "Softech Game Club Client";
    public static string MainExe(bool server) => server ? "SoftechCockpit.exe" : "NetCafeClient.exe";
    public static bool Same(string? a, string b) => !string.IsNullOrWhiteSpace(a) &&
        string.Equals(Path.TrimEndingDirectorySeparator(Path.GetFullPath(a)), Path.TrimEndingDirectorySeparator(Path.GetFullPath(b)), StringComparison.OrdinalIgnoreCase);

    private static bool Matches(RegistryKey hive, string root, bool server, string? version = null)
    {
        using var key = hive.OpenSubKey(Key(server));
        return key != null && Same(key.GetValue("InstallLocation") as string, root)
            && (version == null || key.GetValue("DisplayVersion") as string == version);
    }

    public static void Install(string directory, bool server, bool setup = true)
    {
        string root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory));
        string tool = Path.Combine(root, Tool);
        if (!File.Exists(tool) || !File.Exists(Path.Combine(root, MainExe(server))) || !File.Exists(Path.Combine(root,"update-package.json")))
        {
            if (setup) throw new IOException("O‘chirish moduli to‘liq o‘rnatilmadi. Setup paketini tekshiring.");
            return;
        }
        var ver = Assembly.GetExecutingAssembly().GetName().Version!.ToString(3);
        using var user = WindowsIdentity.GetCurrent();
        bool elevated = new WindowsPrincipal(user).IsInRole(WindowsBuiltInRole.Administrator);
        if (setup && !elevated) throw new UnauthorizedAccessException();
        if (!setup)
        {
            if (Matches(Registry.LocalMachine, root, server) && (!elevated || Matches(Registry.LocalMachine, root, server, ver))) return;
            if (Matches(Registry.CurrentUser, root, server, ver) && !elevated) return;
            using var other = Registry.LocalMachine.OpenSubKey(Key(server));
            if (other != null && !Matches(Registry.LocalMachine, root, server)) return;
        }
        var hive = elevated ? Registry.LocalMachine : Registry.CurrentUser;
        using var k = hive.CreateSubKey(Key(server));
        k.SetValue("DisplayName", Title(server));
        k.SetValue("Publisher", "Softech");
        k.SetValue("DisplayIcon", "\"" + Path.Combine(root, MainExe(server)) + "\",0");
        k.SetValue("InstallLocation", root);
        k.SetValue("UninstallString", "\"" + tool + "\"");
        k.SetValue("NoModify", 1, RegistryValueKind.DWord);
        k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        k.SetValue("DisplayVersion", ver);
        if (elevated && Matches(Registry.CurrentUser, root, server))
            Registry.CurrentUser.DeleteSubKey(Key(server), false);
    }

    public static void AfterUpgrade(bool server)
    {
        // An OTA upgrade has no setup UI. Never block a login on registry failure.
        try { Install(AppContext.BaseDirectory, server, false); }
        catch (Exception e) { System.Diagnostics.Trace.WriteLine("Uninstall registration: " + e.GetType().Name); }
    }

    public static void Remove(string root, bool server)
    {
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
            if (Matches(hive, root, server)) hive.DeleteSubKey(Key(server), false);
        if (!server) return;
        using var config = Registry.CurrentUser.OpenSubKey(@"Software\Softech\Server", true);
        if (Same(config?.GetValue("InstallPath") as string, root)) config!.DeleteValue("InstallPath", false);
    }
}
