using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Windows;
using Softech.Security;
using Dialog = System.Windows.MessageBox;

namespace NetCafeClient;

internal static class PlayerDesktop
{
    [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern IntPtr FindWindow(string name,string? caption);
    [DllImport("user32.dll",SetLastError=true)] private static extern bool ExitWindowsEx(uint flags,uint reason);

    internal static bool Enrolled
    {
        get
        {
            if(App.IsDevMode||!OperatingSystem.IsWindows())return false;
            try{return PlayerShell.IsPlayer(AppContext.BaseDirectory);}
            catch(Exception){return false;}
        }
    }

    internal static bool StandardAccount
    {
        get
        {
            using var user=WindowsIdentity.GetCurrent();
            var admins=new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null);
            return !user.IsSystem&&user.Groups!=null&&!user.Groups.Contains(admins);
        }
    }

    internal static bool DesktopVisible => GetShellWindow()!=IntPtr.Zero||FindWindow("Shell_TrayWnd",null)!=IntPtr.Zero;
    internal static string State => !Enrolled?"setup":!StandardAccount?"account":DesktopVisible?"desktop":"ready";

    internal static void OpenWindows()
    {
        if(!Enrolled || DesktopVisible)return;
        if(!StandardAccount)throw new InvalidOperationException("Alohida oddiy o‘yinchi hisobi kerak.");
        using var process=Process.Start(new ProcessStartInfo(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"))
            {UseShellExecute=false});
        if(process==null)throw new IOException("Windows ish stoli ochilmadi.");
    }

    internal static bool RequestReturn()
    {
        if(Dialog.Show("Ishlaringizni saqlang. O‘yinchi Windows hisobidan chiqiladi. Qayta kirganda Softech ochiladi.",
            "Softech’ga qaytish",MessageBoxButton.OKCancel,MessageBoxImage.Information,MessageBoxResult.Cancel)!=MessageBoxResult.OK)return false;
        // Never force-close programs or sign another account out.
        if(ExitWindowsEx(0,0))return true;
        Dialog.Show("Windows hisobidan chiqish amalga oshmadi. Ishlaringizni saqlab, Windows’dan chiqing.","Softech");
        return false;
    }
}

public static class PlayerSessionPolicy
{
    public static bool CanStart(bool confirmed,bool standard,bool maintenance,bool requested,bool applied,bool desktop)
        => confirmed && standard && !maintenance && requested==applied && (!requested || !desktop);
}

public partial class App
{
    internal bool NeedsPlayerSignOut => PlayerDesktop.Enrolled && PlayerDesktop.DesktopVisible;
    private bool _desktopOpened;
    internal string PlayerState => _isMaintenance?"service":_desktopOpened?"desktop":PlayerDesktop.State;
    private void RelockAfterService()
    {
        if(PlayerDesktop.Enrolled && (_desktopOpened || NeedsPlayerSignOut))
        {
            PlayerDesktop.RequestReturn();
            return;
        }
        LockScreen();
    }

    private async Task CheckMaintenanceDesktopAsync()
    {
        for(int retry=0;retry<20 && _isMaintenance;retry++){
            await Task.Delay(500);
            if(PlayerDesktop.DesktopVisible)return;
        }
        if(_isMaintenance && _maintenanceToolbar?.IsVisible==true)
            Dialog.Show(_maintenanceToolbar,"Windows ish stoli ishga tushmadi. Softech’ga qayting yoki alohida administrator hisobidan foydalaning.","Texnik xizmat");
    }

    private bool CanBeginPlayerSession()
    {
        if(!PlayerDesktop.Enrolled||_isSessionActive)return true;
        if(!PlayerSessionPolicy.CanStart(_wsService?.ShellConfirmed==true,PlayerDesktop.StandardAccount,
            _isMaintenance,_desiredMenu.Enabled,_currentMenu.Enabled,_desktopOpened||PlayerDesktop.DesktopVisible))
        {
            _lockWindow?.ShowError("Shell uchun o‘yinchi Windows hisobiga qayta kiring. Kassaga murojaat qiling.");
            return false;
        }
        if(!_currentMenu.Enabled)
        {
            try{PlayerDesktop.OpenWindows();_desktopOpened=true;}
            catch(Exception){_lockWindow?.ShowError("Windows ish stoli ochilmadi. Administratorga murojaat qiling.");return false;}
        }
        return true;
    }
}
