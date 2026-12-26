using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Diagnostics;
using System.IO;
using Microsoft.Win32;
using System.Security.AccessControl;
using Softech.Security;

namespace ClientSetup;

// Setup runs under UAC. The admin consenting to install is NOT the player.
// Only enroll the standard local user in this interactive session.
internal static class PlayerAccount
{
    [DllImport("wtsapi32.dll",CharSet=CharSet.Unicode)]
    private static extern bool WTSQuerySessionInformation(IntPtr server,int session,int field,out IntPtr buffer,out int bytes);
    [DllImport("wtsapi32.dll")] private static extern void WTSFreeMemory(IntPtr buffer);
    [DllImport("netapi32.dll",CharSet=CharSet.Unicode)]
    private static extern int NetUserGetLocalGroups(string? server,string user,int level,int flags,out IntPtr buffer,int preferred,out int count,out int total);
    [DllImport("netapi32.dll")] private static extern int NetApiBufferFree(IntPtr buffer);
    private static string Field(int field)
    {
        if(!WTSQuerySessionInformation(IntPtr.Zero,Process.GetCurrentProcess().SessionId,field,out var ptr,out _))
            throw new IOException("Joriy Windows hisobini tekshirib bo‘lmadi.");
        try{return Marshal.PtrToStringUni(ptr)??"";}finally{WTSFreeMemory(ptr);}
    }
    // Only mutable desk state belongs here. Do not grant the player write
    // access to executables, the update directory or other profiles.
    internal static void SaveData(string root,string sid,string source,string? original,string merged)
    {
        var file=PlayerShell.DataFile(root);
        var folder=new DirectoryInfo(Path.GetDirectoryName(file)!);
        bool first=PlayerShell.Registered(root)==null;
        if(first && folder.Exists)
            throw new IOException("PlayerData papkasi avvaldan bor. Sozlamalarni saqlab, alohida yangi papka tanlang.");
        if(!first && !File.Exists(file))throw new IOException("O‘yinchi sozlamasi topilmadi. Zaxira nusxasini tekshiring.");
        if(first && ClientSetupConfiguration.ReadExisting(source)!=original)
            throw new IOException("Sozlama o‘zgardi. Setupni qayta oching.");
        folder.Create();
        PlayerShell.DataFile(root);
        ClientSetupConfiguration.SaveVerified(file,first?null:original,merged);
        var acl=folder.GetAccessControl();
        var player=new SecurityIdentifier(sid);
        acl.AddAccessRule(new FileSystemAccessRule(player,FileSystemRights.ReadAndExecute|FileSystemRights.CreateFiles,AccessControlType.Allow));
        acl.AddAccessRule(new FileSystemAccessRule(player,FileSystemRights.Modify,
            InheritanceFlags.ObjectInherit,PropagationFlags.InheritOnly,AccessControlType.Allow));
        folder.SetAccessControl(acl);
    }

    internal static (string name,string sid) Identify(string root)
    {
        if(!OperatingSystem.IsWindowsVersionAtLeast(10,0,19041)||
            Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion","EditionID",null)
              is not ("Professional" or "ProfessionalN" or "ProfessionalWorkstation" or "Enterprise" or "EnterpriseS" or "Education" or "IoTEnterprise" or "IoTEnterpriseS"))
            throw new IOException("Shell uchun yangilangan Windows 10/11 Pro, Enterprise yoki Education kerak.");
        var systemShell=Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon","Shell",null) as string;
        if(!string.Equals(systemShell,"explorer.exe",StringComparison.OrdinalIgnoreCase))
            throw new IOException("Kompyuterda boshqa Windows interfeysi bor. U o‘zgartirilmadi.");
        if(!Path.IsPathFullyQualified(root)||root.StartsWith(@"\\")||new DriveInfo(Path.GetPathRoot(root)!).DriveType!=DriveType.Fixed)
            throw new IOException("Klientni mahalliy diskka o‘rnating.");
        for(var d=new DirectoryInfo(root);d!=null;d=d.Parent)
            if(d.Exists&&d.Attributes.HasFlag(FileAttributes.ReparsePoint))throw new IOException("Oddiy lokal papka tanlang.");
        var user=Field(5);
        if(string.IsNullOrWhiteSpace(user)||!string.Equals(Field(7),Environment.MachineName,StringComparison.OrdinalIgnoreCase))
            throw new IOException("Mahalliy oddiy o‘yinchi hisobiga kiring.");
        var account=new NTAccount(Environment.MachineName,user);
        var sid=(SecurityIdentifier)account.Translate(typeof(SecurityIdentifier));
        using var me=WindowsIdentity.GetCurrent();
        if(sid==me.User||sid.Value.EndsWith("-500")||sid.Value.EndsWith("-501"))
            throw new IOException("O‘yinchi oddiy Windows hisobi bo‘lishi kerak. Setupni shu hisobda ochib, UAC da alohida admin bilan tasdiqlang.");
        var admins=new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null).Translate(typeof(NTAccount)).Value.Split('\\').Last();
        var result=NetUserGetLocalGroups(null,user,0,1,out var groups,-1,out int count,out int total);
        try
        {
            if(result!=0||count!=total||count<1)throw new IOException("O‘yinchi huquqlarini tekshirib bo‘lmadi.");
            for(int i=0;i<count;i++)
                if(string.Equals(Marshal.PtrToStringUni(Marshal.ReadIntPtr(groups,i*IntPtr.Size)),admins,StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Administrator hisobiga Shell qo‘yilmaydi. Alohida oddiy foydalanuvchi yarating.");
        }
        finally{if(groups!=IntPtr.Zero)NetApiBufferFree(groups);}
        PlayerShell.CheckProfile(root,sid.Value);
        dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service")!)!;
        scheduler.Connect();
        foreach(dynamic task in scheduler.GetFolder("\\").GetTasks(1)){
            if(!((string)task.Name).StartsWith("SoftechClientKiosk-",StringComparison.OrdinalIgnoreCase))continue;
            foreach(dynamic action in task.Definition.Actions)
                if(action.Type==0&&string.Equals((string)action.Path,Path.Combine(root,"NetCafeClient.exe"),StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Avvalgi avtomatik ishga tushirish faol. Avval eski klientni uning hisobida standart usulda olib tashlang.");
        }
        return (account.Value,sid.Value);
    }
}
