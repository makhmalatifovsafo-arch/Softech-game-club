using Microsoft.Win32;
using System.IO;
using System.Security.Principal;

namespace Softech.Security;

// Windows Custom User Interface (ADMX_WinLogon/CustomShell). The installer
// alone enrolls a dedicated, logged-in player. Nothing received over LAN
// can change a Windows policy. Never replace the machine or admin shell.
internal static class PlayerShell
{
    private const string Policy=@"Software\Microsoft\Windows\CurrentVersion\Policies\System";
    internal const string Owner=@"SOFTWARE\Softech\PlayerShell";
    private const string Value="Shell";
    internal static string Command(string root) => "\""+Path.GetFullPath(Path.Combine(root,"NetCafeClient.exe"))+"\"";
    private static bool Same(string? a,string b)=>string.Equals(a,b,StringComparison.OrdinalIgnoreCase);
    private static object? Read(RegistryKey? key)=>key?.GetValue(Value,null,RegistryValueOptions.DoNotExpandEnvironmentNames);

    internal static bool IsPlayer(string root)
    {
        using var current=WindowsIdentity.GetCurrent();
        using var owner=Registry.LocalMachine.OpenSubKey(Owner);
        if(owner?.GetValue("Player") is not string sid || sid!=current.User?.Value)return false;
        using var key=Registry.CurrentUser.OpenSubKey(Policy);
        return Same(owner.GetValue("Command") as string,Command(root)) && Same(Read(key) as string,Command(root));
    }

    internal static string? Registered(string root) => Registered(root,Registry.LocalMachine);

    internal static string? Registered(string root,RegistryKey machine)
    {
        using var owner=machine.OpenSubKey(Owner);
        if(owner==null)return null;
        if(!Same(owner.GetValue("Command") as string,Command(root))||owner.GetValue("Player") is not string sid
            ||!new SecurityIdentifier(sid).IsAccountSid())
            throw new IOException("Softech Shell boshqa manzilga bog‘langan. Avval mavjud o‘rnatishni tekshiring.");
        return sid;
    }

    internal static string DataFile(string root)
    {
        var folder=Path.Combine(root,"PlayerData");
        var file=Path.Combine(folder,"config.json");
        foreach(var item in new[]{folder,file}){
            try{
                if(File.GetAttributes(item).HasFlag(FileAttributes.ReparsePoint))
                    throw new IOException("O‘yinchi sozlamalari havola orqali ochilmaydi.");
            }catch(FileNotFoundException){}catch(DirectoryNotFoundException){}
        }
        return file;
    }

    internal static string ConfigPath(string root)
    {
        using var owner=Registry.LocalMachine.OpenSubKey(Owner);
        return Same(owner?.GetValue("Command") as string,Command(root))
            ? DataFile(root) : Path.Combine(root,"config.json");
    }

    internal static void CheckProfile(string root,string sid)
    {
        using var profile=Registry.Users.OpenSubKey(sid)??throw new IOException("O‘yinchi hisobiga kiring.");
        using var policy=profile.OpenSubKey(Policy);
        var existing=Read(policy);
        if(existing!=null && (Registered(root)!=sid||!Same(existing as string,Command(root))))
            throw new IOException("Windows interfeysini boshqa dastur yoki siyosat boshqarmoqda. U o‘zgartirilmadi.");
        using var personal=profile.OpenSubKey(@"Software\Microsoft\Windows NT\CurrentVersion\Winlogon");
        if(Read(personal)!=null)throw new IOException("Boshqa shaxsiy Windows interfeysi topildi. Oddiy rejimni tanlang.");
    }

    internal static void Enroll(string root,string sid)
    {
        using var me=WindowsIdentity.GetCurrent();
        if(sid==me.User?.Value||!new SecurityIdentifier(sid).IsAccountSid()||
            !new WindowsPrincipal(me).IsInRole(WindowsBuiltInRole.Administrator))
            throw new UnauthorizedAccessException("Alohida o‘yinchi va administrator hisoblari talab qilinadi.");
        var command=Command(root);
        if(!File.Exists(Path.Combine(root,"NetCafeClient.exe")))throw new FileNotFoundException("Klient topilmadi.");
        var prior=Registered(root);
        if(prior!=null&&prior!=sid)throw new IOException("Boshqa o‘yinchi hisobiga ulangan.");
        using var profile=Registry.Users.OpenSubKey(sid,true)??throw new IOException("O‘yinchi hisobiga kirib qayta urinib ko‘ring.");
        using var key=profile.CreateSubKey(Policy,true);
        var existing=Read(key);
        if(existing!=null)
        {
            if(prior==sid&&Same(existing as string,command))return;
            throw new IOException("Windows interfeysi boshqa dastur yoki siyosat bilan boshqarilmoqda. U o‘zgartirilmadi.");
        }
        try
        {
            using var owner=Registry.LocalMachine.CreateSubKey(Owner,true);
            owner.SetValue("Player",sid);
            owner.SetValue("Command",command);
            owner.Flush();
            if(Registered(root)!=sid)throw new IOException("O‘yinchi hisobi tasdiqlanmadi.");
            key.SetValue(Value,command,RegistryValueKind.String);
            key.Flush();
            if(!Same(Read(key) as string,command))throw new IOException("O‘yinchi interfeysi saqlanmadi.");
        }
        catch
        {
            if(Same(Read(key) as string,command))key.DeleteValue(Value,false);
            if(prior==null)Registry.LocalMachine.DeleteSubKey(Owner,false);
            throw;
        }
    }

}
