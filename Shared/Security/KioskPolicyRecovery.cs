using Microsoft.Win32;
using System.IO;

namespace Softech.Security;

// Shared by the kiosk and its uninstaller. Only restore the exact fields
// previously recorded by Softech, including those saved before an abrupt exit.
internal static class KioskPolicyRecovery
{
    internal const string Backup = @"SOFTWARE\Softech\KioskPolicyBackup\";
    internal const string Policies = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\";
    internal static void Restore(RegistryKey profile)
    {
        // A damaged value must not leave the other independent controls locked.
        Exception? firstFailure=null;
        void RestoreGroup(string group,string[] names)
        {
            foreach(var name in names)
            {
                try { RestoreValue(profile,group,name); }
                catch(Exception ex) when(ex is IOException or InvalidDataException or UnauthorizedAccessException or System.Security.SecurityException)
                { firstFailure ??= ex; }
            }
        }
        RestoreGroup("System",["DisableTaskMgr","DisableLockWorkstation","DisableChangePassword","DisableRegistryTools"]);
        RestoreGroup("Explorer",["NoLogoff","NoRun","NoFind","NoTrayContextMenu"]);
        if(firstFailure!=null)throw firstFailure;
    }

    private static void RestoreValue(RegistryKey profile,string group,string name)
    {
        using var saved=profile.OpenSubKey(Backup+group,writable:true);
        if(saved==null)return;
        var flag=saved.GetValue(name+".Exists");
        if(flag==null)return;
        if(flag is not int exists || exists is not (0 or 1))
            throw new InvalidDataException("Windows sozlamasi zaxirasi buzilgan • "+name);
        using var key=profile.OpenSubKey(Policies+group,writable:true);
        // Do not override an administrator's change made after the lock.
        if(key?.GetValue(name) is int current && current==1 && key.GetValueKind(name)==RegistryValueKind.DWord)
        {
            if(exists==0)key.DeleteValue(name,throwOnMissingValue:false);
            else
            {
                object? original=saved.GetValue(name+".Value",null,RegistryValueOptions.DoNotExpandEnvironmentNames);
                if(original==null || saved.GetValue(name+".Kind") is not int kind ||
                   saved.GetValueKind(name+".Value")!=(RegistryValueKind)kind)
                    throw new InvalidDataException("Windows sozlamasi to‘liq saqlanmagan • "+name);
                key.SetValue(name,original,(RegistryValueKind)kind);
            }
            key.Flush();
        }
        saved.DeleteValue(name+".Exists",false);
        saved.DeleteValue(name+".Kind",false);
        saved.DeleteValue(name+".Value",false);
        saved.Flush();
    }
}
