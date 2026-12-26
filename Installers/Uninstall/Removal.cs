using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text.Json;
using NetCafeClient;
using Softech.Updates;
using Softech.Networking;
using Softech.Security;
using Microsoft.Win32;

namespace Softech.Remove;

internal sealed record Result(string? Backup, int Preserved, List<string> Warnings, bool PlayerRestored=false);

internal sealed partial class Removal(Installation app)
{
    private readonly EmergencyAccessGuard guard=new();
    [DllImport("kernel32.dll",EntryPoint="MoveFileExW",CharSet=CharSet.Unicode,SetLastError=true)]
    private static extern bool MoveOnReboot(string path,string? destination,int flags);

    public void Authorize(string password)
    {
        if(!app.Server && guard.Authenticate(PlayerShell.ConfigPath(app.Root),password) is string error)
            throw new UnauthorizedAccessException(error);
    }

    private void RequireNoPendingUpdate()
    {
        foreach(var dir in Directory.GetDirectories(app.PathOf(".ota")))
        {
            var name=Path.GetFileName(dir);
            if(!Guid.TryParseExact(name,"N",out _))continue;
            string file=app.PathOf(".ota/"+name+"/journal.json");
            if(!File.Exists(file))continue;
            using var doc=JsonDocument.Parse(File.ReadAllText(file));
            if(doc.RootElement.EnumerateObject().Any(p=>p.Name.Equals("Phase",StringComparison.OrdinalIgnoreCase)&&p.Value.GetString()=="APPLYING"))
                throw new IOException("Yakunlanmagan yangilanish bor. Dastur tiklangach, qayta urining.");
        }
    }

    private Mutex CloseClient(string password,IProgress<string> progress)
    {
        if(app.Running(app.Main))
        {
            progress.Report("Klient va yordamchi jarayon yopilishi kutilmoqda…");
            ClientRemovalChannel.Reply? reply=null;
            try { reply=ClientRemovalChannel.Request(app.Root,password).GetAwaiter().GetResult(); }
            catch(Exception ex) when(ex is IOException or TimeoutException or OperationCanceledException or UnauthorizedAccessException)
            {
                // A clean exit can close the pipe before the reply arrives.
                // Only the actual process exit allows removal to continue.
            }
            if(reply==ClientRemovalChannel.Reply.Busy)
                throw new IOException("Klient band. Faol seansni kassada yakunlang va qayta urining.");
            if(reply==ClientRemovalChannel.Reply.Denied)
                throw new UnauthorizedAccessException("Klient parolni tasdiqlamadi. Amaldagi parolni tekshiring.");
            var wait=Stopwatch.StartNew();
            while(wait.ElapsedMilliseconds<8000 && app.Running(app.Main))Thread.Sleep(150);
        }
        app.RequireClosed();
        var mutex=new Mutex(false,ClientRemovalChannel.InstanceName,out var created);
        if(created)return mutex;
        mutex.Dispose();
        throw new IOException("Klient qayta ishga tushdi. Admin panelidan chiqing va qayta urining.");
    }

