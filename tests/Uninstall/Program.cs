using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Softech.Remove;
using Softech.Updates;
using Softech.Security;
using System.Security.Cryptography;
using System.Diagnostics;
using Microsoft.Win32;
using Softech.Networking;

internal static class Audit
{
    static void Assert(bool value,string label)
    {
        if(!value)throw new Exception(label);
        Console.WriteLine("PASS "+label);
    }
    static void Reject<T>(Action check,string label) where T:Exception
    {
        try{check();}catch(T){Assert(true,label);return;}
        throw new Exception("Expected rejection: "+label);
    }

    [STAThread] static void Main(string[] args)
    {
        if(args.Length==1 && args[0]=="--mock-kiosk")
        {
            using var stop=new CancellationTokenSource(TimeSpan.FromSeconds(18));
            int requests=0;
            var listen=ClientRemovalChannel.Listen(AppContext.BaseDirectory,token=>{
                if(++requests==1)return Task.FromResult(false);
                stop.CancelAfter(600);
                return Task.FromResult(true);
            },stop.Token);
            listen.GetAwaiter().GetResult();
            Environment.ExitCode=requests==2?0:1;
            return;
        }
        if(args.Length==1 && args[0]=="--mock-wait")
        {
            Thread.Sleep(3200);
            return;
        }
        if(args.Length==1 && args[0]=="--mock-request")
        {
            string root=AppContext.BaseDirectory;
            ClientRemovalChannel.Reply Call(string password)=>ClientRemovalChannel.Request(root,password).GetAwaiter().GetResult();
            Assert(Call("wrong")==ClientRemovalChannel.Reply.Denied,"kiosk independently rejects wrong password");
            Assert(Call("test-admin")==ClientRemovalChannel.Reply.Busy,"busy kiosk refuses exit");
            Assert(Call("test-admin")==ClientRemovalChannel.Reply.Accepted,"idle kiosk accepts authenticated exit");
            return;
        }
        if(args.Length==2 && args[0]=="--verify-packages")
        {
            foreach(var kind in new[]{"client","server"})
            {
                var app=Installation.Read(Path.Combine(args[1],kind));
                Assert(app.Manifest.Kind==kind && File.Exists(app.PathOf(UninstallRegistration.Tool)),kind+" module");
                var files=app.OwnedFiles(_=>throw new Exception("Modified payload"));
                Assert(files.Count==app.Manifest.Files.Count && files.Contains(app.Main),kind+" full removal inventory");
            }
            return;
        }
        var application=new Application();
        var output=Directory.CreateDirectory(Path.GetFullPath(".test-output/uninstall")).FullName;
        var dir=Directory.CreateDirectory(Path.Combine(output,Guid.NewGuid().ToString("N"))).FullName;
        CheckPolicies();
        CheckKioskChannel(Directory.CreateDirectory(Path.Combine(dir,"ipc")).FullName);
        foreach(var server in new[]{false,true})
        {
            var kind=server?"server":"client";
            var root=Directory.CreateDirectory(Path.Combine(dir,kind)).FullName;
            var main=UninstallRegistration.MainExe(server);
            var model=new PackageManifest{Kind=kind,Version="1.3.26"};
            foreach(var file in new[]{main,"SoftechUpdater.exe","SoftechUninstall.exe","public/a.txt",server?"src/server.js":"ui.dll"})
            {
                var target=Path.Combine(root,file);
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                File.WriteAllText(target,file);
                model.Files.Add(file,Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(target))));
            }
            File.WriteAllText(Path.Combine(root,"update-package.json"),JsonSerializer.Serialize(model));
            var package=Installation.Read(root);
            string config=EmergencyPassword.Configure("{}","","test-admin","test-admin");
            File.WriteAllText(package.PathOf("config.json"),config);
            File.WriteAllText(package.PathOf("public/a.txt"),"custom");
            File.WriteAllText(package.PathOf("public/mine.txt"),"custom");
            var removal=new Removal(package);
            if(!server)
            {
                Reject<UnauthorizedAccessException>(()=>Removal.ClubFiles(package).ToArray(),"client cannot erase club");
                Reject<UnauthorizedAccessException>(()=>removal.Authorize("invalid"),"wrong kiosk password");
                removal.Authorize("test-admin");
                File.WriteAllText(package.PathOf("config.json"),"{}");
                Reject<UnauthorizedAccessException>(()=>removal.Authorize("test-admin"),"missing verifier");
                File.WriteAllText(package.PathOf("config.json"),config);
            }
            else
            {
                void Execute(string file,string sql)
                {
                    var p=new ProcessStartInfo("node"){CreateNoWindow=true,UseShellExecute=false};
                    p.ArgumentList.Add("-e");
                    p.ArgumentList.Add("const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);db.exec(process.argv[2]);db.close()");
                    p.ArgumentList.Add(file);p.ArgumentList.Add(sql);
                    using var run=Process.Start(p)!;
                    run.WaitForExit(); if(run.ExitCode!=0)throw new Exception("fixture failed");
                }
                var db=package.PathOf("netcafe.db");
                Execute(db,"CREATE TABLE sessions(status TEXT, money INTEGER);INSERT INTO sessions VALUES ('ACTIVE',25000)");
                Reject<IOException>(()=>CashierSafety.Check(package,true),"active session blocks uninstall");
                Execute(db,"UPDATE sessions SET status='CLOSED'");
                Directory.CreateDirectory(package.PathOf("data"));
                var journal=package.PathOf("data/emergency-sessions.ndjson");
                File.WriteAllText(journal,"{\"type\":\"SESSION_STARTED\",\"sessionId\":\"test\"}\n");
                Reject<IOException>(()=>CashierSafety.Check(package,true),"emergency session blocks uninstall");
                File.AppendAllText(journal,"{\"type\":\"SESSION_ENDED\",\"sessionId\":\"test\"}\n");
                var saved=CashierSafety.Check(package,true)!;
                Assert(File.Exists(saved),"SQLite backup on disk");
                Execute(db,"CREATE TABLE installation_binding(local_id INTEGER PRIMARY KEY,cloud_id INTEGER,hwid TEXT);INSERT INTO installation_binding VALUES(1,51,'HWID-DEMO')");
                CashierSafety.Check(package,false,51,"HWID-DEMO");
                Reject<IOException>(()=>CashierSafety.Check(package,false,52,"HWID-DEMO"),"different cloud club blocked");
                Reject<IOException>(()=>CashierSafety.Check(package,false,51,"HWID-OTHER"),"different machine blocked");
                File.WriteAllText(package.PathOf("data/softech_license.sig"),JsonSerializer.Serialize(new{payload=new{clubId=51,clubName="Arena",hardwareFingerprint="HWID-DEMO"}}));
                var token=Guid.NewGuid().ToString("N");
                removal.SaveReceipt(new(51,token,"x","y",false,false));
                Assert(removal.Pending&&removal.Receipt().Token==token&&!File.ReadAllText(package.PathOf(".softech-erasure.pending")).Contains(token),"protected recovery receipt");
                File.Delete(package.PathOf(".softech-erasure.pending"));
                Execute(saved,"CREATE TEMP TABLE verify(v INT NOT NULL CHECK(v=25000));INSERT INTO verify VALUES ((SELECT sum(money) FROM sessions))");
                File.WriteAllText(package.PathOf("data/license.sig"),"signed");
            }
            using(var locked=package.Lock(".ota/update.lock"))
                Reject<IOException>(()=>package.Lock(".ota/update.lock").Dispose(),"update lock");
            foreach(var attack in new[]{"../outside","data/license.sig","config.json","logs/one.txt","netcafe.db","updates/a","public/../config.json"})
            {
                package.Manifest.Files[attack]=new string('0',64);
                Reject<InvalidDataException>(()=>package.OwnedFiles(_=>{}),"blocked "+attack);
                package.Manifest.Files.Remove(attack);
            }
            var files=package.OwnedFiles(_=>{});
            if(!server)CheckPlayerUninstall(package,files);
            Assert(!files.Contains("public/a.txt")&&!files.Contains("SoftechUninstall.exe"),"modified files and live tool excluded");
            using(var stage=new RemovalStage(package))stage.Move(files);
            Assert(File.Exists(package.PathOf(main))&&File.Exists(package.PathOf("update-package.json")),"rollback on interruption");
            var wizard=new Wizard(package);
            foreach(var page in server?new[]{"home","confirm","call","move","erase","resume"}:new[]{"home","confirm","call","move"})
            {
                wizard.ShowPage(page);
                // Render a typical path for the UI fixture, without operating on it.
                if(page is "confirm" or "move")wizard.Location.Text=server?@"C:\SoftechServer":@"C:\SoftechClient";
                var view=wizard.Surface;
                view.Measure(new Size(666,550));
                view.Arrange(new Rect(0,0,666,550));
                view.UpdateLayout();
                Assert(wizard.Scroll.ScrollableHeight==0,"no clipping "+kind+" "+page);
                var bitmap=new RenderTargetBitmap(666,550,96,96,PixelFormats.Pbgra32);
                bitmap.Render(view);
                var encoder=new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(bitmap));
                using var stream=File.Create(Path.Combine(output,kind+"-"+page+".png"));
                encoder.Save(stream);
                Assert((wizard.Credentials.Visibility==Visibility.Visible)==(!server&&page=="confirm"),"credentials "+kind+" "+page);
                Assert((wizard.EraseChoice.Visibility==Visibility.Visible)==(server&&page=="confirm")&&
                    (wizard.OwnerForm.Visibility==Visibility.Visible)==(page=="erase"),"owner-only step "+kind+" "+page);
            }
            using(var stage=new RemovalStage(package)){stage.Move(files);stage.Commit();}
            Assert(!File.Exists(package.PathOf(main))&&File.ReadAllText(package.PathOf("config.json"))==config &&
                File.Exists(package.PathOf("public/mine.txt"))&&File.Exists(package.PathOf("public/a.txt")),"preserve config and custom files");
            if(server)Assert(File.Exists(package.PathOf("netcafe.db"))&&File.Exists(package.PathOf("data/license.sig")),"preserve DB and license");
            if(server)
            {
                var history=Directory.CreateDirectory(package.PathOf(".ota/test/databases")).FullName;
                File.WriteAllText(Path.Combine(history,"netcafe.db"),"old");
                File.WriteAllText(package.PathOf("unrelated.txt"),"keep");
                var profile=Directory.CreateDirectory(Path.Combine(dir,"profile","SoftechCockpit","WebView2Data")).FullName;
                File.WriteAllText(Path.Combine(profile,"cache"),"test");
                using(var busy=File.Open(package.PathOf("netcafe.db"),FileMode.Open,FileAccess.Read,FileShare.None))
                    Reject<IOException>(()=>Removal.DeleteClubFiles(package),"locked database keeps data");
                Assert(File.Exists(package.PathOf("data/license.sig")),"preflight before cleanup");
                Removal.DeleteClubFiles(package,Path.Combine(dir,"profile"));
                Assert(!File.Exists(package.PathOf("netcafe.db"))&&!File.Exists(package.PathOf("data/license.sig"))&&
                    !File.Exists(package.PathOf("config.json"))&&!File.Exists(Path.Combine(history,"netcafe.db"))&&
                    !File.Exists(Path.Combine(profile,"cache"))&&!Directory.EnumerateFiles(package.PathOf("data/backups")).Any(),
                    "permanent mode removes database, previous backups, profile, settings and licenses");
                Assert(File.Exists(package.PathOf("unrelated.txt"))&&File.Exists(package.PathOf("public/mine.txt")),"unrelated files survive");
            }
        }
        application.Shutdown();
    }

    static void CheckKioskChannel(string root)
    {
        // Two instances of this test harness only. Never start an installed kiosk.
        foreach(var ext in new[]{".dll",".deps.json",".runtimeconfig.json"})
            File.Copy(Path.Combine(AppContext.BaseDirectory,"Uninstall.Tests"+ext),Path.Combine(root,"Uninstall.Tests"+ext));
        var host=Path.Combine(AppContext.BaseDirectory,"Uninstall.Tests.exe");
        string kiosk=Path.Combine(root,UninstallRegistration.MainExe(false)), tool=Path.Combine(root,UninstallRegistration.Tool);
        File.Copy(host,kiosk);
        File.Copy(host,tool);
        File.WriteAllText(Path.Combine(root,"config.json"),EmergencyPassword.Configure("{}","","test-admin","test-admin"));
        Process Run(string file,string arg)=>Process.Start(new ProcessStartInfo(file,arg)
            {UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=root})!;
        var app=new Installation(root,new PackageManifest{Kind="client",Version="1.3.26"});
        using var server=Run(kiosk,"--mock-kiosk");
        bool rejected=false;
        try{ClientRemovalChannel.Request(root,"not-a-secret").GetAwaiter().GetResult();}
        catch(IOException){rejected=true;}
        Assert(rejected,"kiosk rejects request from unrelated executable");
        using var request=Run(tool,"--mock-request");
        Assert(request.WaitForExit(14000)&&request.ExitCode==0,"password, busy and idle across two Windows test processes");
        Assert(server.WaitForExit(4500)&&server.ExitCode==0,"only authenticated requests reach kiosk callback");
        using var helper=Run(kiosk,"--mock-wait");
        Reject<IOException>(app.RequireClosed,"lingering helper blocks file changes");
        Assert(helper.WaitForExit(6000)&&!app.Running(app.Main),"helper exit observed");
    }

    // All profiles, machine settings and Explorer below are disposable test
    // fixtures. No live Windows logon policy or real task is ever changed.
    static void CheckPlayerUninstall(Installation app,List<string> files)
    {
        string path=@"Software\SoftechTest-"+Guid.NewGuid().ToString("N");
        using var hive=Registry.CurrentUser;
        const string sid="S-1-5-21-11111111-22222222-33333333-1001";
        const string winlogon=@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";
        var explorer=app.PathOf("explorer-fixture.txt");
        var main=app.PathOf(app.Main);
        var command=PlayerShell.Command(app.Root);
        var removal=new Removal(app);
        try
        {
            using var fixture=hive.CreateSubKey(path);
            using var machine=fixture.CreateSubKey("Machine");
            using var users=fixture.CreateSubKey("Profiles");
            using var system=machine.CreateSubKey(winlogon);
            system.SetValue("Shell","explorer.exe");
            PlayerShellRecovery? Load()=>PlayerShellRecovery.Open(app.Root,machine,users,explorer);
            Assert(Load()==null,"ordinary Windows install needs no shell recovery");
            using(var owner=machine.CreateSubKey(PlayerShell.Owner)){
                owner.SetValue("Player",sid);
                owner.SetValue("Command",command);
            }
            Reject<IOException>(()=>Load(),"missing Explorer stops uninstall");
            File.WriteAllText(explorer,"fixture");
            Reject<IOException>(()=>Load(),"unloaded player profile stops uninstall");
            using var profile=users.CreateSubKey(sid);
            using var policy=profile.CreateSubKey(KioskPolicyRecovery.Policies+"System");
            using var backup=profile.CreateSubKey(KioskPolicyRecovery.Backup+"System");
            using var other=users.CreateSubKey(@"other\"+KioskPolicyRecovery.Policies+"System");
            other.SetValue("Shell","keep");
            policy.SetValue("Shell","different-shell");
            Reject<IOException>(()=>Load(),"unrelated shell stops uninstall");
            Assert(policy.GetValue("Shell") is "different-shell"&&File.Exists(main),"unrelated shell and client remain intact");
            policy.SetValue("Shell",command);
            system.SetValue("Shell","a different machine shell");
            Reject<IOException>(()=>Load(),"custom machine interface stops uninstall");
            system.SetValue("Shell","explorer.exe");
            var shell=Load()!;
            policy.SetValue("DisableTaskMgr",1);
            backup.SetValue("DisableTaskMgr.Exists",1);
            using(var stage=new RemovalStage(app)){
                Reject<InvalidDataException>(()=>removal.StageClient(stage,files,shell,()=>{}),"corrupt player policy backup blocks staging");
                Assert(File.Exists(main)&&Equals(policy.GetValue("Shell"),command),"failed restore never moves client");
            }
            backup.SetValue("DisableTaskMgr.Exists",0);
            using(var stage=new RemovalStage(app)){
                Reject<IOException>(()=>removal.StageClient(stage,files,shell,()=>{
                    Assert(File.Exists(main)&&policy.GetValue("Shell")==null&&policy.GetValue("DisableTaskMgr")==null,
                        "player shell and saved policies restored while client still present");
                    throw new IOException("simulate interruption before staging");
                }),"startup cleanup failure blocks staging");
                Assert(File.Exists(main)&&Load()!=null,"interrupted uninstall retains registration for retry");
            }
            using(var stage=new RemovalStage(app)){
                Reject<IOException>(()=>removal.StageClient(stage,files,Load(),()=>policy.SetValue("Shell",command)),
                    "policy reassignment detected before first file move");
                Assert(File.Exists(main),"policy change leaves client in place");
            }
            using(var stage=new RemovalStage(app)){
                removal.StageClient(stage,files,Load(),()=>{});
                Assert(!File.Exists(main)&&policy.GetValue("Shell")==null&&Load()!=null,
                    "Windows independent of client during file staging");
            }
            Assert(File.Exists(main)&&policy.GetValue("Shell")==null,"rollback does not restore a shell dependency");
            Load()!.Complete();
            Assert(Load()==null&&other.GetValue("Shell") is "keep"&&system.GetValue("Shell") is "explorer.exe",
                "only Softech owner removed, other user and machine unchanged");
        }
        finally{hive.DeleteSubKeyTree(path,false);}
    }

    static void CheckPolicies()
    {
        string path=@"Software\SoftechTest-"+Guid.NewGuid().ToString("N");
        using var hive=Registry.CurrentUser;
        try
        {
            using var profile=hive.CreateSubKey(path);
            using var sys=profile.CreateSubKey(KioskPolicyRecovery.Policies+"System");
            using var bak=profile.CreateSubKey(KioskPolicyRecovery.Backup+"System");
            using var exp=profile.CreateSubKey(KioskPolicyRecovery.Policies+"Explorer");
            using var oldExp=profile.CreateSubKey(KioskPolicyRecovery.Backup+"Explorer");
            foreach(var name in new[]{"DisableTaskMgr","DisableLockWorkstation","DisableChangePassword","DisableRegistryTools","Other"})
            {
                sys.SetValue(name,1);
                bak.SetValue(name+".Exists",0);
            }
            foreach(var name in new[]{"DisableLockWorkstation","DisableChangePassword"})
            {
                bak.SetValue(name+".Exists",1);
                bak.SetValue(name+".Kind",(int)RegistryValueKind.DWord);
                bak.SetValue(name+".Value",name=="DisableLockWorkstation"?1:0);
            }
            sys.SetValue("DisableRegistryTools",2);
            exp.SetValue("NoLogoff",1);
            oldExp.SetValue("NoLogoff.Exists",0);
            KioskPolicyRecovery.Restore(profile);
            Assert(sys.GetValue("DisableTaskMgr")==null && exp.GetValue("NoLogoff")==null,"restore task manager and logoff after lost process state");
            Assert(sys.GetValue("DisableLockWorkstation") is 1 && sys.GetValue("DisableChangePassword") is 0,"preserve original 1 and 0");
            Assert(sys.GetValue("DisableRegistryTools") is 2 && sys.GetValue("Other") is 1,"preserve subsequent changes and unrelated values");
            sys.SetValue("DisableTaskMgr",1);
            KioskPolicyRecovery.Restore(profile);
            Assert(sys.GetValue("DisableTaskMgr") is 1 && bak.GetValue("DisableTaskMgr.Exists")==null,"no backup means no policy change");
            bak.SetValue("DisableTaskMgr.Exists",1);
            exp.SetValue("NoLogoff",1);
            oldExp.SetValue("NoLogoff.Exists",0);
            Reject<InvalidDataException>(()=>KioskPolicyRecovery.Restore(profile),"incomplete backup stops removal");
            Assert(exp.GetValue("NoLogoff")==null,"corrupt task manager backup does not block logoff recovery");
            Assert(bak.GetValue("DisableTaskMgr.Exists") is 1 && sys.GetValue("DisableTaskMgr") is 1,"failed restoration retains backup");
        }
        finally{hive.DeleteSubKeyTree(path,false);}
    }
}
