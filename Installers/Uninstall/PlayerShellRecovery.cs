using Microsoft.Win32;
using Softech.Security;
using System.IO;

namespace Softech.Remove;

// Keep the registration (and therefore the correct password/config path) until
// file removal commits. A retry after a crash may already have no Shell value.
internal sealed class PlayerShellRecovery
{
    private const string Winlogon=@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";
    private const string Policy=KioskPolicyRecovery.Policies+"System";
    private readonly string root, sid, explorer;
    private readonly RegistryKey machine, users;

    private PlayerShellRecovery(string root,string sid,RegistryKey machine,RegistryKey users,string explorer)
    {
        this.root=root;this.sid=sid;this.machine=machine;this.users=users;this.explorer=explorer;
    }

    internal static PlayerShellRecovery? Open(string root) =>
        Open(root,Registry.LocalMachine,Registry.Users,
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"));

    internal static PlayerShellRecovery? Open(string root,RegistryKey machine,RegistryKey users,string explorer)
    {
        var sid=PlayerShell.Registered(root,machine);
        if(sid==null)
        {
            if(Directory.Exists(Path.Combine(root,"PlayerData")))
                throw new IOException("O‘yinchi profili aniqlanmadi. Windows interfeysini tekshirmasdan klientni o‘chirib bo‘lmaydi.");
            return null;
        }
        var recovery=new PlayerShellRecovery(root,sid,machine,users,explorer);
        using var profile=recovery.CheckedProfile();
        recovery.CheckShell(profile,allowSoftech:true);
        return recovery;
    }

    private static object? Shell(RegistryKey? key) =>
        key?.GetValue("Shell",null,RegistryValueOptions.DoNotExpandEnvironmentNames);

    private RegistryKey CheckedProfile()
    {
        if(PlayerShell.Registered(root,machine)!=sid)
            throw new IOException("Klient bog‘lanishi o‘zgardi. O‘chirishni qayta boshlang.");
        using var system=machine.OpenSubKey(Winlogon);
        if(!File.Exists(explorer)||!string.Equals(Shell(system) as string,"explorer.exe",StringComparison.OrdinalIgnoreCase))
            throw new IOException("Windows Explorer yoki odatiy Windows interfeysi tasdiqlanmadi. Klient fayllari saqlanadi.");
        return users.OpenSubKey(sid,writable:true)??throw new IOException(
            "O‘yinchi Windows hisobiga kiring. Hisobdan chiqmasdan, texnik xizmat orqali klientni yopib, o‘chirishni takrorlang.");
    }

    private bool CheckShell(RegistryKey profile,bool allowSoftech)
    {
        using var personal=profile.OpenSubKey(Winlogon);
        using var policy=profile.OpenSubKey(Policy);
        if(Shell(personal)!=null)throw new IOException("Shaxsiy Windows interfeysi o‘zgartirilgan. Uni administrator tekshirsin.");
        var current=Shell(policy);
        if(current==null)return false;
        if(allowSoftech && current is string value && policy!.GetValueKind("Shell")==RegistryValueKind.String &&
           string.Equals(value,PlayerShell.Command(root),StringComparison.OrdinalIgnoreCase))return true;
        throw new IOException("Windows interfeysi kutilgan holatda emas. Boshqa dastur sozlamalari o‘zgartirilmadi.");
    }

    internal void Restore()
    {
        using var profile=CheckedProfile();
        CheckShell(profile,allowSoftech:true);
        // An enrolled player does not have a scheduled task. Restore the
        // player's own saved settings, never the UAC administrator's settings.
        KioskPolicyRecovery.Restore(profile);
        if(CheckShell(profile,allowSoftech:true))
        {
            using var key=profile.OpenSubKey(Policy,writable:true)??throw new IOException("O‘yinchi sozlamasi topilmadi.");
            if(!string.Equals(Shell(key) as string,PlayerShell.Command(root),StringComparison.OrdinalIgnoreCase))
                throw new IOException("Tekshiruv vaqtida interfeys o‘zgardi.");
            key.DeleteValue("Shell");
            key.Flush();
        }
        Verify();
    }

    internal void Verify()
    {
        using var profile=CheckedProfile();
        CheckShell(profile,allowSoftech:false);
    }

    internal void Complete()
    {
        if(PlayerShell.Registered(root,machine)!=sid)throw new IOException("Klient bog‘lanishi o‘zgardi.");
        machine.DeleteSubKey(PlayerShell.Owner);
    }
}