    public Result Run(string password,IProgress<string> progress)
    {
        if(Pending)throw new IOException("Avval boshlangan to‘liq o‘chirish jarayonini yakunlang.");
        using var identity=WindowsIdentity.GetCurrent();
        if(!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator) ||
           !UninstallRegistration.Same(Environment.ProcessPath,app.PathOf(UninstallRegistration.Tool)))
            throw new UnauthorizedAccessException("O‘chirish modulini o‘rnatilgan papkadan administrator sifatida oching.");
        Authorize(password);
        if(app.Server)app.RequireClosed();
        else if(app.Running("SoftechUpdater.exe"))throw new IOException("Yangilanish tugashini kuting.");
        using var maintenance=app.Lock(".ota/update.lock");
        RequireNoPendingUpdate();
        progress.Report("Dastur fayllari tekshirilyapti…");
        var current=Installation.Read(app.Root);
        if(current.Manifest.Kind!=app.Manifest.Kind||current.Manifest.Version!=app.Manifest.Version)
            throw new IOException("Dastur yangilangan. Oynani qayta oching.");
        int kept=0;
        var files=current.OwnedFiles(_=>kept++);
        var shell=app.Server?null:PlayerShellRecovery.Open(app.Root);
        using var clientLock=app.Server?null:CloseClient(password,progress);
        var warnings=new List<string>();
        string? backup=null;
        bool service=app.Server && ServerService.Installed(app.Root);
        bool restart=false;
        if(app.Server && ServerService.Exists && !service)
            throw new IOException("Windows xizmati boshqa kassa papkasiga bog‘langan.");
        try
        {
            app.RequireClosed();
            if(app.Server)
            {
                progress.Report("Seanslar tekshirilyapti…");
                CashierSafety.Check(app,false);
                if(service)
                {
                    restart=Process.GetProcessesByName("SoftechService").Any(p=>{
                        using(p)return UninstallRegistration.Same(ServerService.ProcessPath(p.Id),app.PathOf(".service/SoftechService.exe"));
                    });
                    ServerService.StopAndWait(app.Root);
                }
            }
            using var backend=app.Server?app.Lock("data/server-instance.db"):null;
            if(app.Server)
            {
                progress.Report("Kassa bazasining zaxira nusxasi tayyorlanyapti…");
                backup=CashierSafety.Check(app,true);
            }
            else Authorize(password);
            app.RequireClosed();
            progress.Report("Softech o‘chirilyapti…");
            using(var stage=new RemovalStage(app))
            {
                if(app.Server)stage.Move(files.OrderByDescending(path=>path==app.Main));
                else
                {
                    progress.Report("Windows ish stoli va o‘yinchi sozlamalari tiklanyapti…");
                    StageClient(stage,files,shell,()=>RestoreClientAndRemoveTasks(shell!=null));
                }
                if(service)
                {
                    if(!ServerService.Installed(app.Root))throw new IOException("Xizmat manzili o‘zgardi.");
                    ServerService.Command("delete",ServerService.Name);
                }
                stage.Commit();
                restart=false;
            }
        }
        catch
        {
            if(restart && ServerService.Installed(app.Root))
            {
                try{ServerService.Command("start",ServerService.Name);}
                catch{throw new IOException("Kassa xizmatini qayta ishga tushirib bo‘lmadi. Windows xizmatlarini tekshiring.");}
            }
            throw;
        }
        if(shell!=null)
        {
            try{shell.Complete();}
            catch{warnings.Add("Softech Shell o‘rnatish qaydi");}
        }
        return Cleanup(backup,kept,warnings) with { PlayerRestored=shell!=null };
    }

    private Result Cleanup(string? backup,int kept,List<string> warnings)
    {
        void Clean(string name,Action action)
        {
            try{action();}catch{warnings.Add(name);}
        }
        if(app.Server)Clean("Firewall qoidasi",RemoveFirewall);
        Clean("Ish stoli yorlig‘i",()=>RemoveShortcut(Environment.SpecialFolder.DesktopDirectory,
            app.Server?"Softech NetCafe Server.lnk":"Softech Client Kiosk.lnk"));
        Clean("Avtomatik ishga tushish yorlig‘i",()=>RemoveShortcut(Environment.SpecialFolder.Startup,
            app.Server?"SoftechServerBackground.lnk":"SoftechClientKiosk.lnk"));
        Clean("Windows dasturlar ro‘yxati",()=>UninstallRegistration.Remove(app.Root,app.Server));
        // A unique pending filename prevents a reboot from deleting a fresh reinstall.
        Clean("O‘chirish moduli",()=>{
            var pending=app.PathOf("SoftechUninstall-"+Guid.NewGuid().ToString("N")+".old");
            File.Move(app.PathOf(UninstallRegistration.Tool),pending);
            if(!MoveOnReboot(pending,null,4))throw new IOException();
        });
        return new Result(backup,kept,warnings);
    }

    internal void StageClient(RemovalStage stage,IEnumerable<string> files,PlayerShellRecovery? shell,Action restoreStartup)
    {
        if(app.Server)throw new InvalidOperationException();
        // Dispose rolls file moves back on exceptions but cannot run on power
        // loss. Make the next logon independent of the EXE before the first move.
        shell?.Restore();
        restoreStartup();
        app.RequireClosed();
        shell?.Verify();
        stage.Move(files.OrderByDescending(path=>path==app.Main));
    }

    private void RestoreClientAndRemoveTasks(bool player)
    {
        dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service")!)!;
        scheduler.Connect();
        dynamic folder=scheduler.GetFolder("\\");
        var names=new List<string>();
        foreach(dynamic task in folder.GetTasks(1))
        {
            string name=task.Name;
            if(!name.StartsWith("SoftechClientKiosk-S-1-",StringComparison.OrdinalIgnoreCase))continue;
            dynamic actions=task.Definition.Actions;
            if(actions.Count==1 && actions[1].Type==0 && UninstallRegistration.Same((string)actions[1].Path,app.PathOf(app.Main)))
                names.Add(name);
        }
        using var user=WindowsIdentity.GetCurrent();
        foreach(var name in names)
        {
            var sid=new SecurityIdentifier(name.Substring("SoftechClientKiosk-".Length));
            if(sid.Value==user.User?.Value)continue;
            using var profile=Registry.Users.OpenSubKey(sid.Value,writable:true)
                ?? throw new IOException("Klient o‘rnatilgan Windows hisobiga kiring va qayta urining. Sozlamalar hali tiklanmadi.");
            KioskPolicyRecovery.Restore(profile);
        }
        if(!player)KioskPolicyRecovery.Restore(Registry.CurrentUser);
        foreach(var name in names)folder.DeleteTask(name,0);
    }

    private void RemoveFirewall()
    {
        dynamic policy=Activator.CreateInstance(Type.GetTypeFromProgID("HNetCfg.FwPolicy2")!)!;
        bool found=false;
        foreach(dynamic rule in policy.Rules)
        {
            if(!string.Equals((string)rule.Name,"Softech Server Service",StringComparison.OrdinalIgnoreCase))continue;
            if(!UninstallRegistration.Same((string?)rule.ApplicationName,app.PathOf("runtime/node.exe")) ||
                rule.Protocol!=6 || (string)rule.LocalPorts!="5000" || rule.Direction!=1 || rule.Action!=1)
                throw new IOException("Boshqa qoida ham shu nomni ishlatadi.");
            found=true;
        }
        if(!found)return;
        var start=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"netsh.exe"))
            {UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
        foreach(var arg in new[]{"advfirewall","firewall","delete","rule","name=Softech Server Service","dir=in",
            "protocol=TCP","localport=5000","program="+app.PathOf("runtime/node.exe")})start.ArgumentList.Add(arg);
        using var process=Process.Start(start)??throw new IOException();
        if(!process.WaitForExit(20000)||process.ExitCode!=0)throw new IOException();
    }

    private void RemoveShortcut(Environment.SpecialFolder folder,string name)
    {
        var dir=Environment.GetFolderPath(folder);
        if(string.IsNullOrEmpty(dir))return;
        var link=PackageManifest.ChildPath(dir,name);
        if(!File.Exists(link))return;
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")!)!;
        string path=shell.CreateShortcut(link).TargetPath;
        if(UninstallRegistration.Same(path,app.PathOf(app.Main)) ||
           (app.Server && UninstallRegistration.Same(path,app.PathOf("start_server.bat"))))File.Delete(link);
    }
}
